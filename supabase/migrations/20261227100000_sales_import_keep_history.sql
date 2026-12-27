-- Sales import rule (Louis 2026-12-27): a new sales file replaces only the months it
-- contains; every other month stays exactly as it was. When an import is marked
-- complete, rows of the previous complete import whose order month (Order Date Issued,
-- Asia/Ho_Chi_Minh) is NOT in the new file are copied in unchanged. Rows without an
-- issue date (estimates) come only from the new file. Works for the old and new app,
-- since both mark the import complete after uploading.
--
-- SECURITY DEFINER because sales_order_rows SELECT is salesperson-scoped: the copy must
-- see every row, not only the importer's. It lives in app_private (not exposed over the
-- API) and runs only from the trigger, which fires only for users allowed to update
-- dashboard_imports (admin / sales_admin / supply_admin / planner).

create or replace function app_private.sales_order_month(p jsonb)
returns text
language sql
stable
set search_path = pg_catalog
as $$
  select to_char(((p->>'orderIssued')::timestamptz at time zone 'Asia/Ho_Chi_Minh'), 'YYYY-MM')
  where nullif(p->>'orderIssued', '') is not null
$$;

create or replace function app_private.merge_sales_history(p_import_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_prev uuid;
  v_n integer;
begin
  select id into v_prev from public.dashboard_imports
  where import_status = 'complete' and id <> p_import_id
  order by imported_at desc limit 1;
  if v_prev is null then return 0; end if;

  -- already merged (idempotent)
  if exists (select 1 from public.sales_order_rows
             where import_id = p_import_id and source_row >= 10000000) then
    return 0;
  end if;

  insert into public.sales_order_rows (import_id, source_row, payload)
  select p_import_id, 10000000 + o.source_row, o.payload
  from public.sales_order_rows o
  where o.import_id = v_prev
    and app_private.sales_order_month(o.payload) is not null
    and app_private.sales_order_month(o.payload) not in (
      select distinct app_private.sales_order_month(n.payload)
      from public.sales_order_rows n
      where n.import_id = p_import_id and app_private.sales_order_month(n.payload) is not null);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function app_private.merge_sales_history(uuid) from public, anon, authenticated;
revoke all on function app_private.sales_order_month(jsonb) from public;
grant execute on function app_private.sales_order_month(jsonb) to authenticated, service_role;

create or replace function app_private.dashboard_import_complete_merge()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_n integer;
begin
  if new.import_status = 'complete' and old.import_status is distinct from 'complete' then
    v_n := app_private.merge_sales_history(new.id);
    new.row_count := coalesce(new.row_count, 0) + v_n;
  end if;
  return new;
end;
$$;
revoke all on function app_private.dashboard_import_complete_merge() from public, anon, authenticated;

drop trigger if exists dashboard_import_complete_merge on public.dashboard_imports;
create trigger dashboard_import_complete_merge
before update of import_status on public.dashboard_imports
for each row execute function app_private.dashboard_import_complete_merge();
