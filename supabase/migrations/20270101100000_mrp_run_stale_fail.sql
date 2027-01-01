-- QA U241: a run cut off mid-way (page closed, Edge Function shut down) stayed 'running' forever and
-- locked the Run MRP button. Runs take <= ~40 s (Edge Functions stop long before 3 min), so
-- start_mrp_run now marks any run still 'running' after 3 minutes as failed before starting a new one.
create or replace function public.start_mrp_run(p_run_date date default current_date,
  p_forecast_version_id uuid default null, p_run_name text default null)
 returns uuid
 language plpgsql
 set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_s public.planning_settings;
  v_cycle public.planning_cycle;
  v_fv uuid;
  v_id uuid;
  v_month date := date_trunc('month', p_run_date::timestamp)::date;
begin
  perform app_private.assert_planner();
  update public.mrp_run
  set status = 'failed', completed_at = now(),
      error_message = coalesce(error_message, 'Bị ngắt giữa chừng (quá 3 phút không có kết quả)')
  where status = 'running' and started_at <= now() - interval '3 minutes';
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
