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
import { coverMonths, representativeParts, shellNameOf } from "../../../../packages/mrp-engine/src/bundle.ts";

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

export default function PartStockPlan({ partNumber }: { partNumber: string }) {
  const [raw, setRaw] = useState<FlowData | null | undefined>(() => peekFlow());
  const [err, setErr] = useState(false), [tryN, setTryN] = useState(0);
  const [po, setPo] = useState<PoRow[] | null>(null), [track, setTrack] = useState<Map<string, PoTrack>>(new Map());
  const [stockAt, setStockAt] = useState("");
  useEffect(() => {
    let on = true; setErr(false);
    loadFlow().then((d) => on && setRaw(d)).catch(() => on && setErr(true));
    loadPurchasing().then((d) => on && setPo(d ? d.rows.filter((r) => ONGOING.has(r.statusId) && r.remainingQuantity > 0) : [])).catch(() => on && setPo([]));
    loadPoTracking().then((m) => on && setTrack(m)).catch(() => undefined);
    rest<any[]>("v_latest_inventory_import?select=snapshot_date,imported_at&limit=1").then((r) => on && setStockAt(String(r[0]?.snapshot_date || r[0]?.imported_at || "").slice(0, 10))).catch(() => undefined);
    return () => { on = false; };
  }, [tryN]);

  const v = useMemo(() => {
    if (!raw) return null;
    const data = fromCurrentMonth(raw), H = data.months, off = raw.months.length - H.length;
    const pn = partNumber.trim().toUpperCase();
    const pick = (l: MrpRec[]) => l.filter((r) => r.code.toUpperCase() === pn).sort((a, b) => Number(b.isSet) - Number(a.isSet) || b.gross.reduce((t, x) => t + x, 0) - a.gross.reduce((t, x) => t + x, 0))[0] as Rec | undefined;
    const rec = pick(data.recs), rawRec = pick(raw.recs);
    const fg = raw.fg.find((f) => f.code.toUpperCase() === pn);
    if (rec && rawRec) {
      const supply = rec.opening[0] + rec.receipts.reduce((t, x) => t + x, 0);
      const engineCover = rec.isSet && !off ? rec.plan?.monthsOfCover : undefined;
      const cover = engineCover !== undefined ? engineCover : coverMonths(supply, rec.gross);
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
      return { kind: "buy" as const, data, H, rec, stock: rawRec.opening[0], supply, cover, orders, codes: new Set(codes) };
    }
    if (fg) {
      const fc = fg.forecast.slice(off), used = fg.stockUsed.slice(off), mps = fg.mps.slice(off);
      const cover = coverMonths(fg.stock, fc);
      // materials of this mattress that the run says to order, earliest order-by first
      const mats = data.mats.filter((m) => m.pegs.some((p) => p.fgId === fg.itemId)).map((m) => {
        const r = data.recs.find((x) => x.itemId === m.itemId) as Rec | undefined;
        const o = r ? ordersOf(r, H)[0] : undefined;
        return { m, r, o };
      }).filter((x) => x.o).sort((a, b) => (a.o!.orderBy || a.o!.orderMonth).localeCompare(b.o!.orderBy || b.o!.orderMonth));
      return { kind: "make" as const, data, H, fg, fc, used, mps, cover, mats, nMats: data.mats.filter((m) => m.pegs.some((p) => p.fgId === fg.itemId)).length };
    }
    return { kind: "none" as const, data, H };
  }, [raw, partNumber, po]);

  const head = (
    <div className="drilldown-section-head"><div><span>02</span><h3>{V("Tồn kho và kế hoạch đặt hàng", "Stock and ordering plan")}</h3></div>
      <p>{raw ? V(`Theo lần chạy MRP ngày ${dmy(raw.runDate)}${raw.versionName ? ` · forecast ${raw.versionName}` : ""}`, `From the MRP run of ${dmy(raw.runDate)}${raw.versionName ? ` · forecast ${raw.versionName}` : ""}`) : V("Theo lần chạy MRP gần nhất", "From the latest MRP run")}</p></div>
  );
  if (err && !raw) return <section className="drilldown-section psp">{head}<div className="psp-empty">{V("Không tải được kết quả MRP.", "Could not load the MRP result.")} <button type="button" className="fs-retry" onClick={() => setTryN((n) => n + 1)}>{V("Thử lại", "Retry")}</button></div></section>;
  if (raw === undefined || (raw && !v)) return <section className="drilldown-section psp">{head}<div className="psp-empty" aria-busy="true"><span className="psp-spin" />{V("Đang tải kết quả MRP…", "Loading the MRP result…")}</div></section>;
  if (!raw || !v) return <section className="drilldown-section psp">{head}<div className="psp-empty">{V("Chưa có lần chạy MRP nào. Vào MRP và bấm Chạy MRP để có tồn kho và kế hoạch đặt hàng.", "No MRP run yet. Open MRP and run it to see stock and the ordering plan.")} <a href="#/mrp/demand">{V("Mở MRP", "Open MRP")}</a></div></section>;
  if (v.kind === "none") return <section className="drilldown-section psp">{head}<div className="psp-empty">{V("Mã này không có trong lần chạy MRP gần nhất: forecast của mã chưa được duyệt cho MRP, đang tắt Forecast, hoặc chưa có BOM / NCC. Duyệt forecast rồi Chạy MRP lại để có số.", "This part is not in the latest MRP run: its forecast is not approved for MRP, Forecast is off, or it has no BOM / supplier. Approve the forecast and run MRP again.")} <a href="#/mrp/demand">{V("Mở MRP", "Open MRP")}</a></div></section>;

  const { H } = v;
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
        <div className="psp-kpis">
          <article><span>{V("Tồn thành phẩm hiện tại", "Finished stock now")}</span><strong>{q0(v.fg.stock)}</strong><small>{stockNote}</small></article>
          <article className={coverCls}><span>{V("Đủ bán", "Covers")}</span><strong>{coverTxt}</strong><small>{V("tồn thành phẩm ÷ forecast từng tháng", "finished stock vs monthly forecast")}</small></article>
          <article className={coverCls}><span>{V("Bán hết vào", "Runs out in")}</span><strong>{outTxt}</strong><small>{V("nếu không sản xuất thêm", "if nothing more is produced")}</small></article>
          <article className={firstMps >= 0 ? "go" : ""}><span>{V("Cần sản xuất", "To produce")}</span><strong>{firstMps >= 0 ? q0(v.mps[firstMps]) : "–"}</strong><small>{firstMps >= 0 ? V(`từ ${mLong(H[firstMps])} · tổng ${q0(v.mps.reduce((t, x) => t + x, 0))} trong ${H.length} tháng`, `from ${mHead(H[firstMps])} · ${q0(v.mps.reduce((t, x) => t + x, 0))} over ${H.length} months`) : V("tồn đủ cả kỳ kế hoạch", "stock covers the horizon")}</small></article>
        </div>
        <p className="psp-route">{V("Tự sản xuất tại AS: kế hoạch đặt hàng là đặt nguyên vật liệu theo BOM (MPS × BOM).", "Made at AS: the ordering plan is buying its materials (MPS × BOM).")}</p>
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
        <h4 className="psp-sub">{V("Nguyên vật liệu cần đặt cho mã này", "Materials to order for this part")} <small>{V(`${v.mats.length} / ${v.nMats} vật tư trong BOM có đơn cần đặt · số cần đặt là tổng cho mọi thành phẩm dùng chung vật tư`, `${v.mats.length} of ${v.nMats} BOM materials have an order · quantities cover every product sharing the material`)}</small></h4>
        {v.mats.length ? (
          <div className="psp-scroll">
            <table className="psp-list">
              <thead><tr><th>{V("Vật tư", "Material")}</th><th>{V("NCC", "Supplier")}</th><th className="num">{V("Cần đặt", "To order")}</th><th>{V("Ngày phải đặt", "Order by")}</th><th>{V("Hàng về", "Arrives")}</th></tr></thead>
              <tbody>{v.mats.slice(0, 15).map(({ m, r, o }) => (
                <tr key={m.itemId}><td><strong>{m.code}</strong><span className="mg-desc">{m.name}</span></td><td>{r?.supplier || V("Chưa có NCC", "No supplier")}</td><td className="num"><b>{q0(o!.qty)}</b> <small>{m.uom}</small></td><td className={o!.firm ? "psp-now" : ""}>{o!.orderBy ? dmy(o!.orderBy) : V("Đặt ngay", "Now")}</td><td>{o!.arrival ? mHead(o!.arrival) : "–"}</td></tr>
              ))}</tbody>
            </table>
            {v.mats.length > 15 ? <p className="psp-more">{V(`Còn ${v.mats.length - 15} vật tư khác: xem ở MRP → Đặt NCC chung.`, `${v.mats.length - 15} more: see MRP → General suppliers.`)}</p> : null}
          </div>
        ) : <div className="psp-empty small">{V("Chưa có vật tư nào cần đặt trong kỳ kế hoạch.", "No material needs ordering in the horizon.")}</div>}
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
      <div className="psp-kpis">
        <article><span>{V("Tồn hiện tại", "Stock now")}</span><strong>{q0(v.stock)} <em>{unit}</em></strong><small>{r.isSet ? V(`Thành phẩm + vỏ áo (Cover/QPAD) quy ra bộ · ${stockNote}`, `Finished + shells (Cover/QPAD) as sets · ${stockNote}`) : stockNote}</small></article>
        <article className={coverCls}><span>{V("Đủ bán", "Covers")}</span><strong>{coverTxt}</strong><small>{V(`tồn + ${q0(onWay)} ${unit} đang về ÷ forecast từng tháng`, `stock + ${q0(onWay)} on the way vs monthly forecast`)}</small></article>
        <article className={coverCls}><span>{V("Bán hết vào", "Runs out in")}</span><strong>{outTxt}</strong><small>{V("nếu không đặt thêm", "if nothing more is ordered")}</small></article>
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
      {p.message ? <p className="psp-msg">{p.message}</p> : null}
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
