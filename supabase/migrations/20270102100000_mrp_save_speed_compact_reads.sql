-- QA U294 (Louis 2027-01-02 "load data as fast as possible, check every gap, fix"): save_mrp_result took
-- 18-27 s of its 60 s limit. Measured: the per-cell bundle cost lateral (hash over every policy of the
-- supplier for each of 14k line cells) alone took ~2.7 s of a 3.1 s replay; rewritten as an index lookup per
-- component (0.4 s). The large p_result jsonb is also read once into locals instead of per statement.
-- QA U292: compact reads of the ACTIVE parts of a run, no embeds:
--   v_mrp_item_month_active  (parts with any demand, receipt, planned order, safety stock or shortage)
--   v_supplier_plan_line_active (parts with any proposed/final qty, or a set line with components/packing)
create or replace function public.save_mrp_result(p_run_id uuid, p_result jsonb, p_engine_version text default null)
 returns jsonb
 language plpgsql
 set search_path to 'pg_catalog', 'public'
 set statement_timeout to '60s'
as $function$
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
  j_items jsonb := coalesce(p_result->'items', '[]');
  j_alerts jsonb := coalesce(p_result->'alerts', '[]');
  j_plans jsonb := coalesce(p_result->'supplierPlans', '[]');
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

  select string_agg(distinct c, ', ') into v_missing
  from (
    select x->>'itemCode' as c from jsonb_array_elements(j_items) x
    union select l->>'itemCode' from jsonb_array_elements(j_plans) sp, jsonb_array_elements(sp->'lines') l
  ) k
  where c is not null and not exists (select 1 from public.item_master i where i.item_code = k.c);
  if v_missing is not null then raise exception 'Mã hàng không tồn tại: %', left(v_missing, 500); end if;

  select string_agg(distinct c, ', ') into v_missing
  from (
    select x->>'supplierCode' as c from jsonb_array_elements(j_items) x
    union select sp->>'supplierCode' from jsonb_array_elements(j_plans) sp
  ) k
  where c is not null and not exists (select 1 from public.suppliers s where s.supplier_code = k.c);
  if v_missing is not null then raise exception 'Mã NCC không tồn tại: %', left(v_missing, 500); end if;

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
  from jsonb_array_elements(j_items) it
  cross join lateral jsonb_array_elements(it->'months') m
  join public.item_master i on i.item_code = it->>'itemCode'
  left join public.suppliers s on s.supplier_code = it->>'supplierCode';
  get diagnostics v_items = row_count;

  insert into public.mrp_alert (mrp_run_id, type, severity, item_id, supplier_id, month, qty, message)
  select p_run_id, a->>'type', a->>'severity', i.id, s.id,
         case when a->>'month' is not null then ((a->>'month') || '-01')::date end,
         (a->>'qty')::numeric, a->>'message'
  from jsonb_array_elements(j_alerts) a
  left join public.item_master i on i.item_code = a->>'itemCode'
  left join public.suppliers s on s.supplier_code = a->>'supplierCode';
  get diagnostics v_alerts = row_count;

  for v_sp in select * from jsonb_array_elements(j_plans) loop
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
      unit_cost, unit_cbm, components, packing)
    select v_plan, i.id, l->>'supplierItemCode', l->>'description', l->>'uom',
           coalesce((l->>'moqQty')::numeric, 0), coalesce((l->>'orderMultiple')::numeric, 0),
           ((c->>'month') || '-01')::date, c->>'zone', coalesce((c->>'qty')::numeric, 0),
           (c->>'previousQty')::numeric, c->>'previousZone', (c->>'changePct')::numeric,
           coalesce(nullif(l->>'unitCost', '')::numeric, p.unit_cost, bc.unit_cost),
           coalesce(nullif(l->>'unitCbm', '')::numeric, p.unit_cbm, bc.unit_cbm),
           case when jsonb_typeof(l->'components') = 'array' then l->'components' end,
           case when jsonb_typeof(l->'packing') = 'object' then l->'packing' end
    from jsonb_array_elements(v_sp->'lines') l
    cross join lateral jsonb_array_elements(l->'cells') c
    join public.item_master i on i.item_code = l->>'itemCode'
    left join public.supplier_item_policy p on p.supplier_id = v_sup.id and p.item_id = i.id
    left join lateral (
      select sum((x->>'qtyPer')::numeric * k.unit_cost) as unit_cost,
             sum((x->>'qtyPer')::numeric * k.unit_cbm) as unit_cbm
      from jsonb_array_elements(l->'components') x
      cross join lateral (
        select cp.unit_cost, cp.unit_cbm
        from public.item_master ci
        join public.supplier_item_policy cp on cp.item_id = ci.id and cp.supplier_id = v_sup.id
        where ci.item_code = x->>'itemCode'
        limit 1) k
    ) bc on jsonb_typeof(l->'components') = 'array';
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
$function$;

create index if not exists supplier_order_plan_cycle_supplier_idx
  on public.supplier_order_plan (planning_cycle_id, supplier_id);

create or replace view public.v_mrp_item_month_active
with (security_invoker = true)
as
select m.id, m.mrp_run_id, m.item_id, i.item_code, m.supplier_id, s.supplier_code, m.month, m.zone,
       m.need_date, m.arrival_date, m.order_by_date, m.gross_demand, m.forecast_qty, m.open_sales_qty,
       m.scheduled_receipts, m.projected_before_plan, m.net_requirement, m.planned_receipt, m.projected_end,
       m.safety_stock, m.shortage, m.previous_qty, m.previous_zone, m.change_pct
from public.mrp_item_month m
join public.item_master i on i.id = m.item_id
left join public.suppliers s on s.id = m.supplier_id
where exists (
  select 1 from public.mrp_item_month a
  where a.mrp_run_id = m.mrp_run_id and a.item_id = m.item_id
    and (a.gross_demand <> 0 or a.scheduled_receipts <> 0 or a.planned_receipt <> 0
         or a.net_requirement <> 0 or a.safety_stock <> 0 or a.shortage <> 0));
revoke all on public.v_mrp_item_month_active from anon;
grant select on public.v_mrp_item_month_active to authenticated, service_role;

create or replace view public.v_supplier_plan_line_active
with (security_invoker = true)
as
select l.id, l.plan_id, l.item_id, i.item_code, l.supplier_item_code, l.description, l.uom, l.moq_qty,
       l.order_multiple, l.month, l.zone, l.proposed_qty, l.final_qty, l.previous_qty, l.previous_zone,
       l.change_pct, l.override_reason, l.unit_cost, l.unit_cbm, l.amount, l.updated_by, l.updated_at,
       l.components, l.packing
from public.supplier_order_plan_line l
join public.item_master i on i.id = l.item_id
where exists (
  select 1 from public.supplier_order_plan_line a
  where a.plan_id = l.plan_id and a.item_id = l.item_id
    and (a.proposed_qty <> 0 or coalesce(a.final_qty, 0) <> 0 or a.components is not null or a.packing is not null));
revoke all on public.v_supplier_plan_line_active from anon;
grant select on public.v_supplier_plan_line_active to authenticated, service_role;
