-- U112/U113/U115/U116: latest-PO price and preferred supplier (re-evaluated), person edits kept, data issues.
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000f1');
insert into public.item_master (item_code, item_name, item_type, base_uom, normalized_part_number, is_buy, is_active, planning_enabled)
values ('TST-A','A','raw_material','ea','TST-A',true,true,true), ('TST-B','B','raw_material','ea','TST-B',true,true,true);
insert into public.suppliers (supplier_code, supplier_name, source_vendor_name) values ('TS1','Sup One','Sup One'), ('TS2','Sup Two','Sup Two');
insert into public.purchase_order_imports (id, file_name, row_count, import_status, imported_at)
values ('00000000-0000-0000-0000-0000000000a1','old.csv',2,'complete', now() - interval '1 day'),
       ('00000000-0000-0000-0000-0000000000a2','new.csv',3,'complete', now());
insert into public.purchase_order_rows (import_id, source_row, po_number, source_status_id, scheduled_date, payload) values
 ('00000000-0000-0000-0000-0000000000a1',1,'P1',60,'2026-01-01','{"partNumber":"TST-A","vendorName":"Sup One","unitPrice":5}'),
 ('00000000-0000-0000-0000-0000000000a1',2,'P1',60,'2026-01-01','{"partNumber":"TST-B","vendorName":"Sup Two","unitPrice":6}'),
 ('00000000-0000-0000-0000-0000000000a2',1,'P2',10,'2026-11-01','{"partNumber":"TST-A","vendorName":"Sup Two","unitPrice":7,"remainingQuantity":3}'),
 ('00000000-0000-0000-0000-0000000000a2',2,'P3',10,'2026-12-01','{"partNumber":"TST-A","vendorName":"Sup Two","unitPrice":8,"remainingQuantity":3}'),
 ('00000000-0000-0000-0000-0000000000a2',3,'P4',10,'2026-12-01','{"partNumber":"NOPE-1","vendorName":"Sup Two","unitPrice":1,"remainingQuantity":2}');
insert into public.supplier_item_policy (supplier_id, item_id, unit_cost, is_preferred, lead_time_days)
select s.id, i.id, 1, false, 0 from public.suppliers s, public.item_master i where s.supplier_code in ('TS1','TS2') and i.item_code in ('TST-A','TST-B');
-- TST-B: a person chose TS1 (latest PO is TS2)
update public.supplier_item_policy p set is_preferred = true, updated_by = '00000000-0000-0000-0000-0000000000f1'
 from public.suppliers s, public.item_master i where s.id=p.supplier_id and i.id=p.item_id and s.supplier_code='TS1' and i.item_code='TST-B';

do $$ declare n int; begin
  select count(*) into n from public.v_mrp_data_issues where issue_type='item_multiple_suppliers_no_preferred' and entity_code='TST-A';
  if n <> 1 then raise exception 'expected TST-A no-preferred issue, got %', n; end if;
  select count(*) into n from public.v_mrp_data_issues where issue_type='open_po_item_not_found' and entity_code='P4 / NOPE-1';
  if n <> 1 then raise exception 'expected P4 not-found issue, got %', n; end if;
end $$;

create temp table chk as select 1;
create or replace function pg_temp.pol(sc text, ic text) returns record language sql as $$
  select p.is_preferred, p.unit_cost from public.supplier_item_policy p join public.suppliers s on s.id=p.supplier_id
  join public.item_master i on i.id=p.item_id where s.supplier_code=sc and i.item_code=ic $$;

select app_private.apply_po_supplier_rules();
do $$ declare a boolean; c numeric; begin
  select is_preferred, unit_cost into a, c from public.supplier_item_policy p join public.suppliers s on s.id=p.supplier_id join public.item_master i on i.id=p.item_id where s.supplier_code='TS2' and i.item_code='TST-A';
  if not (a and c = 8) then raise exception 'A/TS2 should be preferred at 8: % %', a, c; end if;
  select is_preferred, unit_cost into a, c from public.supplier_item_policy p join public.suppliers s on s.id=p.supplier_id join public.item_master i on i.id=p.item_id where s.supplier_code='TS1' and i.item_code='TST-A';
  if not (not a and c = 5) then raise exception 'A/TS1 should not be preferred, price 5: % %', a, c; end if;
  select is_preferred, unit_cost into a, c from public.supplier_item_policy p join public.suppliers s on s.id=p.supplier_id join public.item_master i on i.id=p.item_id where s.supplier_code='TS1' and i.item_code='TST-B';
  if not (a and c = 1) then raise exception 'B/TS1 person choice changed: % %', a, c; end if;
  select is_preferred into a from public.supplier_item_policy p join public.suppliers s on s.id=p.supplier_id join public.item_master i on i.id=p.item_id where s.supplier_code='TS2' and i.item_code='TST-B';
  if a then raise exception 'B/TS2 must stay not preferred'; end if;
end $$;

-- U115: a newer PO from TS1 moves TST-A back to TS1
insert into public.purchase_order_imports (id, file_name, row_count, import_status, imported_at)
values ('00000000-0000-0000-0000-0000000000a3','newer.csv',1,'complete', now() + interval '1 minute');
insert into public.purchase_order_rows (import_id, source_row, po_number, source_status_id, scheduled_date, payload) values
 ('00000000-0000-0000-0000-0000000000a3',1,'P5',10,'2027-01-15','{"partNumber":"TST-A","vendorName":"Sup One","unitPrice":5.5,"remainingQuantity":1}');
select app_private.apply_po_supplier_rules();
do $$ declare n int; begin
  select count(*) into n from public.supplier_item_policy p join public.suppliers s on s.id=p.supplier_id join public.item_master i on i.id=p.item_id
   where i.item_code='TST-A' and p.is_preferred and s.supplier_code='TS1';
  if n <> 1 then raise exception 'TST-A should move to TS1'; end if;
  select count(*) into n from public.supplier_item_policy p join public.item_master i on i.id=p.item_id where i.item_code='TST-A' and p.is_preferred;
  if n <> 1 then raise exception 'TST-A must have exactly one preferred, got %', n; end if;
end $$;

-- Trigger: a person's edit is stamped, a sync write is not
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
update public.supplier_item_policy set moq_qty = 10 where item_id = (select id from public.item_master where item_code='TST-A');
do $$ begin
  if exists (select 1 from public.supplier_item_policy p join public.item_master i on i.id=p.item_id where i.item_code='TST-A' and p.updated_by is null)
  then raise exception 'person edit not stamped'; end if; end $$;
rollback;
\echo PASS po_supplier_rules_test
