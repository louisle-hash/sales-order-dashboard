// Ongoing "Theo nệm" (Louis 2026-12-27): per mattress, is the supply on the way too much or too little?
// Built from the latest completed MRP run; no engine change. Rules agreed with Agent 3:
//  - own projection = opening stock + Σ(PO on the way − demand), planned receipts ignored;
//  - "đủ đến" = last month before that projection first goes below 0;
//  - Thiếu: the first short month is still inside the supplier's lead time (zone locked);
//  - Dư: still covered after the last locked month + excess_cover_months (default 3);
//  - Đủ: otherwise. Overdue POs count in the run month and are marked "quá hạn".
import { api, rest, restAll } from "./supabase";

export type Status = "short" | "excess" | "ok" | "none";
export interface Po { poNumber: string; qty: number; eta: string | null; overdue: boolean }
export interface Cover {
  itemId: string; code: string; name: string; supplier: string; avgDemand: number; onTheWay: number; stock: number;
  coverTo: string | null; firstShort: string | null; status: Status; pos: Po[]; months: number;
}
export interface Component extends Cover { qtyPer: number; level: number; sharedBy: number }
export interface Mattress extends Cover { bundle: boolean; components: Component[]; compShort: number; compExcess: number }
export interface MattressData { runId: string; runDate: string; excessMonths: number; rows: Mattress[] }

const n = (v: unknown) => Number(v) || 0;
let cache: { key: string; data: MattressData } | null = null;

export async function loadMattressSupply(): Promise<MattressData | null> {
  const run = (await rest<any[]>("mrp_run?select=id,run_date,completed_at&status=in.(completed,approved)&order=created_at.desc&limit=1"))[0];
  if (!run) return null;
  const key = `${run.id}|${run.completed_at || ""}`;
  if (cache?.key === key) return cache.data;
  const [months, items, sups, bx, bundle, open, settings] = await Promise.all([
    restAll<any>(`mrp_item_month?select=item_id,supplier_id,month,zone,forecast_qty,gross_demand,scheduled_receipts,projected_before_plan&mrp_run_id=eq.${run.id}&order=month.asc,id.asc`),
    restAll<any>("item_master?select=id,item_code,item_name,item_type&order=id.asc"),
    rest<any[]>("suppliers?select=id,supplier_code,supplier_name,order_mode"),
    restAll<any>("v_bom_explosion?select=root_item_id,component_item_id,bom_level,qty_per_root&order=root_item_id.asc,component_item_id.asc,bom_level.asc").catch(() => []),
    restAll<any>("v_mrp_bundle_components?select=supplier_code,root_item_code,component_item_code,qty_per_root&order=root_item_code.asc,component_item_code.asc").catch(() => []),
    restAll<any>("v_mrp_open_purchases?select=item_code,po_number,open_qty,eta_date&order=item_code.asc,eta_date.asc").catch(() => []),
    api<any[]>("/rest/v1/planning_settings?select=excess_cover_months&limit=1").then((r) => r.data?.[0]).catch(() => null),
  ]);
  const excessMonths = settings?.excess_cover_months != null ? n(settings.excess_cover_months) : 3;
  const runDate = String(run.run_date || "").slice(0, 10);
  const item = new Map<string, any>(items.map((i) => [i.id, i]));
  const idByCode = new Map<string, string>(items.map((i) => [i.item_code, i.id]));
  const sup = new Map<string, any>(sups.map((s) => [s.id, s]));
  const byItem = new Map<string, any[]>();
  for (const m of months) { const l = byItem.get(m.item_id) || []; l.push(m); byItem.set(m.item_id, l); }
  const posOf = new Map<string, Po[]>();
  for (const p of open) { const l = posOf.get(p.item_code) || []; const eta = p.eta_date ? String(p.eta_date).slice(0, 10) : null; l.push({ poNumber: p.po_number, qty: n(p.open_qty), eta, overdue: !!eta && eta < runDate }); posOf.set(p.item_code, l); }

  const coverOf = (id: string): Cover | null => {
    const it = item.get(id); const ms = byItem.get(id);
    if (!it || !ms?.length) return null;
    ms.sort((a, b) => String(a.month).localeCompare(String(b.month)));
    const m0 = ms[0];
    const stock = n(m0.projected_before_plan) - n(m0.scheduled_receipts) + n(m0.gross_demand);
    let proj = stock, firstIdx = -1, lastLocked = -1;
    ms.forEach((m, i) => { if (m.zone === "locked") lastLocked = i; });
    for (let i = 0; i < ms.length; i++) { proj += n(ms[i].scheduled_receipts) - n(ms[i].gross_demand); if (proj < -1e-6 && firstIdx < 0) firstIdx = i; }
    const demand = ms.reduce((a, m) => a + n(m.gross_demand), 0), onTheWay = ms.reduce((a, m) => a + n(m.scheduled_receipts), 0);
    const month = (i: number) => String(ms[i].month).slice(0, 7);
    let status: Status;
    if (demand <= 0) status = "none";
    else if (firstIdx >= 0 && ms[firstIdx].zone === "locked") status = "short";
    else if (firstIdx < 0 ? ms.length - 1 > lastLocked + excessMonths : firstIdx > lastLocked + excessMonths + 1) status = "excess";
    else status = "ok";
    const s = sup.get(ms.find((m) => m.supplier_id)?.supplier_id);
    return {
      itemId: id, code: it.item_code, name: it.item_name || "", supplier: s?.supplier_name || "", avgDemand: demand / ms.length, onTheWay, stock,
      coverTo: firstIdx < 0 ? month(ms.length - 1) : firstIdx > 0 ? month(firstIdx - 1) : null, firstShort: firstIdx >= 0 ? month(firstIdx) : null,
      status, pos: posOf.get(it.item_code) || [], months: ms.length,
    };
  };

  // Components per root: Havas sets use the bundle list, the rest the selected-BOM explosion.
  const comps = new Map<string, { id: string; qty: number; level: number }[]>();
  const bundleRoots = new Set<string>();
  for (const b of bundle) {
    const r = idByCode.get(b.root_item_code), c = idByCode.get(b.component_item_code);
    if (!r || !c) continue;
    bundleRoots.add(r);
    const l = comps.get(r) || []; l.push({ id: c, qty: n(b.qty_per_root), level: 1 }); comps.set(r, l);
  }
  for (const b of bx) {
    if (bundleRoots.has(b.root_item_id)) continue;
    const l = comps.get(b.root_item_id) || [];
    const e = l.find((x) => x.id === b.component_item_id);
    if (e) { e.qty += n(b.qty_per_root); e.level = Math.min(e.level, n(b.bom_level) || 1); } else l.push({ id: b.component_item_id, qty: n(b.qty_per_root), level: n(b.bom_level) || 1 });
    comps.set(b.root_item_id, l);
  }
  const shared = new Map<string, number>();
  for (const l of comps.values()) for (const c of l) shared.set(c.id, (shared.get(c.id) || 0) + 1);

  const rows: Mattress[] = [];
  for (const [id, ms] of byItem) {
    const it = item.get(id);
    if (!it || it.item_type !== "finished_good" || !ms.some((m) => n(m.forecast_qty) > 0)) continue;
    const c = coverOf(id); if (!c) continue;
    const components = (comps.get(id) || []).map((x) => { const cc = coverOf(x.id); const ci = item.get(x.id); return cc ? { ...cc, qtyPer: x.qty, level: x.level, sharedBy: shared.get(x.id) || 1 } : ci ? { itemId: x.id, code: ci.item_code, name: ci.item_name || "", supplier: "", avgDemand: 0, onTheWay: 0, stock: 0, coverTo: null, firstShort: null, status: "none" as Status, pos: posOf.get(ci.item_code) || [], months: 0, qtyPer: x.qty, level: x.level, sharedBy: shared.get(x.id) || 1 } : null; })
      .filter((x): x is Component => !!x)
      .sort((a, b) => rank(a.status) - rank(b.status) || a.code.localeCompare(b.code));
    const bundled = bundleRoots.has(id), compShort = components.filter((x) => x.status === "short").length, compExcess = components.filter((x) => x.status === "excess").length;
    const row: Mattress = { ...c, bundle: bundled, components, compShort, compExcess };
    // A mattress made in-house is covered by its materials: the row shows the worst material (earliest short month).
    const live = components.filter((x) => x.status !== "none");
    if (!bundled && live.length) {
      row.status = compShort ? "short" : compExcess === live.length ? "excess" : "ok";
      const worst = [...live].sort((x, y) => (x.firstShort || "9999").localeCompare(y.firstShort || "9999"))[0];
      row.firstShort = worst.firstShort; row.coverTo = worst.firstShort ? worst.coverTo : live.map((x) => x.coverTo || "").sort()[0] || null;
    }
    rows.push(row);
  }
  rows.sort((a, b) => rank(a.status) - rank(b.status) || b.compShort - a.compShort || a.code.localeCompare(b.code));
  const data = { runId: run.id, runDate, excessMonths, rows };
  cache = { key, data };
  return data;
}
export const rank = (s: Status) => (s === "short" ? 0 : s === "excess" ? 1 : s === "ok" ? 2 : 3);
