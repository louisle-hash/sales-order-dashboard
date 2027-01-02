-- QA U282: the status also goes stale when planning inputs change after the last MRP run (MOQ / bundle
-- policies, supplier policies, suppliers / group defaults, BOM picks or imports, routes, settings) and the
-- forecast when forecast settings (dashboard_shared_config) or Part Master fields are edited after the
-- approved version was built. part_master_rows gets updated_at (touched on update) for that.
alter table public.part_master_rows add column if not exists updated_at timestamptz;
drop trigger if exists part_master_rows_touch_updated_at on public.part_master_rows;
create trigger part_master_rows_touch_updated_at before update on public.part_master_rows
for each row execute function app_private.touch_updated_at();

create or replace view public.v_planning_forecast_status
with (security_invoker = true)
as
with fv as (
  select f.id, f.version_name, f.approved_at, f.status, f.created_at,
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
inp as (
  select (select max(updated_at) from public.bundle_item_policy) bundle_policy,
         (select max(updated_at) from public.supplier_item_policy) supplier_policy,
         (select max(updated_at) from public.suppliers) suppliers,
         (select max(updated_at) from public.part_group_default_supplier) group_default,
         greatest((select max(updated_at) from public.bom_mrp_selections),
                  (select max(imported_at) from public.bom_imports where import_status = 'complete')) bom_input,
         (select max(updated_at) from public.bom_header) bom_header,
         greatest((select max(updated_at) from public.production_route),
                  (select max(updated_at) from public.production_route_item)) route,
         (select max(updated_at) from public.planning_settings) settings,
         (select max(updated_at) from public.dashboard_shared_config) forecast_settings,
         (select max(p.updated_at) from public.part_master_rows p
          where p.import_id = (select id from public.part_master_imports where import_status = 'complete'
                               order by imported_at desc limit 1)) part_edit
),
x as (
  select fv.id approved_version_id, fv.version_name, fv.approved_at, fv.cutoff_month,
         fv.sales_import_id, fv.part_master_import_id,
         ls.id latest_sales_import_id, ls.imported_at latest_sales_imported_at,
         lp.id latest_part_master_import_id, lp.imported_at latest_part_master_imported_at,
         r.id mrp_run_id, r.status mrp_run_status, r.completed_at mrp_finished_at, r.forecast_version_id mrp_forecast_version_id,
         array_remove(array[
           case when fv.id is not null and ls.id is distinct from fv.sales_import_id then 'sales_import' end,
           case when fv.id is not null and fv.part_master_import_id is not null
                 and lp.id is distinct from fv.part_master_import_id then 'part_master_import' end,
           case when fv.id is not null and inp.forecast_settings > fv.created_at then 'forecast_settings' end,
           case when fv.id is not null and inp.part_edit > fv.created_at then 'part_master_edit' end
         ], null) as forecast_reasons,
         array_remove(array[
           case when r.id is null then 'no_run' end,
           case when r.id is not null and r.forecast_version_id is distinct from fv.id then 'forecast_version' end,
           case when r.id is not null and (select id from li) is distinct from r.inventory_import_id then 'inventory_import' end,
           case when r.id is not null and lpo.id is distinct from r.purchase_order_import_id then 'purchase_order_import' end,
           case when r.id is not null and eta.at > r.started_at then 'po_eta_edit' end,
           case when r.id is not null and inp.bundle_policy > r.started_at then 'bundle_policy' end,
           case when r.id is not null and inp.supplier_policy > r.started_at then 'supplier_policy' end,
           case when r.id is not null and greatest(inp.suppliers, inp.group_default) > r.started_at then 'suppliers' end,
           -- bom_header is re-applied by mrp-run itself (apply_bom_choices), so it counts only after the run ended
           case when r.id is not null and (inp.bom_input > r.started_at or inp.bom_header > r.completed_at) then 'bom' end,
           case when r.id is not null and inp.route > r.started_at then 'route' end,
           case when r.id is not null and inp.settings > r.started_at then 'settings' end
         ], null) as mrp_reasons
  from (select 1) one
  left join fv on true left join ls on true left join lp on true left join lpo on true
  left join r on true left join eta on true left join inp on true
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
