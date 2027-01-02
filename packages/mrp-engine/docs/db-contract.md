# Forecast & MRP engine: database contract (for Agent 2)

> 2026-12-20 update (Louis): ONE lead time per supplier, declared by the planner (item override allowed), optional buffer. No material-commit lead time, no committed zone, no tolerance. Zones: locked / firm (PO for the nearest order month) / reference (forecast). Final schema and names: /mnt/project-files/supply-planning-db/ (v_mrp_supplier_defaults.lead_time_days, buffer_days; v_mrp_supplier_item_policy.lead_time_days_override, buffer_days). Result keys per month: needDate, arrivalDate, orderByDate. Alert types: expedite, excess, missing_policy, missing_lead_time. The tables below are the original proposal; where they differ, the schema folder wins.

The engine (`src/`) is pure TypeScript with no I/O. A Supabase Edge Function `mrp-run`
loads the inputs below, calls `runMrp()`, and writes the outputs in one transaction
(or via an RPC `save_mrp_result(jsonb)`). Types are in `src/types.ts`; names below
are the proposed columns. Agent 2 owns the final DDL; tell Agent 3 about any rename.

## Inputs (read)

| Engine field | Source table → columns | Notes |
|---|---|---|
| `SupplierDefaults` | **supplier_defaults** (new, 1 row per supplier): supplier_id, production_days, transit_days, material_days, buffer_days, committed_tolerance_pct, container_cbm | Havas: 30 / 60 / 45 / 10 / 15 |
| `SupplierItemPolicy` | **supplier_item_policy** (add columns): supplier_item_code, production_days, transit_days, material_days, buffer_days, committed_tolerance_pct (all nullable = use supplier default), moq_qty, order_multiple (rename/alias of lot_size_qty), safety_stock_method (`fixed`/`days_of_cover`/`statistical`), safety_stock_qty, safety_stock_days, service_z, lead_time_sigma_days, forecast_error_pct, unit_cbm, unit_cost, is_preferred | The old `lead_time_days` becomes production+transit; keep it as a generated column for the old app |
| `forecast` | **forecast_line** where version status = `approved` for the cycle: item_id, demand_month, final_qty | Product-level lines must be exploded through BOM first (item-level demand) |
| `ForecastAccuracy` | **forecast_item_accuracy** (new): version_id, item_id, wmape, error_std_dev, bias, months_tested | Written by the forecast step (`backtestForecast`) |
| `OpenSalesDemand` | sales_order_rows (status In Progress / Issued) grouped by item, scheduled month | Remaining qty |
| `InventoryPosition` | inventory_balance: on_hand_qty, allocated_qty, quality_hold_qty (sum over warehouses in scope) | |
| `OpenPurchaseLine` | purchase_order_line + header: po_number, supplier, item, ordered_qty − received_qty, **eta_date** | Need ETA at OUR warehouse. If only ETD/due date exists, loader adds transit + buffer |
| `PreviousPlanLine` | **supplier_order_plan_line** of the latest plan with status `locked`/`sent` per supplier | qty = final (planner-approved) qty, not the proposal |
| `MrpSettings` | **planning_cycle** (new): cycle_month, run_date, cycle_days (30), horizon_months (13), need_day (1), demand_rule (`max`), backorders (true), excess_cover_months (3), honor_commitments (true) | |

## Outputs (write)

| Engine output | Target table | Columns |
|---|---|---|
| run header | **mrp_run** | planning_cycle_id, forecast_version_id, parameters (settings jsonb), status, completed_at |
| `ItemPlan.months[]` | **mrp_item_month** (new, or extend mrp_recommendation) | mrp_run_id, item_id, supplier_id, month, zone (`locked`/`firm`/`committed`/`reference`), need_date, port_arrival_date, etd_date, order_by_date, commit_by_date, gross_demand, forecast_qty, open_sales_qty, scheduled_receipts, projected_before_plan, net_requirement, planned_receipt, projected_end, safety_stock, shortage, previous_qty, change_pct, commitment_floor_applied |
| `MrpAlert[]` | **mrp_alert** (new) | mrp_run_id, type, severity, item_id, supplier_id, month, qty, message |
| `SupplierPlan` | **supplier_order_plan** | planning_cycle_id, supplier_id, mrp_run_id, status (`draft` → `locked` → `sent`), issue_date, committed_tolerance_pct, locked_by, locked_at, sent_at |
| `SupplierPlan.lines[].cells[]` | **supplier_order_plan_line** | plan_id, item_id, month, zone, proposed_qty, final_qty (planner override, default = proposed), previous_qty, change_pct, over_tolerance, override_reason |

Rules the DB should enforce:
- A `locked`/`sent` supplier_order_plan and its lines are read-only (trigger or RLS).
- Only `supply_admin` can lock/send; `planner` can edit `final_qty` while `draft`.
- Re-running MRP for a cycle replaces the `draft` plan but never a locked one.

## Excel export
`src/exportXlsx.ts` → `supplierPlanXlsxBuffer(plan)` (exceljs). Can run in the Edge Function
(`npm:exceljs`) or in the browser. Sheets: Order Plan, Key Dates, Changes vs last cycle,
Open POs - confirm ETA.

## Auto forecast from sales history (forecast-run, added 2026-12-26)

Edge Function `forecast-run` (POST `{runDate?, horizonMonths?=13, dryRun?}`, caller's JWT) reads:
- latest `dashboard_imports` with `import_status='complete'` → `sales_order_rows` of that import only
  (payload fields product, description, shippedQty, revenue, itemFulfilled, orderFulfilled, orderIssued);
- latest complete `part_master_imports` → `part_master_rows`;
- `dashboard_shared_config.forecast_settings.monthlyFactors` (12 seasonality factors).

Rule = old dashboard (see src/salesHistory.ts, src/forecast.ts). Cutoff = last complete month of the sales data.

Needed from DB (Agent 2): `save_forecast_version(p_payload jsonb) returns uuid`, security invoker, role planner+, one transaction:
- insert `forecast_version` (version_name, scenario 'auto', status 'approved' or 'draft' per policy, planning_grain 'item_month',
  start_month/end_month = first day of payload months, algorithm_key, algorithm_parameters ⊕ {cutoff_month, data_through_date, source, engine_version, warnings},
  source_import_id = payload.source.sales_import_id);
- `forecast_line` per payload.lines: item_id from `item_master` by item_code (= part_number; match normalized_part_number),
  demand_month = month||'-01', statistical_qty, final_qty = statistical_qty, override_qty null;
- `forecast_item_accuracy` per payload.accuracy (wmape, error_std_dev, bias, months_tested);
- item codes not in item_master: skip and return them (or create via the part-master sync first).
