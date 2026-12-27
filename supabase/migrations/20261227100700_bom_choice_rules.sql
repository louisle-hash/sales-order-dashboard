-- BOM rules (Louis 2026-12-27):
-- * bom_mrp_selections survive a new BOM import; a selection whose bom_number+revision is not
--   in the latest file is ignored (treated as not chosen).
-- * One version -> used automatically. Several -> only the valid selection. Several and none
--   selected -> no BOM is used (old approved revision is retired, nothing guessed) and
--   v_mrp_data_issues shows 'bom_needs_selection' for parts that matter: Forecast on, active,
--   not Khai tử (latest Part import, live), plus semi-finished parts used by their chosen BOMs.

create or replace function app_private.sync_bom_choice(p_bom_import_id uuid)
returns table (bom_number text, revision text, output_qty numeric, output_uom text, product_id uuid)
language sql
stable
set search_path = pg_catalog, public
as $$
    with outputs as (
      select distinct on (b.bom_number, b.revision)
        b.bom_number, b.revision, b.part_number, b.quantity, b.uom,
        public.normalize_part_number(b.part_number) as out_n
      from public.bom_import_rows b
      where b.import_id = p_bom_import_id and b.item_type = 'Finished Good'
      order by b.bom_number, b.revision, b.configuration_sort_order, b.source_row
    ),
    counted as (
      select o.*, count(*) over (partition by o.out_n) as n_boms
      from outputs o
    ),
    valid_sel as (
      select distinct on (c.out_n) c.out_n, c.bom_number, c.revision
      from public.bom_mrp_selections s
      join counted c
        on c.out_n = public.normalize_part_number(s.output_part_number)
       and c.bom_number = s.bom_number and c.revision = s.revision
      order by c.out_n, s.updated_at desc
    )
    select c.bom_number, c.revision, c.quantity as output_qty,
           coalesce(nullif(btrim(c.uom), ''), 'ea') as output_uom, pm.id as product_id
    from counted c
    join public.item_master i on i.normalized_part_number = c.out_n
    join public.product_item_map m on m.item_id = i.id and m.is_primary
    join public.product_master pm on pm.id = m.product_id
    left join valid_sel v on v.out_n = c.out_n
    where (v.out_n is not null and v.bom_number = c.bom_number and v.revision = c.revision)
       or (v.out_n is null and c.n_boms = 1)
$$;
revoke all on function app_private.sync_bom_choice(uuid) from public;
grant execute on function app_private.sync_bom_choice(uuid) to authenticated, service_role;

-- Parts that need a BOM choice and have none (latest BOM + Part imports, live).
create or replace function app_private.bom_needs_selection()
returns table (item_id uuid, part_number text, n_versions bigint)
language sql
stable
set search_path = pg_catalog, public
as $$
  with lb as (select id from public.bom_imports where import_status = 'complete' order by imported_at desc limit 1),
  lp as (select id from public.part_master_imports where import_status = 'complete' order by imported_at desc limit 1),
  outs as (
    select public.normalize_part_number(b.part_number) n, min(b.part_number) pn,
           count(distinct (b.bom_number, b.revision)) nv
    from public.bom_import_rows b
    where b.import_id = (select id from lb) and b.item_type = 'Finished Good'
    group by 1
  ),
  valid_sel as (
    select distinct public.normalize_part_number(s.output_part_number) n
    from public.bom_mrp_selections s
    join public.bom_import_rows b
      on b.import_id = (select id from lb) and b.item_type = 'Finished Good'
     and b.bom_number = s.bom_number and b.revision = s.revision
     and public.normalize_part_number(b.part_number) = public.normalize_part_number(s.output_part_number)
  ),
  fc as (
    select r.normalized_part_number n
    from public.part_master_rows r
    where r.import_id = (select id from lp) and r.forecast_enabled and r.is_active
      and coalesce(r.lifecycle_status, '') <> 'death'
      and coalesce(r.payload->>'Trạng thái sản phẩm', '') <> 'Khai tử'
  ),
  semi as (
    select public.normalize_part_number(b.part_number) n
    from public.bom_import_rows b
    join (select o.bom_number, o.revision from public.bom_import_rows o
          join fc on fc.n = public.normalize_part_number(o.part_number)
          where o.import_id = (select id from lb) and o.item_type = 'Finished Good') ch
      on ch.bom_number = b.bom_number and ch.revision = b.revision
    where b.import_id = (select id from lb) and b.item_type = 'Raw Good'
  ),
  relevant as (select n from fc union select n from semi)
  select i.id, o.pn, o.nv
  from outs o
  join relevant r on r.n = o.n
  left join public.item_master i on i.normalized_part_number = o.n
  where o.nv > 1 and not exists (select 1 from valid_sel v where v.n = o.n)
$$;
revoke all on function app_private.bom_needs_selection() from public, anon;
grant execute on function app_private.bom_needs_selection() to authenticated, service_role;

create or replace function public.sync_planning_master_from_imports()
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_part uuid;
  v_bom uuid;
  v_po uuid;
  v_items integer := 0;
  v_items_from_bom integer := 0;
  v_products integer := 0;
  v_boms integer := 0;
  v_bom_lines integer := 0;
  v_suppliers integer := 0;
  v_inbound integer := 0;
  v_policies integer := 0;
begin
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
      coalesce(mp.lead_time_days, 0),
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
  end if;

  return jsonb_build_object(
    'part_import_id', v_part, 'bom_import_id', v_bom, 'po_import_id', v_po,
    'items_upserted', v_items, 'items_added_from_bom', v_items_from_bom,
    'products_upserted', v_products, 'boms_upserted', v_boms, 'bom_lines', v_bom_lines,
    'suppliers_added', v_suppliers, 'inbound_lines', v_inbound, 'policies_added', v_policies
  );
end;
$$;
revoke all on function public.sync_planning_master_from_imports() from public, anon;
grant execute on function public.sync_planning_master_from_imports() to authenticated, service_role;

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
from app_private.bom_needs_selection() b;

-- MRP alerts for BOM problems (Agent 3 engine raises them).
alter table public.mrp_alert drop constraint if exists mrp_alert_type_check;
alter table public.mrp_alert add constraint mrp_alert_type_check
  check (type in ('expedite', 'excess', 'missing_policy', 'missing_lead_time', 'missing_bom', 'bom_needs_selection'));

-- BOM status of an item for MRP: 'ok' (an approved BOM is in use), 'needs_selection'
-- (several versions in the latest BOM file, none validly selected), 'missing' (make item
-- without a usable BOM) or null (bought item, no BOM expected).
create or replace function app_private.item_bom_status(p_item_id uuid, out bom_status text, out bom_versions integer)
language sql
stable
set search_path = pg_catalog, public
as $$
  select case
           when exists (select 1 from public.product_item_map m
                        join public.bom_header h on h.product_id = m.product_id and h.status = 'approved'
                        where m.item_id = p_item_id and m.is_primary) then 'ok'
           when v.nv > 1 then 'needs_selection'
           when not coalesce((select i.is_make from public.item_master i where i.id = p_item_id), false) then null
           else 'missing' end,
         v.nv::integer
  from (select count(distinct (b.bom_number, b.revision)) nv
        from public.item_master i
        join public.bom_import_rows b
          on b.import_id = (select id from public.bom_imports where import_status = 'complete'
                            order by imported_at desc limit 1)
         and b.item_type = 'Finished Good'
         and public.normalize_part_number(b.part_number) = i.normalized_part_number
        where i.id = p_item_id) v
$$;
revoke all on function app_private.item_bom_status(uuid) from public, anon;
grant execute on function app_private.item_bom_status(uuid) to authenticated, service_role;

-- mrp_forecast_demand + bom_status / bom_versions (on independent AND dependent rows, so
-- semi-finished items without a usable BOM can be flagged too). Return type changes -> drop.
drop function if exists public.mrp_forecast_demand(uuid);
create function public.mrp_forecast_demand(p_forecast_version_id uuid)
returns table (item_id uuid, item_code text, month text, qty numeric, demand_type text, is_make boolean,
               bom_status text, bom_versions integer)
language sql
stable
set search_path = pg_catalog, public
as $$
  with f0 as (
    select fl.product_id, coalesce(fl.item_id, m.item_id) as item_id, fl.demand_month, fl.final_qty
    from public.forecast_line fl
    left join public.product_item_map m on m.product_id = fl.product_id and m.is_primary
    where fl.version_id = p_forecast_version_id
  ),
  f as (select * from f0 where not app_private.item_is_death(f0.item_id)),
  d as (
    select f.item_id, f.demand_month, f.final_qty as qty, 'independent'::text as demand_type
    from f where f.item_id is not null
    union all
    select e.component_item_id, f.demand_month, f.final_qty * e.qty_per_root, 'dependent'
    from f
    join public.product_item_map m on m.item_id = f.item_id and m.is_primary
    join public.v_bom_explosion e on e.root_product_id = coalesce(f.product_id, m.product_id)
  ),
  g as (
    select i.id, i.item_code, d.demand_month, sum(d.qty)::numeric(18,4) qty, d.demand_type, i.is_make
    from d join public.item_master i on i.id = d.item_id
    group by i.id, i.item_code, d.demand_month, d.demand_type, i.is_make
  ),
  st as (select x.id, s.bom_status, s.bom_versions
         from (select distinct g.id from g) x, lateral app_private.item_bom_status(x.id) s)
  select g.id, g.item_code, to_char(g.demand_month, 'YYYY-MM'), g.qty, g.demand_type, g.is_make,
         st.bom_status, st.bom_versions
  from g join st on st.id = g.id
$$;
revoke all on function public.mrp_forecast_demand(uuid) from public, anon;
grant execute on function public.mrp_forecast_demand(uuid) to authenticated, service_role;
