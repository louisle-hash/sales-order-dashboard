insert into public.item_master (item_code,item_name,item_type,base_uom,normalized_part_number) values ('FVT-1','t','finished_good','ea',public.normalize_part_number('FVT-1')) on conflict do nothing;
select public.save_forecast_version('{"version_name":"A","start_month":"2026-12","end_month":"2027-12","lines":[{"item_code":"FVT-1","month":"2026-12","statistical_qty":5}]}') a \gset
select public.save_forecast_version('{"version_name":"B","start_month":"2026-12","end_month":"2027-12","lines":[{"item_code":"FVT-1","month":"2026-12","statistical_qty":6}]}') b \gset
select public.approve_forecast_version(:'a');
select public.approve_forecast_version(:'b');
select version_name, status, approved_at is not null appr from forecast_version where id in (:'a', :'b') order by 1;
