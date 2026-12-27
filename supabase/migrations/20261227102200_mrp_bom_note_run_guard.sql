-- QA U130 (Agent 3 engine 0.8.1): mrp_forecast_demand.bom_note = 'btp_incomplete' on the FG row when its
-- route is havas_btp and the BTP BOM in use lacks a Cover or a Foam Box (still planned).
-- U132 needs no change: 'missing_route_bom' is already set whatever is_make is.
drop function if exists public.mrp_forecast_demand(uuid);
create function public.mrp_forecast_demand(p_forecast_version_id uuid)
returns table (item_id uuid, item_code text, month text, qty numeric, demand_type text, is_make boolean,
               bom_status text, bom_versions integer, production_route text, bom_note text)
language sql
stable
set search_path = pg_catalog, public
as $$
  with dead as (select item_id from app_private.death_item_ids()),
  routes as (select pr.normalized_part_number n, pr.route from public.v_part_production_route pr where pr.route is not null),
  rb as (select output_n n, count(*) filter (where route_ok)::integer nv_route from public.v_bom_route group by 1),
  miss as (
    select i.id from public.item_master i join routes r on r.n = i.normalized_part_number
    left join rb on rb.n = r.n where coalesce(rb.nv_route, 0) = 0
  ),
  f0 as (
    select fl.product_id, coalesce(fl.item_id, m.item_id) as item_id, fl.demand_month, fl.final_qty
    from public.forecast_line fl
    left join public.product_item_map m on m.product_id = fl.product_id and m.is_primary
    where fl.version_id = p_forecast_version_id
  ),
  f as (select * from f0 where f0.item_id is null or f0.item_id not in (select item_id from dead)),
  d as (
    select f.item_id, f.demand_month, f.final_qty as qty, 'independent'::text as demand_type
    from f where f.item_id is not null
    union all
    select e.component_item_id, f.demand_month, f.final_qty * e.qty_per_root, 'dependent'
    from f
    join public.product_item_map m on m.item_id = f.item_id and m.is_primary
    join public.v_bom_explosion e on e.root_product_id = coalesce(f.product_id, m.product_id)
    where f.item_id not in (select id from miss)
  ),
  g as (
    select i.id, i.item_code, d.demand_month, sum(d.qty)::numeric(18,4) qty, d.demand_type, i.is_make
    from d join public.item_master i on i.id = d.item_id
    group by i.id, i.item_code, d.demand_month, d.demand_type, i.is_make
  ),
  ids as (select distinct g.id, g.is_make from g),
  lp as (select id from public.part_master_imports where import_status = 'complete' order by imported_at desc limit 1),
  outs as (select output_n n, count(*)::integer nv, count(*) filter (where route_ok)::integer nv_route
           from public.v_bom_route group by 1),
  fc as (
    select r.normalized_part_number n from public.part_master_rows r
    where r.import_id = (select id from lp) and r.forecast_enabled and r.is_active
      and coalesce(r.lifecycle_status, '') <> 'death'
      and coalesce(r.payload->>'Trạng thái sản phẩm', '') <> 'Khai tử'
  ),
  has_bom as (
    select distinct m.item_id from public.product_item_map m
    join public.bom_header h on h.product_id = m.product_id and h.status = 'approved'
    where m.is_primary
  ),
  incomplete as (
    select distinct i.id
    from app_private.bom_btp_parts() b
    join public.bom_header h on h.bom_code = b.bom_number and h.revision = b.revision and h.status = 'approved'
    join public.item_master i on i.normalized_part_number = b.output_n
    join routes r on r.n = b.output_n and r.route = 'havas_btp'
    where not (b.has_cover and b.has_foam_box)
  ),
  st as (
    select x.id,
           case when x.id in (select id from miss) then 'missing_route_bom'
                when hb.item_id is not null then 'ok'
                when coalesce(o.nv_route, 0) > 1 then 'needs_selection'
                when coalesce(x.is_make, false) then 'missing'
                when exists (select 1 from fc where fc.n = i.normalized_part_number)
                 and not exists (select 1 from public.supplier_item_policy p where p.item_id = x.id) then 'missing'
                else null end as bom_status,
           coalesce(o.nv, 0) as bom_versions,
           r.route as production_route,
           case when x.id in (select id from incomplete) then 'btp_incomplete' end as bom_note
    from ids x
    join public.item_master i on i.id = x.id
    left join has_bom hb on hb.item_id = x.id
    left join outs o on o.n = i.normalized_part_number
    left join routes r on r.n = i.normalized_part_number
  )
  select g.id, g.item_code, to_char(g.demand_month, 'YYYY-MM'), g.qty, g.demand_type, g.is_make,
         st.bom_status, st.bom_versions, st.production_route,
         case when g.demand_type = 'independent' then st.bom_note end
  from g join st on st.id = g.id
$$;
revoke all on function public.mrp_forecast_demand(uuid) from public, anon;
grant execute on function public.mrp_forecast_demand(uuid) to authenticated, service_role;


-- Two MRP runs saving at once block each other (save_mrp_result timeout seen 15:39 UTC, second run started
-- 13 s after the first): refuse a new run while another started under 3 minutes ago is still running.
create or replace function public.start_mrp_run(p_run_date date default current_date, p_forecast_version_id uuid default null, p_run_name text default null)
returns uuid
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_s public.planning_settings;
  v_cycle public.planning_cycle;
  v_fv uuid;
  v_id uuid;
  v_month date := date_trunc('month', p_run_date::timestamp)::date;
begin
  perform app_private.assert_planner();
  if exists (select 1 from public.mrp_run where status = 'running' and started_at > now() - interval '3 minutes') then
    raise exception 'Đang có một lần chạy MRP khác, vui lòng đợi khoảng 1 phút rồi bấm lại';
  end if;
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
$function$;
