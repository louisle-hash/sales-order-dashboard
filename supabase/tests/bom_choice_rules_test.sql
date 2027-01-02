-- BOM choice rules: run as postgres on a fresh copy of all migrations.
insert into part_master_imports (id,file_name,row_count,import_status) values ('00000000-0000-0000-0000-0000000000f1','p',5,'complete');
insert into part_master_rows (import_id,source_row,part_number,normalized_part_number,is_active,forecast_enabled,payload) values
 ('00000000-0000-0000-0000-0000000000f1',1,'FG-A','FG-A',true,true,'{}'),
 ('00000000-0000-0000-0000-0000000000f1',2,'FG-B','FG-B',true,true,'{}'),
 ('00000000-0000-0000-0000-0000000000f1',3,'FG-C','FG-C',true,true,'{}'),
 ('00000000-0000-0000-0000-0000000000f1',4,'SEMI','SEMI',true,false,'{}'),
 ('00000000-0000-0000-0000-0000000000f1',5,'RM','RM',true,false,'{}');
insert into bom_imports (id,file_name,source_row_count,active_row_count,stored_row_count,bom_count,output_count,component_line_count,import_status,imported_at)
values ('00000000-0000-0000-0000-0000000000f2','old',2,2,2,1,1,1,'complete',now()-interval '1 day');
insert into bom_import_rows (import_id,source_row,bom_number,revision,item_type,part_number,quantity,uom) values
 ('00000000-0000-0000-0000-0000000000f2',1,'BA','1','Finished Good','FG-A',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f2',2,'BA','1','Raw Good','RM',1,'ea');
select public.sync_planning_master_from_imports() is not null;
do $$ begin assert (select count(*) from bom_header where bom_code='BA' and status='approved')=1, 'A approved from old file'; end $$;

insert into bom_imports (id,file_name,source_row_count,active_row_count,stored_row_count,bom_count,output_count,component_line_count,import_status,imported_at)
values ('00000000-0000-0000-0000-0000000000f3','new',1,1,1,1,1,1,'complete',now());
insert into bom_import_rows (import_id,source_row,bom_number,revision,item_type,part_number,quantity,uom) values
 ('00000000-0000-0000-0000-0000000000f3',1,'BA','1','Finished Good','FG-A',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',2,'BA','1','Raw Good','RM',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',3,'BA','2','Finished Good','FG-A',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',4,'BA','2','Raw Good','RM',2,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',5,'BB','X','Finished Good','FG-B',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',6,'BB','X','Raw Good','RM',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',7,'BC','1','Finished Good','FG-C',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',8,'BC','1','Raw Good','RM',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',9,'BC','2','Finished Good','FG-C',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',10,'BC','2','Raw Good','SEMI',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',11,'BS','1','Finished Good','SEMI',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',12,'BS','1','Raw Good','RM',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',13,'BS','2','Finished Good','SEMI',1,'ea'),
 ('00000000-0000-0000-0000-0000000000f3',14,'BS','2','Raw Good','RM',3,'ea');
insert into bom_mrp_selections (output_part_number,bom_number,revision) values ('FG-B','BB','Z'),('FG-C','BC','2');
select public.sync_planning_master_from_imports() is not null;

insert into forecast_version (id,version_name,scenario,status,planning_grain,start_month,end_month)
 values ('00000000-0000-0000-0000-0000000000f4','t','base','approved','item','2027-01-01','2027-01-01');
insert into forecast_line (version_id,item_id,demand_month,statistical_qty)
 select '00000000-0000-0000-0000-0000000000f4', id, '2027-01-01', 10 from item_master where item_code in ('FG-A','FG-B','FG-C');

do $$ begin
  assert (select count(*) from bom_header where bom_code='BA' and status='approved')=0, 'A: several versions, none selected -> no BOM (old rev retired)';
  assert (select count(*) from bom_header where bom_code='BB' and status='approved')=1, 'B: single version used although stale selection';
  assert (select string_agg(revision,',') from bom_header where bom_code='BC' and status='approved')='2', 'C: selected revision only';
  assert (select count(*) from bom_header where bom_code='BS' and status='approved')=0, 'SEMI: none selected';
  assert (select string_agg(entity_code,',' order by entity_code) from v_mrp_data_issues where issue_type='bom_needs_selection')='FG-A,SEMI', 'alerts';
  assert (select bom_status from mrp_forecast_demand('00000000-0000-0000-0000-0000000000f4') where item_code='FG-A' and demand_type='independent')='needs_selection', 'A status';
  assert (select bom_versions from mrp_forecast_demand('00000000-0000-0000-0000-0000000000f4') where item_code='FG-A' and demand_type='independent')=2, 'A versions';
  assert (select bom_status from mrp_forecast_demand('00000000-0000-0000-0000-0000000000f4') where item_code='FG-B' and demand_type='independent')='ok', 'B ok';
  assert (select bom_status from mrp_forecast_demand('00000000-0000-0000-0000-0000000000f4') where item_code='SEMI' and demand_type='dependent')='needs_selection', 'SEMI dependent status';
  assert not exists (select 1 from mrp_forecast_demand('00000000-0000-0000-0000-0000000000f4') where item_code='RM' and qty=30), 'nothing exploded for A';
  raise notice 'OK bom_choice_rules';
end $$;
select item_code, demand_type, qty, bom_status, bom_versions from mrp_forecast_demand('00000000-0000-0000-0000-0000000000f4') order by 1,2;
-- U82: forecast part without any BOM -> 'missing' although is_make = false
insert into part_master_rows (import_id,source_row,part_number,normalized_part_number,is_active,forecast_enabled,payload) values
 ('00000000-0000-0000-0000-0000000000f1',6,'FG-N','FG-N',true,true,'{}');
select public.sync_planning_master_from_imports() is not null;
insert into forecast_line (version_id,item_id,demand_month,statistical_qty)
 select '00000000-0000-0000-0000-0000000000f4', id, '2027-01-01', 5 from item_master where item_code='FG-N';
do $$ begin
  assert (select bom_status from mrp_forecast_demand('00000000-0000-0000-0000-0000000000f4') where item_code='FG-N')='missing', 'FG-N missing';
  assert (select bom_status from mrp_forecast_demand('00000000-0000-0000-0000-0000000000f4') where item_code='RM') is null, 'RM null';
  raise notice 'OK bom_missing_for_forecast_parts';
end $$;
