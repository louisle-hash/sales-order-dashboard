// MRP — Bảng tính mua nguyên vật liệu: 1:1 port of legacy i2e + a2e (live MRP from Forecast + BOM L1 + Inventory + PO).
import { useEffect, useMemo, useRef, useState } from "react";
import { Info, ChevronDown, ChevronRight, Clock3, Database, PackageCheck, PackagePlus, RefreshCw, Save, Search, ShieldCheck, TriangleAlert, Truck } from "lucide-react";
import type { SalesRow } from "../../lib/sales";
import type { PartRow } from "../../lib/partMaster";
import type { ForecastSettingsData } from "../../lib/supplyCommon";
import { buildForecast } from "../../lib/forecastPlan";
import { buildDefinitions, loadBomMeta, loadBomRows, loadSelections, materialDemand, type BomDef, type BomSelection } from "../../lib/bom";
import { loadPurchasing, type PoRow } from "../../lib/purchasing";
import { buildMrpLines, loadPolicies, monthlyBuckets, runMrp, savePolicy, type MrpInput, type MrpLine, type MrpPolicy, type MrpResult } from "../../lib/mrp";
import { loadInventory, type InvSnap } from "./Inventory";
import { isEn } from "../../lib/i18n";

const nfs: Record<string, Intl.NumberFormat> = {};
const Yt = (e: number) => (nfs["en-US"] ||= new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 5 })).format(e);
const monthVi = (e: string) => (isEn() ? e : `T${Number(e.slice(5, 7))}/${e.slice(2, 4)}`);
type Status = "setup" | "uom" | "emergency" | "buy" | "covered";
const STATUS_VI: Record<Status, string> = { setup: "Thiếu chính sách", uom: "Cần quy đổi UOM", emergency: "Thiếu khẩn", buy: "Cần mua", covered: "Đủ hàng" };
const statusOf = (l: MrpLine, r: MrpResult): Status => (l.policyComplete ? (l.demandUomMismatch || l.inventoryUomMismatch || l.purchaseOrderUomMismatch ? "uom" : r.emergencyShortage > 0 ? "emergency" : r.plannedOrderQuantity > 0 ? "buy" : "covered") : "setup");

function Detail({ result: e, input: t }: { result: MrpResult; input: MrpInput }) {
  const a = monthlyBuckets(e, t);
  return (
    <div className="live-mrp-detail">
      <div className="live-mrp-trace">
        <strong>Cách ra con số</strong>
        <span>Khoảng bảo vệ<b>30 + {e.protectionPeriodDays - 30} = {e.protectionPeriodDays} ngày</b></span>
        <span>Nhu cầu gộp<b>{Yt(e.grossRequirement)}</b></span>
        <span>Nhu cầu bình quân tháng<b>{Yt(e.averageMonthlyDemand)}</b></span>
        <span>Bất định do forecast<b>{Yt(e.forecastUncertainty)}</b></span>
        <span>Bất định do lead time<b>{Yt(e.leadTimeUncertainty)}</b></span>
        <span>Tồn kho an toàn<b>{Yt(e.safetyStock)}</b></span>
        <span>Nhu cầu thuần trước MOQ<b>{Yt(e.rawNetRequirement)}</b></span>
        <span className="total">Lượng đặt cuối cùng<b>{Yt(e.plannedOrderQuantity)}</b></span>
      </div>
      <div className="live-mrp-buckets">
        <strong>Chiếu tồn và nguồn cung theo thời gian</strong>
        <div>
          <table>
            <colgroup><col className="live-mrp-metric-col" />{a.map((i) => <col key={i.periodKey} className="live-mrp-month-col" />)}</colgroup>
            <thead><tr><th>Chỉ tiêu</th>{a.map((i) => <th key={i.periodKey}>{monthVi(i.periodKey)}<small>Ngày 1–30</small></th>)}</tr></thead>
            <tbody>
              <tr><td>Tồn đầu ô</td>{a.map((i) => <td key={i.periodKey}>{Yt(i.opening)}</td>)}</tr>
              <tr><td>Hàng đã đặt về</td>{a.map((i) => <td key={i.periodKey}>{i.scheduledReceipt ? `+${Yt(i.scheduledReceipt)}` : "—"}</td>)}</tr>
              <tr><td>Nhu cầu</td>{a.map((i) => <td key={i.periodKey}>{Yt(i.demand)}</td>)}</tr>
              <tr><td>Lô mua mới</td>{a.map((i) => <td key={i.periodKey} className={i.plannedReceipt ? "positive" : ""}>{i.plannedReceipt ? `+${Yt(i.plannedReceipt)}` : "—"}</td>)}</tr>
              <tr><td>{isEn() ? "Emergency gap" : "Thiếu khẩn"}</td>{a.map((i) => <td key={i.periodKey} className={i.emergencyShortage ? "negative" : ""}>{i.emergencyShortage ? Yt(i.emergencyShortage) : "—"}</td>)}</tr>
              <tr className="ending"><td>Tồn cuối</td>{a.map((i) => <td key={i.periodKey}>{Yt(i.ending)}</td>)}</tr>
            </tbody>
          </table>
        </div>
        {e.emergencyShortage > 0 ? <div className="live-mrp-emergency-note"><TriangleAlert />{Yt(e.emergencyShortage)} đơn vị thiếu trước khi PO mới có thể về; cần nguồn có lead time ngắn hoặc xử lý khẩn.</div> : null}
      </div>
    </div>
  );
}

export default function Mrp({ salesRows, parts, settings, canManage }: { salesRows: SalesRow[]; parts: PartRow[]; settings: ForecastSettingsData; canManage: boolean }) {
  const [defs, setDefs] = useState<BomDef[]>([]), [selections, setSelections] = useState<BomSelection[]>([]), [pos, setPos] = useState<PoRow[]>([]), [inv, setInv] = useState<InvSnap | null>(null);
  const [policies, setPolicies] = useState<MrpPolicy[]>([]);
  const policyRef = useRef(new Map<string, MrpPolicy>()), timers = useRef(new Map<string, number>());
  const [saveState, setSaveState] = useState<Record<string, string>>({}), [saveErr, setSaveErr] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true), [err, setErr] = useState(""), [runMonth, setRunMonth] = useState("2026-08");
  const [z, setZ] = useState(1.65), [fe, setFe] = useState(15), [ltSigma, setLtSigma] = useState(7), [group, setGroup] = useState("all"), [status, setStatus] = useState("all"), [q, setQ] = useState(""), [open, setOpen] = useState("");
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true); setErr("");
      try {
        const [meta, po, invSnap, pol] = await Promise.all([loadBomMeta(), loadPurchasing(), loadInventory().catch(() => null), loadPolicies()]);
        const [bomRows, sel] = await Promise.all([meta ? loadBomRows(meta) : null, loadSelections().catch(() => [])]);
        if (!alive) return;
        if (!bomRows) throw new Error("Chưa có BOM trên Supabase.");
        if (!po) throw new Error("Chưa có dữ liệu PO trên Supabase.");
        setDefs(buildDefinitions(bomRows).definitions); setSelections(sel); setPos(po.rows);
        if (!invSnap) throw new Error("Chưa có dữ liệu tồn kho hợp lệ.");
        setInv(invSnap); setPolicies(pol); policyRef.current = new Map(pol.map((p) => [p.normalizedPartNumber, p]));
        setRunMonth(`${invSnap.year}-${String(invSnap.month).padStart(2, "0")}`);
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : String(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    const t = timers.current;
    return () => { alive = false; t.forEach((x) => window.clearTimeout(x)); };
  }, []);
  const plan = useMemo(() => buildForecast(salesRows, parts, settings), [salesRows, parts, settings]);
  const demand = useMemo(() => materialDemand(plan, defs, selections, parts), [plan, defs, selections, parts]);
  const lines = useMemo(() => buildMrpLines({ demand, inventory: inv, purchaseOrders: pos, parts, policies, runMonth }), [demand, inv, pos, parts, policies, runMonth]);
  const results = useMemo(() => lines.map((line) => ({ line, result: runMrp(line.input, { reviewPeriodDays: 30, startPeriodIndex: 0, missingForecastPolicy: "zero", serviceFactorZ: z, forecastErrorPct: fe, leadTimeSigmaDays: ltSigma }) })), [lines, z, fe, ltSigma]);
  const persist = (p: MrpPolicy) => {
    const k = p.normalizedPartNumber, old = timers.current.get(k);
    if (old) window.clearTimeout(old);
    setSaveState((s) => ({ ...s, [k]: "saving" })); setSaveErr((s) => ({ ...s, [k]: "" }));
    timers.current.set(k, window.setTimeout(() => {
      savePolicy(p).then((saved) => { policyRef.current.set(k, saved); setPolicies([...policyRef.current.values()]); setSaveState((s) => ({ ...s, [k]: "saved" })); })
        .catch((e) => { setSaveState((s) => ({ ...s, [k]: "error" })); setSaveErr((s) => ({ ...s, [k]: e instanceof Error ? e.message : String(e) })); });
    }, 650));
  };
  const edit = (l: MrpLine, field: "leadTimeDays" | "moqQty", raw: string) => {
    if (!canManage) return;
    const v = raw === "" ? null : Number(raw);
    if ((v != null && (!Number.isFinite(v) || v < 0)) || (field === "leadTimeDays" && v != null && !Number.isInteger(v))) return;
    const next = { ...(policyRef.current.get(l.key) || l.policy), [field]: v };
    policyRef.current.set(l.key, next); setPolicies([...policyRef.current.values()]); persist(next);
  };
  const groups = useMemo(() => [...new Set(results.map(({ line }) => line.partGroup))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [results]);
  const term = q.trim().toUpperCase();
  const shown = useMemo(() => results.filter(({ line, result }) => {
    if (group !== "all" && line.partGroup !== group) return false;
    if (status !== "all" && status !== statusOf(line, result)) return false;
    return term ? `${line.partGroup} ${line.partNumber} ${line.description} ${line.preferredSupplier}`.toUpperCase().includes(term) : true;
  }), [results, group, status, term]);
  const kpi = { total: results.length, ready: results.filter(({ line }) => line.policyComplete).length, buy: results.filter(({ line, result }) => line.policyComplete && result.plannedOrderQuantity > 0).length, emergency: results.filter(({ result }) => result.emergencyShortage > 0).length, setup: results.filter(({ line }) => !line.policyComplete).length };
  const runMonths = demand.targetMonths.filter((m) => m >= `${inv?.year || 2026}-${String(inv?.month || 8).padStart(2, "0")}`);
  return (
    <div className="live-mrp-page">
      <section className="live-mrp-hero">
        <div>
          <span>HOẠCH ĐỊNH NHU CẦU NGUYÊN VẬT LIỆU</span>
          <h2>MRP — Bảng tính mua nguyên vật liệu</h2>
          <p>Demand BOM cấp 1 − tồn kho tháng mới nhất − PO status 10/20/40. Lead time và MOQ được nhập trực tiếp và tự lưu trên Supabase.</p>
        </div>
        <div className="live-mrp-source"><Database /><div><small>NGUỒN ĐANG DÙNG</small><strong>Forecast + BOM L1 + Inventory + PO</strong><span>{inv ? `${inv.year}-${String(inv.month).padStart(2, "0")} · ${inv.includedRowCount.toLocaleString("en-US")} rows` : "—"}</span></div></div>
      </section>
      <section className="live-mrp-parameters">
        <label><span>THÁNG CHẠY</span><select value={runMonth} onChange={(e) => setRunMonth(e.target.value)}>{runMonths.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
        <label><span>MỨC DỊCH VỤ</span><select value={z} onChange={(e) => setZ(Number(e.target.value))}><option value={1.28}>90% · z 1.28</option><option value={1.65}>95% · z 1.65</option><option value={2.05}>98% · z 2.05</option></select></label>
        <label><span>SAI SỐ FORECAST %</span><input type="number" min="0" step="1" value={fe} onChange={(e) => setFe(Math.max(0, Number(e.target.value) || 0))} /></label>
        <label><span>ĐỘ LỆCH LEAD TIME</span><input type="number" min="0" step="1" value={ltSigma} onChange={(e) => setLtSigma(Math.max(0, Number(e.target.value) || 0))} /></label>
        <div className="live-mrp-rule"><Clock3 /><div><small>NHỊP ĐẶT HÀNG</small><strong>30 ngày</strong></div></div>
      </section>
      <div className="live-mrp-message plan-note" data-no-i18n style={{ fontSize: 11, fontWeight: 500 }}>
        <Info />
        {isEn()
          ? <span>This table is the old app's MRP (per item, calculated in the browser). The <b>supplier order plan</b> does not use it: it takes the result of <a href="supply/#chay-mrp">Run MRP by supplier</a> (supplier lead times, approved forecast), so the two can show different numbers.</span>
          : <span>Bảng này là MRP của app cũ (tính theo từng vật tư, ngay trên trình duyệt). <b>Kế hoạch đặt hàng NCC</b> không dùng bảng này: nó lấy kết quả của <a href="supply/#chay-mrp">Chạy MRP theo NCC</a> (lead time theo NCC, forecast đã duyệt), nên hai bên có thể ra số khác nhau.</span>}
      </div>
      {err ? <div className="live-mrp-message error"><TriangleAlert />{err}</div> : null}
      {loading ? <div className="live-mrp-message"><RefreshCw className="spin" />Đang nối Forecast, BOM, tồn kho và PO...</div> : null}
      <div className="live-mrp-kpis">
        <article><PackageCheck /><div><span>TỔNG MÃ CÓ DEMAND</span><strong>{kpi.total.toLocaleString("en-US")}</strong></div></article>
        <article><ShieldCheck /><div><span>ĐỦ LEAD TIME & MOQ</span><strong>{kpi.ready.toLocaleString("en-US")}</strong></div></article>
        <article><PackagePlus /><div><span>MÃ CẦN MUA</span><strong>{kpi.buy.toLocaleString("en-US")}</strong></div></article>
        <article className="warning"><TriangleAlert /><div><span>THIẾU CẤU HÌNH</span><strong>{kpi.setup.toLocaleString("en-US")}</strong></div></article>
        <article className="danger"><Truck /><div><span>RỦI RO KHẨN</span><strong>{kpi.emergency.toLocaleString("en-US")}</strong></div></article>
      </div>
      <section className="live-mrp-controls">
        <label><span>CF-PART GROUP</span><select value={group} onChange={(e) => setGroup(e.target.value)}><option value="all">Tất cả nhóm</option>{groups.map((g) => <option key={g} value={g}>{g}</option>)}</select></label>
        <label><span>TRẠNG THÁI</span><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">Tất cả</option><option value="setup">Thiếu Lead time/MOQ</option><option value="uom">Cần quy đổi UOM</option><option value="emergency">Thiếu khẩn</option><option value="buy">Cần mua</option><option value="covered">Đủ hàng</option></select></label>
        <label className="search"><span>TÌM VẬT TƯ / NCC</span><div><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Part Number, mô tả hoặc NCC..." /></div></label>
        <p><Save />{canManage ? "Lead time và MOQ tự lưu sau khi nhập." : "Tài khoản này chỉ có quyền xem."}</p>
      </section>
      <section className="live-mrp-table-card">
        <header><div><span>KẾT QUẢ MRP THẬT</span><h3>Đề xuất mua và lịch nhận theo Part Number</h3></div><small>{shown.length.toLocaleString("en-US")} / {results.length.toLocaleString("en-US")} Part</small></header>
        {!loading && !shown.length ? <div className="live-mrp-empty">Không có vật tư khớp bộ lọc.</div> : null}
        {shown.length ? (
          <div className="live-mrp-table-scroll">
            <table className="live-mrp-main-table">
              <thead><tr><th>MÃ VẬT TƯ</th><th>CHIẾU TỒN THEO THÁNG</th><th>LEAD TIME</th><th>MOQ</th><th>NHU CẦU GỘP</th><th>TỒN AN TOÀN</th><th>{isEn() ? "OPENING" : "TỒN ĐẦU KỲ"}</th><th>ĐÃ ĐẶT CHƯA NHẬN</th><th>NHU CẦU THUẦN</th><th>LƯỢNG ĐẶT</th><th>LỊCH GIAO</th><th>TRẠNG THÁI</th></tr></thead>
              <tbody>
                {shown.flatMap(({ line: Z, result: ve }) => {
                  const ex = open === Z.key, uomBad = Z.demandUomMismatch || Z.inventoryUomMismatch || Z.purchaseOrderUomMismatch, ss = saveState[Z.key] || "idle", st = statusOf(Z, ve);
                  return [
                    <tr key={Z.key} className={ex ? "expanded" : ""}>
                      <td><button type="button" className="live-mrp-part" onClick={() => setOpen(ex ? "" : Z.key)}>{ex ? <ChevronDown /> : <ChevronRight />}<span><strong>{Z.partNumber}</strong><small>{Z.description}</small><em>{Z.partGroup} · {Z.uom}</em></span></button></td>
                      <td><div className="live-mrp-strip">{ve.projections.map((p, i) => { const risk = p.emergencyShortage > 0, ok = p.endingOnHand >= ve.safetyStock; return <div key={`${p.periodKey}-${p.startDay}-${i}`} className={risk ? "risk" : ok ? "healthy" : "watch"}><small>{monthVi(p.periodKey)}<i>{p.startDay}–{p.endDay}</i></small><strong>{Yt(p.endingOnHand)}</strong>{risk ? <b>−{Yt(p.emergencyShortage)}</b> : p.finalPlannedReceipt ? <b>+{Yt(p.finalPlannedReceipt)}</b> : null}</div>; })}</div></td>
                      <td><div className="live-mrp-policy-input"><input aria-label={`Lead time ${Z.partNumber}`} disabled={!canManage} type="number" min="0" step="1" value={Z.policy.leadTimeDays ?? ""} placeholder="—" onChange={(e) => edit(Z, "leadTimeDays", e.target.value)} /><small>ngày</small></div></td>
                      <td><div className="live-mrp-policy-input"><input aria-label={`MOQ ${Z.partNumber}`} disabled={!canManage} type="number" min="0" step="any" value={Z.policy.moqQty ?? ""} placeholder="—" onChange={(e) => edit(Z, "moqQty", e.target.value)} /><small>{Z.uom}</small></div>{ss !== "idle" ? <em className={`save-${ss}`} title={saveErr[Z.key] || ""}>{ss === "saving" ? "Đang lưu" : ss === "saved" ? "Đã lưu" : "Lỗi lưu"}</em> : null}</td>
                      <td>{Yt(ve.grossRequirement)}</td>
                      <td>{Yt(ve.safetyStock)}</td>
                      <td>{Yt(ve.openingOnHand)}</td>
                      <td>{Yt(ve.scheduledReceiptTotal)}{Z.overduePoLines ? <small className="overdue">{Z.overduePoLines} dòng quá hạn</small> : null}</td>
                      <td className="live-mrp-emphasis"><strong>{Yt(ve.rawNetRequirement)}</strong></td>
                      <td className="live-mrp-emphasis"><strong>{Z.policyComplete && !uomBad ? Yt(ve.plannedOrderQuantity) : "—"}</strong></td>
                      <td className="live-mrp-receipts">{ve.plannedReceipts.length ? ve.plannedReceipts.map((r, i) => <span key={`${r.periodKey}-${r.startDay}-${i}`}>{monthVi(r.periodKey)} {isEn() ? "day" : "ngày"} {r.startDay}: <b>{Yt(r.quantity)}</b></span>) : "—"}</td>
                      <td><span className={`live-mrp-status ${st}`}>{STATUS_VI[st]}</span>{ve.hasInferredForecast ? <span className="live-mrp-status inferred">Suy diễn forecast</span> : null}</td>
                    </tr>,
                    ex ? <tr key={`${Z.key}-detail`} className="live-mrp-expanded"><td colSpan={12}><Detail result={ve} input={Z.input} /></td></tr> : null,
                  ];
                })}
              </tbody>
            </table>
          </div>
        ) : null}
        <footer><ShieldCheck /><span>Lượng mua chỉ được xem là đề xuất hoàn chỉnh khi Lead time, MOQ và UOM đều hợp lệ. Order Multiple không được sử dụng.</span></footer>
      </section>
    </div>
  );
}
