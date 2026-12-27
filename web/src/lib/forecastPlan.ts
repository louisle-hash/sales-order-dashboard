// Part-level sales forecast 2026–2027, ported 1:1 from legacy g5 (used by Forecasting, Demand and MRP).
import type { SalesRow } from "./sales";
import type { PartRow } from "./partMaster";
import { DEFAULT_FACTORS, addMonths, fold, modelOf, monthRange, partResolver, saleDate, sizeOf, sum, ymOf, type ForecastSettingsData } from "./supplyCommon";

export interface Cell { month: string; qty: number; revenue: number; kind: "actual" | "forecast" }
export interface ForecastLine {
  key: string; industry: string; category: string; productName: string; modelName: string; partNumber: string; description: string; uom: string;
  sizeLabel: string; sizeRank: number; sparse: boolean; discontinued: boolean; collectionBaseQty: number; sizeMix: number; mixSource: string;
  historySourceProduct?: string; historySourceApplied: boolean; cells: Cell[];
  /** formula inputs for the Excel export: part (or size-share) qty over B-2..B, model qty over B-2..B, ASP */
  part3: number; model3: number; asp: number;
}
interface Acc { partNumber: string; description: string; uom: string; industry: string; category: string; productName: string; modelName: string; discontinued: boolean; monthly: Record<string, { qty: number; revenue: number }> }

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
  const chosen = new Map<string, Acc>();
  for (const p of eligible) { const k = `${p.partNumber}|||${p.uom || "—"}`, a = all.get(k); if (a) chosen.set(k, a); }
  for (const r of rows) {
    const d = saleDate(r);
    if (!d || (r.shippedQty === 0 && r.revenue === 0)) continue;
    const m = ymOf(d);
    if (m > dataMonth) continue;
    const p = res.resolve(r.product, r.description);
    if (!p) continue;
    const a = all.get(`${p.partNumber}|||${p.uom || r.uom || "—"}`);
    if (!a) continue;
    const c = (a.monthly[m] ||= { qty: 0, revenue: 0 });
    c.qty += r.shippedQty; c.revenue += r.revenue;
  }
  const groups = new Map<string, [string, Acc][]>();
  chosen.forEach((a, k) => { const g = a.modelName; /* U28: base and mix per Product Model only, as the engine does (a category edit must not split a model) */ const l = groups.get(g) || []; l.push([k, a]); groups.set(g, l); });
  const byModel = new Map<string, [string, Acc][]>();
  all.forEach((a, k) => { const g = fold(a.modelName); const l = byModel.get(g) || []; l.push([k, a]); byModel.set(g, l); });
  const maps = new Map(settings.historyMappings.map((m) => [fold(m.targetProduct), m]));
  const factors = settings.monthlyFactors.length === 12 ? settings.monthlyFactors : DEFAULT_FACTORS;
  const rank = (a: Acc) => sizeOf(`${a.partNumber} ${a.description}`).rank;
  const lines: ForecastLine[] = [...groups.values()].flatMap((T) => {
    const model = T[0]?.[1].modelName || "", map = maps.get(fold(model)), src = map ? byModel.get(fold(map.sourceProduct)) : undefined;
    // Louis 2026-12-27 (his Excel, engine baseMethod "chain_prev_month"): borrow history only when the source model sold up to the base month
    const srcQty = src ? sum(src.flatMap(([, a]) => Object.entries(a.monthly).filter(([m]) => m <= cutoff).map(([, v]) => v.qty))) : 0;
    const applied = !!(src?.length && srcQty > 0), F = applied ? src! : T;
    const R = (m: string) => sum(F.map(([, a]) => a.monthly[m]?.qty || 0));
    const last3 = monthRange(addMonths(cutoff, -2), cutoff);
    const modelNow = R(cutoff), model3 = sum(last3.map(R)); // no de-seasonalising, no fallback: base month 0 → forecast 0
    const share = new Map<string, number>();
    if (applied) {
      const count = T.reduce((mp, [, a]) => mp.set(rank(a), (mp.get(rank(a)) || 0) + 1), new Map<number, number>());
      const byRank = F.reduce((mp, [, a]) => mp.set(rank(a), (mp.get(rank(a)) || 0) + sum(last3.map((m) => a.monthly[m]?.qty || 0))), new Map<number, number>());
      T.forEach(([k, a]) => share.set(k, model3 > 0 ? (byRank.get(rank(a)) || 0) / Math.max(count.get(rank(a)) || 1, 1) / model3 : 0));
    } else T.forEach(([k, a]) => share.set(k, model3 > 0 ? sum(last3.map((m) => a.monthly[m]?.qty || 0)) / model3 : 0));
    return T.map(([k, he]) => {
      const sz = sizeOf(`${he.partNumber} ${he.description}`);
      const same = applied ? F.filter(([, p]) => rank(p) === sz.rank) : [[k, he] as [string, Acc]];
      const ee = same.length ? same : F;
      const months = [...new Set(ee.flatMap(([, p]) => Object.keys(p.monthly)))].sort();
      const selling = months.filter((m) => sum(ee.map(([, p]) => p.monthly[m]?.qty || 0)) > 0);
      const own = Object.keys(he.monthly).sort();
      const out: Record<string, { qty: number; revenue: number }> = {};
      monthRange(own[0] || addMonths(cutoff, -11), cutoff).forEach((m) => { out[m] = he.monthly[m] || { qty: 0, revenue: 0 }; });
      const last6 = monthRange(addMonths(cutoff, -5), cutoff);
      let q = sum(last6.flatMap((m) => ee.map(([, p]) => p.monthly[m]?.qty || 0))), rv = sum(last6.flatMap((m) => ee.map(([, p]) => p.monthly[m]?.revenue || 0)));
      if (q <= 0) { q = sum(months.flatMap((m) => ee.map(([, p]) => p.monthly[m]?.qty || 0))); rv = sum(months.flatMap((m) => ee.map(([, p]) => p.monthly[m]?.revenue || 0))); }
      const asp = q > 0 ? rv / q : 0;
      const mix = share.get(k) || 0, mixSource = "last-3";
      // v(B) = model qty of B × mix; each month after = previous month × its factor (chained on unrounded values; each month's qty rounded up). Starts at B+1, so the running month is forecast too.
      let v = modelNow * mix;
      if (cutoff < lastTarget) monthRange(addMonths(cutoff, 1), lastTarget).forEach((m) => {
        const f = Number(factors[Number(m.slice(5, 7)) - 1]);
        v = Math.max(v * (Number.isFinite(f) && f >= 0 ? f : 1), 0);
        const qty = v > 1e-9 ? Math.ceil(v - 1e-9) : 0; // Louis 2026-12-27: each month rounded up to a whole unit; the chain itself stays unrounded
        out[m] = { qty, revenue: qty * asp };
      });
      return {
        key: k, industry: he.industry, category: he.category, productName: he.productName, modelName: he.modelName, partNumber: he.partNumber, description: he.description, uom: he.uom,
        sizeLabel: sz.label, sizeRank: sz.rank, sparse: selling.length < 3, discontinued: he.discontinued, collectionBaseQty: modelNow, sizeMix: mix, mixSource,
        historySourceProduct: map?.sourceProduct, historySourceApplied: applied, part3: applied ? mix * model3 : sum(last3.map((m) => he.monthly[m]?.qty || 0)), model3, asp,
        cells: targetMonths.map((m) => ({ month: m, qty: out[m]?.qty || 0, revenue: out[m]?.revenue || 0, kind: m <= cutoff ? "actual" : "forecast" })),
      } as ForecastLine;
    });
  }).sort((a, b) => +(a.industry === "Foam") - +(b.industry === "Foam") || a.category.localeCompare(b.category, undefined, { sensitivity: "base" }) || a.productName.localeCompare(b.productName, undefined, { sensitivity: "base" }) || a.modelName.localeCompare(b.modelName, undefined, { numeric: true, sensitivity: "base" }) || a.sizeRank - b.sizeRank || a.partNumber.localeCompare(b.partNumber, undefined, { numeric: true, sensitivity: "base" }));
  return { cutoffMonth: cutoff, baseMonth: cutoff, runningMonth, dataThrough: maxDay, targetMonths, lines };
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
