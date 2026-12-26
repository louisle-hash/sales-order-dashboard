-- Chạy SAU khi đã chạy migrations và select public.sync_planning_master_from_imports();
-- Leadtime Havas do Louis xác nhận 20/12/2026: 90 ngày (cập nhật), buffer 0.
-- Hàng cần về kho tuần đầu tháng: planning_settings.need_day = 7 (đã là mặc định trong migration).
update public.suppliers
set supplier_code = 'HAVAS', lead_time_days = 90, buffer_days = 0
where source_vendor_name ilike 'havas%' or supplier_code = 'HAVAS';

update public.planning_settings set need_day = 7 where id;

select supplier_code, supplier_name, lead_time_days, buffer_days
from public.suppliers where supplier_code = 'HAVAS';
