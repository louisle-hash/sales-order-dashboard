-- U64: a NEW part (no match in the previous import) takes the curated Product Model of its
-- sibling sizes. Model key = part number without size / "Mattress" (mirrors web
-- modelFromPart: CKING, Cal King, Split Queen/King and a trailing "-SPLIT" are sizes).
-- If siblings disagree, the most common curated model wins.

create or replace function app_private.part_model_key(p text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select upper(btrim(regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(coalesce(p, ''),
            '\m(SPLIT\s*(QUEEN|KING)|CAL(IFORNIA)?\s*KING|CKING|TWIN\s*XL|TXL|TWIN|FULL\s*XL|FXL|FULL|QUEEN|KING)\M', ' ', 'gi'),
          '\s*[-–—]\s*SPLIT\s*$', ' ', 'i'),
        '\mMATTRESS\M', ' ', 'gi'),
      '\s*[-–—/]\s*$', '', 'g'),
    '\s+', ' ', 'g')))
$$;

create or replace function app_private.part_models_from_siblings(p_import_id uuid, p_prev uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare v_n integer;
begin
  with sib as (
    select app_private.part_model_key(o.part_number) k, o.product_model_name m, count(*) c
    from public.part_master_rows o
    where o.import_id = p_prev and coalesce(o.product_model_name, '') <> ''
    group by 1, 2
  ),
  best as (
    select distinct on (k) k, m from sib order by k, c desc, m
  )
  update public.part_master_rows n
  set product_model_name = b.m,
      payload = n.payload || jsonb_build_object('Product Model', b.m)
  from best b
  where n.import_id = p_import_id
    and b.k = app_private.part_model_key(n.part_number)
    and n.product_model_name is distinct from b.m
    and not exists (select 1 from public.part_master_rows o
                    where o.import_id = p_prev
                      and app_private.part_key(o.part_number) = app_private.part_key(n.part_number));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function app_private.part_models_from_siblings(uuid, uuid) from public, anon, authenticated;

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
  end if;
  return new;
end;
$$;
revoke all on function app_private.part_import_complete_merge() from public, anon, authenticated;
