// Ongoing "Theo nệm" (Louis 2026-12-27): per mattress, is the material on the way too much or too little?
// Built from the latest completed MRP run, no engine change. Rules agreed with Agent 3:
//  - projection = opening stock + Σ(PO on the way − demand); proposed (planned) orders are ignored;
//  - "đủ đến" = last month before the projection first goes below 0;
//  - Thiếu: the first short month is still inside the supplier's lead time (zone locked);
//  - Dư: still covered after the last locked month + excess_cover_months (default 3);
//  - Đủ: otherwise. Overdue POs count in the run month and are marked "quá hạn".
// Mattresses come from the run's forecast (U119). Parts ordered inside Havas sets are zero in the run (the engine
// converts them into sets), so their cover is rebuilt here from stock, open POs and Σ forecast × qty per mattress (U120).
// Every mattress lists its whole BOM: set parts plus the other materials (U121).
import { rest, restAll } from "./supabase";
import { cmpBySize } from "./supplyCommon";
import { cachedLoad, peekCached, type LoadCtx } from "./dataCache";

export type Status = "short" | "excess" | "ok" | "none" | "nobom";
export interface Po { poNumber: string; qty: number; eta: string | null; overdue: boolean }
export interface Cover {
  itemId: string; code: string; name: string; supplier: string; avgDemand: number; onTheWay: number; stock: number;
  coverTo: string | null; firstShort: string | null; status: Status; pos: Po[];
}
export interface Component extends Cover { qtyPer: number; inSet: boolean; sharedBy: number; rep?: boolean; notCounted?: boolean }
export interface Mattress { itemId: string; code: string; name: string; source: string; bundle: boolean; avgForecast: number; stock: number; coverTo: string | null; firstShort: string | null; status: Status; components: Component[]; compShort: number; compExcess: number }
export interface MattressData { runId: string; runDate: string; excessMonths: number; months: string[]; rows: Mattress[] }

const n = (v: unknown) => Number(v) || 0;
const ym = (d: unknown) => String(d || "").slice(0, 7);
/* Louis 2026-12-28: cached across screens/app restarts, reloaded only when a marker changed */
const DEPS = ["bom_header", "production_route", "production_route_item", "mrp_run", "inventory_import_id", "bom_imports", "bom_mrp_selections", "suppliers", "supplier_item_policy", "planning_settings", "purchase_order_imports", "item_master_n", "po_tracking"];
export const peekMattress = () => peekCached<MattressData | null>(`mattress|${new Date().toLocaleDateString("sv")}`);
export function loadMattressSupply(force = false): Promise<MattressData | null> { return cachedLoad(`mattress|${new Date().toLocaleDateString("sv")}`, DEPS, loadRaw, { force }); }
async function loadRaw({ soft }: LoadCtx): Promise<MattressData | null> {
  const run = (await rest<any[]>("mrp_run?select=id,run_date,completed_at,forecast_version_id&status=in.(completed,approved)&order=created_at.desc&limit=1"))[0];
  if (!run) return null;
  const [months, items, sups, fc, inv, bx, bundle, open, settings] = await Promise.all([
    restAll<any>(`mrp_item_month?select=item_id,supplier_id,month,zone,gross_demand,scheduled_receipts,projected_before_plan&mrp_run_id=eq.${run.id}&order=month.asc,id.asc`),
    restAll<any>("item_master?select=id,item_code,item_name,item_type,is_make,is_buy,part_group&order=id.asc"),
    rest<any[]>("suppliers?select=id,supplier_code,supplier_name,lead_time_days,order_mode"),
    run.forecast_version_id ? restAll<any>(`forecast_line?select=item_id,demand_month,final_qty&version_id=eq.${run.forecast_version_id}&order=id.asc`) : Promise.resolve([]),
    restAll<any>("v_mrp_inventory_position?select=item_id,on_hand_qty,allocated_qty,quality_hold_qty&order=item_id.asc"),
    restAll<any>("v_bom_explosion?select=root_item_id,component_item_id,qty_per_root&order=root_item_id.asc,component_item_id.asc"),
    restAll<any>("v_mrp_bundle_components?select=supplier_code,root_item_code,component_item_code,qty_per_root&order=root_item_code.asc,component_item_code.asc"),
    restAll<any>("v_mrp_open_purchases?select=item_code,po_number,open_qty,eta_date&order=item_code.asc,eta_date.asc"),
    rest<any[]>("planning_settings?select=excess_cover_months,need_day&limit=1").then((r) => r[0]).catch(soft(null)),
  ]); // U126: a failed read fails the whole tab (shown as an error, never cached as "no BOM")
  const excessMonths = settings?.excess_cover_months != null ? n(settings.excess_cover_months) : 3;
  const needDay = n(settings?.need_day) || 7;
  const runDate = String(run.run_date || "").slice(0, 10), runMonth = ym(runDate);
  const item = new Map<string, any>(items.map((i) => [i.id, i]));
  const idByCode = new Map<string, string>(items.map((i) => [i.item_code, i.id]));
  const sup = new Map<string, any>(sups.map((s) => [s.id, s]));
  const supByCode = new Map<string, any>(sups.map((s) => [s.supplier_code, s]));

  // Horizon = the run's months.
  const H = [...new Set<string>(months.map((m) => ym(m.month)))].filter((m) => m >= runMonth).sort();
  const idx = new Map(H.map((m, i) => [m, i]));
  const byItem = new Map<string, any[]>();
  for (const m of months) { const l = byItem.get(m.item_id) || []; l.push(m); byItem.set(m.item_id, l); }
  const stockOf = new Map<string, number>(inv.map((r) => [r.item_id, Math.max(0, n(r.on_hand_qty) - n(r.allocated_qty) - n(r.quality_hold_qty))]));
  const posOf = new Map<string, Po[]>();
  for (const p of open) { const l = posOf.get(p.item_code) || []; const eta = p.eta_date ? String(p.eta_date).slice(0, 10) : null; l.push({ poNumber: p.po_number, qty: n(p.open_qty), eta, overdue: !!eta && eta < runDate }); posOf.set(p.item_code, l); }

  // Forecast per mattress per month, net of finished-goods stock (used first).
  const fcRaw = new Map<string, number[]>();
  // U127: like the engine (bundle.ts firstFrac), the run month counts only the days left from the run date.
  const rd = new Date(`${runDate}T00:00:00Z`), dim = new Date(Date.UTC(rd.getUTCFullYear(), rd.getUTCMonth() + 1, 0)).getUTCDate();
  const firstFrac = H[0] === runMonth ? (dim - rd.getUTCDate() + 1) / dim : 1;
  for (const f of fc) { const i = idx.get(ym(f.demand_month)); if (i == null || !f.item_id) continue; const a = fcRaw.get(f.item_id) || H.map(() => 0); a[i] += n(f.final_qty); fcRaw.set(f.item_id, a); }
  const fcNet = new Map<string, number[]>();
  for (const [id, a] of fcRaw) { let s = stockOf.get(id) || 0; fcNet.set(id, a.map((q0, i) => { const q = i === 0 ? q0 * firstFrac : q0; const u = Math.min(s, q); s -= u; return q - u; })); }

  // Components per mattress: whole BOM (explosion) + set parts from the bundle list.
  const comps = new Map<string, Map<string, { qty: number; inSet: boolean }>>();
  const setSup = new Map<string, any>(); // set part -> bundle supplier
  const bundleRoots = new Map<string, any>();
  for (const b of bx) { const m = comps.get(b.root_item_id) || new Map(); const e = m.get(b.component_item_id); if (e) e.qty += n(b.qty_per_root); else m.set(b.component_item_id, { qty: n(b.qty_per_root), inSet: false }); comps.set(b.root_item_id, m); }
  for (const b of bundle) {
    const r = idByCode.get(b.root_item_code), c = idByCode.get(b.component_item_code);
    if (!r || !c) continue;
    const s = supByCode.get(b.supplier_code); bundleRoots.set(r, s); setSup.set(c, s);
    const m = comps.get(r) || new Map(); const e = m.get(c);
    if (e) e.inSet = true; else m.set(c, { qty: n(b.qty_per_root), inSet: true });
    comps.set(r, m);
  }
  const shared = new Map<string, number>();
  for (const [r, m] of comps) if (fcRaw.has(r)) for (const c of m.keys()) shared.set(c, (shared.get(c) || 0) + 1);

  // Locked months from the supplier lead time (set parts have no zone of their own in the run).
  const runT = new Date(`${runDate}T00:00:00Z`).getTime();
  const lockedByLt = (lt: number) => { let last = -1; H.forEach((m, i) => { const need = new Date(`${m}-${String(needDay).padStart(2, "0")}T00:00:00Z`).getTime(); if (need - lt * 864e5 < runT) last = i; }); return last; };
  const judge = (stock: number, rec: number[], dem: number[], lastLocked: number) => {
    let proj = stock, first = -1;
    for (let i = 0; i < H.length; i++) { proj += rec[i] - dem[i]; if (proj < -1e-6) { first = i; break; } }
    const total = dem.reduce((a, b) => a + b, 0);
    const status: Status = total <= 0 ? "none" : first >= 0 && first <= lastLocked ? "short" : (first < 0 ? H.length - 1 > lastLocked + excessMonths : first > lastLocked + excessMonths + 1) ? "excess" : "ok";
    return { status, firstShort: first >= 0 ? H[first] : null, coverTo: first < 0 ? H[H.length - 1] || null : first > 0 ? H[first - 1] : null, avg: H.length ? total / H.length : 0 };
  };
  const idByUpper = new Map<string, string>(items.map((i) => [String(i.item_code).toUpperCase(), i.id]));
  const twinId = (code: string) => { const t = /^Q-?PAD-/i.test(code) ? code.replace(/^Q-?PAD-/i, "Cover-") : /^COVER-/i.test(code) ? code.replace(/^COVER-/i, "QPAD-") : null; return t ? idByUpper.get(t.toUpperCase()) || null : null; };
  const coverCache = new Map<string, Cover | null>();
  const coverOf = (id: string): Cover | null => {
    if (coverCache.has(id)) return coverCache.get(id)!;
    const it = item.get(id);
    if (!it) { coverCache.set(id, null); return null; }
    /* engine 0.11.3 (Louis 15:04): QPAD-X and Cover-X are the same shell; a set part's twin pools its stock, POs and demand */
    const tw = setSup.has(id) ? twinId(it.item_code) : null, ids = tw && tw !== id ? [id, tw] : [id];
    const pos = ids.flatMap((x) => posOf.get(item.get(x)?.item_code) || []);
    const onTheWay = pos.reduce((a, p) => a + p.qty, 0);
    const stock = ids.reduce((a, x) => a + (stockOf.get(x) || 0), 0);
    let c: Cover;
    if (setSup.has(id)) {
      // Set part: demand = Σ mattress forecast (net of FG stock) × qty per mattress; receipts = its own POs by ETA.
      const dem = H.map(() => 0), rec = H.map(() => 0);
      for (const [r, m] of comps) { const e = m.get(id) || (ids[1] ? m.get(ids[1]) : undefined); const f = fcNet.get(r); if (e && f) f.forEach((q, i) => { dem[i] += q * e.qty; }); }
      for (const p of pos) { const i = p.overdue || !p.eta ? 0 : idx.get(ym(p.eta)); if (i != null) rec[i] += p.qty; }
      const s = setSup.get(id);
      const j = judge(stock, rec, dem, lockedByLt(n(s?.lead_time_days)));
      c = { itemId: id, code: it.item_code, name: it.item_name || "", supplier: s?.supplier_name || "", avgDemand: j.avg, onTheWay, stock, coverTo: j.coverTo, firstShort: j.firstShort, status: j.status, pos };
    } else {
      const ms = (byItem.get(id) || []).filter((m) => idx.has(ym(m.month)));
      const dem = H.map(() => 0), rec = H.map(() => 0); let lastLocked = -1, open0 = stock, sid = "";
      for (const m of ms) { const i = idx.get(ym(m.month))!; dem[i] += n(m.gross_demand); rec[i] += n(m.scheduled_receipts); if (m.zone === "locked") lastLocked = Math.max(lastLocked, i); if (m.supplier_id) sid = m.supplier_id; }
      const m0 = ms.find((m) => ym(m.month) === H[0]);
      if (m0) open0 = n(m0.projected_before_plan) - n(m0.scheduled_receipts) + n(m0.gross_demand);
      const j = judge(open0, rec, dem, lastLocked);
      c = { itemId: id, code: it.item_code, name: it.item_name || "", supplier: sup.get(sid)?.supplier_name || "", avgDemand: j.avg, onTheWay, stock: open0, coverTo: j.coverTo, firstShort: j.firstShort, status: j.status, pos };
    }
    coverCache.set(id, c);
    return c;
  };

  const rows: Mattress[] = [];
  for (const [id, a] of fcRaw) {
    const it = item.get(id);
    if (!it || !a.some((q) => q > 0)) continue;
    const components = [...(comps.get(id) || new Map<string, { qty: number; inSet: boolean }>()).entries()]
      .map(([cid, e]) => { const c = coverOf(cid); return c ? { ...c, qtyPer: e.qty, inSet: e.inSet, sharedBy: shared.get(cid) || 1 } : null; })
      .filter((x): x is Component => !!x)
      .sort((x, y) => rank(x.status) - rank(y.status) || Number(y.inSet) - Number(x.inSet) || cmpBySize(x, y));
    /* Louis 2026-12-29: a Havas set is represented by its Cover (QPAD when the mattress has one, Foundation Cover for foundations);
       the other set parts neither limit nor add to the set. No cover in the set → all set parts count as before. */
    const inSet = components.filter((c) => c.inSet); /* same rule as engine 0.10.0: QPAD > code "Cover…" > code with COVER; no cover → whole-unit parts */
    const rep = inSet.find((c) => /Q-?PAD/i.test(c.code)) || inSet.find((c) => /^COVER/i.test(c.code)) || inSet.find((c) => /COVER/i.test(c.code));
    if (rep) for (const c of inSet) { if (c === rep) c.rep = true; else c.notCounted = true; }
    else for (const c of inSet) if (c.qtyPer < 1) c.notCounted = true;
    const live = components.filter((x) => x.status !== "none" && !x.notCounted);
    const compShort = live.filter((x) => x.status === "short").length, compExcess = live.filter((x) => x.status === "excess").length;
    const worst = [...live].sort((x, y) => (x.firstShort || "9999").localeCompare(y.firstShort || "9999"))[0];
    const bs = bundleRoots.get(id);
    const ownSup = sup.get((byItem.get(id) || []).find((m) => m.supplier_id)?.supplier_id)?.supplier_name;
    rows.push({
      itemId: id, code: it.item_code, name: it.item_name || "", bundle: !!bs,
      source: bs ? bs.supplier_name : ownSup || (it.is_make ? "make" : it.is_buy ? "buy" : ""), // U123, U133: the run's supplier wins
      avgForecast: a.reduce((x, y) => x + y, 0) / (H.length || 1), stock: stockOf.get(id) || 0,
      status: !components.length ? "nobom" : !live.length ? "none" : compShort ? "short" : compExcess === live.length ? "excess" : "ok",
      firstShort: worst?.firstShort || null, coverTo: worst ? (worst.firstShort ? worst.coverTo : live.map((x) => x.coverTo || "").sort()[0] || null) : null,
      components, compShort, compExcess,
    });
  }
  rows.sort((a, b) => rank(a.status) - rank(b.status) || cmpBySize(a, b));
  const data = { runId: run.id, runDate, excessMonths, months: H, rows };
  return data;
}
export const rank = (s: Status) => (s === "short" ? 0 : s === "nobom" ? 1 : s === "excess" ? 2 : s === "ok" ? 3 : 4);
