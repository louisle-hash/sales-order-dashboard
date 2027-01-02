\set ON_ERROR_STOP 1
begin;
insert into public.suppliers (supplier_code, supplier_name, source_vendor_name) values ('HAVAS','Havas','Havas') on conflict do nothing;
insert into public.suppliers (supplier_code, supplier_name, source_vendor_name) values ('TX1','Other','Other');
insert into public.part_group_default_supplier (part_group, supplier_id) select 'Foam Box', id from public.suppliers where supplier_code='HAVAS' on conflict (part_group) do update set supplier_id = excluded.supplier_id;
insert into public.item_master (item_code, item_name, item_type, base_uom, normalized_part_number, part_group, is_buy, is_active, planning_enabled)
values ('FB-1','fb1','raw_material','ea','FB-1','Foam Box',true,true,true),
       ('FB-2','fb2','raw_material','ea','FB-2','Foam Box',true,true,true),
       ('FB-3','fb3','raw_material','ea','FB-3','Foam Box',true,true,true);
-- FB-2: two suppliers incl. Havas; FB-3: single other supplier
insert into public.supplier_item_policy (supplier_id, item_id, moq_qty, lead_time_days, is_preferred)
select s.id, i.id, 0, 0, false from public.suppliers s, public.item_master i where (i.item_code='FB-2' and s.supplier_code in ('HAVAS','TX1'));
insert into public.supplier_item_policy (supplier_id, item_id, moq_qty, lead_time_days, is_preferred)
select s.id, i.id, 0, 0, true from public.suppliers s, public.item_master i where i.item_code='FB-3' and s.supplier_code='TX1';
select app_private.apply_po_supplier_rules();
do $$ declare c text; n int; begin
  select string_agg(s.supplier_code||':'||p.is_preferred, ',' order by s.supplier_code) into c from public.supplier_item_policy p join public.suppliers s on s.id=p.supplier_id join public.item_master i on i.id=p.item_id where i.item_code='FB-1';
  if c <> 'HAVAS:true' then raise exception 'FB-1 %', c; end if;
  select string_agg(s.supplier_code||':'||p.is_preferred, ',' order by s.supplier_code) into c from public.supplier_item_policy p join public.suppliers s on s.id=p.supplier_id join public.item_master i on i.id=p.item_id where i.item_code='FB-2';
  if c <> 'HAVAS:true,TX1:false' then raise exception 'FB-2 %', c; end if;
  select string_agg(s.supplier_code||':'||p.is_preferred, ',' order by s.supplier_code) into c from public.supplier_item_policy p join public.suppliers s on s.id=p.supplier_id join public.item_master i on i.id=p.item_id where i.item_code='FB-3';
  if c <> 'TX1:true' then raise exception 'FB-3 %', c; end if;
end $$;
rollback;
\echo PASS
