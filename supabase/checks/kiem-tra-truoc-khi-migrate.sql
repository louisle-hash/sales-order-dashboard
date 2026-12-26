-- Chỉ đọc. Chạy trong Supabase SQL Editor trước khi áp dụng migrations Supply Planning v2.
select t as bang_can_co, to_regclass('public.' || t) is not null as da_co
from unnest(array['suppliers','item_master','supplier_item_policy','product_master','product_item_map',
  'bom_header','bom_line','forecast_version','forecast_line','mrp_run','mrp_recommendation',
  'inventory_balance','part_master_imports','part_master_rows','bom_imports','bom_import_rows',
  'bom_mrp_selections','purchase_order_imports','purchase_order_rows','mrp_item_policies',
  'inventory_imports','inventory_import_rows','user_profiles']) t
union all
select 'app_private.has_any_role', to_regprocedure('app_private.has_any_role(text[])') is not null
union all
select 'bang moi da ton tai? (phai la false): ' || t, to_regclass('public.' || t) is not null
from unnest(array['planning_settings','inbound_supply','planning_cycle','forecast_item_accuracy',
  'mrp_item_month','mrp_alert','supplier_order_plan','supplier_order_plan_line','open_sales_demand']) t;

select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name in ('inventory_imports', 'inventory_import_rows')
order by table_name, ordinal_position;
