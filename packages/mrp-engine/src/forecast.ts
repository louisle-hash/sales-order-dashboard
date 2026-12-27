// Statistical forecast. Default method reproduces the old dashboard's rule:
//   Part forecast = Model base run-rate × Part mix × Seasonality factor(month), rounded up.
//   - base (cutoff_month): model actual in the cutoff month; if 0, the average of the
//     positive months among the last 3 months (cutoff-2..cutoff).
//   - mix: part YTD / model YTD; if no YTD, trailing 12 months; else equal split.
//   - borrowed history (historyModelKey): base = 3-month average of the history model.
// avg3 / avg6 are alternatives that smooth noise (optionally de-seasonalised).

import { addMonths, calMonth, monthRange } from "./dates.ts";
import type {
  ForecastAccuracy,
  ForecastItem,
  ForecastLine,
  ForecastSettings,
  Month,
  SalesHistoryRow,
} from "./types.ts";

type Series = Map<Month, number>;

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function buildSeries(history: SalesHistoryRow[]): Map<string, Series> {
  const out = new Map<string, Series>();
  for (const r of history) {
    if (!Number.isFinite(r.qty)) continue;
    const s = out.get(r.itemCode) ?? new Map<Month, number>();
    s.set(r.month, (s.get(r.month) ?? 0) + r.qty);
    out.set(r.itemCode, s);
  }
  return out;
}

function modelQty(series: Map<string, Series>, codes: string[], m: Month): number {
  return sum(codes.map((c) => series.get(c)?.get(m) ?? 0));
}

function seasonOf(settings: ForecastSettings, m: Month): number {
  const f = Number(settings.seasonality[calMonth(m) - 1]);
  return Number.isFinite(f) && f > 0 ? f : 1;
}

function baseRunRate(
  series: Map<string, Series>,
  codes: string[],
  cutoff: Month,
  settings: ForecastSettings,
  borrowed: boolean,
): number {
  // Louis 2026-12-27: factors are relative to the average month, so each history month is
  // de-seasonalised (qty ÷ its own factor) before it becomes the base; the target month's factor
  // is applied later. deseasonalise: false restores the old dashboard rule (raw cutoff qty).
  const deseason = settings.deseasonalise !== false;
  const q = (m: Month) => {
    const v = modelQty(series, codes, m);
    return deseason ? v / seasonOf(settings, m) : v;
  };
  if (borrowed) {
    const last3 = monthRange(addMonths(cutoff, -2), cutoff).map(q);
    return sum(last3) / 3;
  }
  if (settings.baseMethod === "cutoff_month") {
    const cut = q(cutoff);
    if (cut > 0) return cut;
    const pos = monthRange(addMonths(cutoff, -2), cutoff).map(q).filter((x) => x > 0);
    return pos.length ? sum(pos) / pos.length : 0;
  }
  const n = settings.baseMethod === "avg3" ? 3 : 6;
  const months = monthRange(addMonths(cutoff, -(n - 1)), cutoff);
  const vals = months.map(q);
  return sum(vals) / n;
}

function mixOf(series: Map<string, Series>, item: string, codes: string[], cutoff: Month): number {
  if (codes.length <= 1) return 1;
  const ytd = monthRange(`${cutoff.slice(0, 4)}-01`, cutoff);
  const t12 = monthRange(addMonths(cutoff, -11), cutoff);
  for (const window of [ytd, t12]) {
    const model = sum(window.map((m) => modelQty(series, codes, m)));
    if (model > 0) return sum(window.map((m) => series.get(item)?.get(m) ?? 0)) / model;
  }
  return 1 / codes.length;
}

/** Forecast every enabled item for horizonMonths after cutoffMonth. */
export function buildForecast(
  history: SalesHistoryRow[],
  items: ForecastItem[],
  settings: ForecastSettings,
): ForecastLine[] {
  return forecastFrom(buildSeries(history), items, settings, settings.cutoffMonth);
}

function forecastFrom(
  series: Map<string, Series>,
  items: ForecastItem[],
  settings: ForecastSettings,
  cutoff: Month,
): ForecastLine[] {
  const enabled = items.filter((i) => i.forecastEnabled !== false);
  const byModel = new Map<string, string[]>();
  for (const it of enabled) {
    const k = it.modelKey ?? it.itemCode;
    byModel.set(k, [...(byModel.get(k) ?? []), it.itemCode]);
  }
  // all items (enabled or not) of a model, used for borrowed history
  const allByModel = new Map<string, string[]>();
  for (const it of items) {
    const k = it.modelKey ?? it.itemCode;
    allByModel.set(k, [...(allByModel.get(k) ?? []), it.itemCode]);
  }

  const out: ForecastLine[] = [];
  const months = monthRange(addMonths(cutoff, 1), addMonths(cutoff, settings.horizonMonths));
  for (const it of enabled) {
    const modelKey = it.modelKey ?? it.itemCode;
    const codes = byModel.get(modelKey)!;
    const borrowed = !!it.historyModelKey && allByModel.has(it.historyModelKey);
    const baseCodes = borrowed ? allByModel.get(it.historyModelKey!)! : codes;
    const base = baseRunRate(series, baseCodes, cutoff, settings, borrowed);
    const mix = borrowed ? 1 / codes.length : mixOf(series, it.itemCode, codes, cutoff);
    for (const m of months) {
      const f = seasonOf(settings, m);
      const raw = Math.max(base * mix * f, 0);
      out.push({
        itemCode: it.itemCode,
        month: m,
        statisticalQty: raw > 0 ? Math.ceil(raw - 1e-9) : 0,
        baseRunRate: base,
        mix,
        seasonFactor: f,
      });
    }
  }
  return out;
}

/**
 * Backtest: for each of the last N months, forecast it one month ahead using only
 * data up to the month before, and compare with the actual. Gives WMAPE and the
 * error standard deviation used by statistical safety stock.
 */
export function backtestForecast(
  history: SalesHistoryRow[],
  items: ForecastItem[],
  settings: ForecastSettings,
): ForecastAccuracy[] {
  const series = buildSeries(history);
  const n = settings.backtestMonths ?? 6;
  const errors = new Map<string, { e: number[]; a: number[] }>();
  for (let k = n; k >= 1; k--) {
    const target = addMonths(settings.cutoffMonth, -k + 1);
    const cut = addMonths(target, -1);
    const lines = forecastFrom(series, items, { ...settings, horizonMonths: 1 }, cut);
    for (const l of lines) {
      const actual = series.get(l.itemCode)?.get(target) ?? 0;
      const rec = errors.get(l.itemCode) ?? { e: [], a: [] };
      rec.e.push(l.statisticalQty - actual);
      rec.a.push(actual);
      errors.set(l.itemCode, rec);
    }
  }
  return [...errors.entries()].map(([itemCode, { e, a }]) => {
    const absErr = sum(e.map(Math.abs));
    const act = sum(a);
    const mean = sum(e) / e.length;
    return {
      itemCode,
      wmape: act > 0 ? absErr / act : null,
      errorStdDev: Math.sqrt(sum(e.map((x) => x * x)) / e.length), // RMSE: includes bias
      bias: mean,
      monthsTested: e.length,
    };
  });
}
