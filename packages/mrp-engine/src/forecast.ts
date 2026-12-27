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

/** Factor applied to a forecast month: 0 means no forecast that month; missing / not finite / negative counts as 1. */
function seasonOf(settings: ForecastSettings, m: Month): number {
  const f = Number(settings.seasonality[calMonth(m) - 1]);
  return Number.isFinite(f) && f >= 0 ? f : 1;
}
/** Divisor used to de-seasonalise history: anything not above 0 counts as 1. */
function seasonDivisor(settings: ForecastSettings, m: Month): number {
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
    return deseason ? v / seasonDivisor(settings, m) : v;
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

/** Accent-free upper-case model key (screen's fold / legacy op). */
export const foldModel = (s: string) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Z0-9]+/gi, " ").trim().replace(/\s+/g, " ").toUpperCase();

function forecastFrom(
  series: Map<string, Series>,
  items: ForecastItem[],
  settings: ForecastSettings,
  cutoff: Month,
): ForecastLine[] {
  const enabled = items.filter((i) => i.forecastEnabled !== false);
  const byModel = new Map<string, ForecastItem[]>();
  for (const it of enabled) {
    const k = it.modelKey ?? it.itemCode;
    byModel.set(k, [...(byModel.get(k) ?? []), it]);
  }
  // all items (enabled or not) of a model, keyed by folded model name, used for borrowed history
  const allByModel = new Map<string, ForecastItem[]>();
  for (const it of items) {
    const k = foldModel(it.modelKey ?? it.itemCode);
    allByModel.set(k, [...(allByModel.get(k) ?? []), it]);
  }
  const upTo = (code: string) => {
    let t = 0;
    for (const [m, v] of series.get(code) ?? []) if (m <= cutoff) t += v;
    return t;
  };
  const ytd = monthRange(`${cutoff.slice(0, 4)}-01`, cutoff);
  const t12 = monthRange(addMonths(cutoff, -11), cutoff);

  const out: ForecastLine[] = [];
  const months = monthRange(addMonths(cutoff, 1), addMonths(cutoff, settings.horizonMonths));
  for (const [modelKey, group] of byModel) {
    const codes = group.map((i) => i.itemCode);
    const hist = group[0].historyModelKey;
    const src = hist ? allByModel.get(foldModel(hist)) : undefined;
    // Same rule as the Forecast screen: borrow only when the source model has sales up to the cutoff.
    const borrowed = !!src?.length && sum(src.map((s) => upTo(s.itemCode))) > 0;
    const baseCodes = borrowed ? src!.map((s) => s.itemCode) : codes;
    const base = baseRunRate(series, baseCodes, cutoff, settings, borrowed);
    let mixFor: (it: ForecastItem) => number;
    if (borrowed) {
      // Split by size: source qty of the same size rank (YTD → trailing 12), shared by target items of that rank.
      const srcQty = (ms: Month[]) => sum(ms.map((m) => modelQty(series, baseCodes, m)));
      const window = srcQty(ytd) > 0 ? ytd : srcQty(t12) > 0 ? t12 : null;
      const count = new Map<number, number>();
      for (const it of group) count.set(it.sizeRank ?? 90, (count.get(it.sizeRank ?? 90) ?? 0) + 1);
      const L = new Map<string, number>();
      if (window) {
        const byRank = new Map<number, number>();
        for (const s of src!) {
          const r = s.sizeRank ?? 90;
          byRank.set(r, (byRank.get(r) ?? 0) + sum(window.map((m) => series.get(s.itemCode)?.get(m) ?? 0)));
        }
        for (const it of group) L.set(it.itemCode, (byRank.get(it.sizeRank ?? 90) ?? 0) / Math.max(count.get(it.sizeRank ?? 90) ?? 1, 1));
      }
      const se = sum([...L.values()]);
      mixFor = (it) => (se > 0 ? (L.get(it.itemCode) ?? 0) / se : 1 / Math.max(group.length, 1));
    } else {
      mixFor = (it) => mixOf(series, it.itemCode, codes, cutoff);
    }
    void modelKey;
    if (settings.baseMethod === "chain_prev_month") {
      // Louis's Excel: share over the 3 months ending at the cutoff; model qty of the cutoff month;
      // first month × its factor, then each month = previous month × its factor (chained). No rounding.
      const last3 = monthRange(addMonths(cutoff, -2), cutoff);
      const shareCodes = borrowed ? src! : group;
      const modelNow = modelQty(series, baseCodes, cutoff);
      const model3 = sum(last3.map((m) => modelQty(series, baseCodes, m)));
      const share = new Map<string, number>();
      if (borrowed) {
        // borrowed history: share by size rank of the source model, spread over target items of that rank
        const count = new Map<number, number>();
        for (const it of group) count.set(it.sizeRank ?? 90, (count.get(it.sizeRank ?? 90) ?? 0) + 1);
        const byRank = new Map<number, number>();
        for (const s of shareCodes) byRank.set(s.sizeRank ?? 90, (byRank.get(s.sizeRank ?? 90) ?? 0) + sum(last3.map((m) => series.get(s.itemCode)?.get(m) ?? 0)));
        for (const it of group) share.set(it.itemCode, model3 > 0 ? (byRank.get(it.sizeRank ?? 90) ?? 0) / Math.max(count.get(it.sizeRank ?? 90) ?? 1, 1) / model3 : 0);
      } else {
        for (const it of group) share.set(it.itemCode, model3 > 0 ? sum(last3.map((m) => series.get(it.itemCode)?.get(m) ?? 0)) / model3 : 0);
      }
      for (const it of group) {
        const mix = share.get(it.itemCode) ?? 0;
        let v = modelNow * mix;
        for (const m of months) {
          const f = seasonOf(settings, m);
          v = Math.max(v * f, 0);
          // Louis 2026-12-27: show/save each month rounded UP to a whole unit (0.1 → 1); the chain itself stays unrounded.
          out.push({ itemCode: it.itemCode, month: m, statisticalQty: v > 1e-9 ? Math.ceil(v - 1e-9) : 0, baseRunRate: modelNow, mix, seasonFactor: f });
        }
      }
      continue;
    }
    for (const it of group) {
      const mix = mixFor(it);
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
