import { test } from "node:test";
import assert from "node:assert/strict";
import { isoDay, modelFromName, normalizeKey, prepareSalesHistory } from "../src/salesHistory.ts";
import { runForecastFromSales } from "../src/forecastRun.ts";
import { momFactorsToIndex } from "../src/forecast.ts";

test("normalizeKey and modelFromName follow the old app", () => {
  assert.equal(normalizeKey("  ecoflex  11 \u201d  a & b "), normalizeKey("ECOFLEX 11 \u201d A&B"));
  assert.equal(modelFromName("ECOFLEX 11 QUEEN MATTRESS"), "ECOFLEX 11");
  assert.equal(modelFromName("PRES LUX 14 TWIN XL"), "PRES LUX 14");
});

test("isoDay turns a VN local midnight stored as UTC into the local date", () => {
  assert.equal(isoDay("2026-08-16T17:00:00.000Z"), "2026-08-17");
  assert.equal(isoDay("2026-08-17"), "2026-08-17");
  assert.equal(isoDay(null), null);
});

const parts = [
  { part_number: "EF11-Q", is_active: true, forecast_enabled: true, product_model_name: "EF11" },
  { part_number: "EF11-K", is_active: true, forecast_enabled: true, product_model_name: "EF11" },
  { part_number: "OLD-1", is_active: true, forecast_enabled: true, lifecycle_status: "Death" },
  { part_number: "NOFC", is_active: true, forecast_enabled: false },
];

function sale(product: string, day: string, qty: number) {
  return { product, shippedQty: qty, revenue: qty * 100, itemFulfilled: day };
}

test("prepareSalesHistory matches parts, skips zero rows and finds the last complete month", () => {
  const sales = [
    sale("EF11-Q", "2026-06-10", 30),
    sale("ef11-q ", "2026-07-05", 20), // normalised match
    sale("EF11-K", "2026-07-20", 10),
    sale("EF11-K", "2026-08-10", 99), // partial August
    { product: "EF11-K", shippedQty: 0, revenue: 0, itemFulfilled: "2026-07-01" },
    sale("UNKNOWN", "2026-07-01", 5),
    sale("OLD-1", "2026-07-01", 5),
  ];
  const p = prepareSalesHistory(sales, parts);
  assert.equal(p.dataThroughDate, "2026-08-10");
  assert.equal(p.lastCompleteMonth, "2026-07");
  assert.deepEqual(p.items.filter((i) => i.forecastEnabled).map((i) => i.itemCode).sort(), ["EF11-K", "EF11-Q"]);
  assert.equal(p.unmatchedProducts.length, 1);
  const july = p.history.filter((h) => h.month === "2026-07" && h.itemCode.startsWith("EF11"));
  assert.equal(july.reduce((a, h) => a + h.qty, 0), 30);
});

test("runForecastFromSales returns a version covering the run month onward", () => {
  const sales = [];
  for (let m = 1; m <= 7; m++) {
    const mm = String(m).padStart(2, "0");
    sales.push(sale("EF11-Q", `2026-${mm}-10`, 60), sale("EF11-K", `2026-${mm}-12`, 40));
  }
  sales.push({ product: "EF11-K", shippedQty: 0, revenue: 1, itemFulfilled: "2026-07-31" }); // data through end of July
  const v = runForecastFromSales(sales, parts, {
    runDate: "2026-12-26",
    horizonMonths: 13,
    seasonality: [1, 1, 1.6, 0.81, 0.99, 1, 1.08, 1.06, 0.91, 0.85, 1.2, 1],
    baseMethod: "cutoff_month",
  });
  assert.equal(v.cutoff_month, "2026-07");
  assert.equal(v.start_month, "2026-12");
  assert.equal(v.end_month, "2027-12");
  const months = [...new Set(v.lines.map((l) => l.month))];
  assert.equal(months[0], "2026-12");
  assert.equal(months.length, 13);
  // Model July qty 100, July factor 1.08 → base 100/1.08; Q mix 60%: March 2027 = ceil(100/1.08*0.6*1.6) = 89
  const q = v.lines.find((l) => l.item_code === "EF11-Q" && l.month === "2027-03");
  assert.equal(q?.statistical_qty, 89);
  assert.ok(v.warnings.some((w) => w.includes("cũ hơn")));
  assert.equal(v.accuracy.length, 2);
});

test("cutoff month is de-seasonalised by default; deseasonalise:false keeps the old rule", async () => {
  const { buildForecast } = await import("../src/forecast.ts");
  const history = [{ itemCode: "A", month: "2026-07", qty: 80 }];
  const items = [{ itemCode: "A", forecastEnabled: true }];
  const seasonality = [1, 1, 1, 1, 1, 1, 0.8, 1.2, 1, 1, 1, 1];
  const base = { cutoffMonth: "2026-07", horizonMonths: 2, seasonality, baseMethod: "cutoff_month" as const };
  const nw = buildForecast(history, items, base);
  assert.deepEqual(nw.map((l) => l.statisticalQty), [120, 100]); // 80/0.8 = 100 → Aug ×1.2, Sep ×1
  const old = buildForecast(history, items, { ...base, deseasonalise: false });
  assert.deepEqual(old.map((l) => l.statisticalQty), [96, 80]);
});

test("historyMappings: a new model borrows the source model's history, split by size like the screen", () => {
  const parts2 = [
    { part_number: "OLD-Q", description: "OLD MODEL QUEEN", is_active: true, forecast_enabled: false, product_model_name: "Old Model" },
    { part_number: "OLD-K", description: "OLD MODEL KING", is_active: true, forecast_enabled: false, product_model_name: "Old Model" },
    { part_number: "NEW-Q", description: "NEW MODEL QUEEN", is_active: true, forecast_enabled: true, product_model_name: "New Model" },
    { part_number: "NEW-K", description: "NEW MODEL KING", is_active: true, forecast_enabled: true, product_model_name: "New Model" },
  ];
  const sales = [];
  for (const mm of ["05", "06", "07"]) sales.push(sale("OLD-Q", `2026-${mm}-10`, 75), sale("OLD-K", `2026-${mm}-12`, 25));
  sales.push({ product: "OLD-K", shippedQty: 0, revenue: 1, itemFulfilled: "2026-07-31" });
  const v = runForecastFromSales(sales, parts2, {
    runDate: "2026-08-01", horizonMonths: 1, seasonality: Array(12).fill(1),
    historyMappings: [{ targetProduct: "new model", sourceProduct: "OLD MODEL" }],
  });
  const aug = Object.fromEntries(v.lines.map((l) => [l.item_code, l.statistical_qty]));
  // base = avg(100,100,100) = 100; mix by size from source YTD: Queen 75%, King 25%
  assert.deepEqual(aug, { "NEW-Q": 75, "NEW-K": 25 });
});

test("a target factor of 0 gives no forecast; a 0 factor on the cutoff month divides by 1", async () => {
  const { buildForecast } = await import("../src/forecast.ts");
  const seasonality = [1, 1, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1];
  const r = buildForecast([{ itemCode: "A", month: "2026-07", qty: 50 }], [{ itemCode: "A", forecastEnabled: true }],
    { cutoffMonth: "2026-07", horizonMonths: 2, seasonality, baseMethod: "cutoff_month" });
  assert.deepEqual(r.map((l) => l.statisticalQty), [0, 50]);
});

test("chain_prev_month (Louis's Excel): cutoff qty × 3-month share, then × factor month by month, no rounding", () => {
  const sales = [];
  // model: Q sells 6,6,6 and K 2,2,2 in Sep–Nov 2026 → share Q 75%, K 25%; Nov model qty 8
  for (const mm of ["09", "10", "11"]) sales.push(sale("EF11-Q", `2026-${mm}-10`, 6), sale("EF11-K", `2026-${mm}-12`, 2));
  sales.push({ product: "EF11-K", shippedQty: 0, revenue: 1, itemFulfilled: "2026-11-30" });
  const f = [1, 1.1, 1.35, 0.8, 1.15, 0.9, 1.05, 1.1, 1.2, 0.8, 1.05, 0.8];
  const v = runForecastFromSales(sales, parts, { runDate: "2026-12-27", horizonMonths: 4, seasonality: f, baseMethod: "chain_prev_month" });
  assert.equal(v.cutoff_month, "2026-11");
  const q = v.lines.filter((l) => l.item_code === "EF11-Q").map((l) => [l.month, l.statistical_qty]);
  // chain 8 × 0.75 = 6 → Dec ×0.8 = 4.8 → Jan ×1 = 4.8 → Feb ×1.1 = 5.28 → Mar ×1.35 = 7.128; each shown rounded up
  assert.deepEqual(q, [["2026-12", 5], ["2027-01", 5], ["2027-02", 6], ["2027-03", 8]]);
  const k = v.lines.find((l) => l.item_code === "EF11-K" && l.month === "2026-12");
  assert.equal(k?.statistical_qty, 2); // 1.6 → 2
});

test("seasonal_index (default): level of last 3 months ÷ index × index of the month × 12-month size mix, rounded up", () => {
  const s = [0.8, 0.8, 1.2, 1, 1, 1, 1.2, 1.2, 1, 1, 1, 0.8];
  const sales = [];
  for (const y of [2025, 2026]) for (let m = 1; m <= 12; m++) {
    if (y === 2026 && m === 12) break;
    const mm = String(m).padStart(2, "0");
    sales.push(sale("EF11-Q", `${y}-${mm}-10`, 30 * s[m - 1]), sale("EF11-K", `${y}-${mm}-12`, 10 * s[m - 1]));
  }
  sales.push({ product: "EF11-K", shippedQty: 0, revenue: 1, itemFulfilled: "2026-11-30" });
  const v = runForecastFromSales(sales, parts, { runDate: "2026-12-27", horizonMonths: 4 });
  assert.equal(v.algorithm_key, "seasonal_index_v1");
  const ix = (v.algorithm_parameters.seasonalIndex as { auto: number[] }).auto;
  assert.deepEqual(ix.map((x) => Math.round(x * 100) / 100), s); // 2025 full + 2026 Jan–Nov reproduce the pattern
  const q = v.lines.filter((l) => l.item_code === "EF11-Q").map((l) => [l.month, l.statistical_qty]);
  // level 40 (Sep–Nov ÷ index) × index × mix 75%: Dec 24, Jan 24, Feb 24, Mar 36
  assert.deepEqual(q, [["2026-12", 24], ["2027-01", 24], ["2027-02", 24], ["2027-03", 36]]);
  assert.equal(v.lines.find((l) => l.item_code === "EF11-K" && l.month === "2027-03")?.statistical_qty, 12);
  // planner override wins for that month only
  const o = runForecastFromSales(sales, parts, { runDate: "2026-12-27", horizonMonths: 4, seasonalOverrides: [null, null, null, null, null, null, null, null, null, null, null, 1] });
  assert.equal(o.lines.find((l) => l.item_code === "EF11-Q" && l.month === "2026-12")?.statistical_qty, 30);
  assert.equal(o.lines.find((l) => l.item_code === "EF11-Q" && l.month === "2027-03")?.statistical_qty, 36);
});

test("seasonal_index edge rules: no sales in 3 months → 0 + warning, sporadic → Croston/SBA, new model uses months since launch", () => {
  const p = [
    { part_number: "SP-Q", is_active: true, forecast_enabled: true, product_model_name: "SP" },
    { part_number: "DEAD-Q", is_active: true, forecast_enabled: true, product_model_name: "DEAD" },
    { part_number: "NEW-Q", is_active: true, forecast_enabled: true, product_model_name: "NEW" },
  ];
  const sales = [];
  for (const y of [2025, 2026]) for (const m of ["01", "04", "07", "10"]) sales.push(sale("SP-Q", `${y}-${m}-05`, 6));
  for (const m of ["03", "04", "05", "06", "07"]) sales.push(sale("DEAD-Q", `2026-${m}-05`, 10));
  sales.push(sale("NEW-Q", "2026-11-05", 9), { product: "NEW-Q", shippedQty: 0, revenue: 1, itemFulfilled: "2026-11-30" });
  const v = runForecastFromSales(sales, p, { runDate: "2026-12-27", horizonMonths: 2, seasonalOverrides: Array(12).fill(1) });
  const at = (c: string) => v.lines.find((l) => l.item_code === c && l.month === "2026-12")?.statistical_qty;
  assert.equal(at("DEAD-Q"), 0);
  assert.equal(at("NEW-Q"), 9); // launched in Nov: level = Nov, not Nov ÷ 3
  assert.equal(at("SP-Q"), 2); // SBA ≈ 0.95 × 6 / 3 = 1.9 → 2
  assert.ok(v.warnings.some((w) => w.startsWith("3 tháng không bán") && w.includes("DEAD")));
  assert.ok(v.warnings.some((w) => w.includes("Croston") && w.includes("SP")));
});

test("seasonal_index uses the planner's growth-vs-previous-month factors, chained into a 12-month index", () => {
  const f = [1, 1.1, 1.35, 0.8, 1.15, 0.9, 1.05, 1.1, 1.2, 0.8, 1.05, 0.8];
  const { index, product } = momFactorsToIndex(f);
  assert.equal(Math.round(product * 10000) / 10000, 1.1452);
  assert.ok(Math.abs(index.reduce((a, b) => a + b, 0) - 12) < 1e-9);
  // shape kept: Feb/Jan = 1.1 / product^(1/12); a closed chain returns to January (Jan/Dec = 1 / product^(1/12))
  const k = Math.pow(product, -1 / 12);
  assert.ok(Math.abs(index[1] / index[0] - 1.1 * k) < 1e-9);
  assert.ok(Math.abs(index[0] / index[11] - 1 * k) < 1e-9);
  const sales = [];
  for (const mm of ["09", "10", "11"]) sales.push(sale("EF11-Q", `2026-${mm}-10`, 6), sale("EF11-K", `2026-${mm}-12`, 2));
  sales.push({ product: "EF11-K", shippedQty: 0, revenue: 1, itemFulfilled: "2026-11-30" });
  const v = runForecastFromSales(sales, parts, { runDate: "2026-12-27", horizonMonths: 2, seasonality: f });
  const p = v.algorithm_parameters as { indexSource: string; seasonalIndex: { used: number[] } };
  assert.equal(p.indexSource, "planner_factors_chained_growth_vs_previous_month");
  assert.deepEqual(p.seasonalIndex.used, index.map((x) => Math.round(x * 10000) / 10000));
  // Louis 2026-12-31: factors chained as typed. Chain level Nov = 1, Oct = 1/f(Nov), Sep = 1/(f(Nov)·f(Oct));
  // level = mean(8/L9, 8/L10, 8/L11); Dec Q = level × f(Dec) × 0.75
  const lvl = (8 * 1.05 * 0.8 + 8 * 1.05 + 8) / 3;
  assert.equal(v.lines.find((l) => l.item_code === "EF11-Q" && l.month === "2026-12")?.statistical_qty, Math.ceil(lvl * 0.8 * 0.75 - 1e-9));
});

test("QA U264: add mode warns when the old model has a size the new model lacks", () => {
  const ps = [
    { part_number: "M2-QUEEN", is_active: true, forecast_enabled: true, product_model_name: "M 2.0" },
    { part_number: "M-QUEEN", is_active: true, forecast_enabled: false, lifecycle_status: "death", product_model_name: "M" },
    { part_number: "M-CKING", is_active: true, forecast_enabled: false, lifecycle_status: "death", product_model_name: "M" },
  ];
  const sales = [];
  for (const d of ["2026-09-10", "2026-10-10", "2026-11-10", "2026-11-30"]) sales.push(sale("M2-QUEEN", d, 10), sale("M-QUEEN", d, 20), sale("M-CKING", d, 3));
  const v = runForecastFromSales(sales, ps, { runDate: "2026-12-05", horizonMonths: 2, seasonality: Array(12).fill(1), historyMappings: [{ targetProduct: "M 2.0", sourceProduct: "M", mode: "add" }] });
  assert.ok(v.warnings.some((w: string) => /Cal King \(12 bán 3 tháng\)/.test(w)), v.warnings.join("\n"));
});
