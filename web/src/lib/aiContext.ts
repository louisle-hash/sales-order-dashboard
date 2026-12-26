// Summary of the current screen sent to the AI analyst (legacy z2e).
import { applyFilters, autoLifecycle, industryOf, modelName, monthlyByIndustry, productKey, rowDate, summarize, topBy, topProducts, type Classification, type Filters, type SalesRow } from "./sales";
import { qualityChecks } from "../screens/DataTabs";
import { currentLocale, toEn, tr } from "./i18n";
import { LIFECYCLE_VI } from "./sales";
import type { AiContext } from "../components/AiAssistant";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function backlogAging(rows: SalesRow[], now = new Date()) {
  const n = [{ name: "Not due", value: 0 }, { name: "1–7 days", value: 0 }, { name: "8–30 days", value: 0 }, { name: "31–60 days", value: 0 }, { name: ">60 days", value: 0 }];
  rows.filter((r) => r.remainingPrice > 0).forEach((r) => {
    const a = r.itemScheduled ? Math.floor((now.getTime() - r.itemScheduled.getTime()) / 864e5) : -1;
    n[a <= 0 ? 0 : a <= 7 ? 1 : a <= 30 ? 2 : a <= 60 ? 3 : 4].value += r.remainingPrice;
  });
  return n;
}
export function buildAiContext(all: SalesRow[], f: Filters, cls: Classification, page: { id: string; label: string }, revision: { revision: number; updatedAt: string }): AiContext {
  const e = applyFilters(all, f, cls.mappings), d = summarize(e), m = cls.mappings;
  const dates = e.map(rowDate).filter((x): x is Date => !!x).sort((a, b) => a.getTime() - b.getTime());
  const parent = new Map(cls.definitions.map((x) => [x.name, x.parent]));
  const cats = new Map<string, { category: string; parentGroup: string; revenue: number; backlog: number; units: number; products: Set<string> }>();
  e.forEach((r) => {
    const k = productKey(r.product, r.description), c = m[k]?.category || "(Not declared)";
    const g = cats.get(c) || { category: c, parentGroup: parent.get(c) || "(Not assigned)", revenue: 0, backlog: 0, units: 0, products: new Set() };
    g.revenue += r.revenue; g.backlog += r.remainingPrice; g.units += r.shippedQty; g.products.add(m[k]?.displayName?.trim() || modelName(k)); cats.set(c, g);
  });
  // Lifecycle per product key: declared status, else the automatic one (legacy eR), grouped by status.
  const ref = new Date(Math.max(...e.map((r) => rowDate(r)?.getTime() || 0), Date.now()));
  const byKey = new Map<string, SalesRow[]>();
  e.forEach((r) => { const k = productKey(r.product, r.description); byKey.set(k, [...(byKey.get(k) || []), r]); });
  const statusOf = new Map([...byKey].map(([k, rs]) => [k, m[k]?.lifecycleStatus || autoLifecycle(rs, ref)]));
  const life = new Map<string, { status: string; revenue: number; products: Set<string> }>();
  e.forEach((r) => { const k = productKey(r.product, r.description), st = statusOf.get(k) || "stable"; const g = life.get(st) || { status: st, revenue: 0, products: new Set() }; g.revenue += r.revenue; g.products.add(m[k]?.displayName?.trim() || modelName(k)); life.set(st, g); });
  return {
    generatedAt: new Date().toISOString(),
    locale: currentLocale(),
    page: { id: page.id, label: tr(page.label) },
    dataRevision: revision,
    filters: { start: f.start || null, end: f.end || null, salesperson: f.salesperson || null, customer: f.customer || null, state: f.state || null, location: f.location || null, orderStatus: f.status || null, industry: f.industry || null, search: f.search || null, includeFuture: f.includeFuture },
    scope: { rowCount: e.length, dateStart: dates[0] ? iso(dates[0]) : "", dateEnd: dates.length ? iso(dates[dates.length - 1]) : "" },
    totals: d,
    industryBreakdown: (["Foam", "Mattress"] as const).map((ind) => { const s = summarize(e.filter((r) => industryOf(r, m) === ind)); return { industry: ind, revenue: s.revenue, revenueShare: d.revenue ? s.revenue / d.revenue : 0, backlog: s.backlog, customers: s.customers, orders: s.orders }; }),
    monthlyRevenue: monthlyByIndustry(e, m).slice(-24),
    topCustomers: topBy(e, "customer", 10),
    topSalespeople: topBy(e, "salesPerson", 10),
    topProducts: topProducts(e, m).slice(0, 10),
    topStates: topBy(e, "state", 10),
    orderStatuses: topBy(e, "orderStatus", 10),
    backlogAging: backlogAging(e),
    categories: [...cats.values()].map((s) => ({ category: s.category, parentGroup: s.parentGroup, revenue: s.revenue, backlog: s.backlog, units: s.units, products: s.products.size })).sort((a, b) => b.revenue - a.revenue).slice(0, 16),
    lifecycleStatuses: [...life.values()].map((s) => ({ status: s.status, revenue: s.revenue, products: s.products.size, label: tr(LIFECYCLE_VI[s.status as keyof typeof LIFECYCLE_VI] || s.status) })).sort((a, b) => b.revenue - a.revenue),
    dataQuality: qualityChecks(e).map((c) => ({ severity: c.sev, issue: toEn(c.title), count: c.count })),
  };
}
