// Louis 2026-12-27: the Forecast screen is ONE table, "Bảng forecast theo Part Number". Forecast follows the rule only
// (same calculation as the forecast-run Edge Function that MRP uses): latest complete month ÷ its factor × Part mix × target month factor.
// Actual months are shown as they are; the running month shows actual to date. "Duyệt cho MRP" saves this forecast as a version and approves it.
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, FileDown, Search } from "lucide-react";
import { forecastWorkbook } from "../../lib/forecastExcel";
import type { SalesRow } from "../../lib/sales";
import { savePart, type PartRow } from "../../lib/partMaster";
import { buildForecast, type ForecastLine } from "../../lib/forecastPlan";
import { isEn, monShort } from "../../lib/i18n";
import { qtyFmt, sum, type ForecastSettingsData } from "../../lib/supplyCommon";
import { approvedForecast, publishForecast } from "../plan/planModule";

const mLabel = (m: string) => (isEn() ? `${monShort(Number(m.slice(5, 7)))} ${m.slice(2, 4)}` : `T${Number(m.slice(5, 7))}/${m.slice(2, 4)}`);
const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

export default function ForecastTable({ salesRows, parts, settings, canApprove, partsImport, onPartSaved }: { salesRows: SalesRow[]; parts: PartRow[]; settings: ForecastSettingsData; canApprove: boolean; partsImport: string; onPartSaved: (p: PartRow) => void }) {
  const plan = useMemo(() => buildForecast(salesRows, parts, settings), [salesRows, parts, settings]);
  const [q, setQ] = useState(""), [col, setCol] = useState("all");
  const [approved, setApproved] = useState<Awaited<ReturnType<typeof approvedForecast>>>(null);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(""), [err, setErr] = useState("");
  useEffect(() => { approvedForecast().then(setApproved).catch(() => setApproved(null)); }, []);

  const cols = useMemo(() => [...new Set(plan.lines.map((l) => l.productName))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })), [plan.lines]);
  const lines = useMemo(() => {
    const t = q.trim().toLowerCase();
    return plan.lines.filter((l) => (col === "all" || l.productName === col) && (!t || [l.partNumber, l.description, l.modelName, l.productName].some((v) => (v || "").toLowerCase().includes(t))));
  }, [plan.lines, col, q]);
  const years = [...new Set(plan.targetMonths.map((m) => m.slice(0, 4)))];
  // Declared category, editable here (Louis 2026-12-27): saved to the same Part Master row as Quản trị Master Data.
  const categories = useMemo(() => [...new Set(parts.map((p) => p.declaredCategory).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })), [parts]);
  const partOf = (l: ForecastLine) => parts.find((p) => p.partNumber === l.partNumber && (p.uom || "—") === l.uom) || parts.find((p) => p.partNumber === l.partNumber);
  const [saving, setSaving] = useState("");
  const setCategory = async (l: ForecastLine, v: string) => {
    const p = partOf(l); if (!p || !partsImport) return;
    setSaving(l.key); setErr(""); setMsg("");
    try { const n = await savePart(partsImport, { ...p, declaredCategory: v }); onPartSaved(n); setMsg(isEn() ? `Saved category of ${n.partNumber}: ${n.declaredCategory || "not declared"}.` : `Đã lưu danh mục của ${n.partNumber}: ${n.declaredCategory || "chưa khai báo"}.`); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setSaving("");
  };
  const qtyOf = (l: ForecastLine, m: string) => l.cells.find((c) => c.month === m)?.qty || 0;
  const yearQty = (l: ForecastLine, y: string) => sum(l.cells.filter((c) => c.month.startsWith(y)).map((c) => c.qty));
  const kind = (m: string) => (m === plan.runningMonth ? "running" : m <= plan.cutoffMonth ? "actual" : "forecast");
  const fcLines = lines.filter((l) => l.cells.some((c) => c.kind === "forecast" && c.qty > 0)).length;

  const [exporting, setExporting] = useState(false);
  const exportExcel = async () => {
    setExporting(true); setErr("");
    try {
      const buf = await forecastWorkbook({
        rows: lines.map((l) => ({ partNumber: l.partNumber, description: l.description, category: partOf(l)?.declaredCategory || "", collection: l.productName, qty: Object.fromEntries(l.cells.map((c) => [c.month, c.qty])) })),
        months: plan.targetMonths, runningMonth: plan.runningMonth, actualThrough: plan.cutoffMonth, dataThrough: plan.dataThrough, baseMonth: plan.baseMonth,
        filter: [col !== "all" ? col : "", q.trim()].filter(Boolean).join(" · "), en: isEn(), monthLabel: mLabel,
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      a.download = `Forecast_Part_Number_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setExporting(false);
  };
  const publish = async () => {
    setBusy(true); setErr(""); setMsg("");
    try {
      const r = await publishForecast();
      setMsg(isEn() ? `Saved and approved ${r.version_name || ""}. The next MRP run uses it.` : `Đã lưu và duyệt ${r.version_name || ""}. Lần chạy MRP sau sẽ dùng bản này.`);
      setApproved(await approvedForecast());
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };

  return (
    <section className="fct">
      <header className="fct-head">
        <div>
          <span>FORECAST</span>
          <h2>{isEn() ? "Forecast table by Part Number" : "Bảng forecast theo Part Number"}</h2>
          <p>{isEn()
            ? `Forecast = (latest complete month ${plan.baseMonth} ÷ its seasonality factor) × Part mix × factor of the forecast month. Actual to ${plan.dataThrough ? dmy(plan.dataThrough) : plan.cutoffMonth}.`
            : `Forecast = (tháng đủ gần nhất ${plan.baseMonth} ÷ hệ số mùa vụ của tháng đó) × tỷ trọng Part × hệ số tháng dự báo. Actual đến ${plan.dataThrough ? dmy(plan.dataThrough) : plan.cutoffMonth}.`}</p>
        </div>
        <div className="fct-mrp">
          <small>{isEn() ? "MRP uses" : "MRP đang dùng"}</small>
          <b>{approved ? approved.version_name : isEn() ? "No approved forecast" : "Chưa có forecast được duyệt"}</b>
          {approved?.approved_at ? <small>{isEn() ? `approved ${dmy(approved.approved_at)}` : `duyệt ${dmy(approved.approved_at)}`}</small> : null}
          {canApprove ? <button type="button" className="primary" disabled={busy} onClick={() => void publish()}><CheckCircle2 />{busy ? (isEn() ? "Saving…" : "Đang lưu…") : isEn() ? "Approve for MRP" : "Duyệt cho MRP"}</button> : null}
        </div>
      </header>
      {(msg || err) && <div className={`fct-msg${err ? " error" : ""}`}>{err || msg}</div>}
      <div className="fct-tools">
        <label className="fct-search"><Search /><input type="search" value={q} placeholder={isEn() ? "Find Part Number, description, model…" : "Tìm Part Number, mô tả, model…"} onChange={(e) => setQ(e.target.value)} /></label>
        <select value={col} onChange={(e) => setCol(e.target.value)} aria-label="Collection">
          <option value="all">{isEn() ? "All collections" : "Tất cả Collection"}</option>
          {cols.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <small>{isEn() ? `${lines.length} parts · ${fcLines} with forecast` : `${lines.length} Part · ${fcLines} có forecast`}</small>
        <button type="button" className="fct-export" disabled={exporting || !lines.length} onClick={() => void exportExcel()}><FileDown />{exporting ? (isEn() ? "Exporting…" : "Đang xuất…") : isEn() ? "Export Excel" : "Xuất Excel"}</button>
        <span className="fct-legend"><i className="actual" />Actual<i className="running" />{isEn() ? "Month to date" : "Tháng đang chạy"}<i className="forecast" />Forecast</span>
      </div>
      <div className="fct-scroll">
        <table>
          <thead>
            <tr>
              <th className="sticky">Part Number</th>
              <th className="cat">{isEn() ? "Declared category" : "Danh mục khai báo"}</th>
              {years.map((y) => [
                ...plan.targetMonths.filter((m) => m.startsWith(y)).map((m) => <th key={m} className={kind(m)} title={m === plan.runningMonth ? (isEn() ? "Month still running: actual to date" : "Tháng chưa hết: Actual tới nay") : undefined}>{mLabel(m)}{m === plan.runningMonth ? "*" : ""}</th>),
                <th key={`t${y}`} className="total">{isEn() ? `Total ${y}` : `Tổng ${y}`}</th>,
              ])}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key}>
                <th className="sticky"><b>{l.partNumber}</b><small>{l.description}</small></th>
                <td className="cat">{(() => {
                  const p = partOf(l), cur = p?.declaredCategory || "";
                  if (!partsImport || !p) return <span>{cur || "—"}</span>;
                  return <select value={cur} disabled={saving === l.key} aria-label={`${isEn() ? "Declared category" : "Danh mục khai báo"} ${l.partNumber}`} onChange={(e) => void setCategory(l, e.target.value)}>
                    <option value="">{isEn() ? "Not declared" : "Chưa khai báo"}</option>
                    {(cur && !categories.includes(cur) ? [cur, ...categories] : categories).map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>;
                })()}</td>
                {years.map((y) => [
                  ...plan.targetMonths.filter((m) => m.startsWith(y)).map((m) => { const v = qtyOf(l, m); return <td key={m} className={kind(m)}>{v ? qtyFmt.format(v) : ""}</td>; }),
                  <td key={`t${y}`} className="total">{qtyFmt.format(yearQty(l, y))}</td>,
                ])}
              </tr>
            ))}
            {!lines.length && <tr><td className="empty" colSpan={plan.targetMonths.length + years.length + 2}>{isEn() ? "No Part Number matches." : "Không có Part Number nào khớp."}</td></tr>}
          </tbody>
          {lines.length > 0 && <tfoot><tr>
            <th className="sticky">{isEn() ? "Total" : "Tổng"}</th><td className="cat" />
            {years.map((y) => [
              ...plan.targetMonths.filter((m) => m.startsWith(y)).map((m) => <td key={m} className={kind(m)}>{qtyFmt.format(sum(lines.map((l) => qtyOf(l, m))))}</td>),
              <td key={`t${y}`} className="total">{qtyFmt.format(sum(lines.map((l) => yearQty(l, y))))}</td>,
            ])}
          </tr></tfoot>}
        </table>
      </div>
    </section>
  );
}
