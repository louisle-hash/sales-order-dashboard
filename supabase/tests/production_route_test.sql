\set ON_ERROR_STOP 1
begin;
insert into public.suppliers (supplier_code, supplier_name, source_vendor_name, order_mode, bundle_part_groups, bundle_exclude_patterns)
values ('HAVAS','Havas','Havas','bundle', array['Mattress Cover','Foam Box'], array['FR COVER%'])
on conflict (supplier_code) do update set bundle_part_groups = excluded.bundle_part_groups, bundle_exclude_patterns = excluded.bundle_exclude_patterns;
insert into public.part_master_imports (id, file_name, row_count, import_status, imported_at)
values ('00000000-0000-0000-0000-0000000000b1','p.csv',2,'complete', now() + interval '1 hour');
insert into public.part_master_rows (import_id, source_row, part_number, normalized_part_number, is_active, part_group, forecast_enabled, payload) values
 ('00000000-0000-0000-0000-0000000000b1',1,'MT-1','MT-1',true,'Mattresses',true,'{"Collection":"COLL A"}'),
 ('00000000-0000-0000-0000-0000000000b1',2,'MT-2','MT-2',true,'Mattresses',true,'{"Collection":"COLL B"}');
insert into public.item_master (item_code, item_name, item_type, base_uom, normalized_part_number, part_group, is_active)
values ('COV-1','c','raw_material','ea','COV-1','Mattress Cover',true),('FAB-1','f','raw_material','ea','FAB-1','Fabric',true);
insert into public.bom_imports (id, file_name, source_row_count, active_row_count, stored_row_count, bom_count,
  output_count, component_line_count, import_status, imported_at)
values ('00000000-0000-0000-0000-0000000000c1','b.csv',6,6,6,3,2,3,'complete', now() + interval '1 hour');
insert into public.bom_import_rows (import_id, source_row, bom_number, revision, item_type, part_number, quantity, uom, configuration_sort_order) values
 ('00000000-0000-0000-0000-0000000000c1',1,'B-AS','1','Finished Good','MT-1',1,'ea',0),
 ('00000000-0000-0000-0000-0000000000c1',2,'B-AS','1','Raw Good','FAB-1',2,'ea',1),
 ('00000000-0000-0000-0000-0000000000c1',3,'B-HV','1','Finished Good','MT-1',1,'ea',0),
 ('00000000-0000-0000-0000-0000000000c1',4,'B-HV','1','Raw Good','COV-1',1,'ea',1),
 ('00000000-0000-0000-0000-0000000000c1',5,'B2-AS','1','Finished Good','MT-2',1,'ea',0),
 ('00000000-0000-0000-0000-0000000000c1',6,'B2-AS','1','Raw Good','FAB-1',1,'ea',1);
do $$ declare r text; n int; begin
  select string_agg(bom_number||':'||bom_route, ',' order by bom_number) into r from public.v_bom_route;
  if r <> 'B-AS:as_make,B-HV:havas_btp,B2-AS:as_make' then raise exception 'routes %', r; end if;
  select count(*) into n from app_private.bom_needs_selection() where part_number = 'MT-1';
  if n <> 1 then raise exception 'MT-1 should need a pick without route'; end if;
end $$;
insert into public.production_route (collection, route) values ('coll a','havas_btp'), ('COLL B','havas_btp');
do $$ declare r text; n int; begin
  select string_agg(bom_number, ',' order by bom_number) into r from public.v_bom_route where route_ok;
  if r <> 'B-HV' then raise exception 'route_ok %', r; end if;
  select count(*) into n from app_private.bom_needs_selection() where part_number = 'MT-1';
  if n <> 0 then raise exception 'MT-1 has one BTP BOM, no pick needed'; end if;
  select string_agg(part_number||':'||route, ',') into r from app_private.bom_missing_route();
  if r <> 'MT-2:havas_btp' then raise exception 'missing %', r; end if;
  select count(*) into n from public.v_mrp_data_issues where issue_type = 'bom_btp_incomplete' and entity_code like 'MT-1 / B-HV%';
  if n <> 1 then raise exception 'B-HV lacks Foam Box, expected warning'; end if;
end $$;
-- part override wins
insert into public.production_route_item (normalized_part_number, route) values ('MT-2','as_make');
do $$ declare n int; begin
  select count(*) into n from app_private.bom_missing_route();
  if n <> 0 then raise exception 'override should clear MT-2'; end if;
end $$;
rollback;
\echo PASS
