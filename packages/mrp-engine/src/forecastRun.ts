// Builds a forecast version from sales history when the planner has not uploaded one.
// Output is the JSON the database RPC save_forecast_version() stores as an approved
// forecast_version + forecast_line + forecast_item_accuracy.

import { addMonths, monthOf } from "./dates.ts";
import { backtestForecast, buildForecast } from "./forecast.ts";
import { prepareSalesHistory, type HistoryMapping, type PartMasterRow, type SalesPayload } from "./salesHistory.ts";
import type { ForecastAccuracy, ForecastSettings, Month } from "./types.ts";

export interface ForecastRunOptions {
  runDate: string; // YYYY-MM-DD
  /** Months to cover after the run month (MRP horizon). Default 13. */
  horizonMonths?: number;
  /** 12 monthly factors (Jan..Dec) from dashboard_shared_config.forecast_settings.monthlyFactors. */
  seasonality?: number[];
  baseMethod?: ForecastSettings["baseMethod"];
  /** Override the cutoff; default = last complete month of the sales data. */
  cutoffMonth?: Month;
  /** forecast_settings.historyMappings: new model (target) uses the history of an old model (source). */
  historyMappings?: HistoryMapping[];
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
  const seasonality = opts.seasonality?.length === 12 ? opts.seasonality.map(Number) : Array(12).fill(1);
  if (opts.seasonality?.length !== 12) warnings.push("Chưa có hệ số mùa vụ, dùng 1 cho mọi tháng.");

  const gap = monthsBetween(cutoff, runMonth);
  if (gap > 2) warnings.push(`Dữ liệu bán chỉ đến tháng ${cutoff}, cũ hơn ${gap} tháng so với ngày chạy. Nên nạp dữ liệu bán mới.`);
  if (prep.dataThroughDate && prep.lastCompleteMonth && prep.dataThroughDate.slice(0, 7) !== prep.lastCompleteMonth)
    warnings.push(`Tháng ${prep.dataThroughDate.slice(0, 7)} chưa đủ (dữ liệu đến ${prep.dataThroughDate}), không dùng làm tháng chốt.`);
  const unmatchedQty = prep.unmatchedProducts.reduce((a, b) => a + b.qty, 0);
  if (prep.unmatchedProducts.length)
    warnings.push(`${prep.unmatchedProducts.length} mã bán không khớp Part Master (tổng ${Math.round(unmatchedQty)}), bị bỏ qua.`);

  const settings: ForecastSettings = {
    cutoffMonth: cutoff,
    horizonMonths: horizonFromCutoff,
    seasonality,
    baseMethod: opts.baseMethod ?? "chain_prev_month",
    backtestMonths: 6,
  };
  const forecast = buildForecast(prep.history, prep.items, settings).filter((l) => l.month >= runMonth);
  const accuracy: ForecastAccuracy[] = backtestForecast(prep.history, prep.items, settings);

  return {
    version_name: `Auto ${runMonth} (sales to ${cutoff})`,
    cutoff_month: cutoff,
    start_month: runMonth,
    end_month: endMonth,
    algorithm_key: settings.baseMethod === "chain_prev_month" ? "excel_chain_prev_month" : `old_dashboard_${settings.baseMethod}`,
    algorithm_parameters: { seasonality, historyMappings: opts.historyMappings ?? [], baseMethod: settings.baseMethod, deseasonalise: settings.baseMethod !== "chain_prev_month", factorMeaning: settings.baseMethod === "chain_prev_month" ? "growth_vs_previous_month" : "relative_to_average_month", cutoffMonth: cutoff, backtestMonths: 6 },
    data_through_date: prep.dataThroughDate,
    lines: forecast.map((l) => ({
      item_code: l.itemCode,
      month: l.month,
      statistical_qty: l.statisticalQty,
      base_run_rate: Math.round(l.baseRunRate * 10000) / 10000,
      mix: Math.round(l.mix * 1e6) / 1e6,
      season_factor: l.seasonFactor,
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
