# mrp-engine — Forecast & MRP (2 lead times) for the supply-planning app

Pure TypeScript, no I/O. Runs in Node 22+ (type stripping), Deno / Supabase Edge Functions, or the browser.

- `src/forecast.ts`  statistical forecast (old dashboard rule: model run-rate × part mix × seasonality, rounded up) + backtest error
- `src/mrp.ts`       monthly netting, safety stock, MOQ/multiple, one declared lead time per supplier (item override), zones locked / firm PO / forecast, alerts
- `src/supplierPlan.ts` one rolling document per supplier per cycle
- `src/exportXlsx.ts` Excel file for the supplier (exceljs)
- `src/loader.ts`    maps rows of Agent 2's views (`v_mrp_*`, `mrp_forecast_demand`) to MrpInput
- `supabase/functions/mrp-run/` Edge Function: start_mrp_run → views → runMrp → save_mrp_result (caller's JWT; passes `deno check`). When moved into the app repo, keep the relative import to `src/` or copy `src/` to `supabase/functions/_shared/mrp-engine/`.
- `docs/db-contract.md` tables the Edge Function reads/writes (final schema: /mnt/project-files/supply-planning-db/)
- `

```
npm install
npm run typecheck && npm test
node 
```
