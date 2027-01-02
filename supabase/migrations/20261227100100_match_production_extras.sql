-- Repo parity with production (audit U12). Production already has all of this
-- (made outside the repo migrations); this file only makes a database rebuilt
-- from the repo match it. Idempotent: a no-op on production.

-- inventory_imports / inventory_import_rows: RLS, policies, grants as in production
alter table public.inventory_imports enable row level security;
alter table public.inventory_import_rows enable row level security;

drop policy if exists inventory_imports_read on public.inventory_imports;
create policy inventory_imports_read on public.inventory_imports
  for select to authenticated using ((select app_private.is_active_user()));
drop policy if exists inventory_imports_manage on public.inventory_imports;
create policy inventory_imports_manage on public.inventory_imports
  for all to authenticated
  using ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner']::text[])))
  with check ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner']::text[])));

drop policy if exists inventory_import_rows_read on public.inventory_import_rows;
create policy inventory_import_rows_read on public.inventory_import_rows
  for select to authenticated using ((select app_private.is_active_user()));
drop policy if exists inventory_import_rows_manage on public.inventory_import_rows;
create policy inventory_import_rows_manage on public.inventory_import_rows
  for all to authenticated
  using ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner']::text[])))
  with check ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner']::text[])));

revoke all on public.inventory_imports, public.inventory_import_rows from anon;
grant all on public.inventory_imports, public.inventory_import_rows to authenticated;

-- part_master_rows.product_model_name (production migration add_part_master_product_model)
alter table public.part_master_rows add column if not exists product_model_name text;
