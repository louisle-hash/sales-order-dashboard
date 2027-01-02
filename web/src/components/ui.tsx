// Shared building blocks, same markup and CSS classes as the old app (legacy Tn, Jo, gC).
import { Component, type ReactNode } from "react";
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
  fontSize: 10,
  boxShadow: "0 12px 32px rgba(16,42,67,.12)",
};

/** U249: one Vietnamese error block for a screen whose data did not load, with "Thử lại". The raw error stays in a tooltip. */
export function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? "");
  const en = typeof document !== "undefined" && document.documentElement.lang === "en";
  const V = (vi: string, e2: string) => (en ? e2 : vi);
  if (/failed to fetch|networkerror|load failed|network/i.test(raw)) return V("Mất kết nối tới máy chủ dữ liệu. Kiểm tra mạng rồi bấm Thử lại.", "Lost the connection to the data server. Check the network, then press Try again.");
  if (/timeout|timed out|57014|statement/i.test(raw)) return V("Máy chủ dữ liệu trả lời quá lâu. Bấm Thử lại sau ít phút.", "The data server took too long to answer. Press Try again in a few minutes.");
  if (/\b401\b|jwt|session|expired|Invalid session/i.test(raw)) return V("Phiên đăng nhập đã hết hạn. Hãy tải lại trang và đăng nhập lại.", "The login session has expired. Reload the page and sign in again.");
  if (/\b403\b|permission|denied|42501/i.test(raw)) return V("Tài khoản này chưa có quyền đọc dữ liệu của màn hình. Liên hệ quản trị viên.", "This account cannot read this screen's data. Contact the administrator.");
  if (/[À-ỹ]/.test(raw) && raw.length < 240) return raw; // already a Vietnamese message from the app
  return V("Không tải được dữ liệu từ máy chủ. Bấm Thử lại; nếu vẫn lỗi, tải lại trang.", "The data could not be loaded from the server. Press Try again; if it still fails, reload the page.");
}
export function LoadError({ what, error, onRetry }: { what: string; error: unknown; onRetry?: () => void }) {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  return (
    <div className="load-error" role="alert">
      <strong>{what}</strong>
      <span>{friendlyError(error)}</span>
      {raw ? <small title={raw}>{raw.length > 140 ? `${raw.slice(0, 140)}…` : raw}</small> : null}
      <button type="button" onClick={onRetry || (() => location.reload())}>Thử lại</button>
    </div>
  );
}

/** U295: keeps the menu when a screen fails to load (e.g. an old chunk after a deploy) or throws while drawing. */
export class ScreenBoundary extends Component<{ children: ReactNode; resetKey?: string }, { failed: string }> {
  state = { failed: "" };
  static getDerivedStateFromError(e: unknown) { return { failed: e instanceof Error ? e.message : String(e) }; }
  componentDidCatch(e: unknown) { console.error("Screen failed", e); }
  componentDidUpdate(prev: { resetKey?: string }) { if (prev.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: "" }); }
  render() {
    if (!this.state.failed) return this.props.children;
    const chunk = /dynamically imported module|Importing a module script|Loading chunk/i.test(this.state.failed);
    return (
      <section className="panel load-error" role="alert">
        <h2>{chunk ? "Ứng dụng vừa được cập nhật" : "Không mở được màn hình này"}</h2>
        <p>{chunk ? "Bấm Tải lại để dùng phiên bản mới." : this.state.failed}</p>
        <button type="button" className="primary" onClick={() => location.reload()}>Tải lại</button>
      </section>
    );
  }
}
