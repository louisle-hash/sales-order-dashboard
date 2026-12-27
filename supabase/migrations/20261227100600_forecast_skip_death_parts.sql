-- Louis rule 2026-12-27: a Khai tử (death) part is never forecast.
-- 1. app_private.item_is_death(item): the item is Khai tử in the LATEST complete Part import
--    (live lookup, no sync needed).
-- 2. mrp_forecast_demand drops forecast lines of death items (and so their BOM demand),
--    also for versions approved before the part was declared Khai tử and uploaded/manual lines.
-- 3. save_forecast_version skips death codes and lists them in skipped_item_codes.

create or replace function app_private.item_is_death(p_item_id uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.item_master i
    join public.part_master_rows r
      on r.normalized_part_number = i.normalized_part_number
     and r.import_id = (select id from public.part_master_imports
                        where import_status = 'complete' order by imported_at desc limit 1)
    where i.id = p_item_id
      and (r.lifecycle_status = 'death' or r.payload->>'Trạng thái sản phẩm' = 'Khai tử'))
$$;
revoke all on function app_private.item_is_death(uuid) from public, anon;
grant execute on function app_private.item_is_death(uuid) to authenticated, service_role;

create or replace function public.mrp_forecast_demand(p_forecast_version_id uuid)
returns table (item_id uuid, item_code text, month text, qty numeric, demand_type text, is_make boolean)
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
  )
  select i.id, i.item_code, to_char(d.demand_month, 'YYYY-MM'), sum(d.qty)::numeric(18,4),
         d.demand_type, i.is_make
  from d join public.item_master i on i.id = d.item_id
  group by i.id, i.item_code, d.demand_month, d.demand_type, i.is_make
$$;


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
  where c is not null and c <> ''
    and (app_private.find_item(c) is null or app_private.item_is_death(app_private.find_item(c)));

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
  where it is not null and mo is not null and q >= 0 and not app_private.item_is_death(it)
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
