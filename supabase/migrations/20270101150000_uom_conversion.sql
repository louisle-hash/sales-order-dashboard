-- QA U247 (Louis 2027-01-01 full audit): MRP netted quantities in different units (BOM lines in yd for
-- items stocked in m, PO lines in kg for items stocked in lbs...). Conversion lives in the DATABASE, once:
--  * uom_conversions gets standard factors (item_id null = any item; item rows win).
--  * app_private.uom_factor(item, from, to): 1 for the same unit, else item/generic factor or its inverse, else null.
--  * bom_line is stored in the item's base unit (BEFORE INSERT trigger; source qty/unit kept).
--    Sync and apply_bom_choices only insert bom_line, so every reader (engine views, web) sees base units.
--  * v_mrp_open_purchases converts inbound_supply open_qty to the base unit (table keeps the PO unit).
--  * A unit with no conversion is never counted 1:1 silently: data issue 'uom_no_conversion'.
--  * U265: supplier_item_policy.purchase_uom = unit of the latest-PO price; v_mrp_supplier_item_policy.unit_cost
--    is per base unit. A price typed by a person has purchase_uom null = base unit. MOQ/multiple are base units.
-- QA U261: dashboard_imports.data_through_date = last fulfilled day of the import, set when it completes.
insert into public.uom_conversions (item_id, from_uom, to_uom, factor) values
  (null, 'yd', 'm', 0.9144), (null, 'in', 'm', 0.0254), (null, 'ft', 'm', 0.3048),
  (null, 'kg', 'lbs', 2.20462262185), (null, 'unit', 'roll', 1), (null, 'ea', 'unit', 1)
on conflict (item_id, from_uom, to_uom) do nothing;

create or replace function app_private.uom_factor(p_item uuid, p_from text, p_to text)
returns numeric
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with a as (select lower(btrim(coalesce(p_from, ''))) f, lower(btrim(coalesce(p_to, ''))) t)
  select case
    when a.f = '' or a.t = '' or a.f = a.t then 1::numeric
    when a.f in ('lb', 'lbs') and a.t in ('lb', 'lbs') then 1::numeric
    else (select x.factor from (
            select c.factor, (c.item_id is null)::int pri from public.uom_conversions c
            where (c.item_id = p_item or c.item_id is null) and lower(c.from_uom) = a.f and lower(c.to_uom) = a.t
            union all
            select 1 / c.factor, (c.item_id is null)::int from public.uom_conversions c
            where (c.item_id = p_item or c.item_id is null) and lower(c.from_uom) = a.t and lower(c.to_uom) = a.f
          ) x order by x.pri limit 1)
  end
  from a
$$;
revoke all on function app_private.uom_factor(uuid, text, text) from public, anon;
grant execute on function app_private.uom_factor(uuid, text, text) to authenticated, service_role;

alter table public.bom_line add column if not exists source_qty_per numeric;
alter table public.bom_line add column if not exists source_uom text;

create or replace function app_private.bom_line_to_base_uom()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_base text;
  v_f numeric;
begin
  select base_uom into v_base from public.item_master where id = new.component_item_id;
  if v_base is null or new.component_uom is null
     or lower(btrim(new.component_uom)) = lower(btrim(v_base)) then
    return new;
  end if;
  v_f := app_private.uom_factor(new.component_item_id, new.component_uom, v_base);
  if v_f is not null then
    new.source_qty_per := new.qty_per;
    new.source_uom := new.component_uom;
    new.qty_per := new.qty_per * v_f;
    new.component_uom := v_base;
  end if;
  return new;
end;
$$;
drop trigger if exists bom_line_to_base_uom on public.bom_line;
create trigger bom_line_to_base_uom before insert on public.bom_line
for each row execute function app_private.bom_line_to_base_uom();

-- Convert existing lines once.
update public.bom_line l
set source_qty_per = l.qty_per, source_uom = l.component_uom,
    qty_per = l.qty_per * app_private.uom_factor(l.component_item_id, l.component_uom, i.base_uom),
    component_uom = i.base_uom
from public.item_master i
where i.id = l.component_item_id and l.source_uom is null
  and lower(btrim(l.component_uom)) <> lower(btrim(i.base_uom))
  and app_private.uom_factor(l.component_item_id, l.component_uom, i.base_uom) is not null;

create or replace view public.v_mrp_open_purchases
with (security_invoker = true)
as
select i.item_code, s.supplier_code, x.po_number,
       x.open_qty * app_private.uom_factor(i.id, x.uom, i.base_uom) as open_qty,
       coalesce(t.confirmed_eta, x.eta_date) as eta_date,
       x.source, x.po_line_no, x.line_id
from (
  select inbound_supply.item_id, inbound_supply.supplier_id,
         coalesce(inbound_supply.po_number, 'MANUAL') as po_number,
         inbound_supply.open_qty, inbound_supply.eta_date,
         'inbound_supply'::text as source, inbound_supply.po_line_no, inbound_supply.id as line_id,
         inbound_supply.uom
  from public.inbound_supply
  where inbound_supply.status = any (array['open', 'in_transit']) and inbound_supply.open_qty > 0
  union all
  select l.item_id, h.supplier_id, h.po_number, l.ordered_qty - l.received_qty,
         coalesce(l.eta_date, l.due_date, h.expected_date), 'purchase_order_line'::text, l.line_no, l.id,
         null::text
  from public.purchase_order_line l
  join public.purchase_order_header h on h.id = l.po_id
  where h.status = any (array['approved', 'ordered', 'partial']) and l.ordered_qty > l.received_qty
) x
join public.item_master i on i.id = x.item_id
left join public.suppliers s on s.id = x.supplier_id
left join public.po_tracking t on t.po_number = x.po_number
where app_private.uom_factor(i.id, x.uom, i.base_uom) is not null;  -- no known factor: left out, flagged in v_mrp_data_issues

-- The engine labels order lines with this unit: always the base (stock) unit the quantities are in.
create or replace view public.v_mrp_supplier_item_policy
with (security_invoker = true)
as
select p.id as policy_id, s.supplier_code, i.item_code, p.supplier_item_code, i.item_name as description,
       i.base_uom as uom, p.lead_time_days_override, p.buffer_days, p.moq_qty,
       coalesce(nullif(p.order_multiple, 0), nullif(p.lot_size_qty, 0), 0) as order_multiple,
       p.safety_stock_method, p.safety_stock_qty, p.safety_stock_days, p.service_z, p.lead_time_sigma_days,
       p.forecast_error_pct, p.unit_cbm,
       (p.unit_cost / coalesce(app_private.uom_factor(i.id, p.purchase_uom, i.base_uom), 1))::numeric(18,4) as unit_cost,
       p.is_preferred, p.allocation_pct
from public.supplier_item_policy p
join public.suppliers s on s.id = p.supplier_id
join public.item_master i on i.id = p.item_id
where s.is_active and i.is_active and i.planning_enabled and p.active_from <= current_date
  and (p.active_to is null or p.active_to >= current_date);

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
                  where i.normalized_part_number = public.normalize_part_number(r.payload->>'partNumber'))
union all
select 'bom_missing_route', m.item_id, m.part_number,
       case when m.route = 'havas_btp'
            then coalesce('Collection ' || m.collection || ' ', 'Mã này ') || 'chọn đặt BTP từ Havas nhưng chưa có BOM đặt BTP từ HV: cần bổ sung BOM đặt BTP từ HV'
            else coalesce('Collection ' || m.collection || ' ', 'Mã này ') || 'chọn AS tự sản xuất nhưng chưa có BOM sản xuất tại AS: cần bổ sung BOM AS' end
from app_private.bom_missing_route() m
union all
select 'bom_btp_incomplete', i.id, b.output_part_number || ' / ' || b.bom_number || ' ' || b.revision,
       'BOM BTP thiếu ' || concat_ws(' và ', case when not b.has_cover then 'Cover' end, case when not b.has_foam_box then 'Foam Box' end)
       || ' (kiểm tra lại, MRP vẫn tính theo BOM này)'
from app_private.bom_btp_parts() b
left join public.item_master i on i.normalized_part_number = b.output_n
where not (b.has_cover and b.has_foam_box)
union all
select 'uom_no_conversion', i.id, i.item_code,
       'Đơn vị ' || u.uom || ' (' || u.src || ') khác đơn vị tồn kho ' || i.base_uom
       || ' và chưa có hệ số quy đổi: dòng PO bị bỏ khỏi MRP, dòng BOM và giá đang tính 1:1; cần khai báo quy đổi'
from (
  select l.component_item_id as item_id, l.component_uom as uom, 'BOM'::text as src
  from public.bom_line l join public.bom_header h on h.id = l.bom_id and h.status = 'approved'
  union
  select s.item_id, s.uom, 'PO'::text from public.inbound_supply s
  where s.status = any (array['open', 'in_transit']) and s.open_qty > 0
  union
  select p.item_id, p.purchase_uom, 'giá NCC'::text from public.supplier_item_policy p
  where p.purchase_uom is not null
) u
join public.item_master i on i.id = u.item_id
where u.uom is not null and i.base_uom is not null
  and app_private.uom_factor(i.id, u.uom, i.base_uom) is null;
revoke all on public.v_mrp_data_issues from anon;
grant select on public.v_mrp_data_issues to authenticated, service_role;

-- U261: sales data-through date.
create or replace function app_private.sales_import_refresh_mrp_summary()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.import_status = 'complete' and old.import_status is distinct from 'complete' then
    begin
      perform app_private.refresh_mrp_sales_monthly(new.id);
    exception when others or query_canceled then
      raise warning 'mrp_sales_monthly refresh skipped for import %: %', new.id, sqlerrm;
    end;
    if new.data_through_date is null then
      begin
        update public.dashboard_imports d
        set data_through_date = app_private.sales_data_through(new.id)
        where d.id = new.id;
      exception when others or query_canceled then
        raise warning 'data_through_date skipped for import %: %', new.id, sqlerrm;
      end;
    end if;
  end if;
  return null;
end;
$$;
revoke all on function app_private.sales_import_refresh_mrp_summary() from public, anon, authenticated;

create or replace function app_private.sales_data_through(p_import_id uuid)
returns date
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select max((coalesce(nullif(r.payload->>'itemFulfilled', ''), nullif(r.payload->>'orderFulfilled', ''))::timestamptz
              at time zone 'UTC' + interval '12 hours')::date)
  from public.sales_order_rows r
  where r.import_id = p_import_id
$$;
revoke all on function app_private.sales_data_through(uuid) from public, anon, authenticated;

update public.dashboard_imports d
set data_through_date = app_private.sales_data_through(d.id)
where d.import_status = 'complete' and d.data_through_date is null
  and d.id = (select id from public.dashboard_imports where import_status = 'complete' order by imported_at desc limit 1);

-- U265: remember the PO unit of the latest-PO price; a person's price edit means base unit.
create or replace function app_private.stamp_policy_editor()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if coalesce(current_setting('app.planning_sync', true), '') <> 'on' and auth.uid() is not null then
    new.updated_by := auth.uid();
    if tg_op = 'UPDATE' and new.unit_cost is distinct from old.unit_cost
       and new.purchase_uom is not distinct from old.purchase_uom then
      new.purchase_uom := null;
    end if;
  end if;
  return new;
end;
$$;

create or replace function app_private.apply_po_supplier_rules()
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_prices integer := 0;
  v_preferred integer := 0;
  v_added integer := 0;
begin
  -- Parts of a mapped group with no policy at all: add one for the group's default supplier.
  insert into public.supplier_item_policy (supplier_id, item_id, unit_cost, moq_qty, lead_time_days, is_preferred)
  select d.supplier_id, i.id, null, 0, 0, true
  from public.item_master i
  join public.part_group_default_supplier d on d.part_group = i.part_group
  where i.is_active
    and not (i.item_code ilike any (coalesce(d.exclude_patterns, '{}')))
    and not exists (select 1 from public.supplier_item_policy q where q.item_id = i.id)
  on conflict (supplier_id, item_id) do nothing;
  get diagnostics v_added = row_count;

  create temporary table if not exists po_rule_latest (
    supplier_id uuid, item_id uuid, unit_price numeric, uom text, due date, imported_at timestamptz, source_row integer
  ) on commit drop;
  truncate po_rule_latest;
  insert into po_rule_latest
  select sup.id, i.id, nullif(r.payload->>'unitPrice', '')::numeric, nullif(btrim(r.payload->>'uom'), ''),
         coalesce(public.try_parse_date(r.payload->>'itemScheduledDate'), r.scheduled_date),
         imp.imported_at, r.source_row
  from public.purchase_order_rows r
  join public.purchase_order_imports imp on imp.id = r.import_id and imp.import_status = 'complete'
  join public.item_master i on i.normalized_part_number = public.normalize_part_number(r.payload->>'partNumber')
  join public.suppliers sup
    on public.normalize_part_number(sup.source_vendor_name) = public.normalize_part_number(r.payload->>'vendorName')
  where r.source_status_id <> 80;

  update public.supplier_item_policy p
  set unit_cost = x.unit_price, purchase_uom = x.uom
  from (select distinct on (supplier_id, item_id) supplier_id, item_id, unit_price, uom
        from po_rule_latest where unit_price > 0
        order by supplier_id, item_id, due desc nulls last, imported_at desc, source_row desc) x
  where p.supplier_id = x.supplier_id and p.item_id = x.item_id
    and p.updated_by is null
    and (p.unit_cost is distinct from x.unit_price or p.purchase_uom is distinct from x.uom);
  get diagnostics v_prices = row_count;

  -- Multi-supplier parts nobody edited: group default (if it has a policy row), else latest PO.
  update public.supplier_item_policy p
  set is_preferred = (p.supplier_id = t.supplier_id)
  from (
    select i.id as item_id,
           coalesce(
             (select d.supplier_id from public.part_group_default_supplier d
              where d.part_group = i.part_group
                and not (i.item_code ilike any (coalesce(d.exclude_patterns, '{}')))
                and exists (select 1 from public.supplier_item_policy q where q.item_id = i.id and q.supplier_id = d.supplier_id)),
             (select l.supplier_id from po_rule_latest l
              where l.item_id = i.id
                and exists (select 1 from public.supplier_item_policy q where q.item_id = i.id and q.supplier_id = l.supplier_id)
              order by l.due desc nulls last, l.imported_at desc, l.source_row desc limit 1)
           ) as supplier_id
    from public.item_master i
    where (select count(*) from public.supplier_item_policy q where q.item_id = i.id) > 1
      and not exists (select 1 from public.supplier_item_policy q where q.item_id = i.id and q.updated_by is not null)
  ) t
  where p.item_id = t.item_id
    and t.supplier_id is not null
    and p.is_preferred is distinct from (p.supplier_id = t.supplier_id);
  get diagnostics v_preferred = row_count;

  truncate po_rule_latest;
  return jsonb_build_object('group_default_policies_added', v_added, 'prices_updated', v_prices,
                            'preferred_rows_changed', v_preferred);
end;
$$;
revoke all on function app_private.apply_po_supplier_rules() from public, anon;
grant execute on function app_private.apply_po_supplier_rules() to authenticated, service_role;

-- Fill purchase_uom for the current prices (as the sync does; no person stamp).
select set_config('app.planning_sync', 'on', true);
select app_private.apply_po_supplier_rules();
select set_config('app.planning_sync', '', true);
