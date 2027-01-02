-- Louis 2027-01-02: one forecast everywhere = the approved version. Every planning screen shows which
-- version it reads and the app flags when it is outdated (newer sales / part import) and when the latest
-- MRP run no longer matches (other forecast, newer stock / PO import, PO ETA edited after the run).
create or replace view public.v_planning_forecast_status
with (security_invoker = true)
as
with fv as (
  select f.id, f.version_name, f.approved_at, f.status,
         coalesce(f.algorithm_parameters->>'cutoffMonth', f.algorithm_parameters->>'cutoff_month') as cutoff_month,
         coalesce(nullif(f.algorithm_parameters->'source'->>'sales_import_id', '')::uuid, f.source_import_id) as sales_import_id,
         nullif(f.algorithm_parameters->'source'->>'part_master_import_id', '')::uuid as part_master_import_id
  from public.forecast_version f
  where f.status in ('approved', 'locked')
  order by f.approved_at desc nulls last, f.created_at desc
  limit 1
),
ls as (select id, imported_at from public.dashboard_imports where import_status = 'complete' order by imported_at desc limit 1),
lp as (select id, imported_at from public.part_master_imports where import_status = 'complete' order by imported_at desc limit 1),
li as (select id from public.v_latest_inventory_import),
lpo as (select id, imported_at from public.purchase_order_imports where import_status = 'complete' order by imported_at desc limit 1),
r as (
  select m.id, m.completed_at, m.started_at, m.forecast_version_id, m.inventory_import_id, m.purchase_order_import_id, m.status
  from public.mrp_run m where m.status in ('completed', 'approved')
  order by m.created_at desc limit 1
),
eta as (select max(updated_at) as at from public.po_tracking),
x as (
  select fv.id approved_version_id, fv.version_name, fv.approved_at, fv.cutoff_month,
         fv.sales_import_id, fv.part_master_import_id,
         ls.id latest_sales_import_id, ls.imported_at latest_sales_imported_at,
         lp.id latest_part_master_import_id, lp.imported_at latest_part_master_imported_at,
         r.id mrp_run_id, r.status mrp_run_status, r.completed_at mrp_finished_at, r.forecast_version_id mrp_forecast_version_id,
         array_remove(array[
           case when fv.id is not null and ls.id is distinct from fv.sales_import_id then 'sales_import' end,
           case when fv.id is not null and fv.part_master_import_id is not null
                 and lp.id is distinct from fv.part_master_import_id then 'part_master_import' end
         ], null) as forecast_reasons,
         array_remove(array[
           case when r.id is null then 'no_run' end,
           case when r.id is not null and r.forecast_version_id is distinct from fv.id then 'forecast_version' end,
           case when r.id is not null and (select id from li) is distinct from r.inventory_import_id then 'inventory_import' end,
           case when r.id is not null and lpo.id is distinct from r.purchase_order_import_id then 'purchase_order_import' end,
           case when r.id is not null and eta.at > r.started_at then 'po_eta_edit' end
         ], null) as mrp_reasons
  from (select 1) one
  left join fv on true left join ls on true left join lp on true left join lpo on true
  left join r on true left join eta on true
)
select x.approved_version_id, x.version_name, x.approved_at, x.cutoff_month,
       x.sales_import_id, x.part_master_import_id,
       x.latest_sales_import_id, x.latest_sales_imported_at,
       x.latest_part_master_import_id, x.latest_part_master_imported_at,
       cardinality(x.forecast_reasons) > 0 as forecast_outdated, x.forecast_reasons,
       x.mrp_run_id, x.mrp_run_status, x.mrp_finished_at, x.mrp_forecast_version_id,
       cardinality(x.mrp_reasons) > 0 as mrp_outdated, x.mrp_reasons
from x;
revoke all on public.v_planning_forecast_status from anon;
grant select on public.v_planning_forecast_status to authenticated, service_role;

-- App caching: the status is part of the change marker.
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
    'item_master_n', (select count(*) from public.item_master)
  )
$$;
revoke all on function public.planning_data_stamp() from public, anon;
grant execute on function public.planning_data_stamp() to authenticated, service_role;
