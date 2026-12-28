// Tổng quan điều hành: ported from legacy K2e / V2e / Y2e.
import { useMemo } from "react";
import { Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, CircleDollarSign, TrendingUp } from "lucide-react";
import { Kpi, Panel, RankList, tooltipStyle } from "../components/ui";
import { change, money, money2, num1, pct, shortMoney } from "../lib/format";
import { industryOf, monthlyByIndustry, summarize, topBy, type Mappings, type SalesRow } from "../lib/sales";

const FOAM = "#2f6da1", MATTRESS = "#163e6c", ORDERED = "#d97706";

export default function Overview({ rows, priorRows, mappings }: { rows: SalesRow[]; priorRows: SalesRow[] | null; mappings: Mappings }) {
  const a = useMemo(() => summarize(rows), [rows]);
  const p = useMemo(() => (priorRows ? summarize(priorRows) : null), [priorRows]);
  const monthly = useMemo(() => monthlyByIndustry(rows, mappings), [rows, mappings]);
  const byIndustry = useMemo(() => {
    const foam = rows.filter((r) => industryOf(r, mappings) === "Foam");
    const matt = rows.filter((r) => industryOf(r, mappings) !== "Foam");
    return [
      { industry: "Foam", name: "Foam", s: summarize(foam) },
      { industry: "Mattress", name: "Nệm", s: summarize(matt) },
    ];
  }, [rows, mappings]);
  const customers = useMemo(() => topBy(rows, "customer", 8), [rows]);
  const sellers = useMemo(() => topBy(rows, "salesPerson", 8), [rows]);
  const cmp = !!p;
  const c = (k: "revenue" | "ordered" | "backlog" | "fulfillment" | "orders" | "aov" | "customers" | "ontime") => (p ? change(a[k], p[k]) : undefined);

  return (
    <>
      <div className="kpi-grid">
        <Kpi label="Doanh thu đã giao" value={money.format(a.revenue)} note="Tổng doanh thu; mặc định loại dữ liệu tương lai" tone="blue" comparison={cmp} change={c("revenue")} />
        <Kpi label="Giá trị đặt hàng" value={money.format(a.ordered)} note="Tổng giá trị đặt hàng" comparison={cmp} change={c("ordered")} />
        <Kpi label="Giá trị tồn đơn" value={money.format(a.backlog)} note="Giá trị còn lại trong phạm vi hiện tại" tone="amber" comparison={cmp} change={c("backlog")} inverse />
        <Kpi label="Tỷ lệ hoàn thành" value={pct.format(a.fulfillment)} note="Doanh thu đã giao ÷ Giá trị đặt hàng" comparison={cmp} change={c("fulfillment")} />
        <Kpi label="Số đơn hàng" value={num1.format(a.orders)} note="Đếm SO # duy nhất, không đếm dòng" comparison={cmp} change={c("orders")} />
        <Kpi label="Giá trị đơn trung bình" value={money.format(a.aov)} note="Doanh thu ÷ số đơn hàng" comparison={cmp} change={c("aov")} />
        <Kpi label="Khách hàng hoạt động" value={num1.format(a.customers)} note="Khách hàng có doanh thu khác 0" comparison={cmp} change={c("customers")} />
        <Kpi
          label="Dòng giao đúng hạn"
          value={a.ontime == null ? "Không áp dụng" : pct.format(a.ontime)}
          note={`${num1.format(a.eligible)} dòng có đủ ngày hẹn và ngày giao`}
          tone={a.ontime != null && a.ontime < 0.8 ? "amber" : "blue"}
          comparison={cmp}
          change={c("ontime")}
        />
      </div>

      <section className="industry-split" aria-label="Doanh thu theo ngành">
        <div>
          <span>PHÂN TÁCH DOANH THU NHÀ MÁY</span>
          <strong>Foam · Nệm</strong>
        </div>
        {byIndustry.map((x) => (
          <article key={x.industry} className={x.industry.toLowerCase()}>
            <b>{x.name}</b>
            <strong>{money.format(x.s.revenue)}</strong>
            <span>
              {`${pct.format(a.revenue ? x.s.revenue / a.revenue : 0)} doanh thu · ${num1.format(x.s.customers)} khách hàng`}
            </span>
          </article>
        ))}
      </section>

      <div className="grid-2 wide-left">
        <Panel title="Nhịp doanh thu" sub="Theo tháng dựa trên ngày giao">
          <div className="revenue-stack-legend" aria-label="Chú giải biểu đồ">
            <span><i className="foam" /> Foam</span>
            <span><i className="mattress" /> Nệm</span>
            <span><i className="ordered" />Giá trị đặt hàng</span>
          </div>
          <ResponsiveContainer width="100%" height={310}>
            <ComposedChart data={monthly}>
              <CartesianGrid vertical={false} stroke="#e5ebf0" />
              <XAxis dataKey="month" tick={{ fontSize: 12 }} />
              <YAxis tickFormatter={shortMoney} tick={{ fontSize: 12 }} />
              <Tooltip
                content={({ active, label, payload }) => {
                  const y = active && payload?.[0]?.payload;
                  if (!y) return null;
                  return (
                    <div style={{ ...tooltipStyle, padding: "10px 12px" }}>
                      <div style={{ marginBottom: 6 }}>{label}</div>
                      <div style={{ color: FOAM, marginBottom: 5 }}>Doanh thu Foam : {money2.format(y.foamRevenue)}</div>
                      <div style={{ color: MATTRESS, marginBottom: 5 }}>Doanh thu nệm : {money2.format(y.mattressRevenue)}</div>
                      <div style={{ color: "#102a43", fontWeight: 700, marginBottom: 5 }}>Tổng doanh thu : {money2.format(y.foamRevenue + y.mattressRevenue)}</div>
                      <div style={{ color: ORDERED }}>Giá trị đặt hàng : {money2.format(y.ordered)}</div>
                    </div>
                  );
                }}
              />
              <Bar isAnimationActive={false} dataKey="foamRevenue" name="Doanh thu Foam" stackId="industryRevenue" fill={FOAM} />
              <Bar isAnimationActive={false} dataKey="mattressRevenue" name="Doanh thu nệm" stackId="industryRevenue" fill={MATTRESS} radius={[4, 4, 0, 0]} />
              <Line isAnimationActive={false} dataKey="ordered" name="Giá trị đặt hàng" stroke={ORDERED} strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </Panel>
        <Briefing rows={rows} />
      </div>

      <div className="grid-3">
        <RankList title="Khách hàng hàng đầu" data={customers} />
        <RankList title="Đóng góp bán hàng" data={sellers} />
        <Panel title="Tỷ trọng doanh số theo ngành" sub="Foam và Nệm · theo doanh thu đã giao">
          <ResponsiveContainer width="100%" height={270}>
            <PieChart>
              <Pie isAnimationActive={false} data={byIndustry.map((x) => ({ name: x.name, industry: x.industry, revenue: x.s.revenue }))} dataKey="revenue" nameKey="name" innerRadius={64} outerRadius={94} paddingAngle={2}>
                {byIndustry.map((x) => (
                  <Cell key={x.industry} fill={x.industry === "Foam" ? FOAM : ORDERED} />
                ))}
              </Pie>
              <Tooltip formatter={(v) => money2.format(Number(v ?? 0))} contentStyle={tooltipStyle} />
            </PieChart>
          </ResponsiveContainer>
          <div className="legend-list">
            {byIndustry.map((x) => (
              <span key={x.name}>
                <i style={{ background: x.industry === "Foam" ? FOAM : ORDERED }} />
                {x.name}
                <b>{pct.format(a.revenue ? x.s.revenue / a.revenue : 0)}</b>
              </span>
            ))}
          </div>
        </Panel>
      </div>
    </>
  );
}

function Briefing({ rows }: { rows: SalesRow[] }) {
  const s = summarize(rows);
  const top = topBy(rows, "customer", 1)[0];
  const late = rows.filter((r) => r.itemFulfilled && r.itemScheduled && r.itemFulfilled > r.itemScheduled).length;
  return (
    <Panel title="Tóm tắt tự động" sub="Theo quy tắc · truy vết theo phạm vi lọc" className="insight">
      <div className="brief-number">
        <span>DÒNG GIÁ TRỊ</span>
        <strong>{pct.format(s.fulfillment)}</strong>
        <small>giá trị đặt hàng đã giao</small>
      </div>
      <div className="brief-lines">
        <p>
          <TrendingUp />
          <span>
            <b>Nguồn doanh thu lớn nhất</b>
            {top ? `${top.name} đóng góp ${pct.format(s.revenue ? top.revenue / s.revenue : 0)} doanh thu trong phạm vi.` : "Không có doanh thu khách hàng trong phạm vi."}
          </span>
        </p>
        <p>
          <AlertTriangle />
          <span>
            <b>Theo dõi giao hàng</b>
            {num1.format(late)} dòng được giao trễ hơn ngày hẹn.
          </span>
        </p>
        <p>
          <CircleDollarSign />
          <span>
            <b>Hành động</b>
            {`Ưu tiên ${money.format(s.backlog)} giá trị còn lại theo tuổi quá hạn và mức tập trung khách hàng.`}
          </span>
        </p>
      </div>
    </Panel>
  );
}
