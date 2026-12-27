insert into dashboard_imports (id,file_name,row_count,import_status,imported_at) values
 ('00000000-0000-0000-0000-0000000000a1','old',3,'complete',now()-interval '1 day'),
 ('00000000-0000-0000-0000-0000000000b2','new',2,'uploading',now());
insert into sales_order_rows (import_id,source_row,payload) values
 ('00000000-0000-0000-0000-0000000000a1',2,'{"so":"A","orderIssued":"2025-01-04T17:00:00.000Z"}'),
 ('00000000-0000-0000-0000-0000000000a1',3,'{"so":"B","orderIssued":"2026-01-04T17:00:00.000Z"}'),
 ('00000000-0000-0000-0000-0000000000a1',4,'{"so":"C","orderIssued":null}'),
 ('00000000-0000-0000-0000-0000000000a1',5,'{"so":"D","orderIssued":"2025-12-31T17:00:00.000Z"}'),
 ('00000000-0000-0000-0000-0000000000b2',2,'{"so":"B2","orderIssued":"2026-01-05T17:00:00.000Z"}'),
 ('00000000-0000-0000-0000-0000000000b2',3,'{"so":"E","orderIssued":null}');
update dashboard_imports set import_status='complete' where id='00000000-0000-0000-0000-0000000000b2';
select row_count from dashboard_imports where id='00000000-0000-0000-0000-0000000000b2';
select payload->>'so', source_row from sales_order_rows where import_id='00000000-0000-0000-0000-0000000000b2' order by 2;
