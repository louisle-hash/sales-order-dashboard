-- QA U136 (Louis rule 2026-12-28: MPS = FG forecast - FG stock, then MPS x BOM). Engine 0.9.0 explodes the
-- MPS itself from this view: the same explosion mrp_forecast_demand uses (approved BOMs, all levels
-- summed), every root with an approved BOM (7k rows), roots with 'missing_route_bom' left out.
create or replace view public.v_mrp_bom_explosion
with (security_invoker = true)
as
with routes as (
  select pr.normalized_part_number n, pr.route from public.v_part_production_route pr where pr.route is not null
),
rb as (select output_n n, count(*) filter (where route_ok) nv_route from public.v_bom_route group by 1),
miss as (
  select i.id from public.item_master i join routes r on r.n = i.normalized_part_number
  left join rb on rb.n = r.n where coalesce(rb.nv_route, 0) = 0
)
select ri.item_code as root_item_code,
       ci.item_code as component_item_code,
       sum(e.qty_per_root)::numeric(24,10) as qty_per_root,
       coalesce(ci.is_make, false) as component_is_make
from public.v_bom_explosion e
join public.item_master ri on ri.id = e.root_item_id
join public.item_master ci on ci.id = e.component_item_id
where ri.id not in (select id from miss)
group by ri.item_code, ci.item_code, ci.is_make;
revoke all on public.v_mrp_bom_explosion from anon;
grant select on public.v_mrp_bom_explosion to authenticated, service_role;
