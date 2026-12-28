// Click-through detail for a salesperson, customer, product or category (legacy ZI).
import { useEffect, useMemo } from "react";
import { X } from "lucide-react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { tooltipStyle } from "./ui";
import { isEn } from "../lib/i18n";
import { isoDay, money, money2, num1, pct, shortMoney } from "../lib/format";
import { modelName, productKey, rowDate, summarize, topBy, type CategoryDef, type Mappings, type Ranked, type SalesRow } from "../lib/sales";

export type DrillType = "salesPerson" | "customer" | "product" | "category";
export interface DrillSel { type: DrillType; name: string }

const LABEL: Record<DrillType, string> = { product: "Sản phẩm", category: "Phân loại sản phẩm", salesPerson: "Nhân viên bán hàng", customer: "Khách hàng" };
const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const sd = (a: number[]) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); };
const addMonth = (m: string, k: number) => { const [y, mo] = m.split("-").map(Number); const d = new Date(y, mo - 1 + k, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

function monthly(rows: SalesRow[]) {
  const out = new Map<string, { month: string; revenue: number; units: number }>();
  for (const r of rows) {
    const d = rowDate(r);
    if (!d) continue;
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const g = out.get(k) || { month: k, revenue: 0, units: 0 };
    g.revenue += r.revenue;
    g.units += r.shippedQty;
    out.set(k, g);
  }
  return [...out.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** Trailing 3-month run-rate with momentum adjustment (legacy X2e). */
function runRate(series: { month: string; revenue: number }[]) {
  if (series.length < 2) return null;
  const n = series.map((s) => s.revenue).slice(-6);
  const base = mean(n.slice(-3).length ? n.slice(-3) : n);
  const mom = mean(n.slice(1).map((v, i) => v - n[i]).slice(-3));
  const cv = base ? sd(n) / base : 0;
  const variance = Math.min(0.35, Math.max(0.08, cv || 0.15));
  const hist = [...n];
  const last = series[series.length - 1].month;
  const fc = [1, 2, 3].map((k) => {
    const o = hist.slice(-3), v = Math.max(0, mean(o.length ? o : [base]) + mom * 0.5);
    hist.push(v);
    return { month: addMonth(last, k), actualRevenue: null as number | null, forecastRevenue: v as number | null };
  });
  const prior3 = series.slice(-3).reduce((a, s) => a + s.revenue, 0);
  const next3 = fc.reduce((a, f) => a + (f.forecastRevenue || 0), 0);
  return {
    series: [...series.map((s) => ({ month: s.month, actualRevenue: s.revenue as number | null, forecastRevenue: null as number | null })), ...fc],
    nextMonth: fc[0].forecastRevenue || 0, next3, prior3, variance,
    change: prior3 ? (next3 - prior3) / prior3 : null,
    method: "Trailing 3-month run-rate with momentum adjustment",
    direction: mom > base * 0.01 ? "tăng" : mom < -base * 0.01 ? "giảm" : "đi ngang",
  };
}

export default function Drilldown({ sel, rows, mappings, definitions = [], onClose }: { sel: DrillSel; rows: SalesRow[]; mappings: Mappings; definitions?: CategoryDef[]; onClose: () => void }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", key); };
  }, [onClose]);

  const v = useMemo(() => {
    const prodName = (r: SalesRow) => { const k = productKey(r.product, r.description); return mappings[k]?.displayName?.trim() || modelName(k); };
    const catName = (r: SalesRow) => mappings[productKey(r.product, r.description)]?.category || "Chưa phân loại";
    const scope = rows.filter((r) => sel.type === "salesPerson" ? r.salesPerson === sel.name : sel.type === "customer" ? r.customer === sel.name : sel.type === "product" ? prodName(r) === sel.name : catName(r) === (sel.name === "(Chưa khai báo)" ? "Chưa phân loại" : sel.name));
    const sum = summarize(scope);
    const months = monthly(scope);
    const byProd = new Map<string, Ranked>();
    for (const r of scope) {
      const n = prodName(r);
      const g = byProd.get(n) || { name: n, revenue: 0, ordered: 0, backlog: 0, orders: 0, customers: 0, units: 0 };
      g.revenue += r.revenue;
      byProd.set(n, g);
    }
    const products = [...byProd.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 7);
    const cust = topBy(scope, "customer", 7), sellers = topBy(scope, "salesPerson", 7);
    const related = sel.type === "product" ? [{ title: "Khách hàng mua nhiều nhất", data: cust }, { title: "Nhân viên bán hàng dẫn đầu", data: sellers }]
      : sel.type === "category" ? [{ title: "Sản phẩm dẫn đầu", data: products }, { title: "Khách hàng mua nhiều nhất", data: cust }]
      : sel.type === "salesPerson" ? [{ title: "Khách hàng chủ lực", data: cust }, { title: "Sản phẩm bán chạy", data: products }]
      : [{ title: "Sản phẩm mua nhiều nhất", data: products }, { title: "Doanh thu theo nhân viên bán hàng", data: sellers }];
    const first = months[0]?.revenue || 0, lastM = months[months.length - 1]?.revenue || 0;
    const latest = [...scope].sort((a, b) => (rowDate(b)?.getTime() || 0) - (rowDate(a)?.getTime() || 0)).slice(0, 8);
    return {
      sum, months, related, latest, prodName,
      conc: sum.revenue && related[0].data[0] ? related[0].data[0].revenue / sum.revenue : 0,
      trend: first ? (lastM - first) / Math.abs(first) : null,
      fc: runRate(months),
    };
  }, [sel, rows, mappings]);

  const parent = sel.type === "category" ? definitions.find((d) => d.name === sel.name)?.parent : undefined;
  const { sum, fc } = v;

  return (
    <div className="drilldown-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="drilldown-modal" role="dialog" aria-modal="true" aria-labelledby="drilldown-title">
        <header className="drilldown-header">
          <div>
            <span>{LABEL[sel.type]}{parent ? ` · ${parent}` : ""}</span>
            <h2 id="drilldown-title">{sel.name}</h2>
            <p>Phân tích trong phạm vi bộ lọc hiện tại</p>
          </div>
          <button className="icon" onClick={onClose} aria-label="Đóng phân tích" autoFocus><X /></button>
        </header>
        <div className="drilldown-body">
          <section className="drilldown-kpis" aria-label="Chỉ số chính">
            <article><span>Doanh thu</span><strong>{money.format(sum.revenue)}</strong><small>{v.trend == null ? "Chưa đủ kỳ so sánh" : `${v.trend >= 0 ? "↑" : "↓"} ${pct.format(Math.abs(v.trend))} tháng đầu → cuối`}</small></article>
            <article><span>Số lượng bán ra</span><strong>{num1.format(sum.units)}</strong><small>Tổng Shipped Qty</small></article>
            <article><span>Khách hàng</span><strong>{num1.format(sum.customers)}</strong><small>Có phát sinh doanh thu</small></article>
            <article><span>Tồn đơn</span><strong>{money.format(sum.backlog)}</strong><small>{pct.format(sum.fulfillment)} đã hoàn thành</small></article>
            <article><span>Mức tập trung</span><strong>{pct.format(v.conc)}</strong><small>Đối tượng dẫn đầu</small></article>
          </section>

          <section className="drilldown-section trend-section">
            <div className="drilldown-section-head"><div><span>01</span><h3>Doanh thu và số lượng bán theo tháng</h3></div><p>Cột: doanh thu · Đường: số lượng bán ra</p></div>
            {v.months.length ? (
              <ResponsiveContainer width="100%" height={290}>
                <ComposedChart data={v.months} margin={{ top: 18, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid vertical={false} stroke="#e4eaf0" />
                  <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                  <YAxis yAxisId="value" tickFormatter={shortMoney} tick={{ fontSize: 10 }} />
                  <YAxis yAxisId="units" orientation="right" tickFormatter={(t) => num1.format(Number(t || 0))} tick={{ fontSize: 10 }} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val, k) => (k === "units" ? [num1.format(Number(val ?? 0)), "Số lượng bán ra"] : [money2.format(Number(val ?? 0)), "Doanh thu"])} />
                  <Bar isAnimationActive={false} yAxisId="value" dataKey="revenue" fill="#1b4d7a" radius={[4, 4, 0, 0]} maxBarSize={32} />
                  <Line isAnimationActive={false} yAxisId="units" type="monotone" dataKey="units" stroke="#d97706" strokeWidth={2.5} dot={{ r: 3, fill: "#d97706" }} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : <div className="drilldown-empty">Không có dữ liệu thời gian trong phạm vi này.</div>}
          </section>

          <section className="drilldown-section forecast-section">
            <div className="drilldown-section-head"><div><span>02</span><h3>Dự báo 3 tháng tới</h3></div><p>Baseline: trung bình lũy kế 3 tháng gần nhất</p></div>
            {fc ? (
              <>
                <div className="forecast-summary" aria-label="Tóm tắt dự báo">
                  <article><span>Tháng tới</span><strong>{money.format(fc.nextMonth)}</strong><small>Dự báo doanh thu run-rate</small></article>
                  <article><span>3 tháng tới</span><strong>{money.format(fc.next3)}</strong><small>Tổng dự báo theo baseline</small></article>
                  <article><span>So với 3 tháng trước</span><strong>{fc.change == null ? "—" : `${fc.change >= 0 ? "+" : "−"}${pct.format(Math.abs(fc.change))}`}</strong><small>{`Độ dao động khoảng ${pct.format(fc.variance)}`}</small></article>
                </div>
                <ResponsiveContainer width="100%" height={260}>
                  <ComposedChart data={fc.series} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#e4eaf0" />
                    <XAxis dataKey="month" tick={{ fontSize: 10 }} tickFormatter={(m: string) => m.replace("-", "/").slice(2)} />
                    <YAxis tickFormatter={shortMoney} tick={{ fontSize: 10 }} />
                    <Tooltip contentStyle={tooltipStyle} labelFormatter={(m) => `Tháng ${m}`} formatter={(val, k) => [money2.format(Number(val ?? 0)), k === "actualRevenue" ? "Thực tế" : k === "forecastRevenue" ? "Dự báo" : String(k)]} />
                    <ReferenceLine x={v.months[v.months.length - 1]?.month} stroke="#d97706" strokeDasharray="5 5" />
                    <Area type="monotone" dataKey="actualRevenue" name="Thực tế" stroke="#1b4d7a" fill="#d9e7f3" fillOpacity={0.95} strokeWidth={2.2} connectNulls={false} isAnimationActive={false} />
                    <Line type="monotone" dataKey="forecastRevenue" name="Dự báo" stroke="#d97706" strokeWidth={2.4} strokeDasharray="7 5" dot={{ r: 3, fill: "#d97706", stroke: "#fff", strokeWidth: 1.4 }} activeDot={{ r: 5 }} connectNulls isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
                <div className="forecast-footnote"><span>{fc.method}</span><span>{isEn() ? `Trend: ${fc.direction === "tăng" ? "rising" : fc.direction === "giảm" ? "softening" : "flat"}` : `Xu hướng: ${fc.direction}`}</span></div>
              </>
            ) : <div className="drilldown-empty">Chưa đủ dữ liệu để dựng forecast.</div>}
          </section>

          <div className="drilldown-related">
            {v.related.map((g, gi) => {
              const top = g.data[0]?.revenue || 0;
              return (
                <section className="drilldown-section" key={g.title}>
                  <div className="drilldown-section-head"><div><span>0{gi + 3}</span><h3>{g.title}</h3></div><p>Theo doanh thu đã giao</p></div>
                  <div className="drilldown-ranks">
                    {g.data.map((d, i) => (
                      <article key={d.name}>
                        <b>{i + 1}</b>
                        <div><strong title={d.name}>{d.name}</strong><i><em style={{ width: `${top ? (d.revenue / top) * 100 : 0}%` }} /></i></div>
                        <span>{money.format(d.revenue)}</span>
                      </article>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>

          <section className="drilldown-section drilldown-ledger">
            <div className="drilldown-section-head"><div><span>05</span><h3>Giao dịch gần nhất</h3></div><p>Dùng để truy vết về dòng dữ liệu nguồn</p></div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Ngày</th><th>SO #</th><th>Khách hàng</th><th>Nhân viên bán hàng</th><th>Sản phẩm</th><th className="num">Số lượng bán</th><th className="num">Doanh thu</th></tr></thead>
                <tbody>
                  {v.latest.map((r) => { const d = rowDate(r); return (
                    <tr key={`${r.sourceRow}-${r.so}`}>
                      <td>{d ? isoDay(d) : "—"}</td><td>{r.so || "—"}</td><td>{r.customer || "—"}</td><td>{r.salesPerson || "—"}</td><td>{v.prodName(r)}</td>
                      <td className="num">{num1.format(r.shippedQty)}</td><td className="num">{money2.format(r.revenue)}</td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </section>
    </div>
  );
}
