// Quản trị dữ liệu tabs besides "Nguồn dữ liệu": data quality (legacy cbe/R4), metric dictionary (pbe),
// Supabase sync status (dbe) and user guide (fbe).
import { useEffect, useState } from "react";
import { AlertOctagon, AlertTriangle, BarChart3, BookOpen, Boxes, CheckCircle2, Database, Info, LayoutGrid, Megaphone, Target, TrendingUp, Upload } from "lucide-react";
import { Panel } from "../components/ui";
import { dmy, num1, pct } from "../lib/format";
import { loadSales, type SalesRow } from "../lib/sales";
import { CFG, rest } from "../lib/supabase";

function checks(rows: SalesRow[]) {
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

export function QualityTab() {
  const [rows, setRows] = useState<SalesRow[] | null>(null), [err, setErr] = useState("");
  useEffect(() => { loadSales().then((d) => setRows(d.rows)).catch((e) => setErr(String(e?.message || e))); }, []);
  if (err) return <div className="inline-error">{err}</div>;
  if (!rows) return <p className="note">Đang đọc dữ liệu bán hàng…</p>;
  const list = checks(rows);
  return (
    <>
      <div className="section-lead">
        <div><span>TRUNG TÂM KIỂM SOÁT</span><h2>Kiểm tra tính toàn vẹn dữ liệu nguồn</h2><p>Cảnh báo không làm thay đổi file nguồn. Hãy đối chiếu file Excel gốc khi cần kiểm tra chi tiết.</p></div>
        <div className="lead-stat"><span>Tổng số cảnh báo</span><strong>{num1.format(list.reduce((a, c) => a + c.count, 0))}</strong></div>
      </div>
      <div className="quality-grid">
        {list.map((c) => (
          <article key={c.title} className={`quality-card ${c.sev}`}>
            <div>{c.sev === "critical" ? <AlertOctagon /> : c.sev === "warning" ? <AlertTriangle /> : <Info />}<span>{c.sev === "critical" ? "Nghiêm trọng" : c.sev === "warning" ? "Cảnh báo" : "Thông tin"}</span></div>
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

export function SyncTab() {
  const [st, setSt] = useState(""), [imports, setImports] = useState<any[]>([]);
  const load = () => rest<any[]>("dashboard_imports?select=file_name,row_count,import_status,imported_at,data_through_date&order=imported_at.desc&limit=10").then(setImports).catch(() => setImports([]));
  useEffect(() => { void load(); }, []);
  const test = async () => {
    setSt("Đang kiểm tra kết nối…");
    try { await rest("dashboard_imports?select=id&limit=1"); await rest("dashboard_shared_config?select=id&limit=1"); setSt("Kết nối thành công. Có thể truy cập các bảng cần thiết."); }
    catch (e) { setSt(`Kết nối thất bại: ${e instanceof Error ? e.message : e}`); }
  };
  return (
    <>
      <div className="section-lead sync-lead"><div><span>LUỒNG DỮ LIỆU · SUPABASE REST</span><h2>Đồng bộ dữ liệu Supabase</h2><p>Lưu mỗi file được nhập thành một bản ghi phiên nhập cùng các dòng dữ liệu JSON tương ứng. App luôn đọc phiên hoàn tất mới nhất, không cần nạp lại mỗi lần mở.</p></div></div>
      <div className="grid-2">
        <Panel title="Kết nối" sub="Cấu hình cố định cho mọi người dùng; chỉ dùng khóa công khai, quyền đọc ghi theo tài khoản đăng nhập">
          <p className="note">Project URL: <strong>{CFG.url}</strong></p>
          <button className="secondary" onClick={() => void test()}><Database />Kiểm tra kết nối</button>
          {st && <p className="note">{st}</p>}
        </Panel>
        <Panel title="Các phiên nhập bán hàng gần nhất" sub="Phiên hoàn tất mới nhất là dữ liệu đang dùng">
          <div className="table-wrap">
            <table>
              <thead><tr><th>File</th><th className="num">Dòng</th><th>Trạng thái</th><th>Nhập lúc</th><th>Dữ liệu đến</th></tr></thead>
              <tbody>{imports.map((r, i) => <tr key={i}><td>{r.file_name}</td><td className="num">{num1.format(r.row_count)}</td><td>{r.import_status === "complete" ? "Hoàn tất" : r.import_status === "failed" ? "Lỗi" : r.import_status}</td><td>{dmy(r.imported_at)}</td><td>{r.data_through_date ? dmy(r.data_through_date) : "—"}</td></tr>)}</tbody>
            </table>
          </div>
        </Panel>
      </div>
    </>
  );
}

const STEPS = [
  ["Nhập dữ liệu", "Nhấn “Nhập dữ liệu” và chọn CSV, XLSX hoặc XLS. Hệ thống kiểm tra cột, đọc số tiền/ngày tháng và tự đồng bộ lên Supabase."],
  ["Chọn phạm vi phân tích", "Dùng 3T, 6T, 12T, Lũy kế hoặc Tất cả. Có thể tiếp tục lọc nhân viên, khách hàng, tiểu bang, địa điểm và trạng thái đơn."],
  ["Đọc kết quả", "Tổng quan điều hành cho biết doanh thu, giá trị đặt hàng, tồn đơn, tỷ lệ hoàn thành và giao đúng hạn trong cùng phạm vi lọc."],
  ["Khai báo sản phẩm", "Vào Master Data để khai báo nhóm mẹ, nhóm chi tiết và gộp Twin/Full/Queen/King thành một tên sản phẩm."],
  ["Dùng Ma trận sản phẩm", "Ma trận được tách theo nhóm mẹ, nhóm theo danh mục đã khai báo và phân dải giá ASP để so sánh danh mục sản phẩm."],
  ["Kiểm tra dữ liệu", "Mở Quản trị dữ liệu để kiểm tra dòng thiếu, ngày tương lai, sai cân đối, từ điển chỉ số và trạng thái đồng bộ Supabase."],
];
const FAQ = [
  ["File nào được hỗ trợ?", "CSV, XLSX và XLS theo cấu trúc cột của file Sale AS 25,26. Nếu không có Revenue, hệ thống dùng Shipped Price."],
  ["Dữ liệu có được lưu không?", "Có. Mỗi lần import tạo một bản ghi dashboard_imports và các dòng sales_order_rows trên Supabase."],
  ["Khai báo danh mục lưu ở đâu?", "Khai báo sản phẩm, nhóm mẹ và nhóm chi tiết được lưu dùng chung trên Supabase."],
  ["Làm sao quay về toàn bộ dữ liệu?", "Nhấn Tất cả hoặc Đặt lại trong phần Phạm vi phân tích."],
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
  { id: "sources", label: "Nguồn dữ liệu đầu vào", icon: Database },
  { id: "quality", label: "Chất lượng dữ liệu", icon: AlertTriangle },
  { id: "dictionary", label: "Từ điển chỉ số", icon: BookOpen },
  { id: "sync", label: "Đồng bộ Supabase", icon: Database },
  { id: "guide", label: "Hướng dẫn sử dụng", icon: BookOpen },
];
