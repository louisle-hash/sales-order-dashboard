import { isEn } from "../lib/i18n";
// Quản trị dữ liệu tabs besides "Nguồn dữ liệu": data quality (legacy cbe/R4), metric dictionary (pbe),
// Supabase sync status (dbe) and user guide (fbe).
import { useState } from "react";
import { CloudUpload, ShieldAlert, AlertTriangle, BarChart3, BookOpen, Boxes, CheckCircle2, Database, LayoutGrid, Megaphone, Target, TrendingUp, TriangleAlert, Upload } from "lucide-react";
import { Panel } from "../components/ui";
import { num1, pct } from "../lib/format";
import type { SalesRow } from "../lib/sales";
import { CFG, readSession } from "../lib/supabase";
import { uploadSales } from "../lib/salesImport";

export function qualityChecks(rows: SalesRow[]) {
  const seen = new Set<string>();
  let dup = 0;
  for (const r of rows) { const { sourceRow: _s, ...rest } = r; const k = JSON.stringify(rest); if (seen.has(k)) dup++; else seen.add(k); }
  const today = new Date(); today.setHours(23, 59, 59, 999);
  const done = (r: SalesRow) => r.itemFulfilled || r.orderFulfilled;
  return [
    { sev: "critical", title: "Dữ liệu thực tế có ngày tương lai", note: "Ngày hoàn tất nằm sau ngày hiện tại. Mặc định các dòng này bị loại khỏi KPI thực tế.", count: rows.filter((r) => { const d = done(r); return d && d > today; }).length },
    { sev: "warning", title: "Thiếu Class", note: "Phân tích theo Class chưa đáng tin cậy cho đến khi dữ liệu nguồn được bổ sung.", count: rows.filter((r) => !r.className).length },
    { sev: "warning", title: "Thiếu mã sản phẩm", note: "Các dòng vẫn được giữ trong tổng doanh thu dưới nhóm Thiếu SKU.", count: rows.filter((r) => r.product === "(Missing SKU)").length },
    { sev: "warning", title: "Dòng có doanh thu bằng 0", note: "Bao gồm các dòng đang mở, đã nhập, báo giá hoặc đã hủy.", count: rows.filter((r) => r.revenue === 0).length },
    { sev: "info", title: "Dòng trùng khớp hoàn toàn", note: "Chỉ gắn cờ cảnh báo; không có dòng nguồn nào bị xóa.", count: dup },
    { sev: "critical", title: "Doanh thu ≠ giá trị đã giao", note: "Đối soát kỳ vọng: Revenue bằng Shipped Price.", count: rows.filter((r) => Math.abs(r.revenue - r.shippedPrice) > 0.01).length },
    { sev: "critical", title: "Sai cân đối giá trị", note: "Kỳ vọng: Giá trị đặt hàng = đã giao + còn lại.", count: rows.filter((r) => Math.abs(r.orderedPrice - r.shippedPrice - r.remainingPrice) > 0.01).length },
    { sev: "critical", title: "Sai cân đối số lượng", note: "Kỳ vọng theo từng dòng và ĐVT: số lượng đặt = đã giao + còn lại.", count: rows.filter((r) => Math.abs(r.orderedQty - r.shippedQty - r.remainingQty) > 0.01).length },
  ];
}

export function QualityTab({ rows }: { rows: SalesRow[] }) {
  const list = qualityChecks(rows);
  return (
    <>
      <div className="section-lead">
        <div><span>TRUNG TÂM KIỂM SOÁT</span><h2>Kiểm tra tính toàn vẹn dữ liệu nguồn</h2><p>Cảnh báo không làm thay đổi file nguồn. Hãy đối chiếu file Excel gốc khi cần kiểm tra chi tiết.</p></div>
        <div className="lead-stat"><span>Tổng số cảnh báo</span><strong>{num1.format(list.reduce((a, c) => a + c.count, 0))}</strong></div>
      </div>
      <div className="quality-grid">
        {list.map((c) => (
          <article key={c.title} className={`quality-card ${c.sev}`}>
            <div>{c.sev === "critical" ? <AlertTriangle /> : c.sev === "warning" ? <ShieldAlert /> : <CheckCircle2 />}<span>{c.sev === "critical" ? "Nghiêm trọng" : c.sev === "warning" ? "Cảnh báo" : "Thông tin"}</span></div>
            <strong>{num1.format(c.count)}</strong>
            <h3>{c.title}</h3>
            <p>{c.note}</p>
            <small>{pct.format(rows.length ? c.count / rows.length : 0)} trên tổng số dòng nguồn</small>
          </article>
        ))}
      </div>
    </>
  );
}

const METRICS = [
  ["Doanh thu đã giao", "SUM(Revenue)", "Dòng dữ liệu", "Ngày hoàn tất sản phẩm", "Doanh thu được đối soát với Shipped Price."],
  ["Giá trị đặt hàng", "SUM(Ordered Price)", "Dòng dữ liệu", "Góc nhìn đặt hàng/hoàn tất", "Tổng giá trị các dòng đơn hàng trong phạm vi."],
  ["Giá trị tồn đơn", "SUM(Remaining Price)", "Dòng dữ liệu", "Phạm vi dự kiến/đang hoạt động", "Không yêu cầu dữ liệu tồn kho."],
  ["Số đơn hàng", "DISTINCTCOUNT(SO #)", "Đơn bán hàng", "Góc nhìn đang chọn", "Không bao giờ đếm dòng dữ liệu thành số đơn hàng."],
  ["Giá trị đơn trung bình", "Doanh thu đã giao ÷ Số đơn hàng", "Đơn bán hàng", "Góc nhìn hoàn tất", "Mẫu số là số SO duy nhất."],
  ["Tỷ lệ hoàn thành theo giá trị", "Doanh thu đã giao ÷ Giá trị đặt hàng", "Dòng dữ liệu", "Góc nhìn đang chọn", "Hiển thị Không áp dụng khi giá trị đặt hàng bằng 0."],
  ["Tỷ lệ dòng giao đúng hạn", "Hoàn tất ≤ Dự kiến ÷ số dòng đủ điều kiện", "Dòng dữ liệu", "Ngày của sản phẩm", "Chỉ các dòng có đủ cả hai ngày mới được đưa vào mẫu số."],
  ["Số lượng", "SUM(quantity) theo ĐVT", "Dòng dữ liệu", "Góc nhìn đang chọn", "Không cộng chung đơn vị ea và bf."],
];
export function DictionaryTab() {
  return (
    <>
      <div className="section-lead"><div><span>LỚP NGỮ NGHĨA</span><h2>Từ điển chỉ số</h2><p>Mỗi chỉ số đều có công thức, cấp độ dữ liệu, cơ sở ngày và giới hạn sử dụng.</p></div></div>
      <Panel title="Chỉ số được quản trị" sub="Phiên bản 1.0">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Chỉ số</th><th>Công thức</th><th>Cấp độ dữ liệu</th><th>Cơ sở ngày</th><th>Diễn giải</th></tr></thead>
            <tbody>{METRICS.map((m) => <tr key={m[0]}>{m.map((c, i) => <td key={i}>{i === 0 ? <strong>{c}</strong> : c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Mô-đun dữ liệu tương lai" sub="Chưa tính toán vì file dữ liệu chưa có các trường hỗ trợ">
        <div className="empty-modules">
          <span><Boxes />Tồn kho & số ngày phủ hàng</span>
          <span><TrendingUp />Lợi nhuận gộp & biên lợi nhuận</span>
          <span><Target />Mục tiêu & dự báo</span>
          <span><Megaphone />Tiếp thị & ROAS</span>
        </div>
      </Panel>
    </>
  );
}

const SYNC_KEY = "american-star-supabase-config-v2";
function savedSyncConfig() {
  try { const c = JSON.parse(localStorage.getItem(SYNC_KEY) || "null"); if (c && typeof c === "object") return { url: String(c.url || CFG.url), anonKey: String(c.anonKey || CFG.anonKey), autoUpload: c.autoUpload !== false }; } catch { /* ignore */ }
  return { url: CFG.url, anonKey: CFG.anonKey, autoUpload: true };
}
/** Đồng bộ Supabase tab: 1:1 port of legacy dbe. */
export function SyncTab({ rows, fileName, onSynced }: { rows: SalesRow[]; fileName: string; onSynced?: () => void }) {
  const [saved, setSaved] = useState(savedSyncConfig);
  const [cfg, setCfg] = useState(saved);
  const [msg, setMsg] = useState("");
  const [sync, setSync] = useState<{ status: "restored" | "uploading" | "success" | "error"; done: number; total: number; message: string }>({ status: "restored", done: 0, total: 0, message: "" });
  const ready = !!(cfg.url && cfg.anonKey);
  const test = async () => {
    setMsg("Đang kiểm tra kết nối…");
    try {
      const r = await fetch(`${cfg.url.trim().replace(/\/$/, "")}/rest/v1/dashboard_imports?select=id&limit=1`, { headers: { apikey: cfg.anonKey, Authorization: `Bearer ${readSession()?.access_token || cfg.anonKey}` } });
      if (!r.ok) throw new Error(`Kết nối Supabase thất bại (${r.status}): ${await r.text()}`);
      setMsg("Kết nối thành công. Có thể truy cập các bảng cần thiết.");
    } catch (e) { setMsg(e instanceof Error ? e.message : "Kết nối thất bại."); }
  };
  const save = () => { localStorage.setItem(SYNC_KEY, JSON.stringify(cfg)); setSaved(cfg); setMsg("Đã lưu cấu hình trong trình duyệt này."); };
  const upload = async () => {
    setSync({ status: "uploading", done: 0, total: rows.length, message: "" });
    try {
      const res = await uploadSales(fileName, rows, (done, total) => setSync({ status: "uploading", done, total, message: "" }));
      setSync({ status: "success", done: rows.length, total: rows.length, message: res.kept ? (isEn() ? `Upload to Supabase complete. Kept ${num1.format(res.kept)} rows from earlier months not in this file (${num1.format(res.total)} rows in total).` : `Tải dữ liệu lên Supabase hoàn tất. Giữ lại ${num1.format(res.kept)} dòng của các tháng không có trong file (tổng ${num1.format(res.total)} dòng).`) : "" });
      window.dispatchEvent(new Event("planning-data-changed"));
      onSynced?.();
    } catch (e) { setSync({ status: "error", done: 0, total: 0, message: e instanceof Error ? e.message : String(e) }); }
  };
  const pct = sync.total ? sync.done / sync.total : 0;
  const text = sync.status === "uploading" ? `Đang tải ${num1.format(sync.done)} / ${num1.format(sync.total)} dòng`
    : sync.status === "success" ? (sync.message || "Tải dữ liệu lên Supabase hoàn tất.")
    : sync.status === "restored" ? `Đã khôi phục ${num1.format(rows.length)} dòng từ phiên dữ liệu Supabase mới nhất.`
    : sync.message;
  return (
    <>
      <div className="section-lead sync-lead">
        <div><span>LUỒNG DỮ LIỆU · SUPABASE REST</span><h2>Đồng bộ dữ liệu Supabase</h2><p>Lưu mỗi file được nhập thành một bản ghi phiên nhập cùng các dòng dữ liệu JSON tương ứng.</p></div>
        <div className="lead-stat"><span>Dòng sẵn sàng</span><strong>{num1.format(rows.length)}</strong></div>
      </div>
      <div className="grid-2 sync-layout">
        <Panel title="Cài đặt kết nối" sub="Sử dụng URL dự án và khóa anon/public. Tuyệt đối không nhập khóa service-role tại đây.">
          <div className="sync-form">
            <label>URL dự án Supabase<input value={cfg.url} onChange={(e) => setCfg((c) => ({ ...c, url: e.target.value }))} placeholder="https://your-project.supabase.co" /></label>
            <label>Khóa anon / public<input type="password" value={cfg.anonKey} onChange={(e) => setCfg((c) => ({ ...c, anonKey: e.target.value }))} placeholder="eyJhbGciOiJIUzI1NiIs…" /></label>
            <label className="sync-check"><input type="checkbox" checked={cfg.autoUpload} onChange={(e) => setCfg((c) => ({ ...c, autoUpload: e.target.checked }))} /><span>Tự động tải lên sau mỗi lần nhập Excel thành công</span></label>
            <div className="sync-buttons">
              <button className="secondary" disabled={!ready} onClick={() => void test()}><Database />Kiểm tra kết nối</button>
              <button className="primary" disabled={!ready} onClick={save}><CheckCircle2 />Lưu cài đặt</button>
            </div>
            {msg && <p className="sync-message">{msg}</p>}
          </div>
        </Panel>
        <Panel title="Tải bộ dữ liệu hiện tại" sub={`${fileName} · ${num1.format(rows.length)} dòng`}>
          <div className={`sync-status ${sync.status}`}>
            <CloudUpload />
            <strong>{sync.status === "uploading" ? "Đang tải lên Supabase" : sync.status === "success" ? "Lần tải lên mới nhất đã hoàn tất" : sync.status === "restored" ? "Đang sử dụng dữ liệu Supabase mới nhất" : "Cần kiểm tra lần tải lên"}</strong>
            <p>{text || "Lưu và kiểm tra kết nối, sau đó tải file hiện tại lên."}</p>
            {sync.status === "uploading" && <div className="progress"><i style={{ width: `${pct * 100}%` }} /></div>}
            <button className="primary" disabled={!saved.url || !saved.anonKey || sync.status === "uploading" || !rows.length} onClick={() => void upload()}><CloudUpload />{sync.status === "uploading" ? "Đang tải lên…" : "Tải dữ liệu hiện tại"}</button>
          </div>
        </Panel>
      </div>
      <Panel title="Mô hình lưu trữ và bảo mật" sub="File HTML độc lập trên GitHub kết nối trực tiếp với Supabase thông qua bảo mật cấp dòng.">
        <div className="security-grid">
          <div><strong>dashboard_imports</strong><span>Một bản ghi kiểm soát cho mỗi file được tải lên: tên file, số dòng và thời gian.</span></div>
          <div><strong>sales_order_rows</strong><span>Mỗi dòng Excel là một bản ghi liên kết với phiên nhập và được lưu dưới dạng JSONB.</span></div>
          <div className="security-warning"><TriangleAlert /><span>Khóa anon được thiết kế để công khai. Chỉ bật các chính sách insert/select trong supabase-schema.sql; tuyệt đối không để lộ khóa service-role.</span></div>
        </div>
      </Panel>
    </>
  );
}

const STEPS = [
  ["Nhập dữ liệu", "Nhấn “Nhập dữ liệu” và chọn CSV, XLSX hoặc XLS. Hệ thống kiểm tra cột, đọc số tiền/ngày tháng và tự đồng bộ lên Supabase."],
  ["Chọn phạm vi phân tích", "Dùng 3M, 6M, 12M, YTD 26, FY2025 hoặc Toàn kỳ. Có thể tiếp tục lọc nhân viên, khách hàng, tiểu bang, địa điểm và trạng thái đơn."],
  ["Đọc kết quả", "Tổng quan điều hành cho biết doanh thu, giá trị đặt hàng, tồn đơn, tỷ lệ hoàn thành và giao đúng hạn trong cùng phạm vi lọc."],
  ["Khai báo sản phẩm", "Vào Master Data để khai báo nhóm mẹ, nhóm chi tiết và gộp Twin/Full/Queen/King thành một tên sản phẩm."],
  ["Dùng Ma trận sản phẩm", "Ma trận được tách theo nhóm mẹ, nhóm theo danh mục đã khai báo và phân dải giá ASP để so sánh danh mục sản phẩm."],
  ["Kiểm tra dữ liệu", "Mở Quản trị dữ liệu để kiểm tra dòng thiếu, ngày tương lai, sai cân đối, từ điển chỉ số và trạng thái đồng bộ Supabase."],
];
const FAQ = [
  ["File nào được hỗ trợ?", "CSV, XLSX và XLS theo cấu trúc cột của file Sale AS 25,26. Nếu không có Revenue, hệ thống dùng Shipped Price."],
  ["Dữ liệu có được lưu không?", "Có. Khi tự động tải lên được bật, mỗi lần import tạo một bản ghi dashboard_imports và các dòng sales_order_rows trên Supabase."],
  ["Khai báo danh mục lưu ở đâu?", "Khai báo sản phẩm, nhóm mẹ và nhóm chi tiết được lưu dùng chung trên Supabase; trình duyệt giữ một bản đệm để dự phòng."],
  ["Làm sao quay về toàn bộ dữ liệu?", "Nhấn Toàn kỳ hoặc Đặt lại trong phần Phạm vi phân tích."],
];
export function GuideTab({ onImport, go }: { onImport: () => void; go: (page: string) => void }) {
  const links: [string, string, string, typeof BarChart3][] = [
    ["overview", "Tổng quan điều hành", "Theo dõi KPI và xu hướng", BarChart3],
    ["matrix", "Ma trận sản phẩm", "So sánh danh mục theo ASP", LayoutGrid],
    ["masterData", "Master Data", "Quản lý danh mục và sản phẩm", Database],
    ["dataManagement", "Quản trị dữ liệu", "Kiểm tra lỗi, KPI và đồng bộ", CheckCircle2],
  ];
  return (
    <>
      <section className="guide-hero">
        <div><span>TRUNG TÂM HƯỚNG DẪN</span><h2>Bắt đầu với Sales & Supply Chain Intelligence</h2><p>Quy trình ngắn gọn từ nhập dữ liệu đến phân tích sản phẩm, kiểm tra chất lượng và đồng bộ Supabase.</p></div>
        <button className="primary" onClick={onImport}><Upload />Nhập dữ liệu ngay</button>
      </section>
      <div className="guide-steps">
        {STEPS.map(([t, d], i) => <article key={t}><b>{String(i + 1).padStart(2, "0")}</b><div><h3>{t}</h3><p>{d}</p></div></article>)}
      </div>
      <div className="grid-2 guide-bottom">
        <Panel title="Đi nhanh đến công cụ" sub="Chọn màn hình phù hợp với việc cần làm.">
          <div className="guide-links">
            {links.map(([id, t, s, Icon]) => <button key={id} onClick={() => go(id)}><Icon /><span><strong>{t}</strong><small>{s}</small></span></button>)}
          </div>
        </Panel>
        <Panel title="Câu hỏi thường gặp" sub="">
          <div className="guide-faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
        </Panel>
      </div>
    </>
  );
}
export const DATA_TABS = [
  { id: "sources", label: "Nguồn dữ liệu đầu vào", icon: CloudUpload },
  { id: "quality", label: "Chất lượng dữ liệu", icon: ShieldAlert },
  { id: "dictionary", label: "Từ điển chỉ số", icon: BookOpen },
  { id: "sync", label: "Đồng bộ Supabase", icon: Database },
  { id: "guide", label: "Hướng dẫn sử dụng", icon: BookOpen },
];
