-- Faster paged reads of one MRP run in the app (Agent 4, 2026-12-27): order=month,id per run/plan.
create index if not exists mrp_item_month_run_month_id_idx
  on public.mrp_item_month (mrp_run_id, month, id);
create index if not exists supplier_order_plan_line_plan_month_id_idx
  on public.supplier_order_plan_line (plan_id, month, id);
