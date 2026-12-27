// Forecasting: 1:1 port of legacy B0e (Part Number forecast table 2026–2027 with actuals, $ values, yearly totals, Collection subtotals).
import { useMemo, useState } from "react";
import { CalendarRange, PackageSearch, Search, TrendingUp, TriangleAlert } from "lucide-react";
import type { SalesRow } from "../../lib/sales";
import type { PartRow } from "../../lib/partMaster";
import { buildForecast, monthTotals, type Cell, type ForecastLine } from "../../lib/forecastPlan";
import { isEn, monShort } from "../../lib/i18n";
import { moneyShort, qtyFmt, sum, type ForecastSettingsData } from "../../lib/supplyCommon";

function Value({ cell, total = false }: { cell?: Cell; total?: boolean }) {
  if (!cell || Math.abs(cell.qty) < 1e-6) return <div className={`forecast-value ${cell?.kind || "actual"} ${total ? "total" : ""} empty`} aria-label="0" />;
  return <div className={`forecast-value ${cell.kind} ${total ? "total" : ""}`}><strong>{qtyFmt.format(cell.qty)}</strong><small>{moneyShort(cell.revenue)}</small></div>;
}
const agg = (cells: Cell[], month: string): Cell => ({ month, qty: sum(cells.map((c) => c.qty)), revenue: sum(cells.map((c) => c.revenue)), kind: cells.some((c) => c.kind === "forecast") ? "forecast" : "actual" });
const yearCell = (l: ForecastLine, y: string) => agg(l.cells.filter((c) => c.month.startsWith(y)), y);
const label = (m: string) => (isEn() ? monShort(Number(m.slice(5, 7))) : `T${m.slice(5, 7)}`);

export default function Forecasting({ salesRows, parts, settings }: { salesRows: SalesRow[]; parts: PartRow[]; settings: ForecastSettingsData }) {
  const plan = useMemo(() => buildForecast(salesRows, parts, settings), [salesRows, parts, settings]);
  const [q, setQ] = useState(""), [cat, setCat] = useState("all"), [col, setCol] = useState("all");
  const cats = useMemo(() => [...new Set(plan.lines.map((l) => l.category))].sort((a, b) => {
    const fa = plan.lines.some((l) => l.category === a && l.industry === "Foam"), fb = plan.lines.some((l) => l.category === b && l.industry === "Foam");
    return Number(fa) - Number(fb) || a.localeCompare(b, undefined, { sensitivity: "base" });
  }), [plan.lines]);
  const cols = useMemo(() => [...new Set(plan.lines.filter((l) => cat === "all" || l.category === cat).map((l) => l.productName))].sort(), [plan.lines, cat]);
  const lines = useMemo(() => {
    const t = q.trim().toLowerCase();
    return plan.lines.filter((l) => (cat === "all" || l.category === cat) && (col === "all" || l.productName === col) && (!t || [l.category, l.productName, l.partNumber, l.description, l.sizeLabel].some((v) => v.toLowerCase().includes(t))));
  }, [plan.lines, cat, col, q]);
  const groups = useMemo(() => {
    const g: Record<string, { key: string; category: string; productName: string; lines: ForecastLine[] }> = {};
    for (const l of lines) { const k = `${l.category}|||${l.productName}`; (g[k] ||= { key: k, category: l.category, productName: l.productName, lines: [] }).lines.push(l); }
    return Object.values(g);
  }, [lines]);
  const y26 = plan.targetMonths.filter((m) => m.startsWith("2026")), y27 = plan.targetMonths.filter((m) => m.startsWith("2027"));
  const totals = monthTotals(lines, plan.targetMonths);
  const actual = lines.flatMap((l) => l.cells.filter((c) => c.kind === "actual")), fc = lines.flatMap((l) => l.cells.filter((c) => c.kind === "forecast"));
  const sparse = lines.filter((l) => l.sparse).length;
  const yearTotal = (ls: ForecastLine[], y: string) => <Value total cell={agg(Object.values(monthTotals(ls, plan.targetMonths)).filter((c) => c.month.startsWith(y)), y)} />;
  const grand = (ls: ForecastLine[]) => <Value total cell={agg(ls.flatMap((l) => l.cells), "2026-2027")} />;

  return (
    <div className="forecasting-page">
      <section className="forecasting-hero">
        <div>
          <span>HOẠCH ĐỊNH NHU CẦU THÀNH PHẨM</span>
          <h2>Forecast Sale 2026–2027</h2>
          <p>Actual đến kỳ dữ liệu mới nhất; các tháng tương lai là forecast theo Part Number.</p>
        </div>
        <div className="forecast-cutoff"><CalendarRange /><div><small>ACTUAL ĐẾN</small><strong>{plan.dataThrough ? plan.dataThrough.split("-").reverse().join("/") : plan.cutoffMonth}</strong>{plan.runningMonth ? <small>{isEn() ? `${plan.runningMonth} is still running (actual to date, no forecast added). Base month: ${plan.baseMonth}` : `${plan.runningMonth} chưa hết tháng (Actual tới nay, không cộng forecast). Tháng làm nền: ${plan.baseMonth}`}</small> : null}</div></div>
      </section>
      <section className="forecast-method">
        <TrendingUp />
        <div>
          <strong>Phương pháp forecast cơ sở</strong>
          <span>(Actual tháng chốt của Product Model ÷ hệ số mùa vụ tháng chốt) × tỷ trọng Part/size lũy kế × hệ số mùa vụ tháng dự báo. Sản phẩm mới có thể dùng lịch sử của Product Model thay thế đã cài đặt.</span>
        </div>
        <em>Chỉ Forecast = Yes · Không gồm Khai tử</em>
      </section>
      <section className="forecast-kpis">
        <article><span>ACTUAL QTY 2026</span><strong>{qtyFmt.format(sum(actual.map((c) => c.qty)))}</strong><small>{moneyShort(sum(actual.map((c) => c.revenue)))}</small></article>
        <article><span>FORECAST QTY TƯƠNG LAI</span><strong>{qtyFmt.format(sum(fc.map((c) => c.qty)))}</strong><small>{moneyShort(sum(fc.map((c) => c.revenue)))}</small></article>
        <article><span>PART ĐANG HIỂN THỊ</span><strong>{lines.length.toLocaleString()}</strong><small>{groups.length} sản phẩm đã gom</small></article>
        <article className={sparse ? "warning" : ""}><span>DỮ LIỆU THƯA</span><strong>{sparse}</strong><small>Dưới 3 tháng có bán</small></article>
      </section>
      <section className="forecast-controls">
        <label className="forecast-search"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm Part Number hoặc sản phẩm…" /></label>
        <label><span>Danh mục khai báo</span><select value={cat} onChange={(e) => { setCat(e.target.value); setCol("all"); }}><option value="all">Tất cả danh mục</option>{cats.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label><span>Collection</span><select value={col} onChange={(e) => setCol(e.target.value)}><option value="all">Tất cả Collection</option>{cols.map((c) => <option key={c}>{c}</option>)}</select></label>
        <div className="forecast-legend"><span className="actual">Thực tế</span><span className="forecast">Forecast</span><small>Số lớn: Qty · Số nhỏ: $</small></div>
      </section>
      <section className="forecast-table-card">
        <header>
          <div><span>BẢNG FORECAST THEO PART NUMBER</span><h3>Tháng nằm ngang · Sản phẩm và size nằm dọc</h3></div>
          <b>{lines.length.toLocaleString()} Part</b>
        </header>
        <div className="forecast-table-scroll">
          <table>
            <thead>
              <tr>
                <th rowSpan={2} className="forecast-fixed-category">Danh mục khai báo</th>
                <th rowSpan={2} className="forecast-fixed-product">Collection</th>
                <th rowSpan={2} className="forecast-fixed-part">Part Number</th>
                <th colSpan={13}>2026</th><th colSpan={13}>2027</th>
                <th rowSpan={2}>TỔNG 2 NĂM</th>
              </tr>
              <tr>
                {y26.map((m) => <th key={m} className={m <= plan.cutoffMonth ? "actual-head" : "forecast-head"} title={m === plan.runningMonth ? (isEn() ? "Month still running: actual to date" : "Tháng chưa hết: Actual tới nay") : undefined}>{label(m)}{m === plan.runningMonth ? "*" : ""}</th>)}
                <th className="year-total-head">Total 2026</th>
                {y27.map((m) => <th key={m} className="forecast-head">{label(m)}</th>)}
                <th className="year-total-head">Total 2027</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const t = monthTotals(g.lines, plan.targetMonths);
                return [
                  <tr key={`${g.key}-subtotal`} className="forecast-product-subtotal">
                    <td colSpan={3}><strong>{g.productName}</strong><span>{g.category} · {g.lines.length} Part</span></td>
                    {y26.map((m) => <td key={m}><Value total cell={t[m]} /></td>)}
                    <td>{yearTotal(g.lines, "2026")}</td>
                    {y27.map((m) => <td key={m}><Value total cell={t[m]} /></td>)}
                    <td>{yearTotal(g.lines, "2027")}</td>
                    <td>{grand(g.lines)}</td>
                  </tr>,
                  ...g.lines.map((l) => (
                    <tr key={l.key} className={l.discontinued ? "discontinued" : ""}>
                      <td>{l.category}</td>
                      <td><strong>{l.productName}</strong></td>
                      <td>
                        <strong>{l.partNumber}</strong>
                        {l.historySourceProduct ? <small className={`forecast-line-history-note${l.historySourceApplied ? "" : " missing"}`}>{l.historySourceApplied ? `Dùng lịch sử sale của ${l.historySourceProduct}` : `Chưa tìm thấy lịch sử của ${l.historySourceProduct}`}</small> : null}
                      </td>
                      {y26.map((m) => <td key={m}><Value cell={l.cells.find((c) => c.month === m)} /></td>)}
                      <td><Value total cell={yearCell(l, "2026")} /></td>
                      {y27.map((m) => <td key={m}><Value cell={l.cells.find((c) => c.month === m)} /></td>)}
                      <td><Value total cell={yearCell(l, "2027")} /></td>
                      <td>{grand([l])}</td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}><strong>TỔNG TẤT CẢ SẢN PHẨM</strong><small>{lines.length} Part</small></td>
                {y26.map((m) => <td key={m}><Value total cell={totals[m]} /></td>)}
                <td>{yearTotal(lines, "2026")}</td>
                {y27.map((m) => <td key={m}><Value total cell={totals[m]} /></td>)}
                <td>{yearTotal(lines, "2027")}</td>
                <td>{grand(lines)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        {lines.length ? null : <div className="forecast-empty"><PackageSearch /><strong>Không có Part phù hợp bộ lọc</strong></div>}
        {sparse ? <footer><TriangleAlert />{`${sparse} Part có dưới 3 tháng phát sinh bán hàng; forecast của các Part này là run-rate và cần planner kiểm tra.`}</footer> : null}
      </section>
    </div>
  );
}
