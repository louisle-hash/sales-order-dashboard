-- Louis 2026-12-27 15:04 UTC (Agent 3 card, option A): only Havas semi-finished goods (BTP) are
-- grouped per mattress as a bundle; other Havas parts are ordered per part.
alter table public.suppliers add column if not exists bundle_part_groups text[];
comment on column public.suppliers.bundle_part_groups is
  'order_mode bundle: part groups bundled per mattress; null = every component.';
update public.suppliers set bundle_part_groups = array['Mattress Cover','Foam Box','Foundation Cover']
where supplier_code = 'HAVAS';

create or replace view public.v_mrp_bundle_components
with (security_invoker = true)
as
select s.supplier_code,
       ri.item_code as root_item_code,
       ri.item_name as root_description,
       ci.item_code as component_item_code,
       sum(e.qty_per_root)::numeric(24,10) as qty_per_root
from public.v_bom_explosion e
join public.item_master ri on ri.id = e.root_item_id
join public.item_master ci on ci.id = e.component_item_id
join public.supplier_item_policy p
  on p.item_id = e.component_item_id and p.is_preferred
 and p.active_from <= current_date and (p.active_to is null or p.active_to >= current_date)
join public.suppliers s on s.id = p.supplier_id and s.is_active and s.order_mode = 'bundle'
where s.bundle_part_groups is null or ci.part_group = any(s.bundle_part_groups)
group by s.supplier_code, ri.item_code, ri.item_name, ci.item_code;
