-- SUPPLY PLANNING v2 — 3/4: engine loader views, run lifecycle RPCs,
-- save_mrp_result(jsonb) and supplier-plan lock/send RPCs.
-- Views are security_invoker (RLS applies); RPCs are SECURITY INVOKER.

create or replace function app_private.assert_planner()
returns void
language plpgsql
stable
set search_path = pg_catalog, public
as $$
begin
  if current_user in ('service_role', 'postgres') then
    return;
  end if;
  if not coalesce(app_private.has_any_role(array['admin', 'supply_admin', 'planner']::text[]), false) then
    raise exception 'Bạn không có quyền hoạch định cung ứng (cần vai trò admin / supply_admin / planner)'
      using errcode = '42501';
  end if;
end;
$$;
revoke all on function app_private.assert_planner() from public;
grant execute on function app_private.assert_planner() to authenticated, service_role;

-- ===========================================================================
-- Engine inputs (names match mrp-engine/src/types.ts)
-- ===========================================================================

-- SupplierDefaults
create or replace view public.v_mrp_supplier_defaults
with (security_invoker = true)
as
select s.id as supplier_id,
       s.supplier_code,
       s.supplier_name,
       s.lead_time_days,
       coalesce(s.buffer_days, ps.default_buffer_days) as buffer_days,
       s.container_cbm,
       s.currency_code
from public.suppliers s
cross join public.planning_settings ps
where s.is_active and ps.id;

-- SupplierItemPolicy (raw overrides: null = use supplier default)
create or replace view public.v_mrp_supplier_item_policy
with (security_invoker = true)
as
select p.id as policy_id,
       s.supplier_code,
       i.item_code,
       p.supplier_item_code,
       i.item_name as description,
       coalesce(p.purchase_uom, i.base_uom) as uom,
       p.lead_time_days_override,
       p.buffer_days,
       p.moq_qty,
       coalesce(nullif(p.order_multiple, 0), nullif(p.lot_size_qty, 0), 0) as order_multiple,
       p.safety_stock_method,
       p.safety_stock_qty,
       p.safety_stock_days,
       p.service_z,
       p.lead_time_sigma_days,
       p.forecast_error_pct,
       p.unit_cbm,
       p.unit_cost,
       p.is_preferred,
       p.allocation_pct
from public.supplier_item_policy p
join public.suppliers s on s.id = p.supplier_id
join public.item_master i on i.id = p.item_id
where s.is_active and i.is_active and i.planning_enabled
  and p.active_from <= current_date
  and (p.active_to is null or p.active_to >= current_date);

-- Latest complete inventory snapshot import
create or replace view public.v_latest_inventory_import
with (security_invoker = true)
as
select i.id, i.file_name, i.snapshot_year, i.snapshot_month, i.imported_at
from public.inventory_imports i
where i.import_status = 'complete'
  and i.snapshot_year is not null and i.snapshot_month between 1 and 12
order by i.snapshot_year desc, i.snapshot_month desc, i.imported_at desc
limit 1;

-- InventoryPosition: inventory_balance when maintained, else latest import.
create or replace view public.v_mrp_inventory_position
with (security_invoker = true)
as
with bal as (
  select b.item_id, sum(b.on_hand_qty) as on_hand, sum(b.allocated_qty) as allocated,
         sum(b.quality_hold_qty) as hold
  from public.inventory_balance b group by b.item_id
),
imp as (
  select im.id as item_id, sum(r.quantity) as on_hand
  from public.v_latest_inventory_import li
  join public.inventory_import_rows r on r.import_id = li.id
  join public.item_master im on im.normalized_part_number = r.normalized_part_number
  group by im.id
)
select i.id as item_id,
       i.item_code,
       coalesce(bal.on_hand, imp.on_hand, 0)::numeric(18,4) as on_hand_qty,
       coalesce(bal.allocated, 0)::numeric(18,4) as allocated_qty,
       coalesce(bal.hold, 0)::numeric(18,4) as quality_hold_qty,
       case when bal.item_id is not null then 'inventory_balance'
            when imp.item_id is not null then 'inventory_import' else 'none' end as source
from public.item_master i
left join bal on bal.item_id = i.id
left join imp on imp.item_id = i.id
where i.planning_enabled;

-- OpenPurchaseLine: Fishbowl open PO lines (inbound_supply) + app POs.
create or replace view public.v_mrp_open_purchases
with (security_invoker = true)
as
select i.item_code, s.supplier_code, x.po_number, x.open_qty, x.eta_date, x.source
from (
  select item_id, supplier_id, coalesce(po_number, 'MANUAL') as po_number,
         open_qty, eta_date, 'inbound_supply'::text as source
  from public.inbound_supply
  where status in ('open', 'in_transit') and open_qty > 0
  union all
  select l.item_id, h.supplier_id, h.po_number,
         l.ordered_qty - l.received_qty,
         coalesce(l.eta_date, l.due_date, h.expected_date),
         'purchase_order_line'
  from public.purchase_order_line l
  join public.purchase_order_header h on h.id = l.po_id
  where h.status in ('approved', 'ordered', 'partial') and l.ordered_qty > l.received_qty
) x
join public.item_master i on i.id = x.item_id
left join public.suppliers s on s.id = x.supplier_id;

-- PreviousPlanLine: what each supplier was last told (latest locked/sent plan).
create or replace view public.v_mrp_previous_plan
with (security_invoker = true)
as
with latest as (
  select distinct on (p.supplier_id) p.id, p.supplier_id, p.planning_cycle_id
  from public.supplier_order_plan p
  where p.status in ('locked', 'sent')
  order by p.supplier_id, p.issue_date desc, p.revision desc
)
select s.supplier_code, i.item_code, to_char(l.month, 'YYYY-MM') as month, l.zone,
       coalesce(l.final_qty, l.proposed_qty) as qty,
       to_char(c.cycle_month, 'YYYY-MM') as cycle,
       latest.id as plan_id
from latest
join public.supplier_order_plan_line l on l.plan_id = latest.id
join public.suppliers s on s.id = latest.supplier_id
join public.item_master i on i.id = l.item_id
join public.planning_cycle c on c.id = latest.planning_cycle_id;

-- Multi-level BOM explosion of approved, effective BOMs.
-- qty_per_root = component qty per 1 unit of the root product (scrap, yield,
-- output_qty applied). Max depth 10, cycles ignored.
create or replace view public.v_bom_explosion
with (security_invoker = true)
as
with recursive active_bom as (
  select distinct on (h.product_id) h.id, h.product_id, h.output_qty
  from public.bom_header h
  where h.status = 'approved'
    and h.effective_from <= current_date
    and (h.effective_to is null or h.effective_to >= current_date)
  order by h.product_id, h.effective_from desc, h.updated_at desc
),
lines as (
  select b.product_id, l.component_item_id,
         (l.qty_per / b.output_qty) * (1 + l.scrap_factor) / l.yield_factor as qty_per_unit
  from active_bom b
  join public.bom_line l on l.bom_id = b.id
),
tree as (
  select l.product_id as root_product_id, l.component_item_id, 1 as bom_level,
         l.qty_per_unit::numeric as qty_per_root, array[l.product_id] as path
  from lines l
  union all
  select t.root_product_id, l.component_item_id, t.bom_level + 1,
         t.qty_per_root * l.qty_per_unit, t.path || l.product_id
  from tree t
  join public.product_item_map m on m.item_id = t.component_item_id and m.is_primary
  join lines l on l.product_id = m.product_id
  where t.bom_level < 10 and not l.product_id = any(t.path)
)
select t.root_product_id, rm.item_id as root_item_id, t.component_item_id, t.bom_level,
       sum(t.qty_per_root)::numeric(24,10) as qty_per_root
from tree t
left join public.product_item_map rm on rm.product_id = t.root_product_id and rm.is_primary
group by 1, 2, 3, 4;

-- Item-level demand of a forecast version: independent (the forecast item)
-- + dependent (BOM components of product-level forecasts, gross explosion).
-- is_make = true rows are in-house finished goods; the engine plans purchases
-- of their components, so the loader normally skips them.
create or replace function public.mrp_forecast_demand(p_forecast_version_id uuid)
returns table (item_id uuid, item_code text, month text, qty numeric, demand_type text, is_make boolean)
language sql
stable
set search_path = pg_catalog, public
as $$
  with f as (
    select fl.product_id, coalesce(fl.item_id, m.item_id) as item_id, fl.demand_month, fl.final_qty
    from public.forecast_line fl
    left join public.product_item_map m on m.product_id = fl.product_id and m.is_primary
    where fl.version_id = p_forecast_version_id
  ),
  d as (
    select f.item_id, f.demand_month, f.final_qty as qty, 'independent'::text as demand_type
    from f where f.item_id is not null
    union all
    select e.component_item_id, f.demand_month, f.final_qty * e.qty_per_root, 'dependent'
    from f
    join public.product_item_map m on m.item_id = f.item_id and m.is_primary
    join public.v_bom_explosion e on e.root_product_id = coalesce(f.product_id, m.product_id)
  )
  select i.id, i.item_code, to_char(d.demand_month, 'YYYY-MM'), sum(d.qty)::numeric(18,4),
         d.demand_type, i.is_make
  from d join public.item_master i on i.id = d.item_id
  group by i.id, i.item_code, d.demand_month, d.demand_type, i.is_make
$$;

-- Data quality checks to show before running MRP.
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
where o.eta_date is null;

-- ===========================================================================
-- Run lifecycle
-- ===========================================================================

-- Creates (or reuses) the planning cycle of p_run_date's month and a run in
-- status 'running'. Returns the run id.
create or replace function public.start_mrp_run(
  p_run_date date default current_date,
  p_forecast_version_id uuid default null,
  p_run_name text default null
)
returns uuid
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_s public.planning_settings;
  v_cycle public.planning_cycle;
  v_fv uuid;
  v_id uuid;
  v_month date := date_trunc('month', p_run_date::timestamp)::date;
begin
  perform app_private.assert_planner();
  select * into v_s from public.planning_settings where id;

  insert into public.planning_cycle (cycle_month, run_date, cycle_days, horizon_months, need_day,
    demand_rule, backorders, excess_cover_months, created_by)
  values (v_month, p_run_date, v_s.order_cycle_days, v_s.horizon_months, v_s.need_day,
    v_s.demand_rule, v_s.backorders, v_s.excess_cover_months, (select auth.uid()))
  on conflict (cycle_month) do update set run_date = excluded.run_date
  returning * into v_cycle;

  if v_cycle.status = 'closed' then
    raise exception 'Chu kỳ % đã đóng', to_char(v_month, 'YYYY-MM');
  end if;

  v_fv := coalesce(p_forecast_version_id, v_cycle.forecast_version_id,
    (select id from public.forecast_version where status in ('approved', 'locked')
     order by approved_at desc nulls last, created_at desc limit 1));
  if v_fv is null then
    raise exception 'Chưa có phiên bản forecast được duyệt';
  end if;
  update public.planning_cycle set forecast_version_id = v_fv where id = v_cycle.id;

  insert into public.mrp_run (run_name, forecast_version_id, planning_cycle_id, run_date,
    planning_start, planning_end, status, parameters, inventory_import_id,
    purchase_order_import_id, started_at, created_by)
  values (
    coalesce(p_run_name, 'MRP ' || to_char(p_run_date, 'YYYY-MM-DD')),
    v_fv, v_cycle.id, p_run_date, v_month,
    (v_month + make_interval(months => v_cycle.horizon_months) - interval '1 day')::date,
    'running',
    jsonb_build_object(
      'runDate', p_run_date, 'cycle', to_char(v_month, 'YYYY-MM'),
      'cycleDays', v_cycle.cycle_days, 'horizonMonths', v_cycle.horizon_months,
      'needDay', v_cycle.need_day, 'demandRule', v_cycle.demand_rule,
      'backorders', v_cycle.backorders, 'excessCoverMonths', v_cycle.excess_cover_months),
    (select id from public.v_latest_inventory_import),
    (select id from public.purchase_order_imports where import_status = 'complete'
      order by imported_at desc limit 1),
    now(), (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- Writes one engine MrpResult (JSON, camelCase as in types.ts) for a run, in
-- one transaction: mrp_item_month, mrp_alert, and a new DRAFT
-- supplier_order_plan per supplier (replacing the cycle's previous draft;
-- locked/sent plans are never touched). Marks the run completed.
create or replace function public.save_mrp_result(
  p_run_id uuid,
  p_result jsonb,
  p_engine_version text default null
)
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_run public.mrp_run;
  v_missing text;
  v_sp jsonb;
  v_sup public.suppliers;
  v_rev integer;
  v_plan uuid;
  v_items integer;
  v_alerts integer;
  v_plans integer := 0;
  v_lines integer := 0;
  v_n integer;
begin
  perform app_private.assert_planner();
  select * into v_run from public.mrp_run where id = p_run_id for update;
  if not found then raise exception 'MRP run % không tồn tại', p_run_id; end if;
  if v_run.status not in ('running', 'completed') then
    raise exception 'MRP run đang ở trạng thái %, không ghi kết quả được', v_run.status;
  end if;
  if v_run.planning_cycle_id is null then
    raise exception 'MRP run chưa gắn planning_cycle (hãy tạo bằng start_mrp_run)';
  end if;

  -- Every code in the result must exist.
  select string_agg(distinct c, ', ') into v_missing
  from (
    select x->>'itemCode' as c from jsonb_array_elements(coalesce(p_result->'items', '[]')) x
    union select l->>'itemCode' from jsonb_array_elements(coalesce(p_result->'supplierPlans', '[]')) sp,
      jsonb_array_elements(sp->'lines') l
  ) k
  where c is not null and not exists (select 1 from public.item_master i where i.item_code = k.c);
  if v_missing is not null then raise exception 'Mã hàng không tồn tại: %', left(v_missing, 500); end if;

  select string_agg(distinct c, ', ') into v_missing
  from (
    select x->>'supplierCode' as c from jsonb_array_elements(coalesce(p_result->'items', '[]')) x
    union select sp->>'supplierCode' from jsonb_array_elements(coalesce(p_result->'supplierPlans', '[]')) sp
  ) k
  where c is not null and not exists (select 1 from public.suppliers s where s.supplier_code = k.c);
  if v_missing is not null then raise exception 'Mã NCC không tồn tại: %', left(v_missing, 500); end if;

  -- Re-saving the same run replaces its outputs.
  delete from public.mrp_item_month where mrp_run_id = p_run_id;
  delete from public.mrp_alert where mrp_run_id = p_run_id;

  insert into public.mrp_item_month (
    mrp_run_id, item_id, supplier_id, month, zone, need_date, arrival_date,
    order_by_date, gross_demand, forecast_qty, open_sales_qty, scheduled_receipts,
    projected_before_plan, net_requirement, planned_receipt, projected_end, safety_stock, shortage,
    previous_qty, previous_zone, change_pct)
  select p_run_id, i.id, s.id, ((m->>'month') || '-01')::date, m->>'zone',
         (m->>'needDate')::date, (m->>'arrivalDate')::date, (m->>'orderByDate')::date,
         coalesce((m->>'grossDemand')::numeric, 0), coalesce((m->>'forecastQty')::numeric, 0),
         coalesce((m->>'openSalesQty')::numeric, 0), coalesce((m->>'scheduledReceipts')::numeric, 0),
         coalesce((m->>'projectedBeforePlan')::numeric, 0), coalesce((m->>'netRequirement')::numeric, 0),
         coalesce((m->>'plannedReceipt')::numeric, 0), coalesce((m->>'projectedEnd')::numeric, 0),
         coalesce((m->>'safetyStock')::numeric, 0), coalesce((m->>'shortage')::numeric, 0),
         (m->>'previousQty')::numeric, m->>'previousZone', (m->>'changePct')::numeric
  from jsonb_array_elements(coalesce(p_result->'items', '[]')) it
  cross join lateral jsonb_array_elements(it->'months') m
  join public.item_master i on i.item_code = it->>'itemCode'
  left join public.suppliers s on s.supplier_code = it->>'supplierCode';
  get diagnostics v_items = row_count;

  insert into public.mrp_alert (mrp_run_id, type, severity, item_id, supplier_id, month, qty, message)
  select p_run_id, a->>'type', a->>'severity', i.id, s.id,
         case when a->>'month' is not null then ((a->>'month') || '-01')::date end,
         (a->>'qty')::numeric, a->>'message'
  from jsonb_array_elements(coalesce(p_result->'alerts', '[]')) a
  left join public.item_master i on i.item_code = a->>'itemCode'
  left join public.suppliers s on s.supplier_code = a->>'supplierCode';
  get diagnostics v_alerts = row_count;

  for v_sp in select * from jsonb_array_elements(coalesce(p_result->'supplierPlans', '[]')) loop
    select * into v_sup from public.suppliers where supplier_code = v_sp->>'supplierCode';

    delete from public.supplier_order_plan
    where planning_cycle_id = v_run.planning_cycle_id and supplier_id = v_sup.id and status = 'draft';

    select coalesce(max(revision), 0) + 1 into v_rev from public.supplier_order_plan
    where planning_cycle_id = v_run.planning_cycle_id and supplier_id = v_sup.id;

    insert into public.supplier_order_plan (doc_no, planning_cycle_id, supplier_id, mrp_run_id, revision,
      status, issue_date, currency_code, months, totals, open_purchases, created_by)
    values (
      upper(v_sup.supplier_code) || '-' || replace(coalesce(v_sp->>'cycle', ''), '-', '') || '-R' || v_rev,
      v_run.planning_cycle_id, v_sup.id, p_run_id, v_rev, 'draft',
      coalesce((v_sp->>'issueDate')::date, v_run.run_date, current_date),
      v_sup.currency_code,
      coalesce(v_sp->'months', '[]'), coalesce(v_sp->'totals', '[]'), coalesce(v_sp->'openPurchases', '[]'),
      (select auth.uid()))
    returning id into v_plan;
    v_plans := v_plans + 1;

    insert into public.supplier_order_plan_line (plan_id, item_id, supplier_item_code, description, uom,
      moq_qty, order_multiple, month, zone, proposed_qty, previous_qty, previous_zone, change_pct,
      unit_cost, unit_cbm)
    select v_plan, i.id, l->>'supplierItemCode', l->>'description', l->>'uom',
           coalesce((l->>'moqQty')::numeric, 0), coalesce((l->>'orderMultiple')::numeric, 0),
           ((c->>'month') || '-01')::date, c->>'zone', coalesce((c->>'qty')::numeric, 0),
           (c->>'previousQty')::numeric, c->>'previousZone', (c->>'changePct')::numeric,
           p.unit_cost, p.unit_cbm
    from jsonb_array_elements(v_sp->'lines') l
    cross join lateral jsonb_array_elements(l->'cells') c
    join public.item_master i on i.item_code = l->>'itemCode'
    left join public.supplier_item_policy p on p.supplier_id = v_sup.id and p.item_id = i.id;
    get diagnostics v_n = row_count;
    v_lines := v_lines + v_n;
  end loop;

  update public.mrp_run
  set status = 'completed', completed_at = now(), error_message = null,
      engine_version = coalesce(p_engine_version, engine_version),
      summary = jsonb_build_object('itemMonths', v_items, 'alerts', v_alerts,
                                   'supplierPlans', v_plans, 'planLines', v_lines,
                                   'nextCycleDate', p_result->>'nextCycleDate')
  where id = p_run_id;

  return jsonb_build_object('run_id', p_run_id, 'item_months', v_items, 'alerts', v_alerts,
                            'supplier_plans', v_plans, 'plan_lines', v_lines);
end;
$$;

create or replace function public.fail_mrp_run(p_run_id uuid, p_error text)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  perform app_private.assert_planner();
  update public.mrp_run set status = 'failed', error_message = left(p_error, 4000), completed_at = now()
  where id = p_run_id;
end;
$$;

-- ===========================================================================
-- Supplier plan workflow (role checks are in the guard trigger)
-- ===========================================================================
create or replace function public.lock_supplier_order_plan(p_plan_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  update public.supplier_order_plan set status = 'locked' where id = p_plan_id and status = 'draft';
  if not found then raise exception 'Chỉ khoá được kế hoạch đang ở trạng thái draft'; end if;
end;
$$;

create or replace function public.unlock_supplier_order_plan(p_plan_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  update public.supplier_order_plan set status = 'draft' where id = p_plan_id and status = 'locked';
  if not found then raise exception 'Chỉ mở khoá được kế hoạch đang ở trạng thái locked'; end if;
end;
$$;

-- Locks (if still draft) and marks sent; the supplier's previous sent plan
-- becomes 'superseded'.
create or replace function public.mark_supplier_order_plan_sent(p_plan_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_plan public.supplier_order_plan;
begin
  select * into v_plan from public.supplier_order_plan where id = p_plan_id for update;
  if not found then raise exception 'Kế hoạch % không tồn tại', p_plan_id; end if;
  if v_plan.status = 'draft' then
    update public.supplier_order_plan set status = 'locked' where id = p_plan_id;
  elsif v_plan.status <> 'locked' then
    raise exception 'Kế hoạch đang ở trạng thái %, không gửi được', v_plan.status;
  end if;
  update public.supplier_order_plan set status = 'superseded'
  where supplier_id = v_plan.supplier_id and status = 'sent' and id <> p_plan_id;
  update public.supplier_order_plan set status = 'sent' where id = p_plan_id;
end;
$$;

-- ===========================================================================
-- UI read models
-- ===========================================================================
create or replace view public.v_supplier_order_plan_export
with (security_invoker = true)
as
select
  p.id as plan_id, p.doc_no, p.revision, p.status as plan_status, p.issue_date,
  to_char(c.cycle_month, 'YYYY-MM') as cycle,
  p.sent_at,
  s.supplier_code, s.supplier_name, p.currency_code,
  s.lead_time_days as supplier_lead_time_days,
  i.item_code, coalesce(l.description, i.item_name) as description,
  l.supplier_item_code, l.uom, l.moq_qty, l.order_multiple,
  to_char(l.month, 'YYYY-MM') as month, l.zone,
  case l.zone when 'locked' then 'Đã khoá – chỉ PO đang về'
              when 'firm' then 'PO'
              else 'Forecast' end as zone_label_vi,
  case l.zone when 'locked' then 'Locked (open POs only)'
              when 'firm' then 'PO'
              else 'Forecast' end as zone_label_en,
  l.proposed_qty, l.final_qty, l.previous_qty, l.change_pct, l.override_reason,
  l.unit_cost, l.amount, l.unit_cbm,
  round(coalesce(l.final_qty, 0) * coalesce(l.unit_cbm, 0), 3) as cbm
from public.supplier_order_plan p
join public.planning_cycle c on c.id = p.planning_cycle_id
join public.suppliers s on s.id = p.supplier_id
join public.supplier_order_plan_line l on l.plan_id = p.id
join public.item_master i on i.id = l.item_id;

-- ===========================================================================
-- Grants
-- ===========================================================================
do $$
declare v text;
begin
  foreach v in array array['v_mrp_supplier_defaults', 'v_mrp_supplier_item_policy', 'v_latest_inventory_import',
    'v_mrp_inventory_position', 'v_mrp_open_purchases', 'v_mrp_previous_plan', 'v_bom_explosion',
    'v_mrp_data_issues', 'v_supplier_order_plan_export'] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('grant select on public.%I to authenticated, service_role', v);
  end loop;
end
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.mrp_forecast_demand(uuid)',
    'public.start_mrp_run(date, uuid, text)',
    'public.save_mrp_result(uuid, jsonb, text)',
    'public.fail_mrp_run(uuid, text)',
    'public.lock_supplier_order_plan(uuid)',
    'public.unlock_supplier_order_plan(uuid)',
    'public.mark_supplier_order_plan_sent(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end
$$;
