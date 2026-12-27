// Part analysis dialog opened from the Forecast table (Louis 2026-12-27). Same look as the sales drill-down (components/Drilldown),
// for one Part Number: actual vs forecast by month, how its forecast is built, top customers and latest orders.
import { useEffect, useMemo } from "react";
import { X } from "lucide-react";
import { CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { tooltipStyle } from "../../components/ui";
import { isEn } from "../../lib/i18n";
import { isoDay, money, money2, num1, pct } from "../../lib/format";
import { rowDate, type SalesRow } from "../../lib/sales";
import type { PartRow } from "../../lib/partMaster";
import type { ForecastLine } from "../../lib/forecastPlan";
import { partResolver, type ForecastSettingsData } from "../../lib/supplyCommon";

const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const MIX: Record<string, [string, string]> = { ytd: ["Lũy kế từ đầu năm", "Year to date"], "trailing-12": ["12 tháng gần nhất", "Trailing 12 months"], equal: ["Chia đều", "Split equally"] };

export default function PartDrill({ line, salesRows, parts, settings, plan, onClose }: {
  line: ForecastLine; salesRows: SalesRow[]; parts: PartRow[]; settings: ForecastSettingsData;
  plan: { baseMonth: string; cutoffMonth: string; runningMonth: string; dataThrough: string }; onClose: () => void;
}) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  const en = isEn();
  const v = useMemo(() => {
    const res = partResolver(parts);
    const mine = salesRows.filter((r) => { const p = res.resolve(r.product, r.description); return p?.partNumber === line.partNumber && (p.uom || "—") === line.uom; });
    const done = mine.filter((r) => r.shippedQty !== 0 || r.revenue !== 0);
    const byCust = new Map<string, { qty: number; revenue: number }>();
    for (const r of done) { const c = byCust.get(r.customer || "—") || { qty: 0, revenue: 0 }; c.qty += r.shippedQty; c.revenue += r.revenue; byCust.set(r.customer || "—", c); }
    const cust = [...byCust.entries()].map(([name, c]) => ({ name, ...c })).sort((a, b) => b.revenue - a.revenue).slice(0, 8);
    const latest = [...done].sort((a, b) => (rowDate(b)?.getTime() || 0) - (rowDate(a)?.getTime() || 0)).slice(0, 12);
    const hist = new Map<string, number>();
    for (const r of done) { const d = rowDate(r); if (d) hist.set(ym(d), (hist.get(ym(d)) || 0) + r.shippedQty); }
    const first = [...hist.keys()].sort()[0] || line.cells[0]?.month;
    const months = [...new Set([...hist.keys(), ...line.cells.map((c) => c.month)])].filter((m) => m >= (first < "2025-01" ? "2025-01" : first)).sort();
    const series = months.map((m) => { const c = line.cells.find((x) => x.month === m); return { month: m, actual: c ? (c.kind === "actual" ? c.qty : null) : hist.get(m) ?? 0, forecast: c && c.kind === "forecast" ? c.qty : null as number | null }; });
    // Louis 2026-12-27: both as lines; the forecast line starts at the last actual point so the two join
    const lastAct = series.map((r) => r.actual != null).lastIndexOf(true);
    if (lastAct >= 0 && series[lastAct + 1]?.forecast != null) series[lastAct].forecast = series[lastAct].actual;
    const act = line.cells.filter((c) => c.kind === "actual" && c.month.startsWith(plan.cutoffMonth.slice(0, 4))), fc = line.cells.filter((c) => c.kind === "forecast");
    const fac = (m: string) => { const f = Number(settings.monthlyFactors[Number(m.slice(5, 7)) - 1]); return Number.isFinite(f) ? f : 1; };
    const totalRev = done.reduce((a, r) => a + r.revenue, 0), totalQty = done.reduce((a, r) => a + r.shippedQty, 0);
    return { cust, latest, series, act, fc, fac, customers: byCust.size, asp: totalQty ? totalRev / totalQty : 0,
      top: cust[0] && totalRev ? cust[0].revenue / totalRev : 0, next12: fc.slice(0, 12) };
  }, [line, salesRows, parts, settings]);
  const sumQ = (cs: { qty: number }[]) => cs.reduce((a, c) => a + c.qty, 0), sumR = (cs: { revenue: number }[]) => cs.reduce((a, c) => a + c.revenue, 0);
  const baseF = v.fac(plan.baseMonth), baseFdiv = baseF > 0 ? baseF : 1;

  return (
    <div className="drilldown-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="drilldown-modal" role="dialog" aria-modal="true" aria-labelledby="part-drill-title">
        <header className="drilldown-header">
          <div>
            <span>{en ? "Part Number" : "Mã hàng"} · {line.category} · {line.productName}</span>
            <h2 id="part-drill-title">{line.partNumber}</h2>
            <p>{line.description}{line.uom && line.uom !== "—" ? ` · ${line.uom}` : ""}</p>
          </div>
          <button className="icon" onClick={onClose} aria-label={en ? "Close" : "Đóng phân tích"} autoFocus><X /></button>
        </header>
        <div className="drilldown-body">
          <section className="drilldown-kpis">
            <article><span>Actual Qty {plan.cutoffMonth.slice(0, 4)}</span><strong>{num1.format(sumQ(v.act))}</strong><small>{money.format(sumR(v.act))}</small></article>
            <article><span>{en ? "Forecast next 12 months" : "Forecast 12 tháng tới"}</span><strong>{num1.format(sumQ(v.next12))}</strong><small>{money.format(sumR(v.next12))}</small></article>
            <article><span>{en ? "Customers" : "Khách hàng"}</span><strong>{num1.format(v.customers)}</strong><small>{en ? "with sales" : "Có phát sinh bán"}</small></article>
            <article><span>ASP</span><strong>{money2.format(v.asp)}</strong><small>{en ? "Average selling price" : "Giá bán bình quân"}</small></article>
            <article><span>{en ? "Concentration" : "Mức tập trung"}</span><strong>{pct.format(v.top)}</strong><small>{en ? "Top customer" : "Khách dẫn đầu"}</small></article>
          </section>

          <section className="drilldown-section trend-section">
            <div className="drilldown-section-head"><div><span>01</span><h3>{en ? "Actual and forecast qty by month" : "Số lượng thực tế và forecast theo tháng"}</h3></div><p>{en ? "Solid line: actual · Dashed line: forecast · Hollow dot: month still running" : "Đường liền: thực tế · Đường nét đứt: forecast · Chấm rỗng: tháng đang chạy (chưa hết tháng)"}</p></div>
            <ResponsiveContainer width="100%" height={280}>
              <ComposedChart data={v.series} margin={{ top: 16, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid vertical={false} stroke="#e4eaf0" />
                <XAxis dataKey="month" tick={{ fontSize: 10 }} tickFormatter={(m: string) => m.replace("-", "/").slice(2)} />
                <YAxis tickFormatter={(t) => num1.format(Number(t || 0))} tick={{ fontSize: 10 }} />
                <Tooltip contentStyle={tooltipStyle} labelFormatter={(m) => (m === plan.runningMonth ? `${m} * (${en ? "month to date" : "tháng đang chạy"})` : String(m))} formatter={(val, k, item) => (k === "forecast" && (item?.payload as { actual?: number | null })?.actual != null ? [null, null] : [num1.format(Number(val ?? 0)), k === "actual" ? (en ? "Actual" : "Thực tế") : "Forecast"]) as [string, string]} />
                {plan.runningMonth ? <ReferenceLine x={plan.runningMonth} stroke="#d97706" strokeDasharray="5 5" /> : null}
                <Line isAnimationActive={false} type="monotoneX" dataKey="actual" stroke="#1b4d7a" strokeWidth={2.5} connectNulls={false}
                  dot={(d: { cx?: number; cy?: number; payload?: { month: string }; index?: number }) => d.cx == null || d.cy == null || d.payload == null ? <g key={d.index} /> : d.payload.month === plan.runningMonth
                    ? <circle key={d.index} cx={d.cx} cy={d.cy} r={4.5} fill="#fff" stroke="#d97706" strokeWidth={2} />
                    : <circle key={d.index} cx={d.cx} cy={d.cy} r={3} fill="#1b4d7a" />} />
                <Line isAnimationActive={false} type="monotoneX" dataKey="forecast" stroke="#d97706" strokeWidth={2.4} strokeDasharray="7 5" dot={{ r: 3, fill: "#d97706" }} connectNulls />
              </ComposedChart>
            </ResponsiveContainer>
          </section>

          <section className="drilldown-section forecast-section">
            <div className="drilldown-section-head"><div><span>02</span><h3>{en ? "How this forecast is built" : "Forecast của mã này được tính thế nào"}</h3></div><p>{en ? "(base ÷ base-month factor) × Part mix × month factor" : "(mức nền ÷ hệ số tháng làm nền) × tỷ trọng Part × hệ số tháng"}</p></div>
            <div className="forecast-summary">
              <article><span>{en ? "Base month" : "Tháng làm nền"}</span><strong>{plan.baseMonth}</strong><small>{en ? `factor ${baseF} (divides the base)` : `hệ số ${baseF} (chia để bỏ mùa vụ)`}</small></article>
              <article><span>{en ? `Model base (de-seasonalised)` : "Mức nền Product Model (đã bỏ mùa vụ)"}</span><strong>{num1.format(Math.round(line.collectionBaseQty * 10) / 10)}</strong><small>{line.historySourceProduct ? (line.historySourceApplied ? (en ? `3-month average of ${line.historySourceProduct}` : `Bình quân 3 tháng của ${line.historySourceProduct}`) : (en ? `No history found for ${line.historySourceProduct}` : `Chưa có lịch sử của ${line.historySourceProduct}`)) : en ? `Model qty in ${plan.baseMonth} ÷ ${baseFdiv}; if that month is 0, the average of selling months in the last 3, each ÷ its own factor` : `SL model bán tháng ${plan.baseMonth} ÷ ${baseFdiv}; nếu tháng đó bằng 0 thì lấy bình quân các tháng có bán trong 3 tháng gần nhất, mỗi tháng ÷ hệ số của nó`}</small></article>
              <article><span>{en ? "Part mix" : "Tỷ trọng Part"}</span><strong>{pct.format(line.sizeMix)}</strong><small>{(MIX[line.mixSource] || [line.mixSource, line.mixSource])[en ? 1 : 0]}{line.sizeLabel ? ` · size ${line.sizeLabel}` : ""}</small></article>
            </div>
            <div className="table-wrap part-drill-calc">
              <table>
                <thead><tr><th>{en ? "Month" : "Tháng"}</th><th className="num">{en ? "Base × mix" : "Nền × tỷ trọng"}</th><th className="num">{en ? "Month factor" : "Hệ số tháng"}</th><th className="num">Forecast Qty</th><th className="num">{en ? "Forecast $" : "Forecast $"}</th></tr></thead>
                <tbody>{v.next12.map((c) => (
                  <tr key={c.month}><td>{c.month}</td><td className="num">{num1.format(Math.round(line.collectionBaseQty * line.sizeMix * 100) / 100)}</td><td className="num">{v.fac(c.month)}</td><td className="num"><b>{num1.format(c.qty)}</b></td><td className="num">{money.format(c.revenue)}</td></tr>
                ))}{!v.next12.length && <tr><td colSpan={5}>{en ? "No forecast months." : "Không có tháng forecast."}</td></tr>}</tbody>
              </table>
            </div>
            {line.sparse ? <div className="forecast-footnote"><span>{en ? "Fewer than 3 selling months: check this forecast." : "Dưới 3 tháng có bán: cần kiểm tra forecast của mã này."}</span></div> : null}
          </section>

          <div className="drilldown-related">
            <section className="drilldown-section">
              <div className="drilldown-section-head"><div><span>03</span><h3>{en ? "Top customers" : "Khách hàng mua nhiều nhất"}</h3></div><p>{en ? "By shipped revenue" : "Theo doanh thu đã giao"}</p></div>
              <div className="drilldown-ranks">
                {v.cust.map((d, i) => (
                  <article key={d.name}><b>{i + 1}</b><div><strong title={d.name}>{d.name}</strong><i><em style={{ width: `${v.cust[0]?.revenue ? (d.revenue / v.cust[0].revenue) * 100 : 0}%` }} /></i></div><span>{money.format(d.revenue)}</span></article>
                ))}
                {!v.cust.length && <div className="drilldown-empty">{en ? "No sales yet." : "Chưa có bán hàng."}</div>}
              </div>
            </section>
          </div>

          <section className="drilldown-section drilldown-ledger">
            <div className="drilldown-section-head"><div><span>04</span><h3>{en ? "Latest orders" : "Giao dịch gần nhất"}</h3></div><p>{en ? "Source rows" : "Dùng để truy vết về dòng dữ liệu nguồn"}</p></div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>{en ? "Date" : "Ngày"}</th><th>SO #</th><th>{en ? "Customer" : "Khách hàng"}</th><th>{en ? "Salesperson" : "Nhân viên bán hàng"}</th><th className="num">{en ? "Qty" : "Số lượng bán"}</th><th className="num">{en ? "Revenue" : "Doanh thu"}</th></tr></thead>
                <tbody>{v.latest.map((r) => { const d = rowDate(r); return (
                  <tr key={`${r.sourceRow}-${r.so}`}><td>{d ? isoDay(d) : "—"}</td><td>{r.so || "—"}</td><td>{r.customer || "—"}</td><td>{r.salesPerson || "—"}</td><td className="num">{num1.format(r.shippedQty)}</td><td className="num">{money2.format(r.revenue)}</td></tr>
                ); })}</tbody>
              </table>
            </div>
          </section>
        </div>
      </section>
    </div>
  );
}
