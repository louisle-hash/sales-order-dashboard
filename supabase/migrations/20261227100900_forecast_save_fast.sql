-- Fix "save_forecast_version: canceling statement due to statement timeout" (Louis 2026-12-27).
-- Item codes are resolved ONCE per distinct code (not per line) and Khai tử items are read in
-- one set-based query, instead of calling find_item / item_is_death for every line.

create index if not exists part_master_rows_import_norm_idx
  on public.part_master_rows (import_id, normalized_part_number);

-- Item ids that are Khai tử in the latest complete Part import (set-based).
create or replace function app_private.death_item_ids()
returns table (item_id uuid)
language sql
stable
set search_path = pg_catalog, public
as $$
  select distinct i.id
  from public.part_master_rows r
  join public.item_master i on i.normalized_part_number = r.normalized_part_number
  where r.import_id = (select id from public.part_master_imports
                       where import_status = 'complete' order by imported_at desc limit 1)
    and (r.lifecycle_status = 'death' or r.payload->>'Trạng thái sản phẩm' = 'Khai tử')
$$;
revoke all on function app_private.death_item_ids() from public, anon;
grant execute on function app_private.death_item_ids() to authenticated, service_role;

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
  v_map jsonb;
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

  -- code -> item id, once per distinct code; unknown and Khai tử codes are skipped.
  with codes as (
    select distinct btrim(x->>'item_code') c
    from jsonb_array_elements(p_payload->'lines') x
    union
    select distinct btrim(x->>'item_code')
    from jsonb_array_elements(coalesce(p_payload->'accuracy', '[]'::jsonb)) x
  ),
  res as (
    select c, app_private.find_item(c) it from codes where c is not null and c <> ''
  ),
  dead as (select item_id from app_private.death_item_ids())
  select jsonb_object_agg(c, it) filter (where it is not null and it not in (select item_id from dead)),
         array_agg(c order by c) filter (where it is null or it in (select item_id from dead))
    into v_map, v_skipped
  from res;
  v_map := coalesce(v_map, '{}'::jsonb);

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
    select (v_map->>btrim(x->>'item_code'))::uuid it,
           app_private.try_month(x->>'month') mo,
           coalesce(nullif(app_private.try_numeric(x->>'statistical_qty'), 'NaN'), 0) q
    from jsonb_array_elements(p_payload->'lines') x
  ) l
  where it is not null and mo is not null and q >= 0
  group by it, mo;

  insert into public.forecast_item_accuracy (version_id, item_id, wmape, error_std_dev, bias, months_tested)
  select distinct on (it) v_id, it, w, sd, b, n
  from (
    select (v_map->>btrim(x->>'item_code'))::uuid it,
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

-- mrp_forecast_demand: same output, death filter set-based.
create or replace function public.mrp_forecast_demand(p_forecast_version_id uuid)
returns table (item_id uuid, item_code text, month text, qty numeric, demand_type text, is_make boolean,
               bom_status text, bom_versions integer)
language sql
stable
set search_path = pg_catalog, public
as $$
  with dead as (select item_id from app_private.death_item_ids()),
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
  ),
  g as (
    select i.id, i.item_code, d.demand_month, sum(d.qty)::numeric(18,4) qty, d.demand_type, i.is_make
    from d join public.item_master i on i.id = d.item_id
    group by i.id, i.item_code, d.demand_month, d.demand_type, i.is_make
  ),
  -- BOM status set-based (same rules as app_private.item_bom_status).
  ids as (select distinct g.id, g.is_make from g),
  lb as (select id from public.bom_imports where import_status = 'complete' order by imported_at desc limit 1),
  lp as (select id from public.part_master_imports where import_status = 'complete' order by imported_at desc limit 1),
  outs as (
    select public.normalize_part_number(b.part_number) n, count(distinct (b.bom_number, b.revision))::integer nv
    from public.bom_import_rows b
    where b.import_id = (select id from lb) and b.item_type = 'Finished Good'
    group by 1
  ),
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
  st as (
    select x.id,
           case when hb.item_id is not null then 'ok'
                when coalesce(o.nv, 0) > 1 then 'needs_selection'
                when coalesce(x.is_make, false) then 'missing'
                when exists (select 1 from fc where fc.n = i.normalized_part_number)
                 and not exists (select 1 from public.supplier_item_policy p where p.item_id = x.id) then 'missing'
                else null end as bom_status,
           coalesce(o.nv, 0) as bom_versions
    from ids x
    join public.item_master i on i.id = x.id
    left join has_bom hb on hb.item_id = x.id
    left join outs o on o.n = i.normalized_part_number
  )
  select g.id, g.item_code, to_char(g.demand_month, 'YYYY-MM'), g.qty, g.demand_type, g.is_make,
         st.bom_status, st.bom_versions
  from g join st on st.id = g.id
$$;
revoke all on function public.mrp_forecast_demand(uuid) from public, anon;
grant execute on function public.mrp_forecast_demand(uuid) to authenticated, service_role;
