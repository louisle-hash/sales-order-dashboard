-- Agent 4 browser cache: planning_data_stamp marker for app edits of the latest Part Master rows.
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
    'forecast_status', (select jsonb_build_object('approved_id', s.approved_version_id, 'forecast_outdated', s.forecast_outdated,
                        'mrp_outdated', s.mrp_outdated) from public.v_planning_forecast_status s),
    'part_master_rows', (select jsonb_build_object('at', max(p.updated_at), 'n', count(*)) from public.part_master_rows p
                         where p.import_id = (select id from public.part_master_imports where import_status = 'complete'
                                              order by imported_at desc limit 1)),
    'item_master_n', (select count(*) from public.item_master)
  )
$$;
revoke all on function public.planning_data_stamp() from public, anon;
grant execute on function public.planning_data_stamp() to authenticated, service_role;
