-- SUPPLY PLANNING v2 — 6: save an auto forecast (Edge Function forecast-run) as a DRAFT
-- forecast_version. A planner approves it in the UI; start_mrp_run uses approved versions only.
-- Payload = ForecastVersionPayload (mrp-engine/src/forecastRun.ts) + source + engine_version.
-- Returns the new version id. Item codes not in item_master are skipped and listed in
-- forecast_version.algorithm_parameters.skipped_item_codes.

create or replace function public.save_forecast_version(p_payload jsonb)
returns uuid
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
  v_name text := coalesce(nullif(btrim(p_payload->>'version_name'), ''), 'Forecast tự động');
  v_start date := app_private.try_month(p_payload->>'start_month');
  v_end date := app_private.try_month(p_payload->>'end_month');
  v_src uuid;
  v_skipped text[];
begin
  perform app_private.assert_planner();
  if v_start is null or v_end is null or v_end < v_start then
    raise exception 'start_month / end_month không hợp lệ (YYYY-MM)';
  end if;
  if jsonb_typeof(p_payload->'lines') is distinct from 'array' or jsonb_array_length(p_payload->'lines') = 0 then
    raise exception 'Payload không có dòng forecast nào';
  end if;

  select id into v_src from public.dashboard_imports
  where id::text = p_payload->'source'->>'sales_import_id';

  select array_agg(distinct c order by c) into v_skipped
  from (select btrim(x->>'item_code') c from jsonb_array_elements(p_payload->'lines') x) s
  where c is not null and c <> '' and app_private.find_item(c) is null;

  if exists (select 1 from public.forecast_version where version_name = v_name) then
    v_name := v_name || ' (' || to_char(clock_timestamp(), 'YYYY-MM-DD HH24:MI:SS') || ')';
  end if;

  insert into public.forecast_version (version_name, scenario, status, planning_grain, start_month, end_month,
    algorithm_key, algorithm_parameters, source_import_id, created_by)
  values (
    v_name, 'base', 'draft', 'item', v_start, v_end,
    coalesce(p_payload->>'algorithm_key', 'auto_sales_history'),
    coalesce(p_payload->'algorithm_parameters', '{}'::jsonb) || jsonb_build_object(
      'origin', 'auto',
      'cutoff_month', p_payload->>'cutoff_month',
      'data_through_date', p_payload->>'data_through_date',
      'source', coalesce(p_payload->'source', 'null'::jsonb),
      'engine_version', p_payload->>'engine_version',
      'warnings', coalesce(p_payload->'warnings', '[]'::jsonb),
      'skipped_item_codes', to_jsonb(coalesce(v_skipped, '{}'::text[]))),
    v_src, (select auth.uid()))
  returning id into v_id;

  -- final_qty is generated (override_qty or statistical_qty)
  insert into public.forecast_line (version_id, item_id, demand_month, statistical_qty)
  select v_id, it, mo, sum(q)
  from (
    select app_private.find_item(x->>'item_code') it,
           app_private.try_month(x->>'month') mo,
           coalesce(nullif(app_private.try_numeric(x->>'statistical_qty'), 'NaN'), 0) q
    from jsonb_array_elements(p_payload->'lines') x
  ) l
  where it is not null and mo is not null and q >= 0
  group by it, mo;

  insert into public.forecast_item_accuracy (version_id, item_id, wmape, error_std_dev, bias, months_tested)
  select distinct on (it) v_id, it, w, sd, b, n
  from (
    select app_private.find_item(x->>'item_code') it,
           nullif(app_private.try_numeric(x->>'wmape'), 'NaN') w,
           coalesce(nullif(app_private.try_numeric(x->>'error_std_dev'), 'NaN'), 0) sd,
           coalesce(nullif(app_private.try_numeric(x->>'bias'), 'NaN'), 0) b,
           coalesce(nullif(app_private.try_numeric(x->>'months_tested'), 'NaN'), 0)::integer n
    from jsonb_array_elements(coalesce(p_payload->'accuracy', '[]'::jsonb)) x
  ) a
  where it is not null
  order by it, n desc
  on conflict (version_id, item_id) do nothing;

  return v_id;
end;
$$;

revoke all on function public.save_forecast_version(jsonb) from public, anon;
grant execute on function public.save_forecast_version(jsonb) to authenticated, service_role;
