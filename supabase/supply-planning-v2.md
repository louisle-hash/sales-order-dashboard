# Supply Planning v2 — Database & Backend (Agent 2)

Dự án Supabase: **American Star Sales Supply Chain** (`qkomdvikqfptfdhbedny`).
4 migration **chỉ thêm mới** (không xoá bảng, không đổi cột cũ), chạy lại nhiều lần vẫn an toàn.
Module Phân tích bán hàng và Quản trị hệ thống không bị ảnh hưởng.

| File | Nội dung |
|---|---|
| `20261220100000_supply_planning_master_data.sql` | `planning_settings`; leadtime trên `suppliers` + override trên `supplier_item_policy`; `inbound_supply`; `purchase_order_line.eta_date` |
| `20261220100100_supply_planning_mrp_contract.sql` | `planning_cycle`, `forecast_item_accuracy`, `mrp_item_month`, `mrp_alert`, `supplier_order_plan` + `_line` (draft → locked → sent, khoá chỉ đọc) |
| `20261220100200_supply_planning_api.sql` | Views đầu vào cho engine, `start_mrp_run`, `save_mrp_result(jsonb)`, `fail_mrp_run`, lock/unlock/sent, view export |
| `20261220100300_supply_planning_sync_from_imports.sql` | `sync_planning_master_from_imports()` đổ dữ liệu từ import Fishbowl (Part, BOM, PO) |
| `20261220100400_planning_template_import.sql` | `import_planning_template(jsonb)` nạp file mẫu Excel 7 sheet; bảng `open_sales_demand` + view `v_mrp_open_sales` |
| `tests/supply_planning_smoke_test.sql` | Test end-to-end (rollback). Đã chạy đạt trên Postgres 16; đã chỉnh theo quy tắc 1 leadtime. |

## Quy tắc leadtime (Louis chốt 20/12/2026)
- Mỗi NCC có **1 leadtime** do Louis khai báo: `suppliers.lead_time_days`. Havas: 90 ngày (Louis cập nhật 20/12).
- Mã hàng nào khác NCC thì ghi đè bằng `supplier_item_policy.lead_time_days_override` (để trống = dùng leadtime NCC).
- `buffer_days` là tuỳ chọn, mặc định 0.
- Không có leadtime mua vật tư, không có vùng "cam kết". NCC tự chịu rủi ro mua vật tư theo hợp đồng.
- Các cột khác trên policy: `supplier_item_code`, `moq_qty`, `order_multiple`, `safety_stock_*`, `unit_cbm`, `unit_cost`, `is_preferred`.

## Vùng (zone) theo tháng hàng về kho
```
need_date     = đầu tháng + need_day - 1
arrival_date  = need_date - buffer
order_by_date = arrival_date - leadtime NCC
locked    : order_by_date đã qua         → chỉ còn PO đang về, cần xúc tiến
firm      : order_by_date < chu kỳ sau   → PO (tháng đặt hàng gần nhất)
reference : các tháng sau                 → Forecast
```

## Hợp đồng với Agent 3 (engine, Edge Function `mrp-run`)
| Engine | Đọc từ |
|---|---|
| SupplierDefaults | `v_mrp_supplier_defaults` |
| SupplierItemPolicy | `v_mrp_supplier_item_policy` |
| forecast | `mrp_forecast_demand(version_id)` (đã nổ BOM; bỏ dòng `is_make`) |
| ForecastAccuracy | bảng `forecast_item_accuracy` |
| InventoryPosition | `v_mrp_inventory_position` |
| OpenPurchaseLine | `v_mrp_open_purchases` (PO Fishbowl + PO trong app) |
| PreviousPlanLine | `v_mrp_previous_plan` |
| MrpSettings | `mrp_run.parameters` (do `start_mrp_run` tạo từ `planning_cycle`) |

Luồng: `start_mrp_run(run_date)` → đọc các view → chạy engine → `save_mrp_result(run_id, MrpResult JSON nguyên bản, engine_version)` (ghi `mrp_item_month`, `mrp_alert`, bản nháp `supplier_order_plan`; một transaction) → lỗi thì `fail_mrp_run(run_id, error)`.

## Hợp đồng với Agent 4 (UI)
- Trước khi chạy: `v_mrp_data_issues`. Sau mỗi lần import Part/BOM/PO: `sync_planning_master_from_imports()`.
- Màn MRP: `mrp_item_month`, `mrp_alert`.
- Kế hoạch NCC: sửa `supplier_order_plan_line.final_qty` + `override_reason` khi còn `draft`. `lock_supplier_order_plan`, `unlock_supplier_order_plan`, `mark_supplier_order_plan_sent` (chỉ admin/supply_admin).
- Xuất Excel: `v_supplier_order_plan_export` (nhãn PO/Forecast, proposed/final/previous, % thay đổi, giá trị, CBM).

## Nạp file mẫu Excel (Mau_nap_du_lieu_MRP.xlsx)
UI đọc file (SheetJS, tiêu đề dòng 4, dữ liệu từ dòng 5), đổi tên cột sang khoá JSON (xem đầu file migration 100400), sheet Forecast chuyển sang dạng dọc (mã, tháng, SL), rồi gọi:
- `import_planning_template(payload, p_dry_run => true)` → chỉ kiểm tra, trả `errors[]` gồm sheet, row, field, message (tiếng Việt) và `warnings[]`.
- `import_planning_template(payload, p_dry_run => false)` → ghi. Có lỗi thì không ghi gì.
- Tham số `p_create_missing_items => true` để tự tạo mã chưa có trong danh mục (mặc định báo lỗi).
- Kết quả: NCC upsert (nhận lại NCC đã đồng bộ từ Fishbowl qua "Tên trong Fishbowl"), policy upsert, Forecast tạo **phiên bản mới đã duyệt** (MRP dùng bản mới nhất), BOM tạo revision mới và đánh obsolete bản cũ, Tồn kho và PO đang về **thay toàn bộ**, Đơn bán đang mở thay bản nạp trước.
- "Thống kê" dùng hệ số phục vụ mặc định z = 1,65 (≈95%).

## Bảo mật
RLS bật trên mọi bảng mới. Đọc: tài khoản active. Ghi: `admin`, `supply_admin`, `planner`. Settings, khoá, mở khoá, gửi kế hoạch NCC: chỉ `admin`/`supply_admin` (trigger kiểm tra). Kế hoạch đã khoá/gửi: không sửa/xoá được. `anon` không có quyền. Views `security_invoker`, RPC `SECURITY INVOKER`; Edge Function dùng service role.

## Cách áp dụng
1. Chạy `kiem-tra-truoc-khi-migrate.sql` trong SQL Editor (chỉ đọc) để xác nhận các bảng cũ có đủ.
2. Áp dụng 4 migration theo thứ tự (Supabase CLI `supabase db push` từ repo mới, hoặc dán vào SQL Editor).
3. `select public.sync_planning_master_from_imports();` một lần để đổ master data, rồi chạy `seed-havas.sql` (Havas 90 ngày, buffer 0).
4. Khai báo leadtime cho từng NCC (`suppliers.lead_time_days`).

## Giả định đang dùng (đổi được, chờ Louis xác nhận)
- Buffer 0 ngày, hàng cần về kho ngày 7 hằng tháng (need_day = 7), chu kỳ đặt hàng 30 ngày, horizon 13 tháng.
- Mã thành phẩm có BOM = tự sản xuất (`is_make`), không có BOM = mua.
- PO đang mở = trạng thái Fishbowl 10/20/40, loại dòng 10/11/30.
- Bảng `inventory_imports` / `inventory_import_rows` có trên production nhưng thiếu trong migrations repo cũ; migration 1 chỉ tạo nếu chưa có.
