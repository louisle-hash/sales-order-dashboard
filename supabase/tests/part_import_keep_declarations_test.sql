insert into part_master_imports (id,file_name,row_count,import_status,imported_at) values
 ('00000000-0000-0000-0000-0000000000c1','old',2,'complete',now()-interval '1 hour'),
 ('00000000-0000-0000-0000-0000000000c2','new',3,'uploading',now());
insert into part_master_rows (import_id,source_row,part_number,normalized_part_number,is_active,part_group,industry,declared_category,lifecycle_status,forecast_enabled,product_model_name,payload) values
 ('00000000-0000-0000-0000-0000000000c1',2,'A &amp;amp; B',public.normalize_part_number('A &amp;amp; B'),true,'G1','Mattress','CAT1','death',true,'MODEL A','{"Ngành":"NM","Forecast":"Yes","Danh mục đã khai báo":"CAT1"}'),
 ('00000000-0000-0000-0000-0000000000c1',3,'P2',public.normalize_part_number('P2'),true,'G1','Foam','CAT2',null,true,'M2','{"Forecast":"Yes"}'),
 ('00000000-0000-0000-0000-0000000000c2',2,'A & B',public.normalize_part_number('A & B'),true,'G2',null,null,null,false,'A','{"Forecast":""}'),
 ('00000000-0000-0000-0000-0000000000c2',3,'P2',public.normalize_part_number('P2'),true,'G1',null,'NEWCAT',null,false,'P2','{"Forecast":"No"}'),
 ('00000000-0000-0000-0000-0000000000c2',4,'P3',public.normalize_part_number('P3'),true,'G1',null,null,null,false,'P3','{}');
update part_master_imports set import_status='complete' where id='00000000-0000-0000-0000-0000000000c2';
select part_number, part_group, industry, declared_category, lifecycle_status, forecast_enabled, product_model_name, payload->>'Ngành' ng
from part_master_rows where import_id='00000000-0000-0000-0000-0000000000c2' order by source_row;
-- U64 siblings
select app_private.part_model_key('RIVA MEDIUM 13" m Mattress-CKING') k1, app_private.part_model_key('RIVA MEDIUM 13" m Mattress-KING') k2, app_private.part_model_key('Group B Foundation-SPLIT') k3, app_private.part_model_key('TWILIGHT FIRM 12" SPLIT HEAD Mattress-QUEEN') k4;
insert into part_master_imports (id,file_name,row_count,import_status,imported_at) values ('00000000-0000-0000-0000-0000000000c3','new2',2,'uploading',now()+interval '1 min');
insert into part_master_rows (import_id,source_row,part_number,normalized_part_number,is_active,part_group,product_model_name,payload) values
 ('00000000-0000-0000-0000-0000000000c3',2,'P2',public.normalize_part_number('P2'),true,'G1','M2X','{}'),
 ('00000000-0000-0000-0000-0000000000c3',3,'P2 Mattress-CKING',public.normalize_part_number('P2 Mattress-CKING'),true,'G1','P2','{}');
update part_master_rows set part_number='P2 Mattress-KING', normalized_part_number=public.normalize_part_number('P2 Mattress-KING') where import_id='00000000-0000-0000-0000-0000000000c2' and part_number='P2';
update part_master_rows set part_number='P2 Mattress-KING', normalized_part_number=public.normalize_part_number('P2 Mattress-KING') where import_id='00000000-0000-0000-0000-0000000000c3' and part_number='P2';
update part_master_imports set import_status='complete' where id='00000000-0000-0000-0000-0000000000c3';
select part_number, product_model_name, payload->>'Product Model' pm from part_master_rows where import_id='00000000-0000-0000-0000-0000000000c3' order by source_row;
-- within file
insert into part_master_imports (id,file_name,row_count,import_status,imported_at) values ('00000000-0000-0000-0000-0000000000c4','new3',4,'uploading',now()+interval '2 min');
insert into part_master_rows (import_id,source_row,part_number,normalized_part_number,is_active,part_group,forecast_enabled,product_model_name,payload) values
 ('00000000-0000-0000-0000-0000000000c4',2,'ZED 10" Mattress-KING',public.normalize_part_number('ZED 10" Mattress-KING'),true,'Mattresses',true,'ZED 10"','{}'),
 ('00000000-0000-0000-0000-0000000000c4',3,'ZED 10" Mattress-QUEEN',public.normalize_part_number('ZED 10" Mattress-QUEEN'),true,'Mattresses',false,'ZED 10"','{}'),
 ('00000000-0000-0000-0000-0000000000c4',4,'ZED 10" Mattress-CKING',public.normalize_part_number('ZED 10" Mattress-CKING'),true,'Mattresses',false,'ZED 10" -CKING','{}'),
 ('00000000-0000-0000-0000-0000000000c4',5,'QPAD-Z-CKING',public.normalize_part_number('QPAD-Z-CKING'),true,'Mattress Cover',false,'QPAD-Z-CKING','{}'),
 ('00000000-0000-0000-0000-0000000000c4',6,'QPAD-Z-KING',public.normalize_part_number('QPAD-Z-KING'),true,'Mattress Cover',false,'QPAD-Z','{}');
update part_master_imports set import_status='complete' where id='00000000-0000-0000-0000-0000000000c4';
select part_number, product_model_name, forecast_enabled from part_master_rows where import_id='00000000-0000-0000-0000-0000000000c4' order by source_row;
