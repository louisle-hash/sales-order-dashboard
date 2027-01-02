// Louis 2026-12-28: "load once, reload only when data changed".
// One shared cache for the supply screens:
//  - kept in memory across screen changes and saved in the browser (IndexedDB), so reopening the app shows data at once;
//  - each dataset is tagged with a "stamp" built from cheap change markers (latest import / run / edit time);
//  - a screen shows the cached data immediately and refetches only when its stamp changed (stale-while-revalidate).
import { isMissingRelation, readSession, rest } from "./supabase";

/* ---------------------------------------------------------------- change markers */
export type Marks = Record<string, string>;
let marks: { at: number; p: Promise<Marks> } | null = null;
/* U173: results also depend on the app's own formulas, so a new build starts a fresh cache */
const BUILD = typeof __BUILD_ID__ === "string" ? __BUILD_ID__ : "dev";
let noRpc = false;
const MARKS_TTL = 15000; // one check serves every screen opened within 15 s

const maxOf = (table: string, col: string, filter = "") =>
  rest<any[]>(`${table}?select=${col}&${col}=not.is.null${filter}&order=${col}.desc&limit=1`).then((r) => String(r[0]?.[col] ?? "")).catch(() => "?");

async function readMarks(): Promise<Marks> {
  // Preferred: one RPC planning_data_stamp (Agent 2, migration 20261228110000; keys = table names, values {at, n}). Fallback: small "latest row" reads in parallel.
  if (!noRpc) try {
    const r = await rest<Record<string, unknown>>("rpc/planning_data_stamp", { method: "POST", body: {} });
    if (r && typeof r === "object") return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  } catch (e) { if (isMissingRelation(e)) noRpc = true; }
  const run = rest<any[]>("mrp_run?select=id,completed_at,status&order=created_at.desc&limit=1").then((r) => `${r[0]?.id || ""}|${r[0]?.status || ""}|${r[0]?.completed_at || ""}`).catch(() => "?");
  const inv = rest<any[]>("v_latest_inventory_import?select=id&limit=1").then((r) => String(r[0]?.id || "")).catch(() => "?");
  const keys: [string, Promise<string>][] = [
    ["mrp_run", run], ["inventory_import_id", inv],
    ["supplier_order_plan", maxOf("supplier_order_plan", "updated_at")],
    ["supplier_item_policy", maxOf("supplier_item_policy", "updated_at")],
    ["suppliers", maxOf("suppliers", "updated_at")],
    ["bundle_item_policy", maxOf("bundle_item_policy", "updated_at")],
    ["part_group_default_supplier", maxOf("part_group_default_supplier", "updated_at")],
    ["forecast_version", maxOf("forecast_version", "updated_at")],
    ["bom_imports", maxOf("bom_imports", "imported_at")],
    ["bom_mrp_selections", maxOf("bom_mrp_selections", "updated_at")],
    ["production_route", maxOf("production_route", "updated_at")],
    ["production_route_item", maxOf("production_route_item", "updated_at")],
    ["planning_settings", maxOf("planning_settings", "updated_at")],
    ["part_master_imports", maxOf("part_master_imports", "imported_at")],
    ["purchase_order_imports", maxOf("purchase_order_imports", "imported_at")],
  ];
  const vals = await Promise.all(keys.map((k) => k[1]));
  return Object.fromEntries(keys.map((k, i) => [k[0], vals[i]]));
}
/** Current change markers (shared, at most one read every 15 s). */
export function changeMarks(force = false): Promise<Marks> {
  if (force || !marks || Date.now() - marks.at > MARKS_TTL) {
    const p = readMarks();
    marks = { at: Date.now(), p };
    p.catch(() => { marks = null; });
  }
  return marks.p;
}
/** Stamp of one dataset = the markers it depends on. */
export async function stampOf(deps: string[], force = false) {
  const m = await changeMarks(force);
  return deps.map((d) => `${d}=${m[d] ?? ""}`).join(";");
}
/* Data saved from this app (imports, BOM choice, MRP run, plan edits): next check reads fresh markers. */
addEventListener("planning-data-changed", () => { marks = null; });
addEventListener("plan-run-finished", () => { marks = null; });
addEventListener("american-star-signed-out", () => { mem.clear(); marks = null; });

/* ---------------------------------------------------------------- browser storage */
const DB = "as-supply-cache", STORE = "datasets", VER = 1;
let swept = false;
function idb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((ok) => { try { const r = indexedDB.open(DB, VER); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => {
    const db = r.result;
    if (!swept) { swept = true; try { const st = db.transaction(STORE, "readwrite").objectStore(STORE), q = st.getAllKeys(); q.onsuccess = () => { for (const k of q.result) if (typeof k === "string" && !k.startsWith(`${BUILD}|`)) st.delete(k); }; } catch { /* ignore */ } } // older builds
    ok(db); }; r.onerror = () => ok(null); } catch { ok(null); } });
}
async function idbGet<T>(key: string): Promise<T | null> {
  const db = await idb(); if (!db) return null;
  return new Promise((ok) => { try { const r = db.transaction(STORE, "readonly").objectStore(STORE).get(key); r.onsuccess = () => { ok((r.result as T) ?? null); db.close(); }; r.onerror = () => { ok(null); db.close(); }; } catch { ok(null); db.close(); } });
}
async function idbPut(key: string, value: unknown) {
  const db = await idb(); if (!db) return;
  const dated = /^(.*\|)\d{4}-\d{2}-\d{2}$/.exec(key); // daily keys: drop earlier days of the same dataset
  await new Promise<void>((ok) => { try { const t = db.transaction(STORE, "readwrite"), st = t.objectStore(STORE);
    if (dated) { const r = st.getAllKeys(); r.onsuccess = () => { for (const k of r.result) if (typeof k === "string" && k !== key && k.slice(k.indexOf("|") + 1).startsWith(dated[1].slice(dated[1].indexOf("|") + 1))) st.delete(k); }; }
    st.put(value, key); t.oncomplete = () => ok(); t.onerror = () => ok(); t.onabort = () => ok(); } catch { ok(); } });
  db.close();
}

/* ---------------------------------------------------------------- cache */
interface Entry<T> { stamp: string; at: number; data: T }
const mem = new Map<string, Entry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
const userKey = (key: string) => `${BUILD}|${readSession()?.user?.id || "anon"}|${key}`;

/** Cached data of a dataset, if this tab already has it (no network). */
export function peekCached<T>(key: string): T | undefined { return mem.get(userKey(key))?.data as T | undefined; }
/** Same, also looking in browser storage (fast, no network). */
export async function storedCached<T>(key: string): Promise<T | undefined> {
  const k = userKey(key), m = mem.get(k); if (m) return m.data as T;
  const e = await idbGet<Entry<T>>(k); if (e) { mem.set(k, e); return e.data; }
  return undefined;
}
/** Data that matches the current markers: cached if unchanged, otherwise loaded and saved. */
/** Passed to loaders: wrap a fallback value so a failed side read marks the result as partial (U170: partial results are shown but never cached). */
export interface LoadCtx { soft: <V>(fallback: V) => () => V; failed: boolean }
export async function cachedLoad<T>(key: string, deps: string[], loader: (ctx: LoadCtx) => Promise<T>, opt: { persist?: boolean; force?: boolean } = {}): Promise<T> {
  const k = userKey(key);
  const run = async () => {
    const stamp = await stampOf(deps, opt.force).catch(() => "");
    let e = mem.get(k) as Entry<T> | undefined;
    if (!e && opt.persist !== false) { const s = await idbGet<Entry<T>>(k); if (s) { e = s; mem.set(k, s); } }
    if (e && stamp && e.stamp === stamp && !opt.force) return e.data;
    const ctx: LoadCtx = { failed: false, soft: (v) => () => { ctx.failed = true; return v; } };
    const data = await loader(ctx);
    if (ctx.failed || !stamp) { mem.delete(k); return data; } /* shown once, read again next time */
    const ne = { stamp, at: Date.now(), data };
    mem.set(k, ne);
    if (opt.persist !== false) void idbPut(k, ne).catch(() => undefined);
    return data;
  };
  const p = (inflight.get(k) as Promise<T> | undefined) || run().finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}
/** Raw access for screens that manage their own state (plan module): stored entry and save. */
export async function readStored<T>(key: string): Promise<{ stamp: string; data: T } | null> {
  const k = userKey(key), m = mem.get(k) as Entry<T> | undefined; if (m) return m;
  const e = await idbGet<Entry<T>>(k); if (e) mem.set(k, e); return e;
}
export function writeStored(key: string, stamp: string, data: unknown) {
  const k = userKey(key), e = { stamp, at: Date.now(), data }; mem.set(k, e); void idbPut(k, e).catch(() => undefined);
}
/** U174: sign-out removes every cached dataset from this browser. */
export async function clearAllCached() {
  mem.clear(); marks = null;
  const db = await idb(); if (!db) return;
  await new Promise<void>((ok) => { try { const t = db.transaction(STORE, "readwrite"); t.objectStore(STORE).clear(); t.oncomplete = () => ok(); t.onerror = () => ok(); } catch { ok(); } });
  db.close();
}
/** Forget one dataset (after a save that changes it). */
export function dropCached(key: string) { mem.delete(userKey(key)); }
