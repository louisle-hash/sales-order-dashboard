// "Phạm vi phân tích" filter bar (legacy F2e + quick periods H2e).
import { useMemo } from "react";
import { Filter, RotateCcw, Search } from "lucide-react";
import { isoDay } from "../lib/format";
import { distinct, rowDate, type Filters, type SalesRow } from "../lib/sales";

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
  const active = (Object.keys(f) as (keyof Filters)[]).filter((k) => k !== "includeFuture" && f[k]).length;
  const end = latest ? isoDay(latest) : "";
  const back = (n: number) => (latest ? isoDay(new Date(latest.getFullYear(), latest.getMonth() - n + 1, 1)) : "");
  const quick = [
    { label: "3T", start: back(3), end },
    { label: "6T", start: back(6), end },
    { label: "12T", start: back(12), end },
    { label: latest ? `Lũy kế ${latest.getFullYear()}` : "Lũy kế", start: latest ? `${latest.getFullYear()}-01-01` : "", end },
    { label: "Tất cả", start: "", end: "" },
  ];
  return (
    <section className="filters">
      <div className="filter-head">
        <div>
          <Filter />
          <strong>Phạm vi phân tích</strong>
          {active > 0 && <span>{active} đang lọc</span>}
        </div>
        <button onClick={reset}>
          <RotateCcw />
          Đặt lại
        </button>
      </div>
      <div className="quick-periods">
        <span>Chọn kỳ nhanh</span>
        {quick.map((q) => (
          <button key={q.label} className={f.start === q.start && f.end === q.end ? "active" : ""} onClick={() => { set("start", q.start); set("end", q.end); }}>
            {q.label}
          </button>
        ))}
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
              <select value={lock ? locked : String(f[k])} disabled={lock} onChange={(e) => set(k, e.target.value)}>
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
          <span>Bao gồm dữ liệu thực tế có ngày tương lai</span>
        </label>
      </div>
    </section>
  );
}
