-- Louis 2026-12-29 14:55 UTC (variant B for Havas BTP ordering): Max = actual sales of the last 4 complete
-- months. Shipped qty per item per month, same rules as the forecast (packages/mrp-engine salesHistory):
-- latest complete sales import, qty = shippedQty, day = itemFulfilled || orderFulfilled || orderIssued
-- (stored as local midnight in UTC -> +12 h), product matched to item_master by code, then normalized code.
-- Last 6 complete months before the current month.
create or replace view public.v_mrp_sales_monthly
with (security_invoker = true)
as
with imp as (
  select id from public.dashboard_imports where import_status = 'complete' order by imported_at desc limit 1
),
s as (
  select r.payload->>'product' as product,
         coalesce(nullif(replace(r.payload->>'shippedQty', ',', ''), '')::numeric, 0) as qty,
         (coalesce(nullif(r.payload->>'itemFulfilled', ''), nullif(r.payload->>'orderFulfilled', ''),
                   nullif(r.payload->>'orderIssued', ''))::timestamptz at time zone 'UTC' + interval '12 hours')::date as day
  from public.sales_order_rows r
  where r.import_id = (select id from imp)
),
m as (
  select coalesce(i1.item_code, i2.item_code) as item_code, date_trunc('month', s.day)::date as month, s.qty
  from s
  left join public.item_master i1 on i1.item_code = s.product
  left join public.item_master i2 on i1.id is null and i2.normalized_part_number = public.normalize_part_number(s.product)
  where s.day >= (date_trunc('month', current_date) - interval '6 months')::date
    and s.day < date_trunc('month', current_date)::date
)
select item_code, month, sum(qty)::numeric(18,4) as qty
from m
where item_code is not null
group by item_code, month;
revoke all on public.v_mrp_sales_monthly from anon;
grant select on public.v_mrp_sales_monthly to authenticated, service_role;
