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
