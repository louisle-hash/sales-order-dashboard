// Builds a forecast version from sales history when the planner has not uploaded one.
// Output is the JSON the database RPC save_forecast_version() stores as an approved
// forecast_version + forecast_line + forecast_item_accuracy.

import { addMonths, monthOf } from "./dates.ts";
import { backtestForecast, buildForecast, buildSeries, computeSeasonalIndex, momFactorsToIndex } from "./forecast.ts";
import { prepareSalesHistory, sizeOf, type HistoryMapping, type PartMasterRow, type SalesPayload } from "./salesHistory.ts";
import type { ForecastAccuracy, ForecastSettings, Month } from "./types.ts";

export interface ForecastRunOptions {
  runDate: string; // YYYY-MM-DD
  /** Months to cover after the run month (MRP horizon). Default 13. */
  horizonMonths?: number;
  /** 12 monthly factors (Jan..Dec) from dashboard_shared_config.forecast_settings.monthlyFactors. */
  seasonality?: number[];
  baseMethod?: ForecastSettings["baseMethod"];
  /** seasonal_index: planner's index per calendar month (forecast_settings.seasonalOverrides); null = computed from sales. */
  seasonalOverrides?: (number | null)[];
  /** Override the cutoff; default = last complete month of the sales data. */
  cutoffMonth?: Month;
  /** forecast_settings.historyMappings: new model (target) uses the history of an old model (source). */
  historyMappings?: HistoryMapping[];
  /** QA U262 add mode: FG stock per item code of the added (old) models, used up before their demand moves over. */
  addSourceStock?: Record<string, number>;
}

export interface ForecastVersionPayload {
  version_name: string;
  cutoff_month: Month;
  start_month: Month;
  end_month: Month;
  algorithm_key: string;
  algorithm_parameters: Record<string, unknown>;
  data_through_date: string | null;
  lines: { item_code: string; month: Month; statistical_qty: number; base_run_rate: number; mix: number; season_factor: number }[];
  accuracy: { item_code: string; wmape: number | null; error_std_dev: number; bias: number; months_tested: number }[];
  warnings: string[];
}

function monthsBetween(a: Month, b: Month): number {
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return (by - ay) * 12 + (bm - am);
}

export function runForecastFromSales(
  sales: SalesPayload[],
  parts: PartMasterRow[],
  opts: ForecastRunOptions,
): ForecastVersionPayload {
  const warnings: string[] = [];
  const prep = prepareSalesHistory(sales, parts, opts.historyMappings);
  const cutoff = opts.cutoffMonth ?? prep.lastCompleteMonth;
  if (!cutoff) throw new Error("Không có dữ liệu bán hàng hợp lệ để tính forecast.");
  if (!prep.items.some((i) => i.forecastEnabled)) throw new Error("Part Master chưa có mã nào bật Forecast (forecast_enabled).");

  const runMonth = monthOf(opts.runDate);
  const horizon = opts.horizonMonths ?? 13;
  const endMonth = addMonths(runMonth, horizon - 1);
  const horizonFromCutoff = Math.max(1, monthsBetween(cutoff, endMonth));
  const baseMethod = opts.baseMethod ?? "seasonal_index";
  const seasonality = opts.seasonality?.length === 12 ? opts.seasonality.map(Number) : Array(12).fill(1);
  if (baseMethod !== "seasonal_index" && opts.seasonality?.length !== 12) warnings.push("Chưa có hệ số mùa vụ, dùng 1 cho mọi tháng.");
  // Louis 2026-12-27: the seasonal index comes from his configured factors (growth vs previous month, given by
  // Sales), chained into a 12-month profile; the index computed from sales is kept only as a reference.
  const mom = baseMethod === "seasonal_index" && opts.seasonality?.length === 12 ? momFactorsToIndex(seasonality, "spread") : null;
  const seasonalOverrides = opts.seasonalOverrides ?? mom?.index;
  if (mom && seasonality.some((x) => !(Number.isFinite(x) && x > 0)))
    warnings.push("Có hệ số mùa vụ bằng 0 hoặc trống; tháng đó được tính như 1 (không đổi so với tháng trước).");
  if (baseMethod === "seasonal_index" && !seasonalOverrides)
    warnings.push("Chưa cài hệ số mùa vụ, dùng chỉ số tự tính từ bán hàng.");

  const gap = monthsBetween(cutoff, runMonth);
  if (gap > 2) warnings.push(`Dữ liệu bán chỉ đến tháng ${cutoff}, cũ hơn ${gap} tháng so với ngày chạy. Nên nạp dữ liệu bán mới.`);
  if (prep.dataThroughDate && prep.lastCompleteMonth && prep.dataThroughDate.slice(0, 7) !== prep.lastCompleteMonth)
    warnings.push(`Tháng ${prep.dataThroughDate.slice(0, 7)} chưa đủ (dữ liệu đến ${prep.dataThroughDate}), không dùng làm tháng chốt.`);
  const unmatchedQty = prep.unmatchedProducts.reduce((a, b) => a + b.qty, 0);
  if (prep.unmatchedProducts.length)
    warnings.push(`${prep.unmatchedProducts.length} mã bán không khớp Part Master (tổng ${Math.round(unmatchedQty)}), bị bỏ qua.`);

  // QA U264 q1: "add" mode spreads an old-model size that the new model lacks over the new model's other sizes
  // (same as borrowed history). Say so, with the size and the old model's sales of the last 3 months.
  {
    const last3 = new Set([addMonths(cutoff, -2), addMonths(cutoff, -1), cutoff]);
    const sold = new Map<string, number>();
    for (const h of prep.history) if (last3.has(h.month)) sold.set(h.itemCode, (sold.get(h.itemCode) ?? 0) + h.qty);
    const fold = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();
    const targets = new Map<string, { add: string; ranks: Set<number> }>();
    for (const it of prep.items) {
      if (!it.addModelKey || !it.modelKey) continue;
      const t = targets.get(it.modelKey) ?? { add: it.addModelKey, ranks: new Set<number>() };
      t.ranks.add(it.sizeRank ?? 90);
      targets.set(it.modelKey, t);
    }
    for (const [model, t] of targets) {
      const miss = new Map<number, number>();
      for (const it of prep.items) if (it.modelKey && fold(it.modelKey) === fold(t.add) && !t.ranks.has(it.sizeRank ?? 90) && (sold.get(it.itemCode) ?? 0) > 0)
        miss.set(it.sizeRank ?? 90, (miss.get(it.sizeRank ?? 90) ?? 0) + (sold.get(it.itemCode) ?? 0));
      if (miss.size) {
        const label = (r: number) => prep.items.find((i) => fold(i.modelKey ?? "") === fold(t.add) && (i.sizeRank ?? 90) === r)?.itemCode ?? String(r);
        const txt = [...miss].map(([r, q]) => `${sizeOf(label(r)).label} (${Math.round(q)} bán 3 tháng)`).join(", ");
        warnings.push(`Cộng nhu cầu ${t.add} vào ${model}: ${model} không có cỡ ${txt}; nhu cầu các cỡ này được chia vào các cỡ còn lại của ${model}.`);
      }
    }
  }

  const settings: ForecastSettings = {
    cutoffMonth: cutoff,
    horizonMonths: horizonFromCutoff,
    seasonality,
    baseMethod,
    seasonalOverrides,
    // Louis 2026-12-31: his factors are applied chained, exactly as typed (no yearly gap closing)
    ...(mom ? { chainFactors: seasonality } : {}),
    ...(opts.addSourceStock ? { addSourceStock: opts.addSourceStock } : {}),
    backtestMonths: 6,
  };
  const all = buildForecast(prep.history, prep.items, settings);
  const forecast = all.filter((l) => l.month >= runMonth);
  let seasonalIndex: ReturnType<typeof computeSeasonalIndex> | null = null;
  if (baseMethod === "seasonal_index") {
    const enabledCodes = prep.items.filter((i) => i.forecastEnabled).map((i) => i.itemCode);
    seasonalIndex = computeSeasonalIndex(buildSeries(prep.history), enabledCodes, cutoff, seasonalOverrides);
    if (!seasonalOverrides && !seasonalIndex.years.some((y) => y.months === 12))
      warnings.push("Chưa có đủ 12 tháng bán hàng, chỉ số mùa vụ tự tính còn thô; nên nhập chỉ số tay trong Cài đặt Forecast.");
    const modelOf = new Map(prep.items.map((i) => [i.itemCode, i.modelKey ?? i.itemCode]));
    const pick = (f: (l: (typeof all)[number]) => boolean, key: (c: string) => string) =>
      [...new Set(all.filter(f).map((l) => key(l.itemCode)))].sort();
    const quiet = pick((l) => l.method === "no_recent_sales", (c) => modelOf.get(c)!);
    if (quiet.length)
      warnings.push(`3 tháng không bán (forecast = 0, có thể đã ngưng hoặc hết hàng): ${quiet.length} model: ${quiet.join(", ")}.`);
    const sporadic = pick((l) => l.method === "croston", (c) => modelOf.get(c)!);
    if (sporadic.length)
      warnings.push(`Bán lác đác (tính theo Croston/SBA): ${sporadic.length} model: ${sporadic.join(", ")}.`);
    const stopped = pick((l) => !!l.sizeStopped, (c) => c);
    if (stopped.length)
      warnings.push(`Size không bán 6 tháng dù model vẫn bán, nên cân nhắc tắt Forecast: ${stopped.length} mã: ${stopped.join(", ")}.`);
  }
  const accuracy: ForecastAccuracy[] = backtestForecast(prep.history, prep.items, settings);

  return {
    version_name: `Auto ${runMonth} (sales to ${cutoff})`,
    cutoff_month: cutoff,
    start_month: runMonth,
    end_month: endMonth,
    algorithm_key: baseMethod === "seasonal_index" ? "seasonal_index_v1" : baseMethod === "chain_prev_month" ? "excel_chain_prev_month" : `old_dashboard_${baseMethod}`,
    algorithm_parameters: baseMethod === "seasonal_index"
      ? {
          baseMethod,
          formula: "level(model) × seasonal index(month) × size mix(item), each month on its own, rounded up",
          level: "average of the last 3 complete months, each ÷ its own index; Croston/SBA (α 0.1) when the model sold in < 10 of 12 months; 0 when nothing sold in the last 3 months",
          mixWindowMonths: 12,
          seasonalIndex: seasonalIndex && {
            auto: seasonalIndex.auto.map((x) => (x === null ? null : Math.round(x * 10000) / 10000)),
            used: seasonalIndex.used.map((x) => Math.round(x * 10000) / 10000),
            overridden: seasonalIndex.overridden,
              years: seasonalIndex.years,
          },
          indexSource: opts.seasonalOverrides ? "seasonal_overrides" : mom ? "planner_factors_chained_growth_vs_previous_month" : "computed_from_sales",
          plannerFactors: mom ? seasonality : null,
          plannerFactorsProduct: mom ? Math.round(mom.product * 10000) / 10000 : null,
          chainClose: mom ? "none (Louis 2026-12-31): factors chained from the cutoff exactly as typed; forecast = level × chain × mix" : null,
          historyMappings: opts.historyMappings ?? [],
          cutoffMonth: cutoff,
          backtestMonths: 6,
        }
      : { seasonality, historyMappings: opts.historyMappings ?? [], baseMethod, deseasonalise: baseMethod !== "chain_prev_month", factorMeaning: baseMethod === "chain_prev_month" ? "growth_vs_previous_month" : "relative_to_average_month", cutoffMonth: cutoff, backtestMonths: 6 },
    data_through_date: prep.dataThroughDate,
    lines: forecast.map((l) => ({
      item_code: l.itemCode,
      month: l.month,
      statistical_qty: l.statisticalQty,
      base_run_rate: Math.round(l.baseRunRate * 10000) / 10000,
      mix: Math.round(l.mix * 1e6) / 1e6,
      season_factor: Math.round(l.seasonFactor * 10000) / 10000,
    })),
    accuracy: accuracy.map((a) => ({
      item_code: a.itemCode,
      wmape: a.wmape === null ? null : Math.round(a.wmape * 1e6) / 1e6,
      error_std_dev: Math.round(a.errorStdDev * 10000) / 10000,
      bias: Math.round(a.bias * 10000) / 10000,
      months_tested: a.monthsTested,
    })),
    warnings,
  };
}
