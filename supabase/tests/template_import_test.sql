-- Test for import_planning_template (rolled back). Run on a throwaway DB.
begin;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'planner@test.local');
update public.user_profiles set role_key = 'planner' where user_id = '00000000-0000-0000-0000-0000000000a1';
insert into public.item_master (item_code, item_name, item_type, base_uom, normalized_part_number)
values ('ECOFLEX 11" Mattress-QUEEN', 'Ecoflex Q', 'finished_good', 'ea', public.normalize_part_number('ECOFLEX 11" Mattress-QUEEN')),
       ('MATTRESS-QUEEN-A', 'Mattress A', 'finished_good', 'ea', 'MATTRESS-QUEEN-A'),
       ('FOAM-CFN30100W', 'Foam', 'raw_material', 'bf', 'FOAM-CFN30100W');
-- Fishbowl-synced supplier that the template should adopt
insert into public.suppliers (supplier_code, supplier_name, source_vendor_name) values ('V1234567', 'Havas Co., Ltd', 'Havas Co., Ltd');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);

-- 1) Bad file: errors by row, nothing written
select public.import_planning_template('{
  "suppliers":[{"row":5,"supplier_code":"HAVAS","supplier_name":"Havas","lead_time_days":"abc"}],
  "policies":[{"row":5,"item_code":"NOPE","supplier_code":"XYZ","safety_stock_method":"bừa","is_preferred":"Y"}],
  "forecast":[{"row":5,"item_code":"ECOFLEX 11\" Mattress-QUEEN","month":"2027-13","qty":48}],
  "open_pos":[{"row":5,"po_number":"PO-1","supplier_code":"HAVAS","item_code":"ECOFLEX 11\" Mattress-QUEEN","open_qty":60,"eta_date":"31/31/2027"}]
}'::jsonb, false) as bad \gset
\echo :bad
do $$ begin
  assert (select count(*) from public.suppliers where supplier_code = 'HAVAS') = 0, 'nothing written on error';
end $$;
select r->>'sheet' sheet, r->>'row' row_no, r->>'field' field, r->>'message' message
from jsonb_array_elements((:'bad')::jsonb->'errors') r;

-- 2) Good file (template example rows), dry run then write
\set good '{"suppliers":[{"row":5,"supplier_code":"HAVAS","supplier_name":"Havas","lead_time_days":90,"container_cbm":68,"source_vendor_name":"Havas Co., Ltd"}],"policies":[{"row":5,"item_code":"ECOFLEX 11\\" Mattress-QUEEN","supplier_code":"HAVAS","supplier_item_code":"HV-ECOFLEX11-QUEEN","moq_qty":20,"order_multiple":10,"safety_stock_method":"Thống kê","unit_cbm":0.14,"is_preferred":"Y"},{"row":6,"item_code":"FOAM-CFN30100W","supplier_code":"HAVAS","moq_qty":"1,000"}],"forecast":[{"row":5,"item_code":"ECOFLEX 11\\" Mattress-QUEEN","month":"2027-01","qty":48},{"row":5,"item_code":"ECOFLEX 11\\" Mattress-QUEEN","month":"2027-02","qty":48},{"row":6,"item_code":"MATTRESS-QUEEN-A","month":"2027-01","qty":10}],"bom":[{"row":5,"fg_code":"MATTRESS-QUEEN-A","component_code":"FOAM-CFN30100W","qty_per":12.5,"uom":"bf","scrap_pct":3}],"inventory":[{"row":5,"item_code":"ECOFLEX 11\\" Mattress-QUEEN","warehouse":"WC","on_hand_qty":90,"allocated_qty":0,"quality_hold_qty":0,"snapshot_date":"2026-12-31"}],"open_pos":[{"row":5,"po_number":"PO-HV-2610","supplier_code":"HAVAS","item_code":"ECOFLEX 11\\" Mattress-QUEEN","open_qty":60,"eta_date":46395}],"open_sales":[{"row":5,"item_code":"ECOFLEX 11\\" Mattress-QUEEN","month":"2027-01","qty":12,"so_number":"30823-F"}]}'

select public.import_planning_template(:'good'::jsonb) as dry \gset
\echo :dry
select public.import_planning_template(:'good'::jsonb, false, false, 'FC test import') as res \gset
\echo :res

do $$ begin
  assert (select count(*) from public.suppliers) = 1, 'Fishbowl supplier adopted, not duplicated';
  assert (select lead_time_days from public.v_mrp_supplier_defaults where supplier_code = 'HAVAS') = 90, 'LT';
  assert (select safety_stock_method from public.supplier_item_policy where supplier_item_code = 'HV-ECOFLEX11-QUEEN') = 'statistical', 'ss method';
  assert (select moq_qty from public.v_mrp_supplier_item_policy where item_code = 'FOAM-CFN30100W') = 1000, 'number with comma';
  assert (select on_hand_qty from public.v_mrp_inventory_position where item_code = 'ECOFLEX 11" Mattress-QUEEN') = 90, 'inventory';
  assert (select eta_date from public.v_mrp_open_purchases) = date '2027-01-08', 'excel serial date';
  assert (select qty from public.v_mrp_open_sales) = 12, 'open sales';
  assert (select qty from public.mrp_forecast_demand((select id from public.forecast_version where version_name = 'FC test import'))
          where item_code = 'FOAM-CFN30100W' and month = '2027-01') = 128.75, 'BOM explosion with 3% scrap: 10 x 12.5 x 1.03';
end $$;

-- re-import is idempotent for master data, creates a new forecast version
select (public.import_planning_template(:'good'::jsonb, false))->'counts' as again;
do $$ begin
  assert (select count(*) from public.supplier_item_policy) = 2, 'no duplicate policies';
  assert (select count(*) from public.bom_header where status = 'approved') = 1, 'one approved BOM';
  assert (select count(*) from public.inbound_supply) = 1, 'open POs replaced';
end $$;

reset role;
\echo TEMPLATE IMPORT TESTS PASSED
rollback;
