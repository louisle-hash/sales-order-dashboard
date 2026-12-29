-- Louis 2026-12-29 14:38 UTC: MRP counts stock only in WC-Stock, WC-Receiving, WC-Material, MNX-Stock.
-- The list lives in planning_settings.inventory_locations (shared with the app); the import branch of
-- v_mrp_inventory_position sums payload.locations[].quantity for those locations only.
alter table public.planning_settings add column if not exists inventory_locations text[]
  not null default array['WC-Stock', 'WC-Receiving', 'WC-Material', 'MNX-Stock'];
comment on column public.planning_settings.inventory_locations is
  'Fishbowl locations whose stock MRP counts (Louis 2026-12-29). Case-insensitive match.';

create or replace view public.v_mrp_inventory_position
with (security_invoker = true)
as
with bal as (
  select b.item_id, sum(b.on_hand_qty) as on_hand, sum(b.allocated_qty) as allocated, sum(b.quality_hold_qty) as hold
  from public.inventory_balance b
  group by b.item_id
),
locs as (
  select coalesce((select array_agg(upper(btrim(x))) from public.planning_settings ps, unnest(ps.inventory_locations) x where ps.id),
                  array['WC-STOCK', 'WC-RECEIVING', 'WC-MATERIAL', 'MNX-STOCK']) l
),
imp as (
  select im.id as item_id,
         sum(case when jsonb_typeof(r.payload->'locations') = 'array'
                  then (select coalesce(sum((x->>'quantity')::numeric), 0)
                        from jsonb_array_elements(r.payload->'locations') x, locs
                        where upper(btrim(x->>'location')) = any (locs.l))
                  else r.quantity end) as on_hand
  from public.v_latest_inventory_import li
  join public.inventory_import_rows r on r.import_id = li.id
  join public.item_master im on im.normalized_part_number = r.normalized_part_number
  group by im.id
)
select i.id as item_id,
       i.item_code,
       coalesce(bal.on_hand, imp.on_hand, 0::numeric)::numeric(18,4) as on_hand_qty,
       coalesce(bal.allocated, 0::numeric)::numeric(18,4) as allocated_qty,
       coalesce(bal.hold, 0::numeric)::numeric(18,4) as quality_hold_qty,
       case when bal.item_id is not null then 'inventory_balance'::text
            when imp.item_id is not null then 'inventory_import'::text
            else 'none'::text end as source
from public.item_master i
left join bal on bal.item_id = i.id
left join imp on imp.item_id = i.id
where i.planning_enabled;
