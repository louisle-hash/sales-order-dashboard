-- SUPPLY PLANNING v2 — 4/4: populate the operational layer from the Fishbowl
-- imports the old app already stores (Part Master, BOM, Purchase Orders).
-- Run after each new import:  select public.sync_planning_master_from_imports();
-- Idempotent: re-running only upserts. Never deletes master data; only open
-- PO lines from superseded imports are removed from inbound_supply.

-- Which BOM revision feeds MRP for each output: the one selected in the old
-- MRP screen (bom_mrp_selections), otherwise the only revision available.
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
    )
    select c.bom_number, c.revision, c.quantity as output_qty,
           coalesce(nullif(btrim(c.uom), ''), 'ea') as output_uom, pm.id as product_id
    from counted c
    join public.item_master i on i.normalized_part_number = c.out_n
    join public.product_item_map m on m.item_id = i.id and m.is_primary
    join public.product_master pm on pm.id = m.product_id
    left join public.bom_mrp_selections s
      on public.normalize_part_number(s.output_part_number) = c.out_n
    where (s.output_part_number is not null and s.bom_number = c.bom_number and s.revision = c.revision)
       or (s.output_part_number is null and c.n_boms = 1)
$$;
revoke all on function app_private.sync_bom_choice(uuid) from public;
grant execute on function app_private.sync_bom_choice(uuid) to authenticated, service_role;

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

    -- Retire other approved revisions of the same products.
    update public.bom_header h
    set status = 'obsolete'
    where h.status = 'approved'
      and h.product_id in (select product_id from app_private.sync_bom_choice(v_bom))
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
