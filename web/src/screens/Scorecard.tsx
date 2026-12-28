// Hiệu suất bán hàng / Khách hàng / Sản phẩm & SKU: ported from legacy $2 + JI.
import { useMemo, useState } from "react";
import Drilldown, { type DrillSel } from "../components/Drilldown";
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PanelTopOpen } from "lucide-react";
import { Panel, tooltipStyle } from "../components/ui";
import { money2, num1, pct, shortMoney } from "../lib/format";
import { type CategoryDef, byCategory, customerMovement, monthlyBySeller, summarize, topBy, topProducts, type Mappings, type Ranked, type SalesRow } from "../lib/sales";

const PALETTE = ["#163e6c", "#2f6da1", "#d97706", "#5f7f9b", "#8da4b8", "#b1c0cc", "#139c8c", "#7c5aa6"];
const short = (s: string) => { const c = s.replace(/\s+/g, " ").trim(); return c.length > 24 ? `${c.slice(0, 22)}…` : c; };
const monthTick = (m: string) => m.replace("-", "/").slice(2);
type Dim = "salesPerson" | "customer" | "product";

export default function Scorecard({ rows, dimension, title, mappings, definitions }: { rows: SalesRow[]; dimension: Dim; title: string; mappings: Mappings; definitions?: CategoryDef[] }) {
  const ranked = useMemo<Ranked[]>(() => (dimension === "product" ? topProducts(rows, mappings) : topBy(rows, dimension, 50)), [rows, dimension, mappings]);
  const total = useMemo(() => summarize(rows).revenue, [rows]);
  const n = dimension === "product" ? 12 : 15;
  const [sel, setSel] = useState<DrillSel | null>(null);
  const drill = (name?: string) => name && setSel({ type: dimension, name });
  const top5 = total ? ranked.slice(0, 5).reduce((a, r) => a + r.revenue, 0) / total : 0;
  const sellers = useMemo(() => (dimension === "salesPerson" ? ranked.slice(0, 8).map((r) => r.name) : []), [ranked, dimension]);
  const sellerTrend = useMemo(() => (dimension === "salesPerson" ? monthlyBySeller(rows, sellers) : []), [rows, sellers, dimension]);
  const movement = useMemo(() => (dimension === "customer" ? customerMovement(rows) : []), [rows, dimension]);
  const cats = useMemo(() => (dimension === "product" ? byCategory(rows, mappings).slice(0, 12) : []), [rows, mappings, dimension]);

  return (
    <>
      <div className="section-lead">
        <div>
          <span>GÓC NHÌN HIỆU SUẤT</span>
          <h2>{title}</h2>
          <p>Doanh thu, hoạt động đơn hàng và giá trị còn lại dùng cùng một phạm vi lọc.</p>
        </div>
        <div className="lead-stat">
          <span>Tập trung top 5</span>
          <strong>{pct.format(top5)}</strong>
        </div>
      </div>
      <div className="grid-2 ranking-charts">
        <Panel title="Xếp hạng doanh thu" sub={`${n} sản phẩm/đối tượng hàng đầu`}>
          <ResponsiveContainer width="100%" height={560}>
            <BarChart data={ranked.slice(0, n)} layout="vertical" margin={{ top: 12, right: 14, bottom: 12, left: 12 }} barCategoryGap="34%">
              <CartesianGrid horizontal={false} stroke="#e5ebf0" />
              <XAxis type="number" tickFormatter={shortMoney} />
              <YAxis type="category" dataKey="name" width={185} tick={{ fontSize: 12, fill: "#526d82" }} tickFormatter={short} tickMargin={10} interval={0} />
              <Tooltip formatter={(v) => money2.format(Number(v ?? 0))} contentStyle={tooltipStyle} />
              <Bar isAnimationActive={false} dataKey="revenue" name="Doanh thu" fill="#163e6c" radius={[0, 4, 4, 0]} maxBarSize={24} className="drillable-bar" cursor="pointer" onClick={(d: any) => drill(d?.name ?? d?.payload?.name)} />
            </BarChart>
          </ResponsiveContainer>
        </Panel>
        {dimension === "product" ? (
          <Panel title="Doanh thu theo phân loại sản phẩm" sub="Theo nhóm chi tiết đã khai báo · giữ riêng sản phẩm chưa phân loại">
            {cats.length ? (
              <ResponsiveContainer width="100%" height={560}>
                <BarChart data={cats} layout="vertical" margin={{ top: 12, right: 18, bottom: 12, left: 12 }} barCategoryGap="34%">
                  <CartesianGrid horizontal={false} stroke="#e5ebf0" />
                  <XAxis type="number" tickFormatter={shortMoney} />
                  <YAxis type="category" dataKey="name" width={190} tick={{ fontSize: 12, fill: "#526d82" }} tickFormatter={short} tickMargin={10} interval={0} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => [money2.format(Number(v ?? 0)), "Doanh thu"]} />
                  <Bar isAnimationActive={false} dataKey="revenue" radius={[0, 4, 4, 0]} maxBarSize={24} className="drillable-bar" cursor="pointer" onClick={(d: any) => { const nm = d?.name ?? d?.payload?.name; if (nm) setSel({ type: "category", name: nm }); }}>
                    {cats.map((c, i) => <Cell key={c.name} fill={c.name === "Chưa phân loại" ? "#d97706" : PALETTE[i % PALETTE.length]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : <div className="chart-empty">Chưa có dữ liệu phân loại sản phẩm.</div>}
          </Panel>
        ) : dimension === "salesPerson" ? (
          <Panel title="Doanh số theo thời gian của từng Sales" sub="8 Sales dẫn đầu · doanh thu đã giao theo tháng">
            <div className="movement-legend sales-trend-legend">
              {sellers.map((s, i) => <span key={s}><i style={{ background: PALETTE[i % PALETTE.length] }} />{s}</span>)}
            </div>
            {sellerTrend.length ? (
              <ResponsiveContainer width="100%" height={522}>
                <LineChart data={sellerTrend} margin={{ top: 12, right: 16, left: 8, bottom: 4 }}>
                  <CartesianGrid vertical={false} stroke="#e5ebf0" />
                  <XAxis dataKey="month" tick={{ fontSize: 12 }} tickFormatter={monthTick} />
                  <YAxis tickFormatter={shortMoney} tick={{ fontSize: 12 }} />
                  <Tooltip contentStyle={tooltipStyle} labelFormatter={(m) => `Tháng ${m}`} formatter={(v, name) => [money2.format(Number(v ?? 0)), String(name)]} />
                  {sellers.map((s, i) => (
                    <Line key={s} isAnimationActive={false} type="monotone" dataKey={s} name={s} stroke={PALETTE[i % PALETTE.length]} strokeWidth={i < 3 ? 2.8 : 2} connectNulls dot={{ r: 2.5, strokeWidth: 1.5, fill: "#fff" }} activeDot={{ r: 5, onClick: () => setSel({ type: "salesPerson", name: s }) } as any} />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            ) : <div className="chart-empty">Không có dữ liệu doanh số Sales theo tháng.</div>}
          </Panel>
        ) : (
          <Panel title="Khách hàng mới và mất đi" sub="Mới lần đầu phát sinh · Mất khi ngừng hoạt động so với tháng trước">
            <div className="movement-legend">
              <span><i className="new" />Khách hàng mới</span>
              <span><i className="lost" />Khách hàng mất</span>
              <span><i className="active" />Khách hàng đang hoạt động</span>
            </div>
            {movement.length ? (
              <ResponsiveContainer width="100%" height={522}>
                <ComposedChart data={movement} margin={{ top: 8, right: 12, left: 0, bottom: 4 }} barGap={2}>
                  <CartesianGrid vertical={false} stroke="#e5ebf0" />
                  <XAxis dataKey="month" tick={{ fontSize: 12 }} tickFormatter={monthTick} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip contentStyle={tooltipStyle} labelFormatter={(m) => `Tháng ${m}`} formatter={(v, k) => [num1.format(Number(v ?? 0)), k === "newCustomers" ? "Khách hàng mới" : k === "lostCustomers" ? "Khách hàng mất" : "Khách hàng đang hoạt động"]} />
                  <Bar isAnimationActive={false} dataKey="newCustomers" fill="#2f6da1" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  <Bar isAnimationActive={false} dataKey="lostCustomers" fill="#d97706" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  <Line isAnimationActive={false} type="monotone" dataKey="activeCustomers" stroke="#139c8c" strokeWidth={3} dot={{ r: 3, fill: "#139c8c", stroke: "#fff", strokeWidth: 1.5 }} activeDot={{ r: 5 }} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : <div className="chart-empty">Không có đủ dữ liệu khách hàng theo tháng.</div>}
          </Panel>
        )}
      </div>
      <Panel title="Bảng chi tiết" sub={`${ranked.length} đối tượng đã xếp hạng`}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Hạng</th><th>Đối tượng</th><th className="num">Doanh thu</th><th className="num">Đơn hàng</th><th className="num">Khách hàng</th><th className="num">Tồn đơn</th><th className="num">Hoàn thành</th></tr>
            </thead>
            <tbody>
              {ranked.map((r, i) => (
                <tr key={r.name} className="drillable-row" tabIndex={0} onClick={() => drill(r.name)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); drill(r.name); } }}>
                  <td>{i + 1}</td>
                  <td><strong>{r.name}</strong><PanelTopOpen className="row-open-icon" /></td>
                  <td className="num">{money2.format(r.revenue)}</td>
                  <td className="num">{num1.format(r.orders)}</td>
                  <td className="num">{num1.format(r.customers)}</td>
                  <td className="num amber-text">{money2.format(r.backlog)}</td>
                  <td className="num">{pct.format(r.ordered ? r.revenue / r.ordered : 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      {sel && <Drilldown sel={sel} rows={rows} mappings={mappings} definitions={definitions} onClose={() => setSel(null)} />}
    </>
  );
}
