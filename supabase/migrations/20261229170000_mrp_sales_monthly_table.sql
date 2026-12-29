-- QA U218: v_mrp_sales_monthly parsed all 22k sales payloads on every read (1.5 s, timed out inside
-- mrp-run under the 8 s authenticated limit). Now a small summary table (import, item, month, salesperson)
-- is filled once when a sales import completes; the view reads it. RLS mirrors sales_order_rows: admin or
-- unscoped users see everything, a salesperson-scoped user only their own rows.
create table if not exists public.mrp_sales_monthly (
  import_id uuid not null references public.dashboard_imports(id) on delete cascade,
  item_code text not null,
  month date not null,
  sales_person text not null default '',
  qty numeric(18,4) not null,
  primary key (import_id, item_code, month, sales_person)
);
create index if not exists mrp_sales_monthly_import_month_idx on public.mrp_sales_monthly (import_id, month);
alter table public.mrp_sales_monthly enable row level security;
drop policy if exists sales_scope_read on public.mrp_sales_monthly;
create policy sales_scope_read on public.mrp_sales_monthly for select to authenticated
using ((select app_private.is_active_user())
       and ((select app_private.current_user_role()) = 'admin'
            or (select app_private.current_sales_person_scope()) is null
            or sales_person = (select app_private.current_sales_person_scope())));
revoke all on public.mrp_sales_monthly from anon;
grant select on public.mrp_sales_monthly to authenticated;
grant all on public.mrp_sales_monthly to service_role;

-- Fills the summary for one import from ALL its rows (definer: a scoped importer must not truncate it).
-- Same rules as the forecast (salesHistory.ts): qty = shippedQty, day = itemFulfilled || orderFulfilled ||
-- orderIssued + 12 h, product matched by item code, then normalized code.
create or replace function app_private.refresh_mrp_sales_monthly(p_import_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare v_n integer;
begin
  delete from public.mrp_sales_monthly where import_id = p_import_id;
  insert into public.mrp_sales_monthly (import_id, item_code, month, sales_person, qty)
  select p_import_id, coalesce(i1.item_code, i2.item_code), date_trunc('month', s.day)::date,
         s.sales_person, sum(s.qty)
  from (
    select r.payload->>'product' as product,
           coalesce(r.payload->>'salesPerson', '') as sales_person,
           coalesce(nullif(replace(r.payload->>'shippedQty', ',', ''), '')::numeric, 0) as qty,
           (coalesce(nullif(r.payload->>'itemFulfilled', ''), nullif(r.payload->>'orderFulfilled', ''),
                     nullif(r.payload->>'orderIssued', ''))::timestamptz at time zone 'UTC' + interval '12 hours')::date as day
    from public.sales_order_rows r
    where r.import_id = p_import_id
  ) s
  left join public.item_master i1 on i1.item_code = s.product
  left join public.item_master i2 on i1.id is null and i2.normalized_part_number = public.normalize_part_number(s.product)
  where s.day is not null and coalesce(i1.item_code, i2.item_code) is not null
  group by 2, 3, 4;
  get diagnostics v_n = row_count;
  -- keep only the last 3 imports' summaries
  delete from public.mrp_sales_monthly m
  where m.import_id not in (select id from public.dashboard_imports where import_status = 'complete'
                            order by imported_at desc limit 3)
    and m.import_id <> p_import_id;
  return v_n;
end;
$$;
revoke all on function app_private.refresh_mrp_sales_monthly(uuid) from public, anon, authenticated;
grant execute on function app_private.refresh_mrp_sales_monthly(uuid) to service_role;

create or replace function app_private.sales_import_refresh_mrp_summary()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.import_status = 'complete' and old.import_status is distinct from 'complete' then
    perform app_private.refresh_mrp_sales_monthly(new.id);
  end if;
  return null;
end;
$$;
revoke all on function app_private.sales_import_refresh_mrp_summary() from public, anon, authenticated;
drop trigger if exists dashboard_import_refresh_mrp_sales on public.dashboard_imports;
create trigger dashboard_import_refresh_mrp_sales
after update of import_status on public.dashboard_imports
for each row execute function app_private.sales_import_refresh_mrp_summary();

create or replace view public.v_mrp_sales_monthly
with (security_invoker = true)
as
select m.item_code, m.month, sum(m.qty)::numeric(18,4) as qty
from public.mrp_sales_monthly m
where m.import_id = (select id from public.dashboard_imports where import_status = 'complete'
                     order by imported_at desc limit 1)
  and m.month >= (date_trunc('month', current_date) - interval '6 months')::date
  and m.month < date_trunc('month', current_date)::date
group by m.item_code, m.month;
revoke all on public.v_mrp_sales_monthly from anon;
grant select on public.v_mrp_sales_monthly to authenticated, service_role;

-- Fill for the current latest sales import.
select app_private.refresh_mrp_sales_monthly(id)
from public.dashboard_imports where import_status = 'complete' order by imported_at desc limit 1;
