// MRP flow (Louis 2026-12-28): Forecast FG → − FG stock → MPS (FG to produce / order) → × BOM → material demand → MRP.
// Everything comes from the latest completed MRP run, so the steps add up with the engine's calculation and the
// supplier order plan: the run's approved forecast version, its months, the BOM chosen for MRP (v_bom_explosion),
// stock (v_mrp_inventory_position) and the run's planned receipts.
import { isMissingRelation, rest, restAll } from "./supabase";
import { cmpBySize } from "./supplyCommon";
import { cachedLoad, peekCached, storedCached, type LoadCtx } from "./dataCache";

export interface FgRow {
  itemId: string; code: string; name: string; uom: string; collection: string; route: "as_make" | "havas_btp" | "havas_set" | "";
  forecast: number[]; stock: number; stockUsed: number[]; mps: number[]; hasBom: boolean;
}
export interface Peg { fgId: string; fgCode: string; qtyPer: number; qty: number[] }
export interface MatRow { itemId: string; code: string; name: string; uom: string; group: string; inSet: boolean; noSupplier: boolean; demand: number[]; pegs: Peg[] }
/** One material's MRP record from the run (mrp_item_month), month by month. */
export interface MrpRec {
  itemId: string; code: string; name: string; uom: string; group: string; supplierId: string; supplier: string; leadTime: number;
  isSet: boolean; inSet: boolean;
  opening: number[]; receipts: number[]; gross: number[]; before: number[]; safety: number[]; net: number[]; planned: number[]; end: number[]; prev: number[];
  orderBy: string[]; zone: string[];
  /** Havas BTP (Louis 2026-12-29, variant B): sales forecast, actual sales, and the engine's plan note for the set */
  forecast: number[]; actual: number[]; plan?: SetPlan; moq?: number;
  /** engine packing of the set line: sets per bale, bales per 40HC container */
  pack?: { pcsPerBale?: number; balesPerContainer?: number };
  /** U219: actual sales of the last 4 complete months before the run month (oldest first) */
  recent?: { month: string; qty: number }[];
}
/** supplier_order_plan_line.packing.plan (engine 0.11.0) */
export interface SetPlan {
  safetyStock?: number; maxStock?: number | null; sigma?: number; monthsOfCover?: number | null;
  level?: "short_before_arrival" | "order_review" | "order" | "excess" | "below_ss_covered" | "ok"; message?: string;
  orderNow?: number; orderNowArrival?: string; shortBeforeArrival?: number;
}
export interface FlowData {
  runId: string; runDate: string; runStatus: string; versionName: string; months: string[]; firstFrac: number;
  fg: FgRow[]; mats: MatRow[]; noBom: FgRow[];
  plannedItems: number; plannedSuppliers: number; alerts: number;
  /** inputs changed after the run (U137): "bom" | "route" | "stock" | "settings" */
  stale: string[];
  recs: MrpRec[];
  /** Havas BTP set mattress → its set parts (qty per mattress) */
  setComps: Record<string, { code: string; name: string; uom: string; qty: number }[]>;
}
const n = (v: unknown) => Number(v) || 0;
const ym = (d: unknown) => String(d || "").slice(0, 7);
/* Louis 2026-12-28: cached across screens and app restarts; reloaded only when one of these markers changed. */
const FLOW_DEPS = ["bom_header", "mrp_run", "mrp_alert", "inventory_import_id", "bom_imports", "bom_mrp_selections", "production_route", "production_route_item", "suppliers", "supplier_item_policy", "part_group_default_supplier", "part_master_imports", "item_master_n", "planning_settings", "supplier_order_plan", "dashboard_imports"];
export const peekFlow = () => peekCached<FlowData | null>(`flow2|${new Date().toLocaleDateString("sv")}`);
export const storedFlow = () => storedCached<FlowData | null>(`flow2|${new Date().toLocaleDateString("sv")}`);
export function loadFlow(force = false): Promise<FlowData | null> { return cachedLoad(`flow2|${new Date().toLocaleDateString("sv")}`, FLOW_DEPS, loadFlowRaw, { force }); }

async function loadFlowRaw({ soft }: LoadCtx): Promise<FlowData | null> {
  const run = (await rest<any[]>("mrp_run?select=id,run_date,status,completed_at,started_at,created_at,inventory_import_id,forecast_version_id&status=in.(completed,approved)&order=created_at.desc&limit=1"))[0];
  if (!run) return null;
  const latest = (path: string, col: string) => rest<any[]>(`${path}?select=${col}&${col}=not.is.null&order=${col}.desc&limit=1`).then((r) => String(r[0]?.[col] || "")).catch(soft(""));
  const [months, items, fc, ver, inv, bx, bundle, routes, alerts, changed, sups] = await Promise.all([
    // U292: Agent 2's view keeps only rows of active parts (the grid hides the others anyway); the table is the fallback
    ((q: (t: string) => string) => restAll<any>(q("v_mrp_item_month_active")).catch((e) => (isMissingRelation(e) ? restAll<any>(q("mrp_item_month")) : Promise.reject(e))))((t) => `${t}?select=item_id,supplier_id,month,zone,order_by_date,gross_demand,forecast_qty,scheduled_receipts,projected_before_plan,net_requirement,planned_receipt,projected_end,safety_stock,previous_qty&mrp_run_id=eq.${run.id}&order=month.asc,id.asc`),
    restAll<any>("item_master?select=id,item_code,item_name,base_uom,part_group,normalized_part_number&order=id.asc"),
    run.forecast_version_id ? restAll<any>(`forecast_line?select=item_id,demand_month,final_qty&version_id=eq.${run.forecast_version_id}&order=id.asc`) : Promise.resolve([]),
    run.forecast_version_id ? rest<any[]>(`forecast_version?select=version_name&id=eq.${run.forecast_version_id}`).then((r) => r[0]) : Promise.resolve(null),
    restAll<any>("v_mrp_inventory_position?select=item_id,on_hand_qty,allocated_qty,quality_hold_qty&order=item_id.asc"),
    restAll<any>("v_bom_explosion?select=root_item_id,component_item_id,qty_per_root&order=root_item_id.asc,component_item_id.asc"),
    restAll<any>("v_mrp_bundle_components?select=root_item_code,component_item_code,qty_per_root&order=root_item_code.asc,component_item_code.asc"),
    restAll<any>("v_part_production_route?select=normalized_part_number,collection,route&order=normalized_part_number.asc"),
    rest<any[]>(`mrp_alert?select=id&mrp_run_id=eq.${run.id}&is_resolved=eq.false&limit=5000`).then((r) => r.length).catch(soft(0)),
    Promise.all([latest("bom_imports", "imported_at"), latest("bom_mrp_selections", "updated_at"), latest("production_route", "updated_at"), latest("production_route_item", "updated_at"),
      rest<any[]>("v_latest_inventory_import?select=id,imported_at&limit=1").then((r) => r[0]).catch(soft(null)), latest("planning_settings", "updated_at")]),
    rest<any[]>("suppliers?select=id,supplier_code,supplier_name,short_name,lead_time_days&limit=2000").catch(soft([])),
  ]);
  /* Havas BTP (variant B): the engine's per-set plan note + MOQ, and actual sales per month */
  const firstMonth = ym(String(run.run_date || "").slice(0, 10));
  const back4 = (m: string) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 - 4, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
  const [planLines, sales] = await Promise.all([
    rest<any[]>(`supplier_order_plan?select=id&mrp_run_id=eq.${run.id}`).then((ps) => (ps.length ? restAll<any>(`supplier_order_plan_line?select=item_id,moq_qty,packing&plan_id=in.(${ps.map((x) => x.id).join(",")})&packing->plan=not.is.null&order=id.asc`) : [])).catch(soft([] as any[])),
    firstMonth ? restAll<any>(`v_mrp_sales_monthly?select=item_code,month,qty&month=gte.${back4(firstMonth)}-01&order=item_code.asc,month.asc`).catch(soft([] as any[])) : Promise.resolve([] as any[]),
  ]);
  // U137: the MPS / demand steps use today's BOM, routes and stock with the run's forecast; say so when those changed after the run.
  const runAt = Date.parse(run.started_at || run.created_at || "") || 0, after = (t: string) => !!t && Date.parse(t) > runAt;
  const [bomAt, selAt, rAt, riAt, invNow, setAt] = changed;
  const stale: string[] = [];
  if (after(bomAt) || after(selAt)) stale.push("bom");
  if (after(rAt) || after(riAt)) stale.push("route");
  if (invNow && ((run.inventory_import_id && invNow.id !== run.inventory_import_id) || (!run.inventory_import_id && after(invNow.imported_at)))) stale.push("stock");
  if (after(setAt)) stale.push("settings"); /* U202: e.g. the counted stock locations */
  const withSupplier = new Set<string>(months.filter((m) => m.supplier_id).map((m) => m.item_id));
  const runDate = String(run.run_date || "").slice(0, 10), runMonth = ym(runDate);
  const H = [...new Set<string>(months.map((m) => ym(m.month)))].filter((m) => m >= runMonth).sort();
  const idx = new Map(H.map((m, i) => [m, i]));
  // The engine counts only the days left in the run month (bundle.ts firstFrac); the MPS does the same.
  const rd = new Date(`${runDate}T00:00:00Z`), dim = new Date(Date.UTC(rd.getUTCFullYear(), rd.getUTCMonth() + 1, 0)).getUTCDate();
  const firstFrac = H[0] === runMonth ? (dim - rd.getUTCDate() + 1) / dim : 1;
  const item = new Map<string, any>(items.map((i) => [i.id, i]));
  const idByCode = new Map<string, string>(items.map((i) => [i.item_code, i.id]));
  const routeOf = new Map<string, any>(routes.map((r) => [r.normalized_part_number, r]));
  const stockOf = new Map<string, number>(inv.map((r) => [r.item_id, Math.max(0, n(r.on_hand_qty) - n(r.allocated_qty) - n(r.quality_hold_qty))]));
  const setRoots = new Set<string>(), setParts = new Set<string>();
  for (const b of bundle) { const r = idByCode.get(b.root_item_code), c = idByCode.get(b.component_item_code); if (r) setRoots.add(r); if (c) setParts.add(c); }
  const comps = new Map<string, { id: string; qty: number }[]>();
  for (const b of bx) { if (!b.root_item_id) continue; const l = comps.get(b.root_item_id) || []; const e = l.find((x) => x.id === b.component_item_id); if (e) e.qty += n(b.qty_per_root); else l.push({ id: b.component_item_id, qty: n(b.qty_per_root) }); comps.set(b.root_item_id, l); }

  // 1–3: forecast per FG, − FG stock (used first, month by month) = MPS.
  const fcBy = new Map<string, number[]>();
  for (const f of fc) { const i = idx.get(ym(f.demand_month)); if (i == null || !f.item_id) continue; const a = fcBy.get(f.item_id) || H.map(() => 0); a[i] += n(f.final_qty) * (i === 0 ? firstFrac : 1); fcBy.set(f.item_id, a); }
  // Louis 2026-12-28 06:15: quantities are whole units, rounded UP (the prorated run month gives decimals).
  for (const a of fcBy.values()) a.forEach((q, i) => { a[i] = Math.ceil(q - 1e-9); });
  const fg: FgRow[] = [];
  for (const [id, a] of fcBy) {
    const it = item.get(id); if (!it || !a.some((q) => q > 0)) continue;
    let s = Math.floor(stockOf.get(id) || 0); const used: number[] = [], mps: number[] = [];
    for (const q of a) { const u = Math.min(s, q); s -= u; used.push(u); mps.push(q - u); }
    const r = routeOf.get(it.normalized_part_number);
    fg.push({ itemId: id, code: it.item_code, name: it.item_name || "", uom: it.base_uom || "", collection: r?.collection || "", route: setRoots.has(id) ? "havas_set" : r?.route || "", forecast: a, stock: stockOf.get(id) || 0, stockUsed: used, mps, hasBom: comps.has(id) });
  }
  fg.sort((x, y) => (x.collection || "~").localeCompare(y.collection || "~") || cmpBySize(x, y));

  // 4: MPS × BOM = material demand, with pegging to each FG.
  const mat = new Map<string, MatRow>();
  for (const f of fg) for (const c of comps.get(f.itemId) || []) {
    const it = item.get(c.id); if (!it) continue;
    let m = mat.get(c.id);
    if (!m) { m = { itemId: c.id, code: it.item_code, name: it.item_name || "", uom: it.base_uom || "", group: it.part_group || "", inSet: setParts.has(c.id), noSupplier: !setParts.has(c.id) && !withSupplier.has(c.id), demand: H.map(() => 0), pegs: [] }; mat.set(c.id, m); }
    const q = f.mps.map((x) => x * c.qty);
    q.forEach((x, i) => { m!.demand[i] += x; });
    m.pegs.push({ fgId: f.itemId, fgCode: f.code, qtyPer: c.qty, qty: q });
  }
  const mats = [...mat.values()].filter((m) => m.demand.some((x) => x > 0)).sort((a, b) => (a.group || "~").localeCompare(b.group || "~", undefined, { numeric: true }) || cmpBySize(a, b));
  const setComps: FlowData["setComps"] = {};
  for (const b of bundle) { const r = idByCode.get(b.root_item_code), c = idByCode.get(b.component_item_code); if (!r || !c) continue; const it = item.get(c); (setComps[r] ||= []).push({ code: it.item_code, name: it.item_name || "", uom: it.base_uom || "", qty: n(b.qty_per_root) }); }
  for (const k in setComps) setComps[k].sort(cmpBySize);
  const planned = months.filter((m) => n(m.planned_receipt) > 0);
  // MRP record per material (Louis 2026-12-28 06:41: one grid with opening stock, receipts, demand, … , quantity to order).
  const supOf = new Map<string, any>(sups.map((x) => [x.id, x]));
  const recMap = new Map<string, MrpRec>();
  for (const r of months) {
    const i = idx.get(ym(r.month)); if (i == null) continue;
    const k = `${r.item_id}|${r.supplier_id || ""}`;
    let x = recMap.get(k);
    if (!x) {
      const it = item.get(r.item_id) || {}, sp = supOf.get(r.supplier_id) || {}, z = () => H.map(() => 0);
      x = { itemId: r.item_id, code: it.item_code || "?", name: it.item_name || "", uom: it.base_uom || "", group: it.part_group || "", supplierId: r.supplier_id || "", supplier: sp.short_name || sp.supplier_name || sp.supplier_code || "", leadTime: n(sp.lead_time_days),
        isSet: setRoots.has(r.item_id) || routeOf.get(it.normalized_part_number)?.route === "havas_btp", inSet: setParts.has(r.item_id), opening: z(), receipts: z(), gross: z(), before: z(), safety: z(), net: z(), planned: z(), end: z(), prev: z(), orderBy: H.map(() => ""), zone: H.map(() => ""), forecast: z(), actual: z() };
      recMap.set(k, x);
    }
    x.receipts[i] += n(r.scheduled_receipts); x.gross[i] += n(r.gross_demand); x.before[i] += n(r.projected_before_plan);
    x.safety[i] += n(r.safety_stock); x.net[i] += n(r.net_requirement); x.planned[i] += n(r.planned_receipt); x.end[i] += n(r.projected_end); x.prev[i] += n(r.previous_qty);
    x.opening[i] += n(r.projected_before_plan) + n(r.gross_demand) - n(r.scheduled_receipts);
    if (n(r.planned_receipt) > 0 && r.order_by_date) x.orderBy[i] = String(r.order_by_date).slice(0, 10);
    x.zone[i] = r.zone || ""; x.forecast[i] += n(r.forecast_qty);
  }
  const planOf = new Map<string, any>(); for (const l of planLines) if (!planOf.has(l.item_id)) planOf.set(l.item_id, l);
  const recentOf = new Map<string, Map<string, number>>(); const nowYm = new Date().toISOString().slice(0, 7), recentEnd = firstMonth && firstMonth < nowYm ? firstMonth : nowYm, p4 = firstMonth ? back4(recentEnd) : ""; // the last 4 COMPLETE months (never the running month)
  const salesOf = new Map<string, number[]>(); for (const r of sales) { const mo = ym(r.month); if (mo >= p4 && mo < recentEnd) { const mm = recentOf.get(r.item_code) || new Map(); mm.set(mo, (mm.get(mo) || 0) + n(r.qty)); recentOf.set(r.item_code, mm); continue; } const i = idx.get(mo); if (i == null) continue; const a = salesOf.get(r.item_code) || H.map(() => 0); a[i] += n(r.qty); salesOf.set(r.item_code, a); }
  for (const x of recMap.values()) { const l = planOf.get(x.itemId); if (l) { x.plan = l.packing?.plan || undefined; x.moq = n(l.moq_qty) || undefined; x.pack = { pcsPerBale: n(l.packing?.pcsPerBale) || undefined, balesPerContainer: n(l.packing?.balesPerContainer) || undefined }; } const a = salesOf.get(x.code); if (a) x.actual = a; if (x.isSet && p4) { const mm = recentOf.get(x.code); x.recent = [0, 1, 2, 3].map((k) => { const d = new Date(Date.UTC(Number(p4.slice(0, 4)), Number(p4.slice(5, 7)) - 1 + k, 1)); const mo = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; return { month: mo, qty: mm?.get(mo) || 0 }; }); } }
  const recs = [...recMap.values()].filter((x) => [x.gross, x.receipts, x.planned].some((a) => a.some((v) => v > 0)))
    .sort((a, b) => a.supplier.localeCompare(b.supplier) || (a.group || "~").localeCompare(b.group || "~", undefined, { numeric: true }) || cmpBySize(a, b));
  const data: FlowData = {
    runId: run.id, runDate, runStatus: run.status, versionName: ver?.version_name || "", months: H, firstFrac,
    fg, mats, noBom: fg.filter((f) => !f.hasBom && f.mps.some((x) => x > 0)),
    plannedItems: new Set(planned.map((m) => m.item_id)).size, plannedSuppliers: new Set(planned.map((m) => m.supplier_id).filter(Boolean)).size, alerts, stale, recs, setComps,
  };
  return data;
}
export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
