// Louis 2027-01-02: one forecast everywhere. A compact line on every planning screen names the approved forecast version
// and the MRP run shown; an amber banner with one button appears when the forecast or the MRP run is out of date.
import { useEffect, useState } from "react";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { isEn } from "../lib/i18n";
import { loadPlanStatus, type PlanStatus } from "../lib/planStatus";
import { canRunMrp, publishForecast, runConfirmText, runMrpNow } from "../screens/plan/planModule.js";

const V = (vi: string, en: string) => (isEn() ? en : vi);
const WHY: Record<string, [string, string]> = {
  sales_import: ["file bán hàng mới", "new sales file"], part_master_import: ["file Part Master mới", "new Part Master file"],
  no_run: ["chưa chạy MRP", "no MRP run"], forecast_version: ["forecast đã duyệt khác bản MRP đã dùng", "approved forecast differs from the run's"],
  forecast_settings: ["đổi Cài đặt Forecast", "Forecast settings changed"], part_master_edit: ["sửa Master Data", "Master Data edited"],
  bom: ["BOM", "BOM"], route: ["phương thức sản xuất", "production route"], supplier_policy: ["chính sách NCC – mã hàng (MOQ, NCC, lead time)", "supplier item policy (MOQ, supplier, lead time)"],
  bundle_policy: ["MOQ / số bộ mỗi kiện Havas", "Havas MOQ / sets per bale"], suppliers: ["thông tin NCC (lead time)", "suppliers (lead time)"], settings: ["cài đặt MRP", "MRP settings"],
  inventory_import: ["file tồn kho mới", "new stock file"], purchase_order_import: ["file PO mới", "new PO file"], po_eta_edit: ["sửa ETA / tình trạng PO ở Ongoing", "PO ETA / status edited on Ongoing"],
};
const two = (n: number) => String(n).padStart(2, "0");
const day = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}`; };
const dayTime = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : `${day(iso)} ${two(d.getHours())}:${two(d.getMinutes())}`; };

export default function PlanStatusBar() {
  const [s, setS] = useState<PlanStatus | null>(null), [can, setCan] = useState(false), [loadErr, setLoadErr] = useState(false);
  const [step, setStep] = useState<"" | "forecast" | "mrp">(""), [err, setErr] = useState(""), [n, setN] = useState(0);
  // U284: runMrpNow's warning (U222) survives the reload
  const [warn, setWarn] = useState(() => sessionStorage.getItem("plan-run-warn") || "");
  useEffect(() => {
    let on = true;
    loadPlanStatus().then((x) => { if (on) { setS(x); setLoadErr(false); } }).catch(() => on && setLoadErr(true));
    canRunMrp().then((x) => on && setCan(!!x)).catch(() => undefined);
    const again = () => setN((k) => k + 1);
    // U289: recheck after imports, when the tab gets focus again (other users / tabs), at most every 30 s
    let last = Date.now();
    const focus = () => { if (Date.now() - last > 30000) { last = Date.now(); again(); } };
    addEventListener("plan-run-finished", again); addEventListener("plan-forecast-approved", again); addEventListener("planning-data-changed", again); addEventListener("focus", focus);
    return () => { on = false; removeEventListener("plan-run-finished", again); removeEventListener("plan-forecast-approved", again); removeEventListener("planning-data-changed", again); removeEventListener("focus", focus); };
  }, [n]);
  const warnEl = warn ? <div className="plan-run-warn" role="alert"><TriangleAlert /><span>{warn}</span><button type="button" aria-label={V("Đóng", "Close")} onClick={() => { sessionStorage.removeItem("plan-run-warn"); setWarn(""); }}>×</button></div> : null;
  if (!s) return loadErr ? <div className="plan-status">{warnEl}<p className="plan-stamp plan-stamp-err">{V("Không đọc được trạng thái forecast / MRP.", "Could not read the forecast / MRP status.")} <button type="button" className="link" onClick={() => setN((k) => k + 1)}>{V("Thử lại", "Retry")}</button></p></div> : warnEl;
  const update = async () => {
    const msg = s.forecastOutdated
      ? V("Lưu forecast mới nhất thành bản duyệt cho MRP, rồi chạy lại MRP? Mất khoảng 1–2 phút.", "Save the latest forecast as the approved version, then re-run MRP? Takes about 1–2 minutes.")
      : V("Chạy lại MRP với forecast đã duyệt? Mất khoảng 1 phút.", "Re-run MRP with the approved forecast? Takes about 1 minute.");
    const lost = await runConfirmText(); /* U288: name the hand-edited PO quantities the run replaces */
    if (!window.confirm(lost ? `${msg}\n\n${lost}` : msg)) return;
    setErr("");
    try {
      let fv = s.forecast?.id || "";
      if (s.forecastOutdated) { setStep("forecast"); const r = await publishForecast(); fv = r.forecastVersionId || fv; dispatchEvent(new CustomEvent("plan-forecast-approved")); }
      setStep("mrp");
      let w = "";
      try { w = await runMrpNow(undefined, fv); } catch (e) { throw new Error(s.forecastOutdated ? V(`Đã duyệt forecast mới, nhưng chạy MRP lỗi: ${e instanceof Error ? e.message : String(e)}`, `The new forecast was approved, but MRP failed: ${e instanceof Error ? e.message : String(e)}`) : (e instanceof Error ? e.message : String(e))); }
      if (w) sessionStorage.setItem("plan-run-warn", w); else sessionStorage.removeItem("plan-run-warn");
      location.reload();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setStep(""); setN((k) => k + 1); }
  };
  const out = s.forecastOutdated || s.mrpOutdated;
  return (
    <div className="plan-status">
      {warnEl}
      <p className="plan-stamp">
        <span>{V("Forecast", "Forecast")}: <b title={s.forecast?.name}>{s.forecast ? s.forecast.name : V("chưa có bản duyệt", "none approved")}</b>{s.forecast ? V(`, duyệt ${day(s.forecast.approvedAt)}`, `, approved ${day(s.forecast.approvedAt)}`) : ""}</span>
        <span>· MRP {s.run ? V(`chạy ${dayTime(s.run.startedAt)}`, `run ${dayTime(s.run.startedAt)}`) : V("chưa chạy", "not run yet")}</span>
        {s.run?.stockDate ? <span>· {V(`tồn kho ngày ${day(s.run.stockDate)}`, `stock of ${day(s.run.stockDate)}`)}</span> : null}
        {s.run?.poDate ? <span>· {V(`file PO nạp ${day(s.run.poDate)}`, `PO file of ${day(s.run.poDate)}`)}</span> : null}
        {s.running ? <span className="plan-stamp-run"><RefreshCw className="spin" />{V("MRP đang chạy…", "MRP is running…")}</span> : null}
      </p>
      {out ? (
        <div className="plan-outdated" role="status">
          <TriangleAlert />
          <span>{s.forecastOutdated
            ? (s.forecastReasons.length && !s.forecastReasons.includes("sales_import")
              ? V("Dữ liệu dùng để tính forecast đã đổi sau bản đã duyệt, nên MPS, MRP và Purchase Order đang dùng forecast cũ.", "The data behind the forecast changed after the approved version, so MPS, MRP and Purchase Order use an old forecast.")
              : V("Có số bán mới sau bản forecast đã duyệt, nên MPS, MRP và Purchase Order đang dùng forecast cũ.", "New sales arrived after the approved forecast, so MPS, MRP and Purchase Order use an old forecast."))
            : V("Dữ liệu đã đổi sau lần chạy MRP gần nhất, nên MPS, MRP và Purchase Order chưa theo số mới.", "Data changed after the latest MRP run, so MPS, MRP and Purchase Order are not up to date.")}
            {[...s.forecastReasons, ...s.mrpReasons].length ? <em>{V(" Lý do: ", " Why: ")}{[...new Set([...s.forecastReasons, ...s.mrpReasons])].map((k) => V(WHY[k]?.[0] || k, WHY[k]?.[1] || k)).join(", ")}.</em> : null}
            {err ? <b className="plan-outdated-err"> {err}</b> : null}</span>
          {can ? <button type="button" className="primary" disabled={!!step || s.running} onClick={() => void update()}>
            <RefreshCw className={step ? "spin" : ""} />
            {step === "forecast" ? V("Đang duyệt forecast…", "Approving forecast…") : step === "mrp" ? V("Đang chạy MRP…", "Running MRP…") : s.forecastOutdated ? V("Cập nhật forecast + chạy MRP", "Update forecast + run MRP") : V("Chạy lại MRP", "Re-run MRP")}
          </button> : <small>{V("Cần tài khoản quản trị cung ứng để cập nhật.", "A supply admin account is needed to update.")}</small>}
        </div>
      ) : null}
    </div>
  );
}
