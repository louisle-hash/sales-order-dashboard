// Sales order rows: loading from Supabase and the metrics used by the sales screens.
// Ported from the legacy bundle (legacy/app.pretty.js: Vde, D4, Ga, kr, QI, gh, R2e, Ka).
import { api, rest, restAll } from "./supabase";
import { monthKey } from "./format";
import { cachedLoad, type LoadCtx } from "./dataCache";
import { PM_DEPS, pmRev } from "./partMaster";

export interface SalesRow {
  so: string;
  customer: string;
  customerPO: string;
  salesPerson: string;
  state: string;
  className: string;
  location: string;
  orderStatus: string;
  orderIssued: Date | null;
  orderScheduled: Date | null;
  orderFulfilled: Date | null;
  product: string;
  description: string;
  orderedQty: number;
  uom: string;
  orderedPrice: number;
  shippedQty: number;
  shippedPrice: number;
  remainingQty: number;
  remainingPrice: number;
  itemStatus: string;
  itemType: string;
  itemScheduled: Date | null;
  itemFulfilled: Date | null;
  revenue: number;
  sourceRow: number;
}

const toDate = (v: unknown) => {
  if (v == null || v === "") return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};
/** Map one stored payload (sales_order_rows.payload) to a row. */
export function fromPayload(p: any, sourceRow: number): SalesRow | null {
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  const s = (k: string) => (p[k] == null ? "" : String(p[k]));
  const n = (k: string) => {
    const v = Number(p[k]);
    return Number.isFinite(v) ? v : 0;
  };
  return {
    so: s("so"), customer: s("customer"), customerPO: s("customerPO"), salesPerson: s("salesPerson"),
    state: s("state") || "(Missing)", className: s("className"), location: s("location"), orderStatus: s("orderStatus"),
    orderIssued: toDate(p.orderIssued), orderScheduled: toDate(p.orderScheduled), orderFulfilled: toDate(p.orderFulfilled),
    product: s("product") || "(Missing SKU)", description: s("description"), orderedQty: n("orderedQty"), uom: s("uom"),
    orderedPrice: n("orderedPrice"), shippedQty: n("shippedQty"), shippedPrice: n("shippedPrice"), remainingQty: n("remainingQty"),
    remainingPrice: n("remainingPrice"), itemStatus: s("itemStatus"), itemType: s("itemType"),
    itemScheduled: toDate(p.itemScheduled), itemFulfilled: toDate(p.itemFulfilled), revenue: n("revenue"),
    sourceRow: Number.isFinite(Number(p.sourceRow)) ? Number(p.sourceRow) : sourceRow,
  };
}

export interface SalesImport { id: string; file_name: string; row_count: number; data_through_date: string | null; imported_at: string }
export interface SalesDataset { meta: SalesImport | null; rows: SalesRow[]; revision: number }

const countOf = (h: Headers) => Number((h.get("content-range") || "").split("/").pop()) || 0;
// Browser cache of the rows of one import (legacy Sde/gO/xde): re-downloads only when a new import exists.
const DB = "as-sales-cache", STORE = "datasets";
function idb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((ok) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); });
}
async function cacheGet(key: string): Promise<unknown[] | null> {
  const db = await idb(); if (!db) return null;
  return new Promise((ok) => { const r = db.transaction(STORE, "readonly").objectStore(STORE).get(key); r.onsuccess = () => { ok((r.result as unknown[]) || null); db.close(); }; r.onerror = () => { ok(null); db.close(); }; });
}
async function cachePut(key: string, rows: unknown[]) {
  const db = await idb(); if (!db) return;
  await new Promise<void>((ok) => { const t = db.transaction(STORE, "readwrite"); t.objectStore(STORE).clear(); t.objectStore(STORE).put(rows, key); t.oncomplete = () => ok(); t.onerror = () => ok(); });
  db.close();
}

/** Latest complete import that has rows visible to this account (legacy Wde/Gb/Xde), with its revision number. */
export async function loadSales(onProgress?: (done: number, total: number) => void, userId = ""): Promise<SalesDataset> {
  const { data: imports, headers } = await api<SalesImport[]>("/rest/v1/dashboard_imports?select=id,file_name,row_count,data_through_date,imported_at&import_status=eq.complete&order=imported_at.desc&limit=25", { headers: { Prefer: "count=exact", Range: "0-24" } });
  const revision = Math.max(1, countOf(headers));
  for (const meta of imports || []) {
    if (!meta.id || !(Number(meta.row_count) > 0)) continue;
    const { headers: h } = await api(`/rest/v1/sales_order_rows?select=id&import_id=eq.${encodeURIComponent(meta.id)}&limit=1`, { headers: { Prefer: "count=exact", Range: "0-0" } });
    const visible = countOf(h);
    if (visible <= 0) continue;
    const key = `${userId}|${meta.id}|${visible}`;
    let raw = (await cacheGet(key)) as { source_row: number; payload: unknown }[] | null;
    if (!raw || raw.length !== visible) {
      onProgress?.(0, visible);
      raw = await restAll<{ source_row: number; payload: unknown }>(`sales_order_rows?select=source_row,payload&import_id=eq.${encodeURIComponent(meta.id)}&order=source_row.asc`, visible);
      onProgress?.(raw.length, visible);
      if (raw.length === visible) void cachePut(key, raw);
    }
    return { meta: { ...meta, row_count: visible }, revision, rows: raw.map((r) => fromPayload(r.payload, r.source_row)).filter((r): r is SalesRow => !!r) };
  }
  return { meta: null, rows: [], revision };
}

/** Shared product classification (Master Data): product key -> industry/category. */
export type Mappings = Record<string, { industry?: string; category?: string; displayName?: string; lifecycleStatus?: string }>;
export async function loadMappings(): Promise<Mappings> {
  try {
    const r = await rest<{ product_mappings: Mappings }[]>("dashboard_shared_config?select=product_mappings&id=eq.product-classification&limit=1");
    return r[0]?.product_mappings || {};
  } catch {
    return {};
  }
}

const SIZE_SUFFIX = /-(TWIN(?: XL)?|FULL|QUEEN|KING|CAL KING|SPLIT KING|EAST KING|WEST KING|CK|EK|Q|K|F|TXL)$/i;
/** Product key used by Master Data (legacy Ka). */
export function productKey(product: string, description: string) {
  const p = product.replace(SIZE_SUFFIX, "").replace(/\s+/g, " ").trim();
  return p && p !== "(Missing SKU)" ? p : description.replace(SIZE_SUFFIX, "").split(/[-–|]/)[0].trim() || "(Unclassified product)";
}
export type Industry = "Foam" | "Mattress";
export function industryOf(r: SalesRow, m: Mappings): Industry {
  const x = m[productKey(r.product, r.description)];
  if (x?.industry === "Foam" || x?.industry === "Mattress") return x.industry;
  if (/foam/i.test(x?.category || "")) return "Foam";
  return /\bfoam\b|eco\s*foam/.test(`${r.product} ${r.description} ${r.itemType} ${r.className}`.toLowerCase()) ? "Foam" : "Mattress";
}

export const rowDate = (r: SalesRow) => r.itemFulfilled || r.orderFulfilled || r.orderIssued;

export interface Filters {
  start: string;
  end: string;
  salesperson: string;
  customer: string;
  state: string;
  location: string;
  status: string;
  uom: string;
  industry: string;
  search: string;
  includeFuture: boolean;
}
export const EMPTY_FILTERS: Filters = { start: "", end: "", salesperson: "", customer: "", state: "", location: "", status: "", uom: "", industry: "", search: "", includeFuture: false };

export function applyFilters(rows: SalesRow[], f: Filters, m: Mappings) {
  const start = f.start ? new Date(`${f.start}T00:00:00`) : null;
  const end = f.end ? new Date(`${f.end}T23:59:59`) : null;
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  const q = f.search.trim().toLowerCase();
  return rows.filter((r) => {
    const d = rowDate(r);
    if (!f.includeFuture && d && d > today) return false;
    if (start && (!d || d < start)) return false;
    if (end && (!d || d > end)) return false;
    if (f.salesperson && r.salesPerson !== f.salesperson) return false;
    if (f.customer && r.customer !== f.customer) return false;
    if (f.state && r.state !== f.state) return false;
    if (f.location && r.location !== f.location) return false;
    if (f.status && r.orderStatus !== f.status) return false;
    if (f.uom && r.uom !== f.uom) return false;
    if (f.industry && industryOf(r, m) !== f.industry) return false;
    if (q && !`${r.so} ${r.customer} ${r.salesPerson} ${r.product} ${r.description}`.toLowerCase().includes(q)) return false;
    return true;
  });
}
/** Same-length period right before the selected one (legacy L2e); null without a full range. */
export function priorPeriod(rows: SalesRow[], f: Filters, m: Mappings) {
  if (!f.start || !f.end) return null;
  const s = new Date(`${f.start}T00:00:00`);
  const len = new Date(`${f.end}T23:59:59`).getTime() - s.getTime() + 1;
  const pe = new Date(s.getTime() - 1);
  const ps = new Date(pe.getTime() - len + 1);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return applyFilters(rows, { ...f, start: iso(ps), end: iso(pe) }, m);
}

const sum = (rows: SalesRow[], k: keyof SalesRow) => rows.reduce((a, r) => a + (typeof r[k] === "number" ? (r[k] as number) : 0), 0);
export function summarize(rows: SalesRow[]) {
  const revenue = sum(rows, "revenue"), ordered = sum(rows, "orderedPrice"), backlog = sum(rows, "remainingPrice"), units = sum(rows, "shippedQty");
  const orders = new Set(rows.map((r) => r.so).filter(Boolean)).size;
  const customers = new Set(rows.filter((r) => r.revenue !== 0).map((r) => r.customer).filter(Boolean)).size;
  const eligible = rows.filter((r) => r.itemScheduled && r.itemFulfilled);
  const onTime = eligible.filter((r) => r.itemFulfilled!.getTime() <= r.itemScheduled!.getTime()).length;
  return {
    revenue, ordered, backlog, units, orders, customers, lines: rows.length,
    aov: orders ? revenue / orders : 0,
    fulfillment: ordered ? revenue / ordered : 0,
    ontime: eligible.length ? onTime / eligible.length : null,
    eligible: eligible.length,
  };
}
export type Summary = ReturnType<typeof summarize>;

export interface Ranked { name: string; revenue: number; ordered: number; backlog: number; orders: number; customers: number; units: number }
export function topBy(rows: SalesRow[], dim: keyof SalesRow, n = 12): Ranked[] {
  const m = new Map<string, { name: string; revenue: number; ordered: number; backlog: number; units: number; orders: Set<string>; customers: Set<string> }>();
  for (const r of rows) {
    const k = String(r[dim] || "(Missing)");
    const g = m.get(k) || { name: k, revenue: 0, ordered: 0, backlog: 0, units: 0, orders: new Set(), customers: new Set() };
    g.revenue += r.revenue;
    g.ordered += r.orderedPrice;
    g.backlog += r.remainingPrice;
    g.units += r.shippedQty;
    g.orders.add(r.so);
    g.customers.add(r.customer);
    m.set(k, g);
  }
  return [...m.values()].map((g) => ({ ...g, orders: g.orders.size, customers: g.customers.size })).sort((a, b) => b.revenue - a.revenue).slice(0, n);
}
export function monthlyByIndustry(rows: SalesRow[], m: Mappings) {
  const out = new Map<string, { month: string; foamRevenue: number; mattressRevenue: number; ordered: number }>();
  for (const r of rows) {
    const d = rowDate(r);
    if (!d) continue;
    const k = monthKey(d);
    const g = out.get(k) || { month: k, foamRevenue: 0, mattressRevenue: 0, ordered: 0 };
    if (industryOf(r, m) === "Foam") g.foamRevenue += r.revenue;
    else g.mattressRevenue += r.revenue;
    g.ordered += r.orderedPrice;
    out.set(k, g);
  }
  return [...out.values()].sort((a, b) => a.month.localeCompare(b.month));
}
export const distinct = (rows: SalesRow[], k: keyof SalesRow) => [...new Set(rows.map((r) => String(r[k] ?? "")).filter(Boolean))].sort((a, b) => a.localeCompare(b));

/** Model name used when Master Data has no display name (legacy Uf). */
export function modelName(key: string) {
  return (key.replace(/\b(MATTRESS|FOUNDATION|BOX|ADJ BASE|ADJUSTABLE BASE)\b.*$/i, "").trim().split(/\s+/)[0] || key).replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}
/** Ranking by product display name (legacy XI). */
export function topProducts(rows: SalesRow[], m: Mappings): Ranked[] {
  const out = new Map<string, { name: string; revenue: number; ordered: number; backlog: number; units: number; orders: Set<string>; customers: Set<string> }>();
  for (const r of rows) {
    const k = productKey(r.product, r.description);
    const name = m[k]?.displayName?.trim() || modelName(k);
    const g = out.get(name) || { name, revenue: 0, ordered: 0, backlog: 0, units: 0, orders: new Set(), customers: new Set() };
    g.revenue += r.revenue;
    g.ordered += r.orderedPrice;
    g.backlog += r.remainingPrice;
    g.units += r.shippedQty;
    g.orders.add(r.so);
    g.customers.add(r.customer);
    out.set(name, g);
  }
  return [...out.values()].map((g) => ({ ...g, orders: g.orders.size, customers: g.customers.size })).sort((a, b) => b.revenue - a.revenue);
}
/** Revenue by Master Data category (unclassified kept separately). */
export function byCategory(rows: SalesRow[], m: Mappings) {
  const out = new Map<string, { name: string; revenue: number }>();
  for (const r of rows) {
    const name = m[productKey(r.product, r.description)]?.category || "Chưa phân loại";
    const g = out.get(name) || { name, revenue: 0 };
    g.revenue += r.revenue;
    out.set(name, g);
  }
  return [...out.values()].sort((a, b) => b.revenue - a.revenue);
}
/** New / lost / active customers per month (legacy use). */
export function customerMovement(rows: SalesRow[]) {
  const byMonth = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!(r.revenue > 0) || !r.customer) continue;
    const d = rowDate(r);
    if (!d) continue;
    const k = monthKey(d);
    (byMonth.get(k) || byMonth.set(k, new Set()).get(k)!).add(r.customer);
  }
  const keys = [...byMonth.keys()].sort();
  if (!keys.length) return [];
  const [y0, m0] = keys[0].split("-").map(Number), [y1, m1] = keys[keys.length - 1].split("-").map(Number);
  const months: string[] = [];
  for (let d = new Date(y0, m0 - 1, 1); d <= new Date(y1, m1 - 1, 1); d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(monthKey(d));
  const seen = new Set<string>();
  let prev = new Set<string>();
  return months.map((month) => {
    const cur = byMonth.get(month) || new Set<string>();
    const newCustomers = [...cur].filter((c) => !seen.has(c)).length;
    const lostCustomers = [...prev].filter((c) => !cur.has(c)).length;
    cur.forEach((c) => seen.add(c));
    prev = cur;
    return { month, newCustomers, lostCustomers, activeCustomers: cur.size };
  });
}
/** Monthly revenue for a set of salespeople. */
export function monthlyBySeller(rows: SalesRow[], names: string[]) {
  const out = new Map<string, Record<string, number | string>>();
  for (const r of rows) {
    const d = rowDate(r);
    if (!d) continue;
    const k = monthKey(d);
    const g = out.get(k) || { month: k };
    if (names.includes(r.salesPerson)) g[r.salesPerson] = Number(g[r.salesPerson] || 0) + r.revenue;
    out.set(k, g);
  }
  return [...out.values()].sort((a, b) => String(a.month).localeCompare(String(b.month)));
}

/* ---------------- Product classification (Master Data) and product matrix (legacy nbe/rbe/tbe/abe) ---------------- */
export interface CategoryDef { name: string; parent: string }
export interface Classification { mappings: Mappings; parents: string[]; definitions: CategoryDef[] }
const foldVi = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/\s+/g, " ").trim();
/** Tier order of a category name: premium, mid, entry, other, undeclared (legacy ev). */
export function tierRank(name: string) {
  const t = foldVi(name);
  if (t.includes("cao cap") || t.includes("premium") || t.includes("high end")) return 0;
  if (t.includes("trung cap") || t.includes("mid") || t.includes("medium")) return 1;
  if (t.includes("thap cap") || t.includes("basic") || t.includes("entry")) return 2;
  if (t.includes("chua khai bao") || t.includes("not declared") || t.includes("unclassified")) return 9;
  return 3;
}
const normPartNo = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").replace(/\s*&\s*/g, "&").toUpperCase();
export interface PartClass { partNumber: string; normalizedPartNumber: string; consolidatedProductName: string; declaredCategory: string; industry: string; lifecycleStatus: string; parentGroup: string }
/** Product classification derived from the latest Part Master, exactly as the old app ($2e + Ac.get). */
export function deriveClassification(rows: SalesRow[], parts: PartClass[]): Classification {
  const byPart = new Map<string, PartClass>(), byNorm = new Map<string, PartClass | null>();
  for (const p of parts) {
    byPart.set(p.partNumber, p);
    byNorm.set(p.normalizedPartNumber, byNorm.has(p.normalizedPartNumber) ? null : p);
  }
  const get = (pn: string) => byPart.get(pn) || byNorm.get(normPartNo(pn)) || null;
  const mappings: Mappings = {};
  for (const r of rows) {
    const u = get(r.product);
    if (!u) continue;
    const k = productKey(r.product, r.description), f = mappings[k] || { displayName: "", category: "", industry: "", lifecycleStatus: "" };
    mappings[k] = { displayName: f.displayName || u.consolidatedProductName, category: f.category || u.declaredCategory, industry: f.industry || u.industry, lifecycleStatus: f.lifecycleStatus || u.lifecycleStatus };
  }
  const parents = [...new Set(parts.map((p) => p.parentGroup).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  const defs = new Map<string, CategoryDef>();
  for (const p of parts) if (p.declaredCategory && p.parentGroup && !defs.has(p.declaredCategory)) defs.set(p.declaredCategory, { name: p.declaredCategory, parent: p.parentGroup });
  const definitions = [...defs.values()].sort((a, b) => a.parent.localeCompare(b.parent, undefined, { sensitivity: "base" }) || tierRank(a.name) - tierRank(b.name));
  return { mappings, parents, definitions };
}
const LIFE_OK = new Set(["new", "growth", "decline", "stable", "death"]);
/** Latest complete Part Master import (skipping imports whose rows are missing, legacy Kb). */
export function loadPartClasses(): Promise<PartClass[]> { return cachedLoad(`partClasses|${pmRev()}`, PM_DEPS, (ctx) => loadPartClassesRaw(ctx)); }
async function loadPartClassesRaw(ctx?: LoadCtx): Promise<PartClass[]> {
  try {
    const imps = await rest<{ id: string; row_count: number }[]>("part_master_imports?select=id,row_count&import_status=eq.complete&order=imported_at.desc&limit=25");
    for (const imp of imps) {
      if (!imp.id || !(imp.row_count > 0)) continue;
      const raw = await restAll<any>(`part_master_rows?select=source_row,part_number,normalized_part_number,industry,consolidated_product_name,parent_group,declared_category,lifecycle_status&import_id=eq.${encodeURIComponent(imp.id)}&order=source_row.asc`, imp.row_count);
      if (raw.length !== imp.row_count) continue;
      return raw.map((u) => ({
        partNumber: u.part_number || "", normalizedPartNumber: u.normalized_part_number || normPartNo(u.part_number || ""),
        consolidatedProductName: u.consolidated_product_name || "", declaredCategory: u.declared_category || "",
        industry: u.industry === "Foam" || u.industry === "Mattress" ? u.industry : "", lifecycleStatus: LIFE_OK.has(u.lifecycle_status) ? u.lifecycle_status : "", parentGroup: u.parent_group || "",
      }));
    }
  } catch { /* no Part Master access: fall back to name-based rules */ if (ctx) ctx.failed = true; }
  return [];
}
export async function loadClassification(rows: SalesRow[]): Promise<Classification> {
  return deriveClassification(rows, await loadPartClasses());
}

export type Lifecycle = "new" | "growth" | "decline" | "stable" | "death";
export const LIFECYCLE_ORDER: Lifecycle[] = ["death", "decline", "new", "growth", "stable"];
export const LIFECYCLE_VI: Record<Lifecycle, string> = { new: "Mới phát triển", growth: "Đang tăng trưởng", decline: "Đang suy giảm", stable: "Ổn định", death: "Khai tử" };
export function autoLifecycle(rows: SalesRow[], ref: Date): Lifecycle {
  const dated = rows.map((r) => ({ r, d: rowDate(r) })).filter((x) => x.d) as { r: SalesRow; d: Date }[];
  if (!dated.length) return "stable";
  const first = Math.min(...dated.map((x) => x.d.getTime())), a = ref.getTime() - 90 * 864e5, b = ref.getTime() - 180 * 864e5;
  if (first >= a) return "new";
  const recent = dated.filter((x) => x.d.getTime() >= a).reduce((s, x) => s + x.r.revenue, 0);
  const before = dated.filter((x) => x.d.getTime() >= b && x.d.getTime() < a).reduce((s, x) => s + x.r.revenue, 0);
  if (!before) return recent > 0 ? "growth" : "stable";
  const g = (recent - before) / Math.abs(before);
  return g > 0.1 ? "growth" : g < -0.1 ? "decline" : "stable";
}
export interface MatrixItem { product: string; family: string; parent: string; uom: string; revenue: number; ordered: number; backlog: number; qty: number; orders: number; asp: number; lifecycleStatus: Lifecycle; lifecycleDeclared: boolean }
export function matrixItems(rows: SalesRow[], m: Mappings, defs: CategoryDef[]): MatrixItem[] {
  const ref = new Date(Math.max(...rows.map((r) => rowDate(r)?.getTime() || 0), Date.now()));
  const byKey = new Map<string, SalesRow[]>();
  for (const r of rows) { const k = productKey(r.product, r.description); (byKey.get(k) || byKey.set(k, []).get(k)!).push(r); }
  const life = new Map([...byKey].map(([k, rs]) => [k, (m[k]?.lifecycleStatus as Lifecycle) || autoLifecycle(rs, ref)]));
  const out = new Map<string, any>();
  for (const r of rows) {
    if (!r.product || r.product === "(Missing SKU)") continue;
    const k = productKey(r.product, r.description), x = m[k];
    const product = x?.displayName?.trim() || modelName(k), family = x?.category || "(Chưa khai báo)";
    const parent = defs.find((d) => d.name === family)?.parent || "(Chưa gán nhóm mẹ)";
    const id = `${product}|${family}|${parent}|${r.uom}`;
    const g = out.get(id) || { product, family, parent, uom: r.uom || "(Missing)", revenue: 0, ordered: 0, backlog: 0, qty: 0, orders: new Set(), statuses: new Set(), declared: new Set() };
    g.revenue += r.revenue; g.ordered += r.orderedPrice; g.backlog += r.remainingPrice; g.qty += r.shippedQty;
    g.orders.add(r.so); g.statuses.add(life.get(k) || "stable");
    if (x?.lifecycleStatus) g.declared.add(x.lifecycleStatus);
    out.set(id, g);
  }
  return [...out.values()].map((g) => ({
    product: g.product, family: g.family, parent: g.parent, uom: g.uom, revenue: g.revenue, ordered: g.ordered, backlog: g.backlog, qty: g.qty,
    orders: g.orders.size, asp: g.qty > 0 ? g.revenue / g.qty : 0,
    lifecycleStatus: LIFECYCLE_ORDER.find((s) => g.declared.has(s)) || LIFECYCLE_ORDER.find((s) => g.statuses.has(s)) || "stable",
    lifecycleDeclared: g.declared.size > 0,
  })).sort((a, b) => b.revenue - a.revenue);
}
/** ASP bands by quintile within a parent group (legacy rbe). */
export function aspBands(items: MatrixItem[]) {
  const v = items.map((i) => i.asp).filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return [{ min: 0, max: Infinity, label: "Không có ASP" }];
  const q = (p: number) => v[Math.min(v.length - 1, Math.floor((v.length - 1) * p))];
  const raw = [0, q(0.2), q(0.4), q(0.6), q(0.8), Infinity];
  const cuts = raw.filter((x, i) => i === 0 || x === Infinity || x > raw[i - 1]);
  const f = (x: number) => (x >= 1e3 ? `$${(x / 1e3).toFixed(x >= 1e4 ? 0 : 1)}K` : `$${Math.round(x)}`);
  return cuts.slice(0, -1).map((min, i) => ({ min, max: cuts[i + 1], label: i === 0 ? `< ${f(cuts[i + 1])}` : cuts[i + 1] === Infinity ? `≥ ${f(min)}` : `${f(min)}–${f(cuts[i + 1])}` }));
}
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/\s+/g, " ").trim();
const tier = (s: string) => { const t = fold(s); return t.includes("cao cap") || t.includes("premium") || t.includes("high end") ? 0 : t.includes("trung cap") || t.includes("mid") || t.includes("medium") ? 1 : t.includes("thap cap") || t.includes("basic") || t.includes("entry") ? 2 : t.includes("chua khai bao") || t.includes("not declared") || t.includes("unclassified") ? 9 : 3; };
/** Order of category rows inside a parent group (legacy tbe). */
export function familyOrder(parent: string, families: string[], items: MatrixItem[], defs: CategoryDef[]) {
  const pos = new Map(defs.filter((d) => d.parent === parent).map((d, i) => [d.name, i]));
  const rev = new Map<string, number>();
  items.forEach((i) => rev.set(i.family, (rev.get(i.family) || 0) + i.revenue));
  return [...families].sort((a, b) => {
    const t = tier(a) - tier(b); if (t) return t;
    const pa = pos.has(a), pb = pos.has(b);
    if (pa && pb) { const d = (pos.get(a) || 0) - (pos.get(b) || 0); if (d) return d; }
    if (pa !== pb) return pa ? -1 : 1;
    return (rev.get(b) || 0) - (rev.get(a) || 0) || a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  });
}
