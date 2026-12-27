-- run as postgres on a fresh copy of all migrations
insert into part_master_imports (id,file_name,row_count,import_status,imported_at) values ('00000000-0000-0000-0000-0000000000e1','p',2,'complete',now()+interval '1 day');
insert into part_master_rows (import_id,source_row,part_number,normalized_part_number,is_active,forecast_enabled,lifecycle_status,payload) values
 ('00000000-0000-0000-0000-0000000000e1',2,'LIVE-1',public.normalize_part_number('LIVE-1'),true,true,null,'{}'),
 ('00000000-0000-0000-0000-0000000000e1',3,'DEAD-1',public.normalize_part_number('DEAD-1'),true,false,'death','{}');
insert into item_master (item_code,item_name,item_type,base_uom,normalized_part_number) values
 ('LIVE-1','Live','finished_good','ea',public.normalize_part_number('LIVE-1')),
 ('DEAD-1','Dead','finished_good','ea',public.normalize_part_number('DEAD-1'));
insert into forecast_version (id,version_name,scenario,status,planning_grain,start_month,end_month)
 values ('00000000-0000-0000-0000-0000000000e2','t','base','approved','item','2027-01-01','2027-01-01');
insert into forecast_line (version_id,item_id,demand_month,statistical_qty)
 select '00000000-0000-0000-0000-0000000000e2', id, '2027-01-01', 10 from item_master where item_code in ('LIVE-1','DEAD-1');
do $$ begin
  if not app_private.item_is_death((select id from item_master where item_code='DEAD-1')) then raise exception 'FAIL death not detected'; end if;
  if app_private.item_is_death((select id from item_master where item_code='LIVE-1')) then raise exception 'FAIL live flagged'; end if;
  if exists (select 1 from mrp_forecast_demand('00000000-0000-0000-0000-0000000000e2') where item_code='DEAD-1') then raise exception 'FAIL death in MRP demand'; end if;
  if not exists (select 1 from mrp_forecast_demand('00000000-0000-0000-0000-0000000000e2') where item_code='LIVE-1') then raise exception 'FAIL live missing'; end if;
  raise notice 'OK forecast_skip_death_parts';
end $$;
