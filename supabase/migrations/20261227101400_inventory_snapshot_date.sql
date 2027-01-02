-- Louis 2026-12-27: Fishbowl inventory file (InvQtys.csv) has no date; the planner picks the
-- snapshot date on screen when importing. Store it; year/month are kept for the old screens.
alter table public.inventory_imports add column if not exists snapshot_date date;
update public.inventory_imports
set snapshot_date = make_date(snapshot_year, snapshot_month, 1)
where snapshot_date is null and snapshot_year is not null and snapshot_month between 1 and 12;

create or replace view public.v_latest_inventory_import
with (security_invoker = true)
as
select i.id, i.file_name, i.snapshot_year, i.snapshot_month, i.imported_at,
       coalesce(i.snapshot_date, case when i.snapshot_month between 1 and 12 then make_date(i.snapshot_year, i.snapshot_month, 1) end) as snapshot_date
from public.inventory_imports i
where i.import_status = 'complete'
  and coalesce(i.snapshot_date, case when i.snapshot_month between 1 and 12 then make_date(i.snapshot_year, i.snapshot_month, 1) end) is not null
order by coalesce(i.snapshot_date, case when i.snapshot_month between 1 and 12 then make_date(i.snapshot_year, i.snapshot_month, 1) end) desc, i.imported_at desc
limit 1;
