-- Louis 2027-01-01: Ongoing screen by PO with two editable columns per PO, kept across PO re-imports:
-- ship_status (production = Đang sản xuất, at_sea = Đang trên biển) and confirmed_eta (official ETA;
-- null = the PO's own date). confirmed_eta also drives MRP receipts via v_mrp_open_purchases.
create table if not exists public.po_tracking (
  po_number text primary key,
  ship_status text null check (ship_status in ('production', 'at_sea')),
  confirmed_eta date null,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.po_tracking enable row level security;
drop policy if exists active_users_read on public.po_tracking;
create policy active_users_read on public.po_tracking for select to authenticated
  using ((select app_private.is_active_user()));
drop policy if exists supply_roles_insert on public.po_tracking;
create policy supply_roles_insert on public.po_tracking for insert to authenticated
  with check ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])));
drop policy if exists supply_roles_update on public.po_tracking;
create policy supply_roles_update on public.po_tracking for update to authenticated
  using ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])))
  with check ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])));
drop policy if exists supply_roles_delete on public.po_tracking;
create policy supply_roles_delete on public.po_tracking for delete to authenticated
  using ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])));
revoke all on public.po_tracking from anon;
grant select, insert, update, delete on public.po_tracking to authenticated;
grant all on public.po_tracking to service_role;

create or replace function app_private.po_tracking_touch()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;
drop trigger if exists po_tracking_touch on public.po_tracking;
create trigger po_tracking_touch before insert or update on public.po_tracking
for each row execute function app_private.po_tracking_touch();

-- MRP: an official ETA replaces the date of every open line of that PO.
create or replace view public.v_mrp_open_purchases
with (security_invoker = true)
as
select i.item_code, s.supplier_code, x.po_number, x.open_qty,
       coalesce(t.confirmed_eta, x.eta_date) as eta_date,
       x.source, x.po_line_no, x.line_id
from (
  select inbound_supply.item_id, inbound_supply.supplier_id,
         coalesce(inbound_supply.po_number, 'MANUAL') as po_number,
         inbound_supply.open_qty, inbound_supply.eta_date,
         'inbound_supply'::text as source, inbound_supply.po_line_no, inbound_supply.id as line_id
  from public.inbound_supply
  where inbound_supply.status = any (array['open', 'in_transit']) and inbound_supply.open_qty > 0
  union all
  select l.item_id, h.supplier_id, h.po_number, l.ordered_qty - l.received_qty,
         coalesce(l.eta_date, l.due_date, h.expected_date), 'purchase_order_line'::text, l.line_no, l.id
  from public.purchase_order_line l
  join public.purchase_order_header h on h.id = l.po_id
  where h.status = any (array['approved', 'ordered', 'partial']) and l.ordered_qty > l.received_qty
) x
join public.item_master i on i.id = x.item_id
left join public.suppliers s on s.id = x.supplier_id
left join public.po_tracking t on t.po_number = x.po_number;

-- App caching: change marker for po_tracking.
create or replace function public.planning_data_stamp()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'mrp_run', (select jsonb_build_object(
        'latest_id', (select id from public.mrp_run order by created_at desc limit 1),
        'latest_status', (select status from public.mrp_run order by created_at desc limit 1),
        'done_id', (select id from public.mrp_run where status in ('completed', 'approved') order by created_at desc limit 1),
        'done_at', (select completed_at from public.mrp_run where status in ('completed', 'approved') order by created_at desc limit 1),
        'approved_at', (select max(approved_at) from public.mrp_run),
        'n', (select count(*) from public.mrp_run))),
    'supplier_order_plan', (select jsonb_build_object('at', max(updated_at), 'n', count(*)) from public.supplier_order_plan),
    'supplier_order_plan_line', jsonb_build_object('at', (select max(updated_at) from public.supplier_order_plan_line),
                                                   'n', (select count(*) from public.supplier_order_plan_line)),
    'supplier_item_policy', (select jsonb_build_object('at', max(updated_at), 'n', count(*)) from public.supplier_item_policy),
    'suppliers', (select jsonb_build_object('at', max(updated_at), 'n', count(*)) from public.suppliers),
    'bundle_item_policy', (select jsonb_build_object('at', max(updated_at), 'n', count(*)) from public.bundle_item_policy),
    'part_group_default_supplier', (select jsonb_build_object('at', max(updated_at), 'n', count(*)) from public.part_group_default_supplier),
    'forecast_version', (select jsonb_build_object('at', greatest(max(updated_at), max(approved_at)), 'n', count(*)) from public.forecast_version),
    'forecast_line', jsonb_build_object('at', (select max(updated_at) from public.forecast_line),
                                        'n', (select count(*) from public.forecast_line)),
    'bom_imports', (select jsonb_build_object('at', max(imported_at), 'n', count(*)) from public.bom_imports),
    'bom_header', (select jsonb_build_object('at', max(updated_at), 'n', count(*),
                   'approved', count(*) filter (where status = 'approved')) from public.bom_header),
    'bom_mrp_selections', (select jsonb_build_object('at', max(updated_at), 'n', count(*)) from public.bom_mrp_selections),
    'production_route', (select jsonb_build_object('at', max(updated_at), 'n', count(*)) from public.production_route),
    'production_route_item', (select jsonb_build_object('at', max(updated_at), 'n', count(*)) from public.production_route_item),
    'planning_settings', (select jsonb_build_object('at', max(updated_at), 'n', count(*)) from public.planning_settings),
    'part_master_imports', (select jsonb_build_object('at', max(imported_at), 'n', count(*)) from public.part_master_imports),
    'purchase_order_imports', (select jsonb_build_object('at', max(imported_at), 'n', count(*)) from public.purchase_order_imports),
    'dashboard_imports', (select jsonb_build_object('at', max(imported_at), 'n', count(*)) from public.dashboard_imports),
    'inventory_import_id', (select id from public.v_latest_inventory_import),
    'mrp_alert', jsonb_build_object('at', (select max(created_at) from public.mrp_alert),
                                    'n', (select count(*) from public.mrp_alert)),
    'po_tracking', (select jsonb_build_object('at', max(updated_at), 'n', count(*)) from public.po_tracking),
    'item_master_n', (select count(*) from public.item_master)
  )
$$;
revoke all on function public.planning_data_stamp() from public, anon;
grant execute on function public.planning_data_stamp() to authenticated, service_role;
