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

export function buildSeries(history: SalesHistoryRow[]): Map<string, Series> {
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
  const idx = settings.baseMethod === "seasonal_index"
    ? computeSeasonalIndex(series, enabled.map((i) => i.itemCode), cutoff, settings.seasonalOverrides)
    : null;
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
    if (settings.baseMethod === "seasonal_index") {
      const own = seasonalIndexLines(series, group, borrowed ? src! : group, idx!, cutoff, months, borrowed, settings.chainFactors);
      const addKey = group[0].addModelKey;
      const addSrc = addKey ? allByModel.get(foldModel(addKey)) : undefined;
      if (addSrc?.length) addModelLines(own, series, group, addSrc, idx!, cutoff, months, settings, group[0].addShare);
      out.push(...own);
      continue;
    }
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

// ---------------------------------------------------------------------------
// seasonal_index (standard method, Louis 2026-12-27 "áp dụng phương pháp này")
//   forecast(item, X) = level(model) × index(month of X) × size mix(item), each month on its own,
//   rounded up per month.
// ---------------------------------------------------------------------------

export interface SeasonalIndex {
  /** Index per calendar month (0 = Jan) computed from actual sales; null when that month has no history. */
  auto: (number | null)[];
  /** Index actually used: the planner's override when set, else auto (1 when no history). */
  used: number[];
  overridden: boolean[];
  /** Years that fed the index and how many complete months each had. */
  years: { year: number; months: number }[];
}

/**
 * Classical multiplicative seasonal index: for each year, month qty ÷ the average month of that year,
 * then averaged over the years and scaled so the 12 months average 1. Only complete months up to the
 * cutoff are used. A year with fewer than 12 months (e.g. the current year) gets its average month from
 * the months it has, corrected by the index of the full years (so a missing low month does not inflate it).
 */
export function computeSeasonalIndex(
  series: Map<string, Series>,
  codes: string[],
  cutoff: Month,
  overrides?: (number | null)[],
): SeasonalIndex {
  const total = new Map<Month, number>();
  for (const c of codes) for (const [m, v] of series.get(c) ?? []) if (m <= cutoff) total.set(m, (total.get(m) ?? 0) + v);
  const first = [...total.keys()].filter((m) => (total.get(m) ?? 0) > 0).sort()[0];
  const years = new Map<number, Month[]>();
  if (first) for (const m of monthRange(first, cutoff)) {
    const y = Number(m.slice(0, 4));
    years.set(y, [...(years.get(y) ?? []), m]);
  }
  const T = (m: Month) => total.get(m) ?? 0;
  const ratiosFrom = (pre: number[]) => {
    const r: number[][] = Array.from({ length: 12 }, () => []);
    for (const [, ms] of years) {
      if (ms.length < 3) continue;
      const avg = sum(ms.map(T)) / sum(ms.map((m) => pre[calMonth(m) - 1]));
      if (avg > 0) for (const m of ms) r[calMonth(m) - 1].push(T(m) / avg);
    }
    return r;
  };
  // 1) preliminary index from full years only (all 1 when there is no full year yet)
  const full = [...years.values()].filter((ms) => ms.length === 12);
  let pre = Array(12).fill(1) as number[];
  if (full.length) {
    pre = Array.from({ length: 12 }, (_, i) => {
      const xs = full.map((ms) => { const avg = sum(ms.map(T)) / 12; return avg > 0 ? T(ms[i]) / avg : 1; });
      return sum(xs) / xs.length;
    });
  }
  // 2) every year with ≥ 3 months, average month corrected by the preliminary index
  const r = ratiosFrom(pre);
  const raw = r.map((xs) => (xs.length ? sum(xs) / xs.length : null));
  const have = raw.filter((x): x is number => x !== null);
  const scale = have.length ? have.length / sum(have) : 1;
  const auto = raw.map((x) => (x === null || !Number.isFinite(scale) ? null : x * scale));
  const used: number[] = [], overridden: boolean[] = [];
  for (let i = 0; i < 12; i++) {
    const o = overrides?.[i];
    const ok = o !== null && o !== undefined && Number.isFinite(Number(o)) && Number(o) >= 0;
    overridden.push(ok);
    used.push(ok ? Number(o) : auto[i] ?? 1);
  }
  return { auto, used, overridden, years: [...years].filter(([, ms]) => ms.length >= 3).map(([year, ms]) => ({ year, months: ms.length })) };
}

/**
 * Turns the planner's "growth vs previous month" factors (Jan..Dec) into a seasonal index averaging 1:
 * level Jan = 1, level m = level m-1 × f(m). The 12 factors multiply to `product`; when it is not 1 the
 * chain would not return to January (it carries a yearly trend). "spread" removes that gap evenly
 * (each step × product^(-1/12)) so the profile is pure seasonality and trend comes from the recent level.
 */
/**
 * Planner's growth factors chained over time from the cutoff (Louis 2026-12-31): level(cutoff) = 1,
 * level(m) = level(m − 1) × factor(calendar month of m); months before the cutoff go backwards (÷).
 * 0, negative or blank = 1 (same as momFactorsToIndex).
 */
export function chainLevel(f: number[], cutoff: Month): { at: (m: Month) => number; factor: (m: Month) => number } {
  const g = f.map((x) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : 1));
  const factor = (m: Month) => g[calMonth(m) - 1];
  const cache = new Map<Month, number>([[cutoff, 1]]);
  const at = (m: Month): number => {
    const hit = cache.get(m);
    if (hit !== undefined) return hit;
    let v: number;
    if (m > cutoff) v = at(addMonths(m, -1)) * factor(m);
    else v = at(addMonths(m, 1)) / factor(addMonths(m, 1));
    cache.set(m, v);
    return v;
  };
  return { at, factor };
}

export function momFactorsToIndex(f: number[], close: "spread" | "none" = "spread"): { index: number[]; product: number } {
  // 0, negative or blank = not a usable growth factor → 1 (no change vs previous month)
  const g = f.map((x) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : 1));
  const product = g.reduce((a, b) => a * b, 1);
  const step = close === "spread" && product > 0 ? Math.pow(product, -1 / 12) : 1;
  const lv: number[] = [1];
  for (let m = 1; m < 12; m++) lv.push(lv[m - 1] * g[m] * step);
  const avg = sum(lv) / 12;
  return { index: lv.map((x) => (avg > 0 ? x / avg : 1)), product };
}

/**
 * Syntetos–Boylan approximation of Croston: demand size / interval, both smoothed (α = 0.1).
 * Starts from the window's average size and average interval, so the first sale does not bias the interval.
 */
export function sbaRate(xs: number[], alpha = 0.1): number {
  const nz = xs.filter((x) => x > 0);
  if (!nz.length) return 0;
  let z = sum(nz) / nz.length, p = xs.length / nz.length, q = 1, first = true;
  for (const x of xs) {
    if (x > 0) {
      if (!first) { z += alpha * (x - z); p += alpha * (q - p); }
      first = false;
      q = 1;
    } else q++;
  }
  return (1 - alpha / 2) * (z / p);
}

/** A model (selling for ≥ 6 months) is intermittent when it sold in fewer than 10 of every 12 months since its first sale (ADI > 1.32). */
export const INTERMITTENT_MIN_MONTHS = 10;

/**
 * QA U262 add mode: forecast the added (old) model as borrowed history onto this group (size split by rank),
 * scale by share, use up the old model's stock of the same size rank first (earliest months), then add the
 * rest to the group's own lines (each month rounded up).
 */
function addModelLines(
  own: ForecastLine[],
  series: Map<string, Series>,
  group: ForecastItem[],
  src: ForecastItem[],
  idx: SeasonalIndex,
  cutoff: Month,
  months: Month[],
  settings: ForecastSettings,
  shareIn?: number,
): void {
  const share = Math.min(1, Math.max(0, shareIn ?? 1));
  if (share <= 0) return;
  const add = seasonalIndexLines(series, group, src, idx, cutoff, months, true, settings.chainFactors);
  // raw (unrounded) added qty per item and month
  const raw = new Map<string, number>();
  for (const l of add) raw.set(`${l.itemCode}|${l.month}`, Math.max(l.baseRunRate * (settings.chainFactors?.length === 12 ? chainLevel(settings.chainFactors, cutoff).at(l.month) : idx.used[calMonth(l.month) - 1]) * l.mix, 0) * share);
  // old stock per size rank, shared by the group's items of that rank
  const stockByRank = new Map<number, number>();
  for (const s of src) {
    const q = Math.max(0, settings.addSourceStock?.[s.itemCode] ?? 0);
    if (q > 0) stockByRank.set(s.sizeRank ?? 90, (stockByRank.get(s.sizeRank ?? 90) ?? 0) + q);
  }
  const count = new Map<number, number>();
  for (const it of group) count.set(it.sizeRank ?? 90, (count.get(it.sizeRank ?? 90) ?? 0) + 1);
  for (const it of group) {
    let left = (stockByRank.get(it.sizeRank ?? 90) ?? 0) / Math.max(count.get(it.sizeRank ?? 90) ?? 1, 1);
    for (const m of months) {
      let v = raw.get(`${it.itemCode}|${m}`) ?? 0;
      const use = Math.min(left, v);
      left -= use;
      v -= use;
      const q = v > 1e-9 ? Math.ceil(v - 1e-9) : 0;
      if (!q) continue;
      const line = own.find((l) => l.itemCode === it.itemCode && l.month === m);
      if (line) {
        line.statisticalQty += q;
        line.addedQty = (line.addedQty ?? 0) + q;
      }
    }
  }
}

function seasonalIndexLines(
  series: Map<string, Series>,
  group: ForecastItem[],
  src: ForecastItem[],
  idx: SeasonalIndex,
  cutoff: Month,
  months: Month[],
  borrowed: boolean,
  chainFactors?: number[],
): ForecastLine[] {
  const srcCodes = src.map((s) => s.itemCode);
  const chain = chainFactors?.length === 12 ? chainLevel(chainFactors, cutoff) : null;
  const ix = (m: Month) => (chain ? chain.at(m) : idx.used[calMonth(m) - 1]);
  const div = (m: Month) => (ix(m) > 0 ? ix(m) : 1);
  const q = (m: Month) => modelQty(series, srcCodes, m);
  const last3 = monthRange(addMonths(cutoff, -2), cutoff);
  const last12 = monthRange(addMonths(cutoff, -11), cutoff);
  const last6 = monthRange(addMonths(cutoff, -5), cutoff);
  const recent = sum(last3.map(q));
  // months since the model's first sale (a new model is not intermittent, it just started)
  const firstSale = [...new Set(srcCodes.flatMap((c) => [...(series.get(c)?.keys() ?? [])]))]
    .filter((m) => m <= cutoff && q(m) > 0).sort()[0];
  const active12 = firstSale ? last12.filter((m) => m >= firstSale) : [];
  const sold12 = active12.filter((m) => q(m) > 0).length;
  let method: ForecastLine["method"];
  let level = 0;
  if (recent <= 0) {
    method = "no_recent_sales";
  } else if (active12.length >= 6 && sold12 / active12.length < INTERMITTENT_MIN_MONTHS / 12) {
    method = "croston";
    level = sbaRate(monthRange(addMonths(cutoff, -23), cutoff).filter((m) => m >= firstSale!).map((m) => q(m) / div(m)));
  } else {
    method = "level3";
    // average of the last 3 months, counting only months since the first sale (new model launched last month → that month)
    const ms = last3.filter((m) => m >= firstSale!);
    level = sum(ms.map((m) => q(m) / div(m))) / ms.length;
  }
  // size mix over the last 12 months (borrowed: by size rank of the source model)
  const share = new Map<string, number>();
  const it12 = (code: string) => sum(last12.map((m) => series.get(code)?.get(m) ?? 0));
  if (borrowed) {
    const count = new Map<number, number>();
    for (const it of group) count.set(it.sizeRank ?? 90, (count.get(it.sizeRank ?? 90) ?? 0) + 1);
    const byRank = new Map<number, number>();
    for (const s of src) byRank.set(s.sizeRank ?? 90, (byRank.get(s.sizeRank ?? 90) ?? 0) + it12(s.itemCode));
    const L = group.map((it) => (byRank.get(it.sizeRank ?? 90) ?? 0) / Math.max(count.get(it.sizeRank ?? 90) ?? 1, 1));
    const se = sum(L);
    group.forEach((it, i) => share.set(it.itemCode, se > 0 ? L[i] / se : 1 / group.length));
  } else {
    const model12 = sum(group.map((it) => it12(it.itemCode)));
    for (const it of group) share.set(it.itemCode, model12 > 0 ? it12(it.itemCode) / model12 : 1 / group.length);
  }
  const model6 = sum(last6.map(q));
  const out: ForecastLine[] = [];
  for (const it of group) {
    const mix = share.get(it.itemCode) ?? 0;
    const sizeStopped = !borrowed && mix > 0 && model6 > 0 && sum(last6.map((m) => series.get(it.itemCode)?.get(m) ?? 0)) <= 0;
    for (const m of months) {
      const f = ix(m);
      const v = Math.max(level * f * mix, 0);
      // chained: seasonFactor = the planner's own factor for that month (growth vs previous month)
      out.push({ itemCode: it.itemCode, month: m, statisticalQty: v > 1e-9 ? Math.ceil(v - 1e-9) : 0, baseRunRate: level, mix, seasonFactor: chain ? chain.factor(m) : f, method, sizeStopped });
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
