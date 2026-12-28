// MRP flow (Louis 2026-12-28): Forecast FG → − FG stock → MPS (FG to produce / order) → × BOM → material demand → MRP.
// Everything comes from the latest completed MRP run, so the steps add up with the engine's calculation and the
// supplier order plan: the run's approved forecast version, its months, the BOM chosen for MRP (v_bom_explosion),
// stock (v_mrp_inventory_position) and the run's planned receipts.
import { rest, restAll } from "./supabase";

export interface FgRow {
  itemId: string; code: string; name: string; uom: string; collection: string; route: "as_make" | "havas_btp" | "havas_set" | "";
  forecast: number[]; stock: number; stockUsed: number[]; mps: number[]; hasBom: boolean;
}
export interface Peg { fgId: string; fgCode: string; qtyPer: number; qty: number[] }
export interface MatRow { itemId: string; code: string; name: string; uom: string; group: string; inSet: boolean; noSupplier: boolean; demand: number[]; pegs: Peg[] }
export interface FlowData {
  runId: string; runDate: string; runStatus: string; versionName: string; months: string[]; firstFrac: number;
  fg: FgRow[]; mats: MatRow[]; noBom: FgRow[];
  plannedItems: number; plannedSuppliers: number; alerts: number;
  /** inputs changed after the run (U137): "bom" | "route" | "stock" */
  stale: string[];
}
const n = (v: unknown) => Number(v) || 0;
const ym = (d: unknown) => String(d || "").slice(0, 7);
let cache: { key: string; at: number; data: FlowData } | null = null;
addEventListener("planning-data-changed", () => { cache = null; });

export async function loadFlow(force = false): Promise<FlowData | null> {
  const run = (await rest<any[]>("mrp_run?select=id,run_date,status,completed_at,started_at,created_at,inventory_import_id,forecast_version_id&status=in.(completed,approved)&order=created_at.desc&limit=1"))[0];
  if (!run) return null;
  const key = `${run.id}|${run.completed_at || ""}`;
  if (!force && cache?.key === key && Date.now() - cache.at < 120000) return cache.data;
  const latest = (path: string, col: string) => rest<any[]>(`${path}?select=${col}&${col}=not.is.null&order=${col}.desc&limit=1`).then((r) => String(r[0]?.[col] || "")).catch(() => "");
  const [months, items, fc, ver, inv, bx, bundle, routes, alerts, changed] = await Promise.all([
    restAll<any>(`mrp_item_month?select=item_id,supplier_id,month,planned_receipt&mrp_run_id=eq.${run.id}&order=month.asc,id.asc`),
    restAll<any>("item_master?select=id,item_code,item_name,base_uom,part_group,normalized_part_number&order=id.asc"),
    run.forecast_version_id ? restAll<any>(`forecast_line?select=item_id,demand_month,final_qty&version_id=eq.${run.forecast_version_id}&order=id.asc`) : Promise.resolve([]),
    run.forecast_version_id ? rest<any[]>(`forecast_version?select=version_name&id=eq.${run.forecast_version_id}`).then((r) => r[0]) : Promise.resolve(null),
    restAll<any>("v_mrp_inventory_position?select=item_id,on_hand_qty,allocated_qty,quality_hold_qty&order=item_id.asc"),
    restAll<any>("v_bom_explosion?select=root_item_id,component_item_id,qty_per_root&order=root_item_id.asc,component_item_id.asc"),
    restAll<any>("v_mrp_bundle_components?select=root_item_code,component_item_code&order=root_item_code.asc,component_item_code.asc"),
    restAll<any>("v_part_production_route?select=normalized_part_number,collection,route&order=normalized_part_number.asc"),
    rest<any[]>(`mrp_alert?select=id&mrp_run_id=eq.${run.id}&is_resolved=eq.false&limit=5000`).then((r) => r.length).catch(() => 0),
    Promise.all([latest("bom_imports", "imported_at"), latest("bom_mrp_selections", "updated_at"), latest("production_route", "updated_at"), latest("production_route_item", "updated_at"),
      rest<any[]>("v_latest_inventory_import?select=id,imported_at&limit=1").then((r) => r[0]).catch(() => null)]),
  ]);
  // U137: the MPS / demand steps use today's BOM, routes and stock with the run's forecast; say so when those changed after the run.
  const runAt = Date.parse(run.started_at || run.created_at || "") || 0, after = (t: string) => !!t && Date.parse(t) > runAt;
  const [bomAt, selAt, rAt, riAt, invNow] = changed;
  const stale: string[] = [];
  if (after(bomAt) || after(selAt)) stale.push("bom");
  if (after(rAt) || after(riAt)) stale.push("route");
  if (invNow && ((run.inventory_import_id && invNow.id !== run.inventory_import_id) || (!run.inventory_import_id && after(invNow.imported_at)))) stale.push("stock");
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
  fg.sort((x, y) => (x.collection || "~").localeCompare(y.collection || "~") || x.code.localeCompare(y.code));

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
  const mats = [...mat.values()].filter((m) => m.demand.some((x) => x > 0)).sort((a, b) => (a.group || "~").localeCompare(b.group || "~", undefined, { numeric: true }) || a.code.localeCompare(b.code));
  const planned = months.filter((m) => n(m.planned_receipt) > 0);
  const data: FlowData = {
    runId: run.id, runDate, runStatus: run.status, versionName: ver?.version_name || "", months: H, firstFrac,
    fg, mats, noBom: fg.filter((f) => !f.hasBom && f.mps.some((x) => x > 0)),
    plannedItems: new Set(planned.map((m) => m.item_id)).size, plannedSuppliers: new Set(planned.map((m) => m.supplier_id).filter(Boolean)).size, alerts, stale,
  };
  cache = { key, at: Date.now(), data };
  return data;
}
export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
