-- Safety-stock defaults for every item (Louis 2026-12-27: bring back the old MRP's service level / forecast error settings).
-- planning_settings holds the defaults; v_mrp_supplier_item_policy falls back to them when an item has no own setting,
-- so the mrp-run Edge Function (packages/mrp-engine, method "statistical") uses them without a code change.
-- An item with a fixed safety_stock_qty keeps it. Left join: a missing settings row never empties the view. Additive and idempotent.
alter table public.planning_settings
  add column if not exists default_safety_stock_method text default 'statistical'
    check (default_safety_stock_method is null or default_safety_stock_method in ('fixed', 'days_of_cover', 'statistical')),
  add column if not exists default_service_z numeric(5,3) not null default 1.65 check (default_service_z between 0 and 5),
  add column if not exists default_forecast_error_pct numeric(6,2) not null default 15 check (default_forecast_error_pct >= 0),
  add column if not exists default_lead_time_sigma_days numeric(8,2) not null default 7 check (default_lead_time_sigma_days >= 0);

create or replace view public.v_mrp_supplier_item_policy
with (security_invoker = true)
as
select p.id as policy_id,
       s.supplier_code,
       i.item_code,
       p.supplier_item_code,
       i.item_name as description,
       coalesce(p.purchase_uom, i.base_uom) as uom,
       p.lead_time_days_override,
       p.buffer_days,
       p.moq_qty,
       coalesce(nullif(p.order_multiple, 0), nullif(p.lot_size_qty, 0), 0) as order_multiple,
       coalesce(p.safety_stock_method, case when p.safety_stock_qty > 0 then null else ps.default_safety_stock_method end) as safety_stock_method,
       p.safety_stock_qty,
       p.safety_stock_days,
       coalesce(p.service_z, ps.default_service_z) as service_z,
       coalesce(p.lead_time_sigma_days, ps.default_lead_time_sigma_days) as lead_time_sigma_days,
       coalesce(p.forecast_error_pct, ps.default_forecast_error_pct) as forecast_error_pct,
       p.unit_cbm,
       p.unit_cost,
       p.is_preferred,
       p.allocation_pct
from public.supplier_item_policy p
join public.suppliers s on s.id = p.supplier_id
join public.item_master i on i.id = p.item_id
left join public.planning_settings ps on ps.id
where s.is_active and i.is_active and i.planning_enabled
  and p.active_from <= current_date
  and (p.active_to is null or p.active_to >= current_date);
