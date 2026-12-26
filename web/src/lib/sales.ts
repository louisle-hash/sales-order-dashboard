// Sales order rows: loading from Supabase and the metrics used by the sales screens.
// Ported from the legacy bundle (legacy/app.pretty.js: Vde, D4, Ga, kr, QI, gh, R2e, Ka).
import { rest, restAll } from "./supabase";
import { monthKey } from "./format";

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
export interface SalesDataset { meta: SalesImport | null; rows: SalesRow[] }

/** Latest complete import and all of its rows. */
export async function loadSales(onProgress?: (done: number, total: number) => void): Promise<SalesDataset> {
  const meta = (await rest<SalesImport[]>("dashboard_imports?select=id,file_name,row_count,data_through_date,imported_at&import_status=eq.complete&order=imported_at.desc&limit=1"))[0] || null;
  if (!meta) return { meta: null, rows: [] };
  onProgress?.(0, meta.row_count);
  const raw = await restAll<{ source_row: number; payload: unknown }>(`sales_order_rows?select=source_row,payload&import_id=eq.${encodeURIComponent(meta.id)}&order=source_row.asc`, meta.row_count);
  onProgress?.(raw.length, meta.row_count);
  return { meta, rows: raw.map((r) => fromPayload(r.payload, r.source_row)).filter((r): r is SalesRow => !!r) };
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
