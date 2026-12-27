-- QA U112/U113/U114 (2026-12-27). NOT applied until Louis picks the supplier rule.
-- Latest-PO rules for supplier_item_policy (QA U112/U113/U115, rule chosen by Louis):
--  * unit_cost = price (> 0) on the latest PO line (by due date, all loaded PO files, void
--    excluded) for that supplier+item, only on rows nobody edited by hand (updated_by is null).
--  * Item with 2+ suppliers and no row edited by a person: the supplier of its latest PO line
--    becomes the only preferred one. Re-evaluated on every sync, so a newer PO from another
--    supplier moves the choice; a person's choice (updated_by set) is never changed.
create or replace function app_private.apply_po_supplier_rules()
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_prices integer := 0;
  v_preferred integer := 0;
begin
  create temporary table if not exists po_rule_latest (
    supplier_id uuid, item_id uuid, unit_price numeric, due date, imported_at timestamptz, source_row integer
  ) on commit drop;
  truncate po_rule_latest;
  insert into po_rule_latest
  select sup.id, i.id, nullif(r.payload->>'unitPrice', '')::numeric,
         coalesce(public.try_parse_date(r.payload->>'itemScheduledDate'), r.scheduled_date),
         imp.imported_at, r.source_row
  from public.purchase_order_rows r
  join public.purchase_order_imports imp on imp.id = r.import_id and imp.import_status = 'complete'
  join public.item_master i on i.normalized_part_number = public.normalize_part_number(r.payload->>'partNumber')
  join public.suppliers sup
    on public.normalize_part_number(sup.source_vendor_name) = public.normalize_part_number(r.payload->>'vendorName')
  where r.source_status_id <> 80;

  update public.supplier_item_policy p
  set unit_cost = x.unit_price
  from (select distinct on (supplier_id, item_id) supplier_id, item_id, unit_price
        from po_rule_latest where unit_price > 0
        order by supplier_id, item_id, due desc nulls last, imported_at desc, source_row desc) x
  where p.supplier_id = x.supplier_id and p.item_id = x.item_id
    and p.updated_by is null
    and p.unit_cost is distinct from x.unit_price;
  get diagnostics v_prices = row_count;

  update public.supplier_item_policy p
  set is_preferred = (p.supplier_id = t.supplier_id)
  from (select distinct on (item_id) item_id, supplier_id from po_rule_latest
        order by item_id, due desc nulls last, imported_at desc, source_row desc) t
  where p.item_id = t.item_id
    and p.is_preferred is distinct from (p.supplier_id = t.supplier_id)
    and exists (select 1 from public.supplier_item_policy q where q.item_id = t.item_id and q.supplier_id = t.supplier_id)
    and (select count(*) from public.supplier_item_policy q where q.item_id = p.item_id) > 1
    and not exists (select 1 from public.supplier_item_policy q where q.item_id = p.item_id and q.updated_by is not null);
  get diagnostics v_preferred = row_count;

  truncate po_rule_latest;
  return jsonb_build_object('prices_updated', v_prices, 'preferred_rows_changed', v_preferred);
end;
$$;
revoke all on function app_private.apply_po_supplier_rules() from public, anon;
grant execute on function app_private.apply_po_supplier_rules() to authenticated, service_role;

create or replace function public.sync_planning_master_from_imports()
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_part uuid;
  v_bom uuid;
  v_po uuid;
  v_rules jsonb := '{}'::jsonb;
  v_items integer := 0;
  v_items_from_bom integer := 0;
  v_products integer := 0;
  v_boms integer := 0;
  v_bom_lines integer := 0;
  v_suppliers integer := 0;
  v_inbound integer := 0;
  v_policies integer := 0;
begin
  perform set_config('app.planning_sync', 'on', true);
  perform app_private.assert_planner();

  select id into v_part from public.part_master_imports
  where import_status = 'complete' order by imported_at desc limit 1;
  select id into v_bom from public.bom_imports
  where import_status = 'complete' order by imported_at desc limit 1;
  select id into v_po from public.purchase_order_imports
  where import_status = 'complete' order by imported_at desc limit 1;

  -- 1. Items from Part Master -------------------------------------------------
  if v_part is not null then
    with roles as (
      select public.normalize_part_number(part_number) as n,
             bool_or(item_type = 'Finished Good') as is_fg,
             bool_or(item_type = 'Raw Good') as is_rg
      from public.bom_import_rows where import_id = v_bom
      group by 1
    ),
    src as (
      select distinct on (public.normalize_part_number(r.part_number))
        r.part_number,
        public.normalize_part_number(r.part_number) as n,
        coalesce(nullif(btrim(r.payload->>'PartDescription'), ''), nullif(btrim(r.payload->>'Description'), ''),
                 nullif(btrim(r.consolidated_product_name), ''), r.part_number) as item_name,
        coalesce(nullif(btrim(r.payload->>'UOM'), ''), nullif(btrim(r.payload->>'Uom'), ''), 'ea') as uom,
        r.parent_group, r.part_group, r.forecast_enabled, r.is_active,
        coalesce(ro.is_fg, false) as is_fg, coalesce(ro.is_rg, false) as is_rg
      from public.part_master_rows r
      left join roles ro on ro.n = public.normalize_part_number(r.part_number)
      where r.import_id = v_part
      order by public.normalize_part_number(r.part_number), r.is_active desc, r.source_row
    )
    insert into public.item_master as im (
      item_code, item_name, item_type, base_uom, item_group, normalized_part_number,
      forecast_enabled, part_group, is_active, is_make, is_buy, source_part_import_id
    )
    select part_number, item_name,
           case when is_fg then 'finished_good'
                when is_rg then 'raw_material'
                when forecast_enabled then 'finished_good'
                else 'component' end,
           uom, parent_group, n, forecast_enabled, part_group, is_active,
           is_fg, not is_fg, v_part
    from src
    on conflict (item_code) do update
    set item_name = excluded.item_name,
        item_type = excluded.item_type,
        item_group = excluded.item_group,
        normalized_part_number = excluded.normalized_part_number,
        forecast_enabled = excluded.forecast_enabled,
        part_group = excluded.part_group,
        is_active = excluded.is_active,
        is_make = excluded.is_make,
        is_buy = excluded.is_buy,
        source_part_import_id = excluded.source_part_import_id;
    get diagnostics v_items = row_count;
  end if;

  -- 1b. BOM components that are not in the Part Master yet --------------------
  if v_bom is not null then
    insert into public.item_master (item_code, item_name, item_type, base_uom, normalized_part_number, is_buy, is_make)
    select distinct on (public.normalize_part_number(b.part_number))
      b.part_number, coalesce(nullif(btrim(b.item_description), ''), b.part_number),
      case when b.item_type = 'Finished Good' then 'finished_good' else 'raw_material' end,
      coalesce(nullif(btrim(b.uom), ''), 'ea'),
      public.normalize_part_number(b.part_number),
      b.item_type <> 'Finished Good', b.item_type = 'Finished Good'
    from public.bom_import_rows b
    where b.import_id = v_bom
      and not exists (select 1 from public.item_master i
                      where i.normalized_part_number = public.normalize_part_number(b.part_number))
    order by public.normalize_part_number(b.part_number), b.source_row
    on conflict do nothing;
    get diagnostics v_items_from_bom = row_count;
  end if;

  -- 2. Products (forecastable / BOM outputs) + product → item map -----------
  insert into public.product_master as p (
    product_code, product_name, product_family, parent_group, category_name, lifecycle_status, is_active
  )
  select i.item_code, i.item_name, r.consolidated_product_name, r.parent_group,
         r.declared_category, r.lifecycle_status, i.is_active
  from public.item_master i
  left join public.part_master_rows r
    on r.import_id = v_part and r.part_number = i.item_code
  where i.item_type = 'finished_good'
  on conflict (product_code) do update
  set product_name = excluded.product_name,
      product_family = coalesce(excluded.product_family, p.product_family),
      parent_group = coalesce(excluded.parent_group, p.parent_group),
      category_name = coalesce(excluded.category_name, p.category_name),
      lifecycle_status = coalesce(excluded.lifecycle_status, p.lifecycle_status),
      is_active = excluded.is_active;
  get diagnostics v_products = row_count;

  insert into public.product_item_map (product_id, item_id, source_product_model, is_primary)
  select p.id, i.id, i.item_code, true
  from public.item_master i
  join public.product_master p on p.product_code = i.item_code
  where i.item_type = 'finished_good'
  on conflict (product_id, item_id) do nothing;

  -- 3. BOMs: the revision selected in the old MRP screen, or the only one ----
  if v_bom is not null then
    insert into public.bom_header as h (
      product_id, bom_code, revision, output_qty, output_uom, status, effective_from, approved_at
    )
    select product_id, bom_number, revision, output_qty, output_uom, 'approved', date '2000-01-01', now()
    from app_private.sync_bom_choice(v_bom)
    on conflict (bom_code, revision) do update
    set product_id = excluded.product_id,
        output_qty = excluded.output_qty,
        output_uom = excluded.output_uom,
        status = 'approved',
        effective_to = null;
    get diagnostics v_boms = row_count;

    -- Retire every Fishbowl BOM revision that is not the current choice: revisions of
    -- products with several versions and no valid selection, and BOMs no longer in the file.
    -- Nothing is guessed. BOMs from the planning template (not in any Fishbowl file) stay.
    update public.bom_header h
    set status = 'obsolete'
    where h.status = 'approved'
      and exists (select 1 from public.bom_import_rows b where b.bom_number = h.bom_code)
      and not exists (select 1 from app_private.sync_bom_choice(v_bom) s where s.bom_number = h.bom_code and s.revision = h.revision);

    delete from public.bom_line l
    using public.bom_header h, app_private.sync_bom_choice(v_bom) s
    where l.bom_id = h.id and h.bom_code = s.bom_number and h.revision = s.revision;

    -- Repeated components (multiple layers) are summed into one line.
    insert into public.bom_line (bom_id, component_item_id, qty_per, component_uom, line_no)
    select h.id, i.id, sum(b.quantity), coalesce(max(nullif(btrim(b.uom), '')), i.base_uom),
           row_number() over (partition by h.id order by min(b.configuration_sort_order), min(b.source_row))
    from app_private.sync_bom_choice(v_bom) s
    join public.bom_header h on h.bom_code = s.bom_number and h.revision = s.revision
    join public.bom_import_rows b
      on b.import_id = v_bom and b.bom_number = s.bom_number and b.revision = s.revision
     and b.item_type = 'Raw Good'
    join public.item_master i on i.normalized_part_number = public.normalize_part_number(b.part_number)
    group by h.id, i.id, i.base_uom;
    get diagnostics v_bom_lines = row_count;
  end if;

  -- 4. Suppliers from PO vendors ------------------------------------------------
  if v_po is not null then
    insert into public.suppliers (supplier_code, supplier_name, source_vendor_name)
    select distinct on (public.normalize_part_number(r.payload->>'vendorName'))
      'V' || upper(substr(md5(public.normalize_part_number(r.payload->>'vendorName')), 1, 7)),
      btrim(r.payload->>'vendorName'),
      btrim(r.payload->>'vendorName')
    from public.purchase_order_rows r
    where r.import_id = v_po
      and public.normalize_part_number(r.payload->>'vendorName') is not null
      and r.payload->>'vendorName' <> '(Missing supplier)'
    on conflict do nothing;
    get diagnostics v_suppliers = row_count;

    -- 5. Open inbound supply (Fishbowl status 10 Bid / 20 Issued / 40 Partial;
    --    item types 10 Purchase, 11 Misc purchase, 30 Outsourced) -------------
    delete from public.inbound_supply
    where source_type = 'po' and source_import_id is distinct from v_po;

    insert into public.inbound_supply as s (
      source_type, source_import_id, source_row, po_number, po_line_no, supplier_id, item_id,
      location_group, open_qty, uom, unit_cost, eta_date, source_status_id, status
    )
    select 'po', v_po, r.source_row, r.po_number, nullif(r.payload->>'itemLine', '')::integer,
           sup.id, i.id, nullif(r.payload->>'locationGroup', ''),
           (r.payload->>'remainingQuantity')::numeric,
           nullif(r.payload->>'uom', ''),
           nullif(r.payload->>'unitPrice', '')::numeric,
           coalesce(public.try_parse_date(r.payload->>'itemScheduledDate'), r.scheduled_date),
           r.source_status_id, 'open'
    from public.purchase_order_rows r
    join public.item_master i
      on i.normalized_part_number = public.normalize_part_number(r.payload->>'partNumber')
    left join public.suppliers sup
      on public.normalize_part_number(sup.source_vendor_name) = public.normalize_part_number(r.payload->>'vendorName')
    where r.import_id = v_po
      and r.source_status_id in (10, 20, 40)
      and coalesce(nullif(r.payload->>'poItemTypeId', '')::integer, 10) in (10, 11, 30)
      and coalesce(nullif(r.payload->>'remainingQuantity', '')::numeric, 0) > 0
    on conflict (source_import_id, source_row) do update
    set open_qty = excluded.open_qty,
        eta_date = excluded.eta_date,
        unit_cost = excluded.unit_cost,
        supplier_id = excluded.supplier_id,
        source_status_id = excluded.source_status_id;
    get diagnostics v_inbound = row_count;

    -- 6. Supplier–item policies for pairs seen on POs (never overwrites) ------
    insert into public.supplier_item_policy (
      supplier_id, item_id, unit_cost, moq_qty, lead_time_days, is_preferred
    )
    select distinct on (sup.id, i.id)
      sup.id, i.id,
      nullif(r.payload->>'unitPrice', '')::numeric,
      coalesce(mp.moq_qty, 0),
      0, -- supplier lead time applies (Louis rule 2026-12-27); never copy item-level LT
      false
    from public.purchase_order_rows r
    join public.item_master i
      on i.normalized_part_number = public.normalize_part_number(r.payload->>'partNumber')
    join public.suppliers sup
      on public.normalize_part_number(sup.source_vendor_name) = public.normalize_part_number(r.payload->>'vendorName')
    left join public.mrp_item_policies mp on mp.normalized_part_number = i.normalized_part_number
    where r.import_id = v_po
    order by sup.id, i.id, r.scheduled_date desc nulls last, r.source_row desc
    on conflict (supplier_id, item_id) do nothing;
    get diagnostics v_policies = row_count;

    -- Single-supplier items: mark that supplier preferred.
    update public.supplier_item_policy p
    set is_preferred = true
    where not p.is_preferred
      and (select count(*) from public.supplier_item_policy p2 where p2.item_id = p.item_id) = 1;

    -- 7. Latest PO price + preferred supplier for multi-supplier items (Louis rule, U112/U113).
    v_rules := app_private.apply_po_supplier_rules();
  end if;

  perform set_config('app.planning_sync', '', true);
  return jsonb_build_object(
    'part_import_id', v_part, 'bom_import_id', v_bom, 'po_import_id', v_po,
    'items_upserted', v_items, 'items_added_from_bom', v_items_from_bom,
    'products_upserted', v_products, 'boms_upserted', v_boms, 'bom_lines', v_bom_lines,
    'suppliers_added', v_suppliers, 'inbound_lines', v_inbound, 'policies_added', v_policies,
    'po_rules', v_rules
  );
end;
$$;

create or replace view public.v_mrp_data_issues
with (security_invoker = true)
as
select 'item_without_supplier_policy'::text as issue_type, i.id as entity_id, i.item_code as entity_code,
       'Mã hàng mua ngoài chưa có chính sách NCC (leadtime/MOQ)'::text as message
from public.item_master i
where i.planning_enabled and i.is_buy and i.is_active
  and not exists (
    select 1 from public.supplier_item_policy p
    where p.item_id = i.id and p.active_from <= current_date
      and (p.active_to is null or p.active_to >= current_date))
union all
select 'item_multiple_preferred', p.item_id, max(i.item_code),
       'Mã hàng có nhiều hơn 1 NCC ưu tiên'
from public.supplier_item_policy p join public.item_master i on i.id = p.item_id
where p.is_preferred group by p.item_id having count(*) > 1
union all
select 'supplier_without_lead_time', s.id, s.supplier_code,
       'NCC chưa khai báo leadtime'
from public.suppliers s
where s.is_active and s.lead_time_days = 0
union all
select 'product_without_item_map', p.id, p.product_code,
       'Sản phẩm có forecast nhưng chưa map sang mã hàng'
from public.product_master p
where p.is_active
  and exists (select 1 from public.forecast_line f where f.product_id = p.id)
  and not exists (select 1 from public.product_item_map m where m.product_id = p.id and m.is_primary)
union all
select 'open_po_without_eta', null::uuid, o.po_number || ' / ' || o.item_code,
       'PO đang mở chưa có ngày về kho (ETA), MRP sẽ bỏ qua dòng này'
from public.v_mrp_open_purchases o
where o.eta_date is null
union all
select 'bom_needs_selection', b.item_id, b.part_number,
       'Mã có ' || b.n_versions || ' phiên bản BOM nhưng chưa chọn phiên bản cho MRP: MRP không tính vật tư cho mã này'
from app_private.bom_needs_selection() b
union all
select 'bundle_without_pcs_per_bale', i.id, bc.supplier_code || ' / ' || bc.root_item_code,
       'Nệm đặt theo bundle chưa khai báo số bộ/kiện'
from (select distinct supplier_code, root_item_code from public.v_mrp_bundle_components) bc
join public.item_master i on i.item_code = bc.root_item_code
join public.suppliers s on s.supplier_code = bc.supplier_code
where not exists (select 1 from public.bundle_item_policy bp
                  where bp.supplier_id = s.id and bp.item_id = i.id and bp.pcs_per_bale > 0)
union all
select 'bundle_without_bale_width', i.id, bc.supplier_code || ' / ' || bc.root_item_code,
       'Nệm đặt theo bundle chưa có quy tắc chiều rộng kiện cho size này'
from (select distinct supplier_code, root_item_code from public.v_mrp_bundle_components) bc
join public.item_master i on i.item_code = bc.root_item_code
where upper(btrim(regexp_replace(bc.root_item_code, '^.*-', '')))
      not in ('TWIN', 'TWIN XL', 'TXL', 'FULL', 'FULL XL', 'FXL', 'QUEEN', 'KING')
union all
select 'item_multiple_suppliers_no_preferred', i.id, i.item_code,
       'Mã hàng có ' || x.n || ' NCC nhưng chưa chọn NCC ưu tiên: MRP không biết đặt NCC nào'
from (select p.item_id, count(*) n from public.supplier_item_policy p
      where p.active_from <= current_date and (p.active_to is null or p.active_to >= current_date)
      group by p.item_id having count(*) > 1 and not bool_or(p.is_preferred)) x
join public.item_master i on i.id = x.item_id
union all
select 'open_po_item_not_found', null::uuid, r.po_number || ' / ' || (r.payload->>'partNumber'),
       'Dòng PO đang mở có mã hàng không có trong danh mục mã hàng: MRP bỏ qua dòng này'
from public.purchase_order_rows r
where r.import_id = (select id from public.purchase_order_imports where import_status = 'complete'
                     order by imported_at desc limit 1)
  and r.source_status_id in (10, 20, 40)
  and coalesce(nullif(r.payload->>'poItemTypeId', '')::integer, 10) in (10, 11, 30)
  and coalesce(nullif(r.payload->>'remainingQuantity', '')::numeric, 0) > 0
  and r.payload->>'partNumber' !~* 'freight'
  and not exists (select 1 from public.item_master i
                  where i.normalized_part_number = public.normalize_part_number(r.payload->>'partNumber'));

-- Backfill once with the data already loaded.
select app_private.apply_po_supplier_rules();

-- Engine 0.7.2 alert: item with several suppliers and none preferred.
alter table public.mrp_alert drop constraint if exists mrp_alert_type_check;
alter table public.mrp_alert add constraint mrp_alert_type_check
  check (type in ('expedite', 'excess', 'missing_policy', 'missing_lead_time', 'missing_bom',
                  'bom_needs_selection', 'supplier_needs_selection'));

-- Person edits (app screens, template import) are stamped with updated_by so the
-- automatic PO rules never overwrite them. Writes made by the sync are not stamped.
create or replace function app_private.stamp_policy_editor()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if coalesce(current_setting('app.planning_sync', true), '') <> 'on' and auth.uid() is not null then
    new.updated_by := auth.uid();
  end if;
  return new;
end;
$$;
drop trigger if exists supplier_item_policy_stamp_editor on public.supplier_item_policy;
create trigger supplier_item_policy_stamp_editor
before insert or update on public.supplier_item_policy
for each row execute function app_private.stamp_policy_editor();

-- U116 (Louis rule 13:09 UTC): item-level lead times copied by the sync are cleared so the
-- supplier's lead time applies; values a person set (updated_by) are kept.
update public.supplier_item_policy set lead_time_days = 0
where updated_by is null and coalesce(lead_time_days, 0) > 0;
