// Ongoing and Quản lý NCC wrapper (legacy g2e + f2e + h2e): PO snapshot source bar, then the page body.
import { useEffect, useState, type ComponentType } from "react";
import { LoadError } from "../../components/ui";
import { Cloud, FileSpreadsheet } from "lucide-react";
import type { PartRow } from "../../lib/partMaster";
import { cachedPo, dayVi, loadPurchasing, type PoDataset } from "../../lib/purchasing";
import Ongoing from "./Ongoing";
import { isHavas } from "../../lib/purchasing";
import OngoingByMattress from "./OngoingByMattress";
import { isEn } from "../../lib/i18n";
import Suppliers from "./Suppliers";

export function Kpi({ label, value, note, tone = "", icon: Icon }: { label: string; value: string; note: string; tone?: string; icon: ComponentType }) {
  return <article className={`po-kpi ${tone}`}><Icon /><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></article>;
}

export default function Purchasing({ page, parts, canEdit = false }: { page: "ongoing" | "supplierPricing"; parts: PartRow[]; canEdit?: boolean }) {
  const [data, setData] = useState<PoDataset | null>(cachedPo()), [loading, setLoading] = useState(!cachedPo()), [err, setErr] = useState("");
  const [tryN, setTryN] = useState(0);
  useEffect(() => {
    let alive = true; setErr("");
    loadPurchasing().then((d) => { if (alive && d) setData(d); }).catch((e) => alive && setErr(e instanceof Error ? e.message : String(e))).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [tryN]);
  const ongoing = page === "ongoing";
  type View = "po" | "mattress" | "havas";
  const [view, setView] = useState<View>(() => { const v = sessionStorage.getItem("ongoing-view"); return v === "mattress" || v === "havas" ? v : "po"; });
  const pick = (v: View) => { setView(v); sessionStorage.setItem("ongoing-view", v); };
  return (
    <div className="purchase-order-workspace">
      {ongoing ? (
        // Louis 2027-01-01 "thu gọn": title, data source and tabs on one compact line
        <section className="ong-topbar">
          <h2>{isEn() ? "Ongoing — open POs" : "Ongoing — PO đang về"}</h2>
          <span className="ong-src" title={isEn() ? "Status ID 10, 20, 40; ETA = official ETA or the PO's Date Scheduled" : "Status ID 10, 20, 40; ETA = ETA chính thức hoặc Date Scheduled của PO"}><Cloud />{data ? `${data.fileName} · ${data.poCount.toLocaleString("en-US")} PO · ${data.rowCount.toLocaleString("en-US")} ${isEn() ? "lines" : "dòng"} · ${isEn() ? "updated" : "cập nhật"} ${dayVi(data.updatedAt.slice(0, 10))}` : (isEn() ? "No PO file yet (Data management)" : "Chưa có file PO (Quản trị dữ liệu)")}</span>
          <nav className="forecast-subtabs ong-tabs" role="tablist">
            <button type="button" className={view === "po" ? "active" : ""} onClick={() => pick("po")}>{isEn() ? "By PO" : "Theo PO"}</button>
            <button type="button" className={view === "mattress" ? "active" : ""} onClick={() => pick("mattress")}>{isEn() ? "By mattress: materials short / excess" : "Theo nệm: NVL thiếu / dư"}</button>
            <button type="button" className={view === "havas" ? "active" : ""} onClick={() => pick("havas")}>{isEn() ? "Havas PO analysis" : "Phân tích PO Havas"}</button>
          </nav>
        </section>
      ) : (
        <>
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
              <strong>{data ? `${data.fileName} · ${data.poCount.toLocaleString("en-US")} PO` : "Chưa có PurchaseOrder.csv trên Supabase"}</strong>
              <span>{data ? (isEn() ? `${data.rowCount.toLocaleString("en-US")} material lines · updated ${dayVi(data.updatedAt.slice(0, 10))}` : `${data.rowCount.toLocaleString("en-US")} dòng vật tư · cập nhật ${dayVi(data.updatedAt.slice(0, 10))}`) : "Tải file tại màn hình Quản trị dữ liệu."}</span>
            </div>
          </div>
          <b className="po-import-note">Nguồn được quản lý tập trung</b>
        </section>
        </>
      )}
      {err ? <LoadError what="Không tải được dữ liệu PO" error={err} onRetry={() => setTryN((n) => n + 1)} /> : null}
      {loading && !data ? <div className="po-loading">Đang tải dữ liệu Purchase Order từ Supabase…</div> : null}
      {!data && !loading ? <section className="po-empty"><FileSpreadsheet /><strong>Chưa có dữ liệu Purchase Order</strong><span>Nhập PurchaseOrder.csv tại nút phía trên để tạo báo cáo.</span></section> : null}
      {ongoing && view === "mattress" ? <OngoingByMattress /> : null}
      {data && ongoing && view === "po" ? <Ongoing rows={data.rows} parts={parts} canEdit={canEdit} /> : null}
      {data && ongoing && view === "havas" ? <div className="hv-po"><Ongoing key="havas" rows={data.rows.filter((r) => isHavas(r.vendorName))} parts={parts} canEdit={canEdit} mode="havas" /></div> : null}
      {data && !ongoing ? <Suppliers rows={data.rows} parts={parts} /> : null}
    </div>
  );
}
