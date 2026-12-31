// Part-level sales forecast 2026–2027, ported 1:1 from legacy g5 (used by Forecasting, Demand and MRP).
import type { SalesRow } from "./sales";
import type { PartRow } from "./partMaster";
import { buildForecast as engineForecast, computeSeasonalIndex, buildSeries, momFactorsToIndex, chainLevel } from "../../../packages/mrp-engine/src/forecast.ts";
import { addMonths, fold, modelOf, monthRange, partResolver, saleDate, sizeOf, sum, ymOf, type ForecastSettingsData } from "./supplyCommon";

export interface Cell { month: string; qty: number; revenue: number; kind: "actual" | "forecast" }
export interface ForecastLine {
  key: string; industry: string; category: string; productName: string; modelName: string; partNumber: string; description: string; uom: string;
  sizeLabel: string; sizeRank: number; sparse: boolean; discontinued: boolean; collectionBaseQty: number; sizeMix: number; mixSource: string;
  historySourceProduct?: string; historySourceApplied: boolean; cells: Cell[];
  /** last day this part shipped (own sales only, yyyy-mm-dd; '' = never) */
  lastSale?: string;
  /** Standard method (Louis 2026-12-27, engine seasonal_index): level of the model, how it was found, item mix over 12 months, ASP */
  level: number; method: "level3" | "croston" | "no_recent_sales"; sizeStopped: boolean; asp: number;
  /** formula inputs for the Excel export: item (or size-share) qty and model qty over the last 12 months */
  part12: number; model12: number;
}
interface Acc { partNumber: string; description: string; uom: string; industry: string; category: string; productName: string; modelName: string; discontinued: boolean; monthly: Record<string, { qty: number; revenue: number }>; lastSale?: string }
/** Louis 2026-12-27: parts with sales in the last 3 complete months that get no forecast (Khai tử / Forecast off / inactive), to cross-check */
/** Louis 2026-12-27: parts still forecast (active, Forecast on, not Khai tử) with no sales in the last 3 complete months -> proposed Khai tử */
export interface RetireCandidate { key: string; collection: string; partNumber: string; description: string; uom: string; modelName: string; lifecycleStatus: string; lastSale: string; monthsSince: number | null; neverSold: boolean; qtyBefore: number; fc12: number; method: string; sizeStopped: boolean }
export interface MissedPart { key: string; partNumber: string; description: string; uom: string; modelName: string; lifecycleStatus: string; forecastEnabled: boolean; isActive: boolean; notInPartMaster?: boolean; qty: number[]; lastSale: string }

/** finished goods by name when no industry is declared (U56/U63) */
const FG_NAME = /mattress|foundation|low\s*profile/i;

export function buildForecast(rows: SalesRow[], parts: PartRow[], settings: ForecastSettingsData, now = new Date()) {
  const thisMonth = ymOf(now);
  // dataMonth = last month with sales (actuals shown up to here, may still be running).
  // cutoff = last COMPLETE month, the base of the forecast, same rule as the engine (salesHistory lastCompleteMonth; U24).
  let maxDay = "";
  for (const r of rows) { const d = saleDate(r); if (!d || (r.shippedQty === 0 && r.revenue === 0)) continue; const m = ymOf(d); if (m > thisMonth) continue; const k = `${m}-${String(d.getDate()).padStart(2, "0")}`; if (k > maxDay) maxDay = k; }
  const dataMonth = maxDay ? maxDay.slice(0, 7) : thisMonth;
  const dim = new Date(Number(dataMonth.slice(0, 4)), Number(dataMonth.slice(5, 7)), 0).getDate();
  const runningMonth = maxDay && Number(maxDay.slice(8, 10)) < dim ? dataMonth : "";
  const cutoff = runningMonth ? addMonths(dataMonth, -1) : dataMonth;
  // U33: same horizon as forecast-run (run month + 12), never shorter than 2026–2027.
  const lastTarget = addMonths(thisMonth, 12) > "2027-12" ? addMonths(thisMonth, 12) : "2027-12", targetMonths = monthRange("2026-01", lastTarget);
  const res = partResolver(parts);
  const eligible = parts.filter((p) => p.isActive && p.forecastEnabled && p.lifecycleStatus !== "death");
  const all = new Map<string, Acc>();
  for (const p of parts) {
    const uom = p.uom || "—", model = p.productModelName || modelOf(p.partNumber) || modelOf(p.description) || p.consolidatedProductName || p.partNumber;
    all.set(`${p.partNumber}|||${uom}`, { partNumber: p.partNumber, description: p.description || p.partNumber, uom, industry: p.industry || "", category: p.declaredCategory || "Chưa khai báo", productName: p.consolidatedProductName || model || p.partNumber, modelName: model, discontinued: false, monthly: {} });
  }
  const unmatched = new Map<string, { description: string; uom: string; monthly: Record<string, number>; lastSale: string }>();
  const chosen = new Map<string, Acc>();
  for (const p of eligible) { const k = `${p.partNumber}|||${p.uom || "—"}`, a = all.get(k); if (a) chosen.set(k, a); }
  for (const r of rows) {
    const d = saleDate(r);
    if (!d || (r.shippedQty === 0 && r.revenue === 0)) continue;
    const m = ymOf(d);
    if (m > dataMonth) continue;
    const p = res.resolve(r.product, r.description);
    if (!p) {
      if (r.shippedQty > 0) { const u = (unmatched.get(r.product) || unmatched.set(r.product, { description: r.description, uom: r.uom || "—", monthly: {}, lastSale: "" }).get(r.product))!; u.monthly[m] = (u.monthly[m] || 0) + r.shippedQty; const day = `${m}-${String(d.getDate()).padStart(2, "0")}`; if (day > u.lastSale) u.lastSale = day; }
      continue;
    }
    const a = all.get(`${p.partNumber}|||${p.uom || r.uom || "—"}`);
    if (!a) continue;
    const c = (a.monthly[m] ||= { qty: 0, revenue: 0 });
    c.qty += r.shippedQty; c.revenue += r.revenue;
    if (r.shippedQty > 0) { const day = `${m}-${String(d.getDate()).padStart(2, "0")}`; if (!a.lastSale || day > a.lastSale) a.lastSale = day; }
  }
  const missedMonths = monthRange(addMonths(cutoff, -2), cutoff), missed: MissedPart[] = [], seen = new Set<string>();
  let missedLeftOut = 0, missedDeath = 0; /* Louis 2026-12-27: Khai tử = no forecast, so sold Khai tử parts are not a miss */ /* U57: materials / services sold but left out of the list */
  // finished goods only: same industry as the parts that are forecast (Mattress), or marked Khai tử; materials / services left out
  const fgIndustries = new Set(eligible.map((p) => p.industry).filter(Boolean));
  for (const p of parts) {
    const k = `${p.partNumber}|||${p.uom || "—"}`, a = all.get(k);
    if (!a || chosen.has(k) || seen.has(k)) continue;
    const sold3 = missedMonths.some((m) => (a.monthly[m]?.qty || 0) > 0);
    if ((p.partType && !/^inventory$/i.test(p.partType)) || (p.lifecycleStatus !== "death" && !(p.industry ? fgIndustries.has(p.industry) : FG_NAME.test(`${p.partNumber} ${p.description}`)))) { if (sold3) missedLeftOut++; continue; }
    seen.add(k);
    if (p.lifecycleStatus === "death") { if (sold3) missedDeath++; continue; }
    const qty = missedMonths.map((m) => a.monthly[m]?.qty || 0);
    if (qty.some((v) => v > 0)) missed.push({ key: k, partNumber: p.partNumber, description: a.description, uom: a.uom, modelName: a.modelName, lifecycleStatus: p.lifecycleStatus, forecastEnabled: p.forecastEnabled, isActive: p.isActive, qty, lastSale: a.lastSale || "" });
  }
  // U56: sold codes that match no Part Master row get no forecast either; finished goods decided by name (no industry for them)
  for (const [code, u] of unmatched) {
    const qty = missedMonths.map((m) => u.monthly[m] || 0);
    if (!qty.some((v) => v > 0)) continue;
    if (!FG_NAME.test(`${code} ${u.description}`)) { missedLeftOut++; continue; }
    missed.push({ key: `nopm|||${code}`, partNumber: code, description: u.description || code, uom: u.uom, modelName: modelOf(code) || modelOf(u.description) || code, lifecycleStatus: "", forecastEnabled: false, isActive: false, notInPartMaster: true, qty, lastSale: u.lastSale });
  }
  /* Louis 2026-12-27: same product together, sizes ascending (Twin, Twin XL, Full, Full XL, Queen, King, Cal King, Split, others) */
  const cmpTxt = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  const szr = (m: { partNumber: string; description: string }) => sizeOf(`${m.partNumber} ${m.description}`).rank;
  missed.sort((x, y) => cmpTxt(x.modelName, y.modelName) || szr(x) - szr(y) || cmpTxt(x.partNumber, y.partNumber));
  // Louis 2026-12-27: standard method, computed by the MRP engine itself (packages/mrp-engine, baseMethod "seasonal_index"),
  // so the screen, the Excel export and forecast-run give the same numbers:
  //   forecast(item, month) = ceil(level(model) × seasonal index(month) × mix(item)), each month on its own.
  const maps = new Map(settings.historyMappings.map((m) => [fold(m.targetProduct), m]));
  const rank = (a: Acc) => sizeOf(`${a.partNumber} ${a.description}`).rank;
  const history = [...all].flatMap(([k, a]) => Object.entries(a.monthly).filter(([m]) => m <= cutoff).map(([month, v]) => ({ itemCode: k, month, qty: v.qty })));
  const items = [...all].map(([k, a]) => ({ itemCode: k, modelKey: a.modelName, forecastEnabled: chosen.has(k), sizeRank: rank(a),
    historyModelKey: chosen.has(k) ? maps.get(fold(a.modelName))?.sourceProduct ?? null : null }));
  // Louis 2026-12-27: the index comes from his configured factors (growth vs previous month, given by Sales),
  // chained into a 12-month profile by the engine (momFactorsToIndex, same as forecast-run v7)
  const mom = momFactorsToIndex(settings.monthlyFactors.length === 12 ? settings.monthlyFactors : Array(12).fill(1), "spread");
  const overrides: (number | null)[] = mom.index;
  const horizon = Math.max(1, monthRange(cutoff, lastTarget).length - 1);
  const eng = engineForecast(history, items, { cutoffMonth: cutoff, horizonMonths: horizon, seasonality: Array(12).fill(1), baseMethod: "seasonal_index", seasonalOverrides: overrides, backtestMonths: 6,
    /* Louis 2026-12-31 "áp theo số của tôi": his factors as typed, chained month after month (engine 0.12.0, same as forecast-run v10) */
    chainFactors: settings.monthlyFactors.length === 12 ? settings.monthlyFactors : undefined });
  const seasonalIndex = computeSeasonalIndex(buildSeries(history), items.filter((i) => i.forecastEnabled).map((i) => i.itemCode), cutoff, overrides);
  const byItem = new Map<string, typeof eng>();
  for (const l of eng) { const x = byItem.get(l.itemCode) || []; x.push(l); byItem.set(l.itemCode, x); }
  const byModelAll = new Map<string, Acc[]>();
  all.forEach((a) => { const g = fold(a.modelName); byModelAll.set(g, [...(byModelAll.get(g) || []), a]); });
  const groupOf = new Map<string, [string, Acc][]>();
  chosen.forEach((a, k) => groupOf.set(a.modelName, [...(groupOf.get(a.modelName) || []), [k, a]]));
  const last12 = monthRange(addMonths(cutoff, -11), cutoff);
  const lines: ForecastLine[] = [...chosen].map(([k, he]) => {
    const map = maps.get(fold(he.modelName)), src = map ? byModelAll.get(fold(map.sourceProduct)) : undefined;
    const applied = !!src?.some((a) => Object.entries(a.monthly).some(([m, v]) => m <= cutoff && v.qty > 0));
    const sz = sizeOf(`${he.partNumber} ${he.description}`);
    const T = groupOf.get(he.modelName) || [[k, he]];
    const F: Acc[] = applied ? src! : T.map(([, a]) => a);
    const same = applied ? F.filter((p) => rank(p) === sz.rank) : [he];
    const ee = same.length ? same : F;
    const months = [...new Set(ee.flatMap((p) => Object.keys(p.monthly)))].filter((m) => m <= cutoff).sort();
    const selling = months.filter((m) => sum(ee.map((p) => p.monthly[m]?.qty || 0)) > 0);
    const out: Record<string, { qty: number; revenue: number }> = {};
    const own = Object.keys(he.monthly).sort();
    monthRange(own[0] || addMonths(cutoff, -11), cutoff).forEach((m) => { out[m] = he.monthly[m] || { qty: 0, revenue: 0 }; });
    const last6 = monthRange(addMonths(cutoff, -5), cutoff);
    let q = sum(last6.flatMap((m) => ee.map((p) => p.monthly[m]?.qty || 0))), rv = sum(last6.flatMap((m) => ee.map((p) => p.monthly[m]?.revenue || 0)));
    if (q <= 0) { q = sum(months.flatMap((m) => ee.map((p) => p.monthly[m]?.qty || 0))); rv = sum(months.flatMap((m) => ee.map((p) => p.monthly[m]?.revenue || 0))); }
    const asp = q > 0 ? rv / q : 0;
    const fl = byItem.get(k) || [];
    for (const l of fl) if (l.month > cutoff && l.month <= lastTarget) out[l.month] = { qty: l.statisticalQty, revenue: l.statisticalQty * asp };
    const f0 = fl[0], mix = f0?.mix ?? 0;
    const q12 = (a: Acc) => sum(last12.map((m) => a.monthly[m]?.qty || 0));
    const model12 = applied ? sum(F.map(q12)) : sum(T.map(([, a]) => q12(a)));
    return {
      key: k, industry: he.industry, category: he.category, productName: he.productName, modelName: he.modelName, partNumber: he.partNumber, description: he.description, uom: he.uom,
      sizeLabel: sz.label, sizeRank: sz.rank, sparse: selling.length < 3, discontinued: he.discontinued, collectionBaseQty: f0?.baseRunRate ?? 0, sizeMix: mix, mixSource: "last-12",
      historySourceProduct: map?.sourceProduct, historySourceApplied: applied, lastSale: he.lastSale || "",
      level: f0?.baseRunRate ?? 0, method: f0?.method ?? "no_recent_sales", sizeStopped: !!f0?.sizeStopped, asp,
      part12: applied ? mix * model12 : q12(he), model12,
      cells: targetMonths.map((m) => ({ month: m, qty: out[m]?.qty || 0, revenue: out[m]?.revenue || 0, kind: m <= cutoff ? "actual" : "forecast" })),
    } as ForecastLine;
  }).sort((a, b) => +(a.industry === "Foam") - +(b.industry === "Foam") || a.category.localeCompare(b.category, undefined, { sensitivity: "base" }) || a.productName.localeCompare(b.productName, undefined, { sensitivity: "base" }) || a.modelName.localeCompare(b.modelName, undefined, { numeric: true, sensitivity: "base" }) || a.sizeRank - b.sizeRank || a.partNumber.localeCompare(b.partNumber, undefined, { numeric: true, sensitivity: "base" }));
  // proposed Khai tử: forecast parts with no own sales in the last 3 complete months; new products (lifecycle "new" or borrowing history) left out
  const before = monthRange(addMonths(cutoff, -14), addMonths(cutoff, -3)), next12 = monthRange(addMonths(cutoff, 1), addMonths(cutoff, 12));
  const lcOf = new Map(parts.map((p) => [`${p.partNumber}|||${p.uom || "—"}`, p.lifecycleStatus]));
  const retire: RetireCandidate[] = [];
  for (const l of lines) {
    const a = chosen.get(l.key); if (!a) continue;
    const lc = lcOf.get(l.key) || "";
    if (lc === "new" || l.historySourceApplied) continue;
    if (missedMonths.some((m) => (a.monthly[m]?.qty || 0) > 0)) continue;
    if ((a.lastSale || "").slice(0, 7) > cutoff) continue; /* U58: already sold in the running month */
    const lastM = Object.keys(a.monthly).filter((m) => m <= cutoff && a.monthly[m].qty > 0).sort().pop();
    const monthsSince = lastM ? monthRange(lastM, cutoff).length - 1 : null;
    retire.push({ key: l.key, collection: l.productName, partNumber: l.partNumber, description: l.description, uom: l.uom, modelName: l.modelName, lifecycleStatus: lc,
      lastSale: a.lastSale || "", monthsSince, neverSold: !lastM,
      qtyBefore: sum(before.map((m) => a.monthly[m]?.qty || 0)), fc12: sum(l.cells.filter((c) => next12.includes(c.month)).map((c) => c.qty)), method: l.method, sizeStopped: l.sizeStopped });
  }
  retire.sort((x, y) => +x.neverSold - +y.neverSold || cmpTxt(x.collection, y.collection) || cmpTxt(x.modelName, y.modelName) || szr(x) - szr(y) || cmpTxt(x.partNumber, y.partNumber));
  const ch = chainLevel(settings.monthlyFactors.length === 12 ? settings.monthlyFactors : Array(12).fill(1), cutoff);
  const chainLevels: Record<string, number> = Object.fromEntries(monthRange(cutoff, addMonths(cutoff, 24)).map((m) => [m, ch.at(m)]));
  return { chainLevels, cutoffMonth: cutoff, baseMonth: cutoff, runningMonth, dataThrough: maxDay, targetMonths, lines, seasonalIndex, factorProduct: mom.product, missed, missedMonths, missedLeftOut, missedDeath, retire, retireBefore: [before[0], before[before.length - 1]] as [string, string] };
}

/** Month totals over a set of lines (legacy _2). */
export function monthTotals(lines: ForecastLine[], months: string[]) {
  const out: Record<string, Cell> = {};
  for (const m of months) {
    const cs = lines.map((l) => l.cells.find((c) => c.month === m));
    out[m] = { month: m, qty: sum(cs.map((c) => c?.qty || 0)), revenue: sum(cs.map((c) => c?.revenue || 0)), kind: cs.some((c) => c?.kind === "forecast") ? "forecast" : "actual" };
  }
  return out;
}
