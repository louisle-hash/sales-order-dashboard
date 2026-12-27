-- U64 follow-up: a part whose model still carries a size (CKING, Cal King, Split Queen/King,
-- trailing -SPLIT) takes the most common model of its sibling sizes in the SAME import
-- (same part_model_key, siblings whose model has no size token). Covers families that are
-- entirely new and old rows curated with a size. Only part groups that have at least one
-- Forecast-enabled part (finished goods) are touched, so materials (foam sheets, covers)
-- keep their own codes. "SPLIT HEAD" is a model, not a size. forecast_enabled is untouched.

create or replace function app_private.part_models_within_file(p_import_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare v_n integer;
begin
  with n as (
    select id, part_group, product_model_name m, app_private.part_model_key(part_number) k
    from public.part_master_rows where import_id = p_import_id
  ),
  fg_groups as (
    select distinct part_group from public.part_master_rows
    where import_id = p_import_id and forecast_enabled and part_group is not null
  ),
  grp as (
    select k, m, count(*) c from n
    where m !~* '(CKING|CAL\s*KING|SPLIT\s*(QUEEN|KING)|-\s*SPLIT\s*$)' group by 1, 2
  ),
  best as (select distinct on (k) k, m from grp order by k, c desc, m)
  update public.part_master_rows r
  set product_model_name = b.m,
      payload = r.payload || jsonb_build_object('Product Model', b.m)
  from n join best b on b.k = n.k
  where r.id = n.id
    and n.m ~* '(CKING|CAL\s*KING|SPLIT\s*(QUEEN|KING)|-\s*SPLIT\s*$)'
    and n.m is distinct from b.m
    and n.part_group in (select part_group from fg_groups);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function app_private.part_models_within_file(uuid) from public, anon, authenticated;

create or replace function app_private.part_import_complete_merge()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare v_prev uuid;
begin
  if new.import_status = 'complete' and old.import_status is distinct from 'complete' then
    perform app_private.merge_part_declarations(new.id);
    select id into v_prev from public.part_master_imports
    where import_status = 'complete' and id <> new.id
    order by imported_at desc limit 1;
    if v_prev is not null then
      perform app_private.part_models_from_siblings(new.id, v_prev);
    end if;
    perform app_private.part_models_within_file(new.id);
  end if;
  return new;
end;
$$;
revoke all on function app_private.part_import_complete_merge() from public, anon, authenticated;
