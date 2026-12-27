-- Havas bundle ordering (Louis 2026-12-27 10:42 UTC): a supplier in order_mode 'bundle' is
-- ordered as one line per mattress (qty in mattresses) instead of one line per part.
alter table public.suppliers add column if not exists order_mode text not null default 'component';
alter table public.suppliers drop constraint if exists suppliers_order_mode_check;
alter table public.suppliers add constraint suppliers_order_mode_check check (order_mode in ('component', 'bundle'));
update public.suppliers set order_mode = 'bundle' where supplier_code = 'HAVAS' and order_mode <> 'bundle';

create or replace view public.v_mrp_supplier_defaults
with (security_invoker = true)
as
select s.id as supplier_id,
       s.supplier_code,
       s.supplier_name,
       s.lead_time_days,
       coalesce(s.buffer_days, ps.default_buffer_days) as buffer_days,
       s.container_cbm,
       s.currency_code,
       s.order_mode
from public.suppliers s
cross join public.planning_settings ps
where s.is_active and ps.id;

-- Finished product x part of a bundle supplier, from the approved BOM explosion
-- (same as mrp_forecast_demand). Part must have that supplier as preferred, active policy.
create or replace view public.v_mrp_bundle_components
with (security_invoker = true)
as
select s.supplier_code,
       ri.item_code as root_item_code,
       ri.item_name as root_description,
       ci.item_code as component_item_code,
       sum(e.qty_per_root)::numeric(24,10) as qty_per_root
from public.v_bom_explosion e
join public.item_master ri on ri.id = e.root_item_id
join public.item_master ci on ci.id = e.component_item_id
join public.supplier_item_policy p
  on p.item_id = e.component_item_id and p.is_preferred
 and p.active_from <= current_date and (p.active_to is null or p.active_to >= current_date)
join public.suppliers s on s.id = p.supplier_id and s.is_active and s.order_mode = 'bundle'
group by s.supplier_code, ri.item_code, ri.item_name, ci.item_code;
revoke all on public.v_mrp_bundle_components from anon;
grant select on public.v_mrp_bundle_components to authenticated, service_role;

alter table public.supplier_order_plan_line add column if not exists components jsonb;
comment on column public.supplier_order_plan_line.components is
  'Bundle line (supplier order_mode bundle): [{itemCode, qtyPer}] parts per 1 unit; null for normal lines.';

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
      unit_cost, unit_cbm, components)
    select v_plan, i.id, l->>'supplierItemCode', l->>'description', l->>'uom',
           coalesce((l->>'moqQty')::numeric, 0), coalesce((l->>'orderMultiple')::numeric, 0),
           ((c->>'month') || '-01')::date, c->>'zone', coalesce((c->>'qty')::numeric, 0),
           (c->>'previousQty')::numeric, c->>'previousZone', (c->>'changePct')::numeric,
           p.unit_cost, p.unit_cbm,
           case when jsonb_typeof(l->'components') = 'array' then l->'components' end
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
