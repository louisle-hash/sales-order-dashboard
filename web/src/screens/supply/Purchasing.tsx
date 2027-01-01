// Ongoing and Quản lý NCC wrapper (legacy g2e + f2e + h2e): PO snapshot source bar, then the page body.
import { useEffect, useState, type ComponentType } from "react";
import { Cloud, FileSpreadsheet, TriangleAlert } from "lucide-react";
import type { PartRow } from "../../lib/partMaster";
import { cachedPo, dayVi, loadPurchasing, type PoDataset } from "../../lib/purchasing";
import Ongoing from "./Ongoing";
import OngoingByMattress from "./OngoingByMattress";
import { isEn } from "../../lib/i18n";
import Suppliers from "./Suppliers";

export function Kpi({ label, value, note, tone = "", icon: Icon }: { label: string; value: string; note: string; tone?: string; icon: ComponentType }) {
  return <article className={`po-kpi ${tone}`}><Icon /><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></article>;
}

export default function Purchasing({ page, parts, canEdit = false }: { page: "ongoing" | "supplierPricing"; parts: PartRow[]; canEdit?: boolean }) {
  const [data, setData] = useState<PoDataset | null>(cachedPo()), [loading, setLoading] = useState(!cachedPo()), [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    loadPurchasing().then((d) => { if (alive && d) setData(d); }).catch((e) => alive && setErr(e instanceof Error ? e.message : String(e))).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, []);
  const ongoing = page === "ongoing";
  const [view, setView] = useState<"po" | "mattress">(() => (sessionStorage.getItem("ongoing-view") === "mattress" ? "mattress" : "po"));
  const pick = (v: "po" | "mattress") => { setView(v); sessionStorage.setItem("ongoing-view", v); };
  return (
    <div className="purchase-order-workspace">
      <section className="supply-hero po-hero">
        <div>
          <span>{ongoing ? "NGUỒN CUNG ĐANG THỰC HIỆN" : "VẬN HÀNH & HOẠCH ĐỊNH"}</span>
          <h2>{ongoing ? "Ongoing — PO đang về" : "Quản lý Nhà cung cấp (NCC)"}</h2>
          <p>{ongoing ? "Theo dõi đúng Status ID 10, 20, 40; ngày nhận dự kiến lấy từ Date Scheduled của PO." : "Phân tích lịch sử mua hàng, mức tập trung NCC và so sánh giá theo CF-Part Group."}</p>
        </div>
      </section>
      <section className="po-data-bar">
        <div className="po-data-source">
          <Cloud />
          <div>
            <small>NGUỒN DỮ LIỆU CLOUD</small>
            <strong>{data ? `${data.fileName} · ${data.poCount.toLocaleString()} PO` : "Chưa có PurchaseOrder.csv trên Supabase"}</strong>
            <span>{data ? (isEn() ? `${data.rowCount.toLocaleString()} material lines · updated ${dayVi(data.updatedAt.slice(0, 10))}` : `${data.rowCount.toLocaleString()} dòng vật tư · cập nhật ${dayVi(data.updatedAt.slice(0, 10))}`) : "Tải file tại màn hình Quản trị dữ liệu."}</span>
          </div>
        </div>
        <b className="po-import-note">Nguồn được quản lý tập trung</b>
      </section>
      {err ? <div className="po-error"><TriangleAlert />{err}</div> : null}
      {loading && !data ? <div className="po-loading">Đang tải dữ liệu Purchase Order từ Supabase…</div> : null}
      {!data && !loading ? <section className="po-empty"><FileSpreadsheet /><strong>Chưa có dữ liệu Purchase Order</strong><span>Nhập PurchaseOrder.csv tại nút phía trên để tạo báo cáo.</span></section> : null}
      {ongoing ? (
        <nav className="forecast-subtabs" role="tablist">
          <button type="button" className={view === "po" ? "active" : ""} onClick={() => pick("po")}>{isEn() ? "By PO" : "Theo PO"}</button>
          <button type="button" className={view === "mattress" ? "active" : ""} onClick={() => pick("mattress")}>{isEn() ? "By mattress: materials short / excess" : "Theo nệm: NVL thiếu / dư"}</button>
        </nav>
      ) : null}
      {ongoing && view === "mattress" ? <OngoingByMattress /> : null}
      {data && ongoing && view === "po" ? <Ongoing rows={data.rows} parts={parts} canEdit={canEdit} /> : null}
      {data && !ongoing ? <Suppliers rows={data.rows} parts={parts} /> : null}
    </div>
  );
}
