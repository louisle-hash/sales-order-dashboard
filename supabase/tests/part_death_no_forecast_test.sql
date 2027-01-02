insert into part_master_imports (id,file_name,row_count,import_status,imported_at) values ('00000000-0000-0000-0000-0000000000d1','d',2,'uploading',now());
insert into part_master_rows (import_id,source_row,part_number,normalized_part_number,is_active,forecast_enabled,lifecycle_status,payload) values
 ('00000000-0000-0000-0000-0000000000d1',2,'A','A',true,true,'death','{"Forecast":"Yes"}'),
 ('00000000-0000-0000-0000-0000000000d1',3,'B','B',true,true,null,'{"Forecast":"Yes"}');
update part_master_rows set lifecycle_status='death' where import_id='00000000-0000-0000-0000-0000000000d1' and part_number='B';
do $$ begin
  if exists (select 1 from part_master_rows where import_id='00000000-0000-0000-0000-0000000000d1' and (forecast_enabled or payload->>'Forecast'<>'')) then raise exception 'FAIL death keeps forecast'; end if;
  raise notice 'OK part_death_no_forecast';
end $$;
