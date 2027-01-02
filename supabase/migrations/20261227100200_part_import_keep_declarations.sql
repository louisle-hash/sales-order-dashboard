-- Part Master import rule (Louis 2026-12-27): fields declared in the app (Ngành, Collection,
-- Product Model, Nhóm mẹ, Danh mục đã khai báo, Trạng thái sản phẩm / Khai tử, Forecast)
-- are never wiped by a Fishbowl file that lacks them. When a part import is marked
-- complete, each part takes the previous complete import's value for any of these fields
-- that the new file leaves empty (matched by normalized part number; HTML-escaped "&amp;"
-- in old names is decoded). A value present in the new file wins. Product Model keeps the
-- previous (curated) value when there is one. New parts keep the file's values/defaults.
-- SECURITY DEFINER (app_private, trigger only) so the copy sees every row.

create or replace function app_private.part_key(p text)
returns text
language sql
immutable
set search_path = pg_catalog, public
as $$
  select public.normalize_part_number(replace(replace(p, '&amp;amp;', '&'), '&amp;', '&'))
$$;

create or replace function app_private.merge_part_declarations(p_import_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_prev uuid;
  v_n integer;
begin
  select id into v_prev from public.part_master_imports
  where import_status = 'complete' and id <> p_import_id
  order by imported_at desc limit 1;
  if v_prev is null then return 0; end if;

  update public.part_master_rows n set
    industry = coalesce(nullif(n.industry, ''), o.industry),
    consolidated_product_name = coalesce(nullif(n.consolidated_product_name, ''), o.consolidated_product_name),
    parent_group = coalesce(nullif(n.parent_group, ''), o.parent_group),
    declared_category = coalesce(nullif(n.declared_category, ''), o.declared_category),
    lifecycle_status = coalesce(nullif(n.lifecycle_status, ''), o.lifecycle_status),
    forecast_enabled = case when coalesce(n.payload->>'Forecast', '') <> '' then n.forecast_enabled
                            else o.forecast_enabled end,
    product_model_name = coalesce(nullif(o.product_model_name, ''), n.product_model_name),
    payload = n.payload || (
      select coalesce(jsonb_object_agg(k, o.payload->>k), '{}'::jsonb)
      from unnest(array['Ngành', 'Collection', 'Product Model', 'Nhóm mẹ', 'Danh mục đã khai báo',
                        'Trạng thái sản phẩm', 'Forecast']) k
      where coalesce(o.payload->>k, '') <> ''
        and (coalesce(n.payload->>k, '') = '' or k = 'Product Model'))
  from public.part_master_rows o
  where n.import_id = p_import_id
    and o.import_id = v_prev
    and app_private.part_key(o.part_number) = app_private.part_key(n.part_number);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function app_private.merge_part_declarations(uuid) from public, anon, authenticated;

create or replace function app_private.part_import_complete_merge()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.import_status = 'complete' and old.import_status is distinct from 'complete' then
    perform app_private.merge_part_declarations(new.id);
  end if;
  return new;
end;
$$;
revoke all on function app_private.part_import_complete_merge() from public, anon, authenticated;

drop trigger if exists part_import_complete_merge on public.part_master_imports;
create trigger part_import_complete_merge
before update of import_status on public.part_master_imports
for each row execute function app_private.part_import_complete_merge();
