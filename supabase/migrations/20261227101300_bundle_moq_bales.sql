-- Havas bundle plan (Louis 2026-12-27 10:54 / 10:56 UTC): MOQ per mattress and container
-- estimate by bales. Per-mattress values in bundle_item_policy; supplier defaults on suppliers.

create table if not exists public.bundle_item_policy (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  item_id uuid not null references public.item_master(id) on delete cascade,
  moq_qty numeric(18,4) check (moq_qty is null or moq_qty >= 0),
  pcs_per_bale numeric(18,4) check (pcs_per_bale is null or pcs_per_bale > 0),
  updated_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (supplier_id, item_id)
);
create index if not exists bundle_item_policy_item_idx on public.bundle_item_policy (item_id);
create index if not exists bundle_item_policy_updated_by_idx on public.bundle_item_policy (updated_by);

alter table public.bundle_item_policy enable row level security;
drop policy if exists active_users_read on public.bundle_item_policy;
create policy active_users_read on public.bundle_item_policy for select to authenticated
  using ((select app_private.is_active_user()));
drop policy if exists supply_roles_insert on public.bundle_item_policy;
create policy supply_roles_insert on public.bundle_item_policy for insert to authenticated
  with check ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])));
drop policy if exists supply_roles_update on public.bundle_item_policy;
create policy supply_roles_update on public.bundle_item_policy for update to authenticated
  using ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])))
  with check ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])));
drop policy if exists supply_roles_delete on public.bundle_item_policy;
create policy supply_roles_delete on public.bundle_item_policy for delete to authenticated
  using ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])));
revoke all on public.bundle_item_policy from anon;
grant select, insert, update, delete on public.bundle_item_policy to authenticated;
grant all on public.bundle_item_policy to service_role;

drop trigger if exists bundle_item_policy_touch_updated_at on public.bundle_item_policy;
create trigger bundle_item_policy_touch_updated_at before update on public.bundle_item_policy
  for each row execute function app_private.touch_updated_at();

alter table public.suppliers add column if not exists bundle_default_moq numeric(18,4)
  check (bundle_default_moq is null or bundle_default_moq >= 0);
alter table public.suppliers add column if not exists container_length_mm numeric(12,2) not null default 12000
  check (container_length_mm > 0);
alter table public.suppliers add column if not exists bale_layers integer not null default 2 check (bale_layers > 0);
alter table public.suppliers add column if not exists container_fill_pct numeric(5,2) not null default 90
  check (container_fill_pct > 0 and container_fill_pct <= 100);
update public.suppliers set bundle_default_moq = 50 where supplier_code = 'HAVAS' and bundle_default_moq is null;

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
       s.order_mode,
       s.bundle_default_moq,
       s.container_length_mm,
       s.bale_layers,
       s.container_fill_pct
from public.suppliers s
cross join public.planning_settings ps
where s.is_active and ps.id;

create or replace view public.v_mrp_bundle_policy
with (security_invoker = true)
as
select s.supplier_code, i.item_code as root_item_code, bp.moq_qty, bp.pcs_per_bale
from public.bundle_item_policy bp
join public.suppliers s on s.id = bp.supplier_id
join public.item_master i on i.id = bp.item_id;
revoke all on public.v_mrp_bundle_policy from anon;
grant select on public.v_mrp_bundle_policy to authenticated, service_role;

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
      not in ('TWIN', 'TWIN XL', 'TXL', 'FULL', 'FULL XL', 'FXL', 'QUEEN', 'KING');

-- U99: keep the engine's packing info on bundle plan lines
-- ({pcsPerBale, baleWidthMm, balesPerContainer, moqDefaulted}); null for normal lines.
alter table public.supplier_order_plan_line add column if not exists packing jsonb;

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
    -- Bundle line (item = mattress, no own policy): price/CBM per set = sum(qtyPer x part policy).
    left join lateral (
      select sum((x->>'qtyPer')::numeric * cp.unit_cost) as unit_cost,
             sum((x->>'qtyPer')::numeric * cp.unit_cbm) as unit_cbm
      from jsonb_array_elements(case when jsonb_typeof(l->'components') = 'array' then l->'components' else '[]'::jsonb end) x
      join public.item_master ci on ci.item_code = x->>'itemCode'
      join public.supplier_item_policy cp on cp.supplier_id = v_sup.id and cp.item_id = ci.id
    ) bc on true;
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
