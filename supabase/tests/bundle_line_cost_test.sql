-- Bundle line price/CBM (U92). Reuses the smoke-test setup; rolled back.
-- (local `supabase db reset` or a branch), never on production:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/supply_planning_smoke_test.sql
-- Everything runs inside a transaction that is rolled back at the end.
begin;

-- Users: planner + viewer
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'planner@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'viewer@test.local');
update public.user_profiles set role_key = 'planner'
where user_id = '00000000-0000-0000-0000-0000000000a1';

-- Fishbowl-shaped imports (as written by the old app)
insert into public.part_master_imports (id, file_name, row_count, import_status)
values ('11111111-0000-0000-0000-000000000001', 'parts.csv', 4, 'complete');
insert into public.part_master_rows (import_id, source_row, part_number, normalized_part_number, is_active,
  forecast_enabled, consolidated_product_name, parent_group, declared_category, payload)
values
  ('11111111-0000-0000-0000-000000000001', 1, 'MATT-KING', 'MATT-KING', true, true, 'Midnight Lux', 'Mattress', 'Hybrid', '{"Description":"Midnight Lux King"}'),
  ('11111111-0000-0000-0000-000000000001', 2, 'FOAM-A', 'FOAM-A', true, false, null, null, null, '{"Description":"Foam layer A","UOM":"pcs"}'),
  ('11111111-0000-0000-0000-000000000001', 3, 'COVER-K', 'COVER-K', true, false, null, null, null, '{}'),
  ('11111111-0000-0000-0000-000000000001', 4, 'HAVAS-FG', 'HAVAS-FG', true, true, 'Imported mattress', 'Mattress', 'Foam', '{}');

insert into public.bom_imports (id, file_name, source_row_count, active_row_count, stored_row_count, bom_count,
  output_count, component_line_count, import_status)
values ('22222222-0000-0000-0000-000000000001', 'bom.csv', 4, 4, 4, 1, 1, 3, 'complete');
insert into public.bom_import_rows (import_id, source_row, bom_number, revision, item_type, part_number, quantity, uom)
values
  ('22222222-0000-0000-0000-000000000001', 1, 'B-MK', 'A', 'Finished Good', 'MATT-KING', 1, 'ea'),
  ('22222222-0000-0000-0000-000000000001', 2, 'B-MK', 'A', 'Raw Good', 'FOAM-A', 1, 'pcs'),
  ('22222222-0000-0000-0000-000000000001', 3, 'B-MK', 'A', 'Raw Good', 'FOAM-A', 1, 'pcs'),
  ('22222222-0000-0000-0000-000000000001', 4, 'B-MK', 'A', 'Raw Good', 'COVER-K', 1, 'ea');

insert into public.purchase_order_imports (id, file_name, row_count, import_status)
values ('33333333-0000-0000-0000-000000000001', 'po.csv', 2, 'complete');
insert into public.purchase_order_rows (import_id, source_row, po_number, source_status_id, scheduled_date, payload)
values
  ('33333333-0000-0000-0000-000000000001', 3, 'PO-1', 20, '2027-02-10',
   '{"vendorName":"Havas Co","partNumber":"FOAM-A","remainingQuantity":100,"unitPrice":12.5,"itemScheduledDate":"2027-02-10","poItemTypeId":10,"itemLine":1}'),
  ('33333333-0000-0000-0000-000000000001', 4, 'PO-0', 60, '2026-10-01',
   '{"vendorName":"Havas Co","partNumber":"COVER-K","remainingQuantity":0,"unitPrice":3,"poItemTypeId":10,"itemLine":1}');

insert into public.inventory_imports (id, file_name, snapshot_year, snapshot_month, import_status)
values ('44444444-0000-0000-0000-000000000001', 'inv.csv', 2026, 11, 'complete');
insert into public.inventory_import_rows (import_id, source_row, part_number, normalized_part_number, quantity)
values ('44444444-0000-0000-0000-000000000001', 1, 'FOAM-A', 'FOAM-A', 50);

-- ---------------------------------------------------------------- as planner
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);

select public.sync_planning_master_from_imports() as sync_result \gset
select public.sync_planning_master_from_imports() is not null as resync_ok;  -- idempotent

do $$ begin
  assert (select count(*) from public.item_master) = 4, 'items';
  assert (select item_type from public.item_master where item_code = 'MATT-KING') = 'finished_good', 'fg type';
  assert (select item_type from public.item_master where item_code = 'FOAM-A') = 'raw_material', 'rm type';
  assert (select qty_per_root from public.v_bom_explosion e join public.item_master i on i.id = e.component_item_id
          where i.item_code = 'FOAM-A') = 2, 'bom explosion sums repeated layers';
  assert (select on_hand_qty from public.v_mrp_inventory_position where item_code = 'FOAM-A') = 50, 'on hand';
  assert (select sum(open_qty) from public.v_mrp_open_purchases) = 100, 'open supply only open lines';
  assert (select count(*) from public.supplier_item_policy) = 2, 'policies from PO history';
end $$;

update public.suppliers
set lead_time_days = 90, container_cbm = 68, supplier_code = 'HAVAS'
where source_vendor_name = 'Havas Co';

update public.supplier_item_policy p set moq_qty = 250, order_multiple = 50, supplier_item_code = 'HV-FOAM-A',
  safety_stock_method = 'statistical', service_z = 1.65, lead_time_sigma_days = 7, unit_cbm = 0.05
from public.item_master i where i.id = p.item_id and i.item_code = 'FOAM-A';

do $$ begin
  assert (select lead_time_days from public.v_supplier_item_policy_effective where item_code = 'FOAM-A') = 90, 'supplier LT';
  assert (select lead_time_days from public.v_mrp_supplier_defaults where supplier_code = 'HAVAS') = 90, 'defaults LT';
  assert (select buffer_days from public.v_mrp_supplier_defaults where supplier_code = 'HAVAS') = 0, 'buffer default 0';
  assert (select order_multiple from public.v_mrp_supplier_item_policy where item_code = 'FOAM-A') = 50, 'multiple';
  assert (select count(*) from public.v_mrp_open_purchases where supplier_code = 'HAVAS') = 1, 'open PO';
  assert (select on_hand_qty from public.v_mrp_inventory_position where item_code = 'FOAM-A') = 50, 'inventory';
  assert public.round_order_qty(200, 250, 50) = 250, 'moq';
  assert public.round_order_qty(260, 250, 50) = 300, 'multiple';
  assert public.supply_zone('2026-12-20', '2026-12-22', 30) = 'firm', 'zone firm';
  assert public.supply_zone('2026-12-20', '2027-01-21', 30) = 'reference', 'zone forecast';
  assert public.supply_zone('2026-12-20', '2026-11-21', 30) = 'locked', 'zone locked';
end $$;

-- Forecast (product level) → item demand incl. BOM explosion
insert into public.forecast_version (id, version_name, start_month, end_month, status, approved_at)
values ('55555555-0000-0000-0000-000000000001', 'FC test', '2027-01-01', '2027-12-01', 'approved', now());
insert into public.forecast_line (version_id, product_id, demand_month, statistical_qty)
select '55555555-0000-0000-0000-000000000001', p.id, m::date, 100
from public.product_master p, generate_series('2027-01-01'::date, '2027-12-01', '1 month') m
where p.product_code = 'MATT-KING';

do $$ begin
  assert (select qty from public.mrp_forecast_demand('55555555-0000-0000-0000-000000000001')
          where item_code = 'FOAM-A' and month = '2027-01') = 200, 'dependent demand 2 per mattress';
  assert (select bool_and(is_make) from public.mrp_forecast_demand('55555555-0000-0000-0000-000000000001')
          where item_code = 'MATT-KING'), 'FG flagged is_make';
end $$;

select public.start_mrp_run('2026-12-20') as run1 \gset

-- Engine output (shape of mrp-engine MrpResult), one item, three months
select public.save_mrp_result(:'run1', jsonb_build_object(
  'nextCycleDate', '2027-01-19',
  'items', jsonb_build_array(jsonb_build_object('itemCode', 'FOAM-A', 'supplierCode', 'HAVAS', 'months', jsonb_build_array(
     jsonb_build_object('month','2027-04','zone','firm','needDate','2027-04-01','arrivalDate','2027-04-01','orderByDate','2027-01-01','grossDemand',200,'plannedReceipt',250,'safetyStock',30),
     jsonb_build_object('month','2027-05','zone','reference','needDate','2027-05-01','grossDemand',200,'plannedReceipt',250),
     jsonb_build_object('month','2027-07','zone','reference','needDate','2027-07-01','grossDemand',200,'plannedReceipt',250)))),
  'alerts', jsonb_build_array(jsonb_build_object('type','expedite','severity','high','itemCode','FOAM-A','supplierCode','HAVAS','month','2027-03','qty',50,'message','Thiếu 50')),
  'supplierPlans', jsonb_build_array(jsonb_build_object('supplierCode','HAVAS','cycle','2026-12','issueDate','2026-12-20',
     'months', '[]'::jsonb, 'totals', '[]'::jsonb,
     'lines', jsonb_build_array(jsonb_build_object('itemCode','FOAM-A','supplierItemCode','HV-FOAM-A','uom','pcs','moqQty',250,'orderMultiple',50,'cells', jsonb_build_array(
        jsonb_build_object('month','2027-04','zone','firm','qty',250),
        jsonb_build_object('month','2027-05','zone','reference','qty',250),
        jsonb_build_object('month','2027-07','zone','reference','qty',250))))))
), 'test') as save1;

select id as plan1 from public.supplier_order_plan where status = 'draft' \gset

do $$ begin
  assert (select status from public.mrp_run where run_name like 'MRP 2026-12-20%') = 'completed', 'run completed';
  assert (select count(*) from public.mrp_item_month) = 3, 'item months';
  assert (select count(*) from public.mrp_alert) = 1, 'alerts';
  assert (select final_qty from public.supplier_order_plan_line where month = '2027-04-01') = 250, 'final defaults to proposed';
  assert (select amount from public.supplier_order_plan_line where month = '2027-04-01') = 3125, 'amount from policy cost';
end $$;

-- Planner override in draft is allowed
update public.supplier_order_plan_line set final_qty = 300, override_reason = 'Khuyến mãi'
where plan_id = :'plan1' and month = '2027-05-01';

-- Re-running replaces the draft (revision 2), never a locked one
select public.save_mrp_result(:'run1', (select jsonb_build_object('items','[]'::jsonb,'supplierPlans', jsonb_build_array(
  jsonb_build_object('supplierCode','HAVAS','cycle','2026-12','lines', jsonb_build_array(jsonb_build_object('itemCode','FOAM-A','cells',
    jsonb_build_array(jsonb_build_object('month','2027-04','zone','firm','qty',300)))))))));
do $$ begin
  assert (select count(*) from public.supplier_order_plan) = 1, 'draft replaced';
  assert (select revision from public.supplier_order_plan) = 1, 'revision reused when draft deleted';
end $$;
select id as plan2 from public.supplier_order_plan where status = 'draft' \gset

-- Planner cannot lock or send
do $$ begin
  begin
    perform public.lock_supplier_order_plan((select id from public.supplier_order_plan limit 1));
    raise exception 'planner should not lock';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ------------------------------------------------ as supply_admin: lock + send
reset role;
update public.user_profiles set role_key = 'supply_admin'
where user_id = '00000000-0000-0000-0000-0000000000a1';
set local role authenticated;
select public.mark_supplier_order_plan_sent(:'plan2');

do $$ begin
  assert (select status from public.supplier_order_plan) = 'sent', 'sent';
  assert (select sent_by from public.supplier_order_plan) = '00000000-0000-0000-0000-0000000000a1', 'sent_by';
  assert (select count(*) from public.v_mrp_previous_plan where supplier_code = 'HAVAS') = 1, 'previous plan view';
  begin
    update public.supplier_order_plan_line set final_qty = 1;
    raise exception 'sent lines must be read-only';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.supplier_order_plan;
    raise exception 'sent plan must not be deleted';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Next save in the same cycle creates revision 2 as a new draft; sent stays.
select public.save_mrp_result(:'run1', (select jsonb_build_object('supplierPlans', jsonb_build_array(
  jsonb_build_object('supplierCode','HAVAS','cycle','2026-12','lines', jsonb_build_array(jsonb_build_object('itemCode','FOAM-A','cells',
    jsonb_build_array(jsonb_build_object('month','2027-04','zone','firm','qty',350,'previousQty',300,'changePct',16.7)))))))));
do $$ begin
  assert (select count(*) from public.supplier_order_plan) = 2, 'sent kept + new draft';
  assert (select revision from public.supplier_order_plan where status = 'draft') = 2, 'revision 2';
end $$;
select public.save_mrp_result(:'run1', (select jsonb_build_object('supplierPlans', jsonb_build_array(
  jsonb_build_object('supplierCode','HAVAS','cycle','2026-12','lines', jsonb_build_array(
    jsonb_build_object('itemCode','MATT-KING','uom','bộ','packing',jsonb_build_object('pcsPerBale',90,'moqDefaulted',true),'components', jsonb_build_array(jsonb_build_object('itemCode','FOAM-A','qtyPer',2)),
      'cells', jsonb_build_array(jsonb_build_object('month','2027-05','zone','reference','qty',10))),
    jsonb_build_object('itemCode','HAVAS-FG','unitCost',99,'unitCbm',1.5,
      'cells', jsonb_build_array(jsonb_build_object('month','2027-05','zone','reference','qty',1)))))))));
do $$ begin
  assert (select unit_cost from public.supplier_order_plan_line l join public.item_master i on i.id=l.item_id where i.item_code='MATT-KING') = 25, 'bundle cost = 2 x 12.5';
  assert (select unit_cbm from public.supplier_order_plan_line l join public.item_master i on i.id=l.item_id where i.item_code='MATT-KING') = 0.1, 'bundle cbm = 2 x 0.05';
  assert (select components->0->>'itemCode' from public.supplier_order_plan_line l join public.item_master i on i.id=l.item_id where i.item_code='MATT-KING') = 'FOAM-A', 'components stored';
  assert (select unit_cost from public.supplier_order_plan_line l join public.item_master i on i.id=l.item_id where i.item_code='HAVAS-FG') = 99, 'engine unitCost wins';
  assert (select packing->>'pcsPerBale' from public.supplier_order_plan_line l join public.item_master i on i.id=l.item_id where i.item_code='MATT-KING') = '90', 'packing stored';
  assert (select packing from public.supplier_order_plan_line l join public.item_master i on i.id=l.item_id where i.item_code='HAVAS-FG') is null, 'no packing on normal line';
  raise notice 'OK bundle_line_cost';
end $$;
rollback;
