// "Phạm vi phân tích" filter bar (legacy F2e + quick periods H2e).
import { useMemo, useState } from "react";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { tooltipStyle } from "./ui";
import { money2 } from "../lib/format";
import { Funnel, RefreshCw, Search } from "lucide-react";
import { isoDay } from "../lib/format";
import { applyFilters, distinct, rowDate, type Filters, type SalesRow } from "../lib/sales";

const STATUS_VI: Record<string, string> = { Estimate: "Báo giá", Fulfilled: "Hoàn tất", "In Progress": "Đang xử lý", Issued: "Đã phát hành", Entered: "Đã nhập", Picked: "Đã lấy hàng", Ordered: "Đã đặt hàng", Shipped: "Đã giao" };
const FIELDS: [keyof Filters, string, keyof SalesRow][] = [
  ["salesperson", "Nhân viên bán hàng", "salesPerson"],
  ["customer", "Khách hàng", "customer"],
  ["state", "Tiểu bang", "state"],
  ["location", "Địa điểm", "location"],
  ["status", "Trạng thái đơn", "orderStatus"],
  ["uom", "ĐVT", "uom"],
];

export default function FilterBar({ rows, f, set, reset, locked }: { rows: SalesRow[]; f: Filters; set: <K extends keyof Filters>(k: K, v: Filters[K]) => void; reset: () => void; locked?: string }) {
  const options = useMemo(() => Object.fromEntries(FIELDS.map(([, , k]) => [k, distinct(rows, k)])), [rows]);
  const latest = useMemo(() => rows.reduce<Date | null>((m, r) => { const d = rowDate(r); return d && (!m || d > m) ? d : m; }, null), [rows]);
  const active = (Object.keys(f) as (keyof Filters)[]).filter((k) => k !== "includeFuture" && f[k]).length + (f.includeFuture ? 1 : 0);
  const end = latest ? isoDay(latest) : "";
  const back = (n: number) => (latest ? isoDay(new Date(latest.getFullYear(), latest.getMonth() - n + 1, 1)) : "");
  const quick = [
    { label: "3M", start: back(3), end },
    { label: "6M", start: back(6), end },
    { label: "12M", start: back(12), end },
    { label: "Lũy kế 2026", start: "2026-01-01", end },
    { label: "Năm 2025", start: "2025-01-01", end: "2025-12-31" },
    { label: "Toàn kỳ", start: "", end: "" },
  ];
  return (
    <section className="filters">
      <div className="filter-head">
        <div>
          <Funnel />
          <strong>Phạm vi phân tích</strong>
          {active > 0 && <span>{active} đang lọc</span>}
        </div>
        <button onClick={reset}>
          <RefreshCw />
          Đặt lại
        </button>
      </div>
      <div className="quick-periods" role="group" aria-label="Chọn kỳ nhanh">
        <span>Chọn kỳ nhanh</span>
        <div>
          {quick.map((q) => { const on = f.start === q.start && f.end === q.end; return (
            <button type="button" key={q.label} className={on ? "active" : ""} aria-pressed={on} onClick={() => { set("start", q.start); set("end", q.end); }}>
              {q.label}
            </button>
          ); })}
        </div>
      </div>
      <div className="filter-grid">
        <label>Từ ngày<input type="date" value={f.start} onChange={(e) => set("start", e.target.value)} /></label>
        <label>Đến ngày<input type="date" value={f.end} onChange={(e) => set("end", e.target.value)} /></label>
        <label>
          Ngành
          <select value={f.industry} onChange={(e) => set("industry", e.target.value)}>
            <option value="">Tất cả ngành</option>
            <option value="Foam">Foam</option>
            <option value="Mattress">Nệm</option>
          </select>
        </label>
        {FIELDS.map(([k, label, col]) => {
          const lock = k === "salesperson" && !!locked;
          return (
            <label key={k}>
              {label}
              <select value={lock ? locked : String(f[k])} disabled={lock} title={lock ? `Tài khoản chỉ được xem dữ liệu của ${locked}.` : undefined} onChange={(e) => set(k, e.target.value)}>
                {lock ? <option value={locked}>{locked}</option> : <option value="">Tất cả</option>}
                {!lock && options[col].map((v) => <option key={v} value={v}>{col === "orderStatus" ? STATUS_VI[v] || v : v}</option>)}
              </select>
            </label>
          );
        })}
        <label className="search-label">
          Tìm kiếm
          <div className="search-box">
            <Search />
            <input value={f.search} onChange={(e) => set("search", e.target.value)} placeholder="SO, khách hàng, SKU…" />
          </div>
        </label>
        <label className="check">
          <input type="checkbox" checked={f.includeFuture} onChange={(e) => set("includeFuture", e.target.checked)} />
          <span title="Bao gồm dữ liệu thực tế có ngày tương lai">Gồm dữ liệu ngày tương lai</span>
        </label>
      </div>
      <Timeline rows={rows} f={f} set={set} />
    </section>
  );
}

type Trend = "new" | "growth" | "decline" | "stable";
const TRENDS: { key: Trend; label: string }[] = [
  { key: "new", label: "Mới phát triển" }, { key: "growth", label: "Đang tăng trưởng" }, { key: "decline", label: "Đang suy giảm" }, { key: "stable", label: "Ổn định" },
];
const ymd = (d: Date) => isoDay(d);
/** Monthly revenue strip under the filters (legacy G2e): click a bar to select that month. */
function Timeline({ rows, f, set }: { rows: SalesRow[]; f: Filters; set: <K extends keyof Filters>(k: K, v: Filters[K]) => void }) {
  const [on, setOn] = useState<Trend[]>(["new", "growth", "decline", "stable"]);
  const data = useMemo(() => {
    const scoped = applyFilters(rows, { ...f, start: "", end: "", industry: "" }, {});
    const m = new Map<string, number>();
    for (const r of scoped) { const d = rowDate(r); if (!d) continue; const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; m.set(k, (m.get(k) || 0) + r.revenue); }
    const list = [...m].sort((a, b) => a[0].localeCompare(b[0]));
    return list.map(([month, revenue], i) => {
      const prev = i ? list[i - 1][1] : 0, change = prev ? (revenue - prev) / prev : 0;
      const trend: Trend = !prev && revenue > 0 ? "new" : change > 0.1 ? "growth" : change < -0.1 ? "decline" : "stable";
      return { month, revenue, trend };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, f.salesperson, f.customer, f.state, f.location, f.status, f.uom, f.search, f.includeFuture]);
  if (!data.length) return <div className="scope-timeline empty">Không có dữ liệu thời gian phù hợp với bộ lọc hiện tại.</div>;
  const inRange = (m: string) => { const first = `${m}-01`, last = ymd(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)); return (!f.start || last >= f.start) && (!f.end || first <= f.end); };
  const pick = (m: string) => { const [y, mo] = m.split("-").map(Number); set("start", `${m}-01`); set("end", ymd(new Date(y, mo, 0))); };
  const toggle = (k: Trend) => setOn((x) => (x.includes(k) ? (x.length === 1 ? x : x.filter((t) => t !== k)) : [...x, k]));
  const sel = f.start || f.end ? `${f.start || "Đầu dữ liệu"} → ${f.end || "Hiện tại"}` : "Toàn kỳ";
  const cmp = (() => {
    if (!f.start || !f.end) return "Chọn một kỳ để so sánh";
    const a = new Date(`${f.start}T00:00:00`), b = new Date(`${f.end}T00:00:00`);
    const n = Math.max(1, Math.round((b.getTime() - a.getTime()) / 864e5) + 1), pe = new Date(a.getTime() - 864e5), ps = new Date(pe.getTime() - (n - 1) * 864e5);
    return `${ymd(ps)} → ${ymd(pe)}`;
  })();
  return (
    <div className="scope-timeline">
      <div className="timeline-meta">
        <div>
          <span>PHÂN LOẠI XU HƯỚNG</span>
          <div className="trend-pills">{TRENDS.map((t) => <button type="button" key={t.key} aria-pressed={on.includes(t.key)} className={on.includes(t.key) ? "active" : ""} onClick={() => toggle(t.key)}>{t.label}</button>)}</div>
        </div>
        <p><span>Kỳ chọn: <b>{sel}</b></span><i>·</i><span>So với: <b>{cmp}</b></span></p>
      </div>
      <div className="timeline-chart" role="img" aria-label={`Doanh thu theo tháng. Kỳ chọn ${sel}.`}>
        <ResponsiveContainer width="100%" height={88}>
          <BarChart data={data} margin={{ top: 10, right: 4, left: 4, bottom: 0 }} barCategoryGap="8%">
            <XAxis dataKey="month" axisLine={{ stroke: "#243b80", strokeWidth: 2 }} tickLine={false} interval="preserveStartEnd" tick={{ fontSize: 12, fill: "#627d98" }} tickFormatter={(m: string) => m.replace("-", "/").slice(2)} />
            <Tooltip contentStyle={tooltipStyle} formatter={(v) => [money2.format(Number(v ?? 0)), "Doanh thu đã giao"]} labelFormatter={(m) => `Tháng ${m}`} />
            <Bar isAnimationActive={false} dataKey="revenue" radius={[1, 1, 0, 0]} onClick={(d: any) => pick(String(d?.payload?.month ?? d?.month))}>
              {data.map((d, i) => <Cell key={`${d.month}-${i}`} cursor="pointer" fill={on.includes(d.trend) ? (inRange(d.month) ? "#303b91" : "#bdc9d8") : "#edf1f5"} opacity={on.includes(d.trend) ? 1 : 0.34} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="timeline-hint"><span><i className="history" />Lịch sử</span><span><i className="selected" />Kỳ đang chọn</span><b>Nhấp cột để chọn tháng</b></div>
    </div>
  );
}
