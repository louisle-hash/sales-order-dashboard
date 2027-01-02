// Louis 2027-01-02: the Forecast part dialog also shows the stock analysis (months the stock covers, month it runs out)
// and the ordering plan. Every number is read from the latest MRP run (lib/mrpFlow) and the open POs; the only arithmetic
// here is the engine's own coverMonths() and summing the engine's monthly rows.
import { useEffect, useMemo, useState } from "react";
import { isEn } from "../../lib/i18n";
import { dmy } from "../../lib/format";
import { rest } from "../../lib/supabase";
import { loadFlow, peekFlow, type FlowData, type MrpRec } from "../../lib/mrpFlow";
import { loadPurchasing, ONGOING, type PoRow } from "../../lib/purchasing";
import { loadPoTracking, SHIP_LABEL, type PoTrack } from "../../lib/poTracking";
import { LEVEL, fromCurrentMonth } from "./MrpGrid";
import { approvedForecast, setMsgText } from "../plan/planModule.js";
import { representativeParts, shellNameOf } from "../../../../packages/mrp-engine/src/bundle.ts";

const V = (vi: string, en: string) => (isEn() ? en : vi);
const nf = (d = 0) => new Intl.NumberFormat("en-US", { maximumFractionDigits: d, minimumFractionDigits: 0 });
const q0 = (v: number) => (Math.abs(v) < 1e-9 ? "–" : nf().format(Math.ceil(v - 1e-9)));
const mHead = (m: string) => (isEn() ? `${new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(`${m.slice(0, 7)}-01T00:00:00Z`))} ${m.slice(2, 4)}` : `T${Number(m.slice(5, 7))}/${m.slice(2, 4)}`);
const mLong = (m: string) => (isEn() ? mHead(m) : `Tháng ${Number(m.slice(5, 7))}/${m.slice(0, 4)}`);
const isShell = (code: string) => /Q-?PAD|COVER/i.test(code || "");
const shellKey = (code: string) => String(code || "").toUpperCase().replace(/^(Q-?PAD|COVER)[\s\-_]*/, "").trim();
const LOCS = "WC-Stock, WC-Receiving, WC-Material, MNX-Stock";

type Rec = MrpRec & { pastOrder?: number };
interface Order { orderMonth: string; orderBy: string; qty: number; arrival: string; firm: boolean }

/** U275: month the stock runs out with no new orders = first month where stock + receipts so far − demand so far < 0 */
function runOut(start: number, rec: number[], dem: number[]): { cover: number | null; idx: number } {
  let s = start;
  for (let i = 0; i < dem.length; i++) { const avail = s + (rec[i] || 0); if (avail - dem[i] < -1e-9) return { cover: i + (dem[i] > 0 ? Math.max(0, avail) / dem[i] : 0), idx: i }; s = avail - dem[i]; }
  return { cover: null, idx: -1 };
}

/** orders placed in their order-by month, as on the MRP grid (orders due in hidden past months go to the first month) */
function ordersOf(r: Rec, H: string[]): Order[] {
  const out: Order[] = [];
  if (r.pastOrder) out.push({ orderMonth: H[0], orderBy: "", qty: r.pastOrder, arrival: "", firm: true });
  r.planned.forEach((v, j) => {
    if (v <= 0) return;
    const d = r.orderBy[j] || "";
    const om = d && d.slice(0, 7) >= H[0] ? d.slice(0, 7) : H[0];
    out.push({ orderMonth: om, orderBy: d, qty: v, arrival: H[j], firm: r.zone[j] === "firm" || om === H[0] });
  });
  return out;
}

export default function PartStockPlan({ partNumber, liveFc = [] }: { partNumber: string; liveFc?: { month: string; qty: number }[] }) {
  const [raw, setRaw] = useState<FlowData | null | undefined>(() => peekFlow());
  const [err, setErr] = useState(false), [tryN, setTryN] = useState(0);
  const [po, setPo] = useState<PoRow[] | null>(null), [track, setTrack] = useState<Map<string, PoTrack>>(new Map());
  const [stockAt, setStockAt] = useState("");
  const [apName, setApName] = useState<string | null>(null);
  const [poAt, setPoAt] = useState(""), [trackAt, setTrackAt] = useState(""), [runAt, setRunAt] = useState("");
  useEffect(() => {
    let on = true; setErr(false);
    loadFlow().then((d) => on && setRaw(d)).catch(() => on && setErr(true));
    loadPurchasing().then((d) => on && (setPoAt(d?.updatedAt || ""), setPo(d ? d.rows.filter((r) => ONGOING.has(r.statusId) && r.remainingQuantity > 0) : []))).catch(() => on && setPo([]));
    rest<any[]>("po_tracking?select=updated_at&order=updated_at.desc&limit=1").then((r) => on && setTrackAt(String(r[0]?.updated_at || ""))).catch(() => undefined);
    loadPoTracking().then((m) => on && setTrack(m)).catch(() => undefined);
    approvedForecast().then((f) => on && setApName(f?.version_name || "")).catch(() => undefined);
    rest<any[]>("v_latest_inventory_import?select=snapshot_date,imported_at&limit=1").then((r) => on && setStockAt(String(r[0]?.snapshot_date || r[0]?.imported_at || "").slice(0, 10))).catch(() => undefined);
    return () => { on = false; };
  }, [tryN]);

  useEffect(() => {
    let on = true; const id = raw?.runId; if (!id) return;
    rest<any[]>(`mrp_run?select=started_at,created_at&id=eq.${id}`).then((r) => on && setRunAt(String(r[0]?.started_at || r[0]?.created_at || ""))).catch(() => undefined);
    return () => { on = false; };
  }, [raw?.runId]);
  // U276: the grid is the run's; POs, ETAs and inputs edited after it are not in it yet
  const staleWhy = useMemo(() => {
    const t = Date.parse(runAt) || 0, after = (x: string) => !!t && !!x && Date.parse(x) > t, w: string[] = [];
    if (after(poAt)) w.push(V("file PO", "PO file")); if (after(trackAt)) w.push(V("ETA / tình trạng PO ở Ongoing", "PO ETA / status on Ongoing"));
    const m: Record<string, [string, string]> = { bom: ["BOM", "BOM"], route: ["phương thức sản xuất", "production route"], stock: ["file tồn kho", "stock file"], settings: ["cài đặt", "settings"] };
    for (const k of raw?.stale || []) w.push(V(m[k]?.[0] || k, m[k]?.[1] || k));
    return w;
  }, [runAt, poAt, trackAt, raw]);

  const v = useMemo(() => {
    if (!raw) return null;
    const data = fromCurrentMonth(raw), H = data.months, off = raw.months.length - H.length;
    const pn = partNumber.trim().toUpperCase();
    const pick = (l: MrpRec[]) => l.filter((r) => r.code.toUpperCase() === pn).sort((a, b) => Number(b.isSet) - Number(a.isSet) || b.gross.reduce((t, x) => t + x, 0) - a.gross.reduce((t, x) => t + x, 0))[0] as Rec | undefined;
    const rec = pick(data.recs), rawRec = pick(raw.recs);
    const fg = raw.fg.find((f) => f.code.toUpperCase() === pn);
    if (rec && rawRec) {
      const ro = runOut(rec.opening[0], rec.receipts, rec.gross);
      const cover = ro.cover, engineCover = rec.isSet ? rec.plan?.monthsOfCover : undefined;
      const latePo = ro.idx >= 0 ? rec.receipts.findIndex((x, i) => i > ro.idx && x > 0) : -1;
      const orders = ordersOf(rec, H);
      // POs of this code; a Havas set arrives through its shell (Cover/QPAD), as the engine counts it (U226/U242)
      let codes = [pn];
      if (rec.isSet) {
        const comps = raw.setComps[rec.itemId] || [];
        const keys = new Set(comps.filter((c) => isShell(c.code)).map((c) => shellKey(c.code)));
        if (!keys.size) keys.add(shellNameOf(rec.code).toUpperCase());
        const shells = (po || []).filter((r) => isShell(r.partNumber) && keys.has(shellKey(r.partNumber))).map((r) => r.partNumber.toUpperCase());
        codes = [...codes, ...shells];
        if (!shells.length) codes = [...codes, ...representativeParts(comps.map((c) => ({ itemCode: c.code, qtyPer: Number(c.qty) || 0 }))).map((c) => c.itemCode.toUpperCase())];
      }
      return { kind: "buy" as const, data, H, rec, off, stock: rec.opening[0], cover, engineCover, latePo, orders, codes: new Set(codes) };
    }
    if (fg) {
      const fc = fg.forecast.slice(off), used = fg.stockUsed.slice(off), mps = fg.mps.slice(off);
      const start = Math.max(0, fg.stock - fg.stockUsed.slice(0, off).reduce((t, x) => t + x, 0)); // U279: stock left at the start of this month
      const cover = runOut(start, [], fc).cover;
      // materials of this mattress that the run says to order, earliest order-by first
      // U277: materials with no supplier have no MRP record; list them with their demand
      const mats = data.mats.filter((m) => m.pegs.some((p) => p.fgId === fg.itemId)).map((m) => {
        const r = data.recs.find((x) => x.itemId === m.itemId) as Rec | undefined;
        const o = r ? ordersOf(r, H)[0] : undefined;
        const need = m.demand.findIndex((x) => x > 0);
        return { m, r, o, noSup: !r && need >= 0, need, dem: m.demand.reduce((t, x) => t + x, 0) };
      }).filter((x) => x.o || x.noSup).sort((a, b) => Number(b.noSup) - Number(a.noSup) || (a.o?.orderBy || a.o?.orderMonth || "").localeCompare(b.o?.orderBy || b.o?.orderMonth || ""));
      return { kind: "make" as const, data, H, off, fg, start, fc, used, mps, cover, mats, nMats: data.mats.filter((m) => m.pegs.some((p) => p.fgId === fg.itemId)).length };
    }
    return { kind: "none" as const, data, H };
  }, [raw, partNumber, po]);
  // Louis 2027-01-02: the run may use an older forecast version than the table above; say so, month by month
  const fcDiff = useMemo(() => {
    if (!v || v.kind === "none" || !liveFc.length) return null;
    const mrpFc = v.kind === "make" ? v.fc : (v.rec.forecast.some((x) => x > 0) ? v.rec.forecast : v.rec.gross);
    const live = new Map(liveFc.map((c) => [c.month.slice(0, 7), c.qty]));
    for (let i = 0; i < v.H.length; i++) { const l = live.get(v.H[i].slice(0, 7)); if (l == null || (raw && raw.firstFrac < 1 && v.H[i] === raw.months[0])) continue; /* the run month is prorated */ if (Math.abs(Math.ceil(l - 1e-9) - Math.ceil(mrpFc[i] - 1e-9)) >= 1) return { month: v.H[i], mrp: mrpFc[i], live: l }; }
    return null;
  }, [v, liveFc, raw]);

  const staleBar = staleWhy.length ? <p className="psp-msg bad" role="status">{V(`Đã sửa ${staleWhy.join(", ")} sau lần chạy MRP này, nên bảng dưới chưa theo số mới. Chạy MRP lại để cập nhật.`, `${staleWhy.join(", ")} changed after this MRP run, so the table below is not up to date. Run MRP again.`)} <a href="#/mrp/demand">{V("Mở MRP", "Open MRP")}</a></p> : null;
  const head = (<>
    <div className="drilldown-section-head"><div><span>02</span><h3>{V("Tồn kho và kế hoạch đặt hàng", "Stock and ordering plan")}</h3></div>
      <p>{raw ? V(`Theo lần chạy MRP ngày ${dmy(raw.runDate)}${raw.versionName ? ` · forecast ${raw.versionName}` : ""}`, `From the MRP run of ${dmy(raw.runDate)}${raw.versionName ? ` · forecast ${raw.versionName}` : ""}`) : V("Theo lần chạy MRP gần nhất", "From the latest MRP run")}</p></div>
    {staleBar}</>
  );
  if (err && !raw) return <section className="drilldown-section psp">{head}<div className="psp-empty">{V("Không tải được kết quả MRP.", "Could not load the MRP result.")} <button type="button" className="fs-retry" onClick={() => setTryN((n) => n + 1)}>{V("Thử lại", "Retry")}</button></div></section>;
  if (raw === undefined || (raw && !v)) return <section className="drilldown-section psp">{head}<div className="psp-empty" aria-busy="true"><span className="psp-spin" />{V("Đang tải kết quả MRP…", "Loading the MRP result…")}</div></section>;
  if (!raw || !v) return <section className="drilldown-section psp">{head}<div className="psp-empty">{V("Chưa có lần chạy MRP nào. Vào MRP và bấm Chạy MRP để có tồn kho và kế hoạch đặt hàng.", "No MRP run yet. Open MRP and run it to see stock and the ordering plan.")} <a href="#/mrp/demand">{V("Mở MRP", "Open MRP")}</a></div></section>;
  if (v.kind === "none") return <section className="drilldown-section psp">{head}<div className="psp-empty">{V("Mã này không có trong lần chạy MRP gần nhất: forecast của mã chưa được duyệt cho MRP, đang tắt Forecast, hoặc chưa có BOM / NCC. Duyệt forecast rồi Chạy MRP lại để có số.", "This part is not in the latest MRP run: its forecast is not approved for MRP, Forecast is off, or it has no BOM / supplier. Approve the forecast and run MRP again.")} <a href="#/mrp/demand">{V("Mở MRP", "Open MRP")}</a></div></section>;

  const { H } = v;
  const mrpOnly = !!apName && apName !== raw.versionName; // U283: the approved version is newer than the run's
  const fcBar = fcDiff ? <p className="psp-msg bad" role="status">{V(`Số ở phần này theo forecast "${raw.versionName}" đã duyệt cho lần chạy MRP, khác forecast đang hiện ở trên (ví dụ ${mHead(fcDiff.month)}: MRP ${q0(fcDiff.mrp)}, bảng trên ${q0(fcDiff.live)}). ${mrpOnly ? `Bản forecast mới "${apName}" đã được duyệt, chỉ cần vào MRP bấm "Chạy MRP".` : `Để cập nhật: bấm "Duyệt cho MRP" ở bảng Forecast, rồi vào MRP bấm "Chạy MRP".`}`, `These numbers use the forecast "${raw.versionName}" approved for the MRP run, which differs from the forecast above (e.g. ${mHead(fcDiff.month)}: MRP ${q0(fcDiff.mrp)}, above ${q0(fcDiff.live)}). ${mrpOnly ? `The newer forecast "${apName}" is already approved; just press "Run MRP" in MRP.` : `To update: press "Approve for MRP" on the Forecast table, then "Run MRP" in MRP.`}`)} <a href="#/mrp/demand">{V("Mở MRP", "Open MRP")}</a></p> : null;
  const coverTxt = v.cover == null ? V(`Hơn ${H.length} tháng`, `Over ${H.length} months`) : `${nf(1).format(v.cover)} ${V("tháng", "months")}`;
  const outIdx = v.cover == null ? -1 : Math.floor(v.cover + 1e-9);
  const outTxt = v.cover == null || outIdx >= H.length ? V(`Sau ${mHead(H[H.length - 1])}`, `After ${mHead(H[H.length - 1])}`) : mLong(H[outIdx]);
  const stockNote = `${V("Kho", "Locations")} ${LOCS}${stockAt ? V(` · file tồn ngày ${dmy(stockAt)}`, ` · stock file of ${dmy(stockAt)}`) : ""}`;
  const coverCls = v.cover == null ? "ok" : v.cover < 2 ? "bad" : v.cover < 3 ? "warn" : "ok";

  if (v.kind === "make") {
    const firstMps = v.mps.findIndex((x) => x > 0);
    return (
      <section className="drilldown-section psp">
        {head}
        {fcBar}
        <div className="psp-kpis">
          <article><span>{v.off ? V("Tồn thành phẩm đầu tháng này", "Finished stock at month start") : V("Tồn thành phẩm hiện tại", "Finished stock now")}</span><strong>{q0(v.start)}</strong><small>{v.off ? V(`tồn ${q0(v.fg.stock)} trừ phần đã bán các tháng trước · `, `stock ${q0(v.fg.stock)} less earlier months · `) : ""}{stockNote}</small></article>
          <article className={coverCls}><span>{V("Đủ bán", "Covers")}</span><strong>{coverTxt}</strong><small>{V("tồn thành phẩm ÷ forecast từng tháng", "finished stock vs monthly forecast")}</small></article>
          <article className={coverCls}><span>{V("Bán hết vào", "Runs out in")}</span><strong>{outTxt}</strong><small>{V("nếu không sản xuất thêm", "if nothing more is produced")}</small></article>
          <article className={firstMps >= 0 ? "go" : ""}><span>{V("Cần sản xuất", "To produce")}</span><strong>{firstMps >= 0 ? q0(v.mps[firstMps]) : "–"}</strong><small>{firstMps >= 0 ? V(`từ ${mLong(H[firstMps])} · tổng ${q0(v.mps.reduce((t, x) => t + x, 0))} trong ${H.length} tháng`, `from ${mHead(H[firstMps])} · ${q0(v.mps.reduce((t, x) => t + x, 0))} over ${H.length} months`) : V("tồn đủ cả kỳ kế hoạch", "stock covers the horizon")}</small></article>
        </div>
        {v.fg.hasBom
          ? <p className="psp-route">{V("Tự sản xuất tại AS: kế hoạch đặt hàng là đặt nguyên vật liệu theo BOM (MPS × BOM).", "Made at AS: the ordering plan is buying its materials (MPS × BOM).")}</p>
          : <p className="psp-msg bad">{V("Mã này chưa có BOM được chọn cho MRP, nên chưa tính được nguyên vật liệu cần đặt. Vào BOM để chọn hoặc nạp BOM rồi Chạy MRP lại.", "This part has no BOM selected for MRP, so its materials cannot be planned. Pick or load a BOM, then run MRP again.")} <a href="#/bom">{V("Mở BOM", "Open BOM")}</a></p>}
        <div className="psp-scroll">
          <table className="psp-grid">
            <thead><tr><th>{V("Dòng", "Row")}</th>{H.map((m) => <th key={m} className="num">{mHead(m)}</th>)}<th className="num">{V("Tổng", "Total")}</th></tr></thead>
            <tbody>
              <tr><td>{V("Forecast bán", "Sales forecast")}</td>{v.fc.map((x, i) => <td key={i} className="num">{q0(x)}</td>)}<td className="num"><b>{q0(v.fc.reduce((t, x) => t + x, 0))}</b></td></tr>
              <tr><td>{V("Lấy từ tồn kho", "Taken from stock")}</td>{v.used.map((x, i) => <td key={i} className="num">{q0(x)}</td>)}<td className="num"><b>{q0(v.used.reduce((t, x) => t + x, 0))}</b></td></tr>
              <tr className="psp-key"><td>{V("Cần sản xuất (MPS)", "To produce (MPS)")}</td>{v.mps.map((x, i) => <td key={i} className={`num ${x > 0 ? "go" : ""}`}>{q0(x)}</td>)}<td className="num"><b>{q0(v.mps.reduce((t, x) => t + x, 0))}</b></td></tr>
            </tbody>
          </table>
        </div>
        <h4 className="psp-sub">{V("Nguyên vật liệu cần đặt cho mã này", "Materials to order for this part")} <small>{V(`${v.mats.length} / ${v.nMats} vật tư trong BOM cần đặt hoặc chưa có NCC · số cần đặt là tổng cho mọi thành phẩm dùng chung vật tư`, `${v.mats.length} of ${v.nMats} BOM materials have an order · quantities cover every product sharing the material`)}</small></h4>
        {v.mats.length ? (
          <div className="psp-scroll">
            <table className="psp-list">
              <thead><tr><th>{V("Vật tư", "Material")}</th><th>{V("NCC", "Supplier")}</th><th className="num">{V("Cần đặt", "To order")}</th><th>{V("Ngày phải đặt", "Order by")}</th><th>{V("Hàng về", "Arrives")}</th></tr></thead>
              <tbody>{v.mats.slice(0, 15).map(({ m, r, o, noSup, need, dem }) => noSup ? (
                <tr key={m.itemId} className="psp-nosup"><td><strong>{m.code}</strong><span className="mg-desc">{m.name}</span></td><td><span className="psp-chip bad">{V("Chưa có NCC", "No supplier")}</span></td><td className="num"><b>{q0(dem)}</b> <small>{m.uom}</small><small className="psp-tiny">{V("nhu cầu cả kỳ", "horizon demand")}</small></td><td>{V("Chưa tính được", "Not planned")}</td><td>{V(`cần từ ${mHead(H[need])}`, `needed from ${mHead(H[need])}`)}</td></tr>
              ) : (
                <tr key={m.itemId}><td><strong>{m.code}</strong><span className="mg-desc">{m.name}</span></td><td>{r?.supplier || "–"}</td><td className="num"><b>{q0(o!.qty)}</b> <small>{m.uom}</small></td><td className={o!.firm ? "psp-now" : ""}>{o!.orderBy ? dmy(o!.orderBy) : V("Đặt ngay", "Now")}</td><td>{o!.arrival ? mHead(o!.arrival) : "–"}</td></tr>
              ))}</tbody>
            </table>
            {v.mats.length > 15 ? <p className="psp-more">{V(`Còn ${v.mats.length - 15} vật tư khác: xem ở MRP → Đặt NCC chung.`, `${v.mats.length - 15} more: see MRP → General suppliers.`)}</p> : null}
          </div>
        ) : v.fg.hasBom ? <div className="psp-empty small">{V("Chưa có vật tư nào cần đặt trong kỳ kế hoạch.", "No material needs ordering in the horizon.")}</div> : null}
      </section>
    );
  }

  // bought as a finished item or as a Havas BTP set
  const r = v.rec, p = r.plan || {}, lv = p.level ? LEVEL[p.level] : undefined;
  const next = v.orders[0];
  const orderQ = H.map(() => 0), firm = H.map(() => false);
  for (const o of v.orders) { const i = H.indexOf(o.orderMonth); if (i >= 0) { orderQ[i] += o.qty; if (o.firm) firm[i] = true; } }
  const myPo = (po || []).filter((x) => v.codes.has(x.partNumber.toUpperCase())).sort((a, b) => String(track.get(a.poNumber)?.eta || a.itemScheduledDate || a.scheduledReceiptDate || "").localeCompare(String(track.get(b.poNumber)?.eta || b.itemScheduledDate || b.scheduledReceiptDate || "")));
  const onWay = r.receipts.reduce((t, x) => t + x, 0);
  const unit = r.isSet ? V("bộ", "sets") : r.uom;
  const rows: { k: string; vi: string; en: string; a: number[]; cls?: string; tot: "sum" | "first" | "last" }[] = [
    { k: "opening", vi: "Tồn đầu kỳ", en: "Opening stock", a: r.opening, tot: "first" },
    { k: "receipts", vi: "Hàng đang về (PO đang mở)", en: "On the way (open POs)", a: r.receipts, cls: "in", tot: "sum" },
    { k: "gross", vi: r.isSet ? "Forecast bán" : "Nhu cầu", en: r.isSet ? "Sales forecast" : "Demand", a: r.gross, tot: "sum" },
    { k: "planned", vi: "Hàng về theo đơn mới", en: "Arriving from new orders", a: r.planned, cls: "in", tot: "sum" },
    { k: "order", vi: "Số cần đặt (ở tháng phải đặt)", en: "To order (in the order month)", a: orderQ, cls: "go", tot: "sum" },
    { k: "end", vi: "Tồn cuối kỳ", en: "Closing stock", a: r.end, tot: "last" },
  ];
  const tot = (x: (typeof rows)[number]) => (x.tot === "first" ? x.a[0] : x.tot === "last" ? x.a[x.a.length - 1] : x.a.reduce((t, y) => t + y, 0));
  return (
    <section className="drilldown-section psp">
      {head}
      {fcBar}
      <div className="psp-kpis">
        <article><span>{v.off ? V("Tồn đầu tháng này (dự kiến)", "Stock at month start (projected)") : V("Tồn hiện tại", "Stock now")}</span><strong>{q0(v.stock)} <em>{unit}</em></strong><small>{r.isSet ? V(`Thành phẩm + vỏ áo (Cover/QPAD) quy ra bộ · ${stockNote}`, `Finished + shells (Cover/QPAD) as sets · ${stockNote}`) : stockNote}</small></article>
        <article className={coverCls}><span>{V("Đủ bán", "Covers")}</span><strong>{coverTxt}</strong><small>{V("tồn + hàng đang về tới từng tháng, trừ forecast", "stock + receipts as they arrive, less forecast")}{v.engineCover != null ? V(` · BTP (tính cả ${q0(onWay)} bộ đang về): ${nf(1).format(v.engineCover)} tháng`, ` · BTP (all ${q0(onWay)} on the way): ${nf(1).format(v.engineCover)} months`) : ""}</small></article>
        <article className={coverCls}><span>{V("Bán hết vào", "Runs out in")}</span><strong>{outTxt}</strong><small>{V("nếu không đặt thêm", "if nothing more is ordered")}{v.latePo >= 0 ? V(` · PO về ${mHead(H[v.latePo])}, sau khi đã thiếu`, ` · a PO arrives ${mHead(H[v.latePo])}, after the shortage`) : ""}</small></article>
        <article className={next ? "go" : ""}><span>{V("Cần đặt", "To order")}</span><strong>{next ? <>{q0(next.qty)} <em>{unit}</em></> : "–"}</strong><small>{next ? V(`${next.orderBy ? `đặt trước ${dmy(next.orderBy)}` : "đặt ngay (đã tới hạn)"}${next.arrival ? ` · hàng về ${mHead(next.arrival)}` : ""}${v.orders.length > 1 ? ` · còn ${v.orders.length - 1} đơn sau` : ""}`, `${next.orderBy ? `order by ${dmy(next.orderBy)}` : "order now (due)"}${next.arrival ? ` · arrives ${mHead(next.arrival)}` : ""}${v.orders.length > 1 ? ` · ${v.orders.length - 1} more later` : ""}`) : V("chưa cần đặt trong kỳ kế hoạch", "nothing to order in the horizon")}</small></article>
      </div>
      <p className="psp-route">
        {r.isSet ? V("Đặt bộ bán thành phẩm (BTP) Havas", "Havas semi-finished set") : V("Mua thành phẩm", "Bought finished")}
        {r.supplier ? ` · ${V("NCC", "supplier")} ${r.supplier}` : ""}{r.leadTime ? ` · lead time ${r.leadTime} ${V("ngày", "days")}` : ""}{r.moq ? ` · MOQ ${q0(r.moq)}` : ""}
        {lv ? <span className={`mg-level ${lv[2]}`}>{V(lv[0], lv[1])}</span> : null}
        {p.safetyStock ? <span className="psp-chip">{V("Tồn an toàn", "Safety stock")} {q0(p.safetyStock)}</span> : null}
        {p.maxStock ? <span className="psp-chip">{V("Tồn tối đa", "Max stock")} {q0(p.maxStock)}</span> : null}
        {p.shortBeforeArrival ? <span className="psp-chip bad">{V(`Thiếu ${q0(p.shortBeforeArrival)} bộ trước khi hàng về`, `Short ${q0(p.shortBeforeArrival)} before arrival`)}</span> : null}
      </p>
      {p.message ? <p className="psp-msg">{setMsgText(p.message, lv ? lv[1] : "")}</p> : null}
      <div className="psp-scroll">
        <table className="psp-grid">
          <thead><tr><th>{V("Dòng", "Row")}</th>{H.map((m) => <th key={m} className="num">{mHead(m)}</th>)}<th className="num">{V("Tổng", "Total")}</th></tr></thead>
          <tbody>{rows.map((x) => (
            <tr key={x.k} className={x.k === "order" ? "psp-key" : ""}><td>{V(x.vi, x.en)}</td>
              {x.a.map((y, i) => <td key={i} className={`num ${y > 0 ? x.cls || "" : ""} ${x.k === "end" && y < -1e-9 ? "bad" : ""} ${x.k === "order" && firm[i] ? "firm" : ""}`}>{x.k === "end" || x.k === "opening" ? (Math.abs(y) < 1e-9 ? "0" : nf().format(Math.ceil(y - 1e-9))) : q0(y)}</td>)}
              <td className="num"><b>{q0(tot(x))}</b></td></tr>
          ))}</tbody>
        </table>
      </div>
      <h4 className="psp-sub">{V("PO đang mở", "Open POs")} <small>{r.isSet ? V("gồm PO vỏ áo (Cover/QPAD) của bộ nệm, ngày về theo ETA xác nhận ở Ongoing", "incl. shell (Cover/QPAD) POs of the set; dates use the ETA confirmed on Ongoing") : V("ngày về theo ETA xác nhận ở Ongoing", "dates use the ETA confirmed on Ongoing")}</small></h4>
      {po == null ? <div className="psp-empty small" aria-busy="true">{V("Đang tải PO…", "Loading POs…")}</div> : myPo.length ? (
        <div className="psp-scroll">
          <table className="psp-list">
            <thead><tr><th>PO</th><th>{V("Mã hàng", "Part")}</th><th>{V("NCC", "Supplier")}</th><th className="num">{V("Còn về", "Remaining")}</th><th>{V("Ngày về", "ETA")}</th><th>{V("Tình trạng", "Status")}</th></tr></thead>
            <tbody>{myPo.map((x) => { const t = track.get(x.poNumber), eta = t?.eta || x.itemScheduledDate || x.scheduledReceiptDate || ""; const late = !!eta && eta.slice(0, 10) < new Date().toLocaleDateString("sv"); return (
              <tr key={`${x.poNumber}-${x.itemLine}-${x.sourceRow}`}><td><strong>{x.poNumber}</strong></td><td><strong>{x.partNumber}</strong><span className="mg-desc">{x.description}</span></td><td>{x.vendorName}</td><td className="num"><b>{q0(x.remainingQuantity)}</b> <small>{x.uom}</small></td><td className={late ? "psp-late" : ""}>{eta ? dmy(eta.slice(0, 10)) : "–"}{late ? <small>{V(" (đã quá ngày)", " (past)")}</small> : null}</td><td>{t?.status ? V(SHIP_LABEL[t.status][0], SHIP_LABEL[t.status][1]) : V("Chưa cập nhật", "Not set")}</td></tr>
            ); })}</tbody>
          </table>
        </div>
      ) : <div className="psp-empty small">{V("Không có PO đang mở cho mã này.", "No open PO for this part.")}</div>}
    </section>
  );
}
