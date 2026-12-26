// Shared building blocks, same markup and CSS classes as the old app (legacy Tn, Jo, gC).
import type { ReactNode } from "react";
import { money, num1, pct } from "../lib/format";
import type { Ranked } from "../lib/sales";

export function Panel({ title, sub, className = "", children }: { title: string; sub?: string; className?: string; children?: ReactNode }) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-head">
        <div>
          <h2>{title}</h2>
          {sub && <p>{sub}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/** KPI card with comparison vs the previous period. `change` null = new, undefined = no comparison value. */
export function Kpi(p: { label: string; value: string; note: string; tone?: "blue" | "amber"; comparison: boolean; change?: number | null; inverse?: boolean }) {
  const dir = p.change == null ? "new" : p.change > 5e-4 ? "up" : p.change < -5e-4 ? "down" : "flat";
  const cls = dir === "flat" || dir === "new" ? "neutral" : (dir === "up") !== !!p.inverse ? "good" : "bad";
  const text = !p.comparison
    ? "Chọn kỳ để so sánh"
    : p.change == null
      ? "Mới so với kỳ trước"
      : `${dir === "up" ? "↑" : dir === "down" ? "↓" : "→"} ${pct.format(Math.abs(p.change))} so với kỳ trước`;
  return (
    <article className={`kpi ${p.tone || ""}`}>
      <span>{p.label}</span>
      <strong>{p.value}</strong>
      <div className={`kpi-compare ${cls}`}>{text}</div>
      <small>{p.note}</small>
    </article>
  );
}

export function RankList({ title, data }: { title: string; data: Ranked[] }) {
  const top = data[0]?.revenue || 0;
  return (
    <Panel title={title} sub="Xếp theo doanh thu đã giao">
      <div className="rank-list">
        {data.map((d, i) => (
          <div key={d.name}>
            <b>{String(i + 1).padStart(2, "0")}</b>
            <span title={d.name}>
              {d.name}
              <small>{num1.format(d.orders)} đơn hàng</small>
            </span>
            <strong>{money.format(d.revenue)}</strong>
            <i>
              <em style={{ width: `${top ? (d.revenue / top) * 100 : 0}%` }} />
            </i>
          </div>
        ))}
      </div>
    </Panel>
  );
}

export const tooltipStyle = {
  background: "#fff",
  border: "1px solid #d8e0e8",
  borderRadius: 8,
  fontSize: 12,
  boxShadow: "0 12px 32px rgba(16,42,67,.12)",
};
