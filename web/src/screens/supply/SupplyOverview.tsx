// Tổng quan cung ứng: 1:1 port of the old app's placeholder page (legacy w2e.supplyOverview rendered by A2e + j2e + hC).
import type { ComponentType } from "react";
import { ArrowRight, ChartColumn, CircleCheck, Clock3, FileSpreadsheet, RefreshCw, TriangleAlert } from "lucide-react";

interface Panel { title: string; description: string; icon: ComponentType<{ "aria-hidden"?: boolean | "true" }>; kind: "chart" | "exceptions" | "workflow"; columns?: string[]; steps?: string[] }
const PAGE = {
  eyebrow: "TRUNG TÂM HOẠCH ĐỊNH", title: "Tổng quan cung ứng",
  description: "Kết nối nhu cầu, tồn kho, đơn hàng đang thực hiện và đề xuất MRP thành một góc nhìn điều hành.",
  decision: "Quyết định cần ưu tiên: mua, đẩy nhanh, hoãn, điều chuyển hoặc xử lý tồn dư.", grain: "Tháng · SKU · Kho",
  kpis: [
    { label: "Nhu cầu kế hoạch", note: "Forecast trong kỳ hoạch định", tone: "blue" },
    { label: "Giá trị tồn kho", note: "Tồn hiện tại theo kho", tone: "" },
    { label: "Nguồn cung đang về", note: "PO và đơn đang thực hiện", tone: "amber" },
    { label: "Rủi ro dịch vụ", note: "SKU có nguy cơ thiếu hàng", tone: "danger" },
  ],
  panels: [
    { title: "Cân đối nhu cầu và nguồn cung", description: "Forecast, tồn đầu kỳ, nguồn cung xác nhận và tồn cuối kỳ dự kiến.", icon: ChartColumn, kind: "chart" },
    { title: "Ngoại lệ cần hành động", description: "Thiếu hàng, dư hàng, giao trễ và chênh lệch kế hoạch.", icon: TriangleAlert, kind: "exceptions", columns: ["Ưu tiên", "SKU / Vật tư", "Rủi ro", "Hành động"] },
    { title: "Nhịp S&OP hàng tháng", description: "Một luồng phê duyệt thống nhất từ nhu cầu đến kế hoạch mua.", icon: RefreshCw, kind: "workflow", steps: ["Chốt nhu cầu", "Kiểm tra cung ứng", "Cân đối kịch bản", "Phê duyệt kế hoạch"] },
  ] as Panel[],
  requirements: ["Forecast theo tháng và SKU", "Tồn kho theo kho", "PO/đơn hàng đang thực hiện", "Lead time và mức dịch vụ"],
};

function Empty({ panel }: { panel: Panel }) {
  const Icon = panel.icon;
  return <div className="supply-empty-visual"><Icon aria-hidden="true" /><strong>{panel.title}</strong><span>Sẽ hiển thị sau khi hoàn tất cấu trúc và ánh xạ dữ liệu.</span></div>;
}

export default function SupplyOverview() {
  return (
    <div className="supply-planning-page">
      <section className="supply-hero">
        <div><span>{PAGE.eyebrow}</span><h2>{PAGE.title}</h2><p>{PAGE.description}</p></div>
        <div className="supply-readiness"><Clock3 aria-hidden="true" /><div><small>TRẠNG THÁI THIẾT KẾ</small><strong>Đang chờ format dữ liệu</strong></div></div>
      </section>
      <section className="supply-decision-note"><CircleCheck aria-hidden="true" /><div><strong>Mục tiêu ra quyết định</strong><span>{PAGE.decision}</span></div><em>{PAGE.grain}</em></section>
      <div className="supply-kpi-grid">{PAGE.kpis.map((p) => <article key={p.label} className={p.tone}><span>{p.label}</span><strong>—</strong><small>{p.note}</small></article>)}</div>
      <div className="supply-panel-grid">
        {PAGE.panels.map((e) => {
          const Icon = e.icon;
          return (
            <section key={e.title} className={`supply-panel supply-panel-${e.kind}`}>
              <header><div className="supply-panel-icon"><Icon aria-hidden="true" /></div><div><h3>{e.title}</h3><p>{e.description}</p></div></header>
              {e.kind === "chart" ? <Empty panel={e} /> : e.kind === "workflow" ? (
                <div className="supply-workflow">{(e.steps || []).map((r, a) => <div key={r}><span>{String(a + 1).padStart(2, "0")}</span><strong>{r}</strong>{a < (e.steps?.length || 0) - 1 ? <ArrowRight aria-hidden="true" /> : null}</div>)}</div>
              ) : (
                <div className="supply-placeholder-table"><div className="supply-placeholder-head">{(e.columns || []).map((r) => <span key={r}>{r}</span>)}</div><Empty panel={e} /></div>
              )}
            </section>
          );
        })}
      </div>
      <section className="supply-requirements">
        <header><FileSpreadsheet aria-hidden="true" /><div><h3>Dữ liệu cần cung cấp</h3><p>Danh sách này sẽ được chốt lại sau khi bạn gửi file mẫu.</p></div></header>
        <div>{PAGE.requirements.map((p, m) => <span key={p}><b>{String(m + 1).padStart(2, "0")}</b>{p}</span>)}</div>
      </section>
    </div>
  );
}
