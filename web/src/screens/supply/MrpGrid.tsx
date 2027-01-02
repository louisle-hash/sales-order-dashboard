// MRP grid (Louis 2026-12-28 06:41): material demand and the MRP calculation on one screen.
// Each material shows its MRP record month by month: opening stock, receipts on the way, demand, stock before ordering,
// safety stock, net requirement, quantity to order (planned receipt), order-by date and closing stock. Buttons on top
// choose which rows to show. Numbers come from the latest MRP run (mrp_item_month); "Chạy MRP" re-runs it here.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Info, Loader2, Play, Search, TriangleAlert } from "lucide-react";
import { rest } from "../../lib/supabase";
import { isEn, monShort } from "../../lib/i18n";
import { loadFlow, sum, type FlowData, type MatRow, type MrpRec, type SetPlan } from "../../lib/mrpFlow";
import { cmpBySize } from "../../lib/supplyCommon";
import { canRunMrp, runConfirmText, runMrpNow, setMsgText } from "../plan/planModule.js";

const V = (vi: string, en: string) => (isEn() ? en : vi);
const nf = () => new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const qn = (v: number) => (Math.abs(v) < 1e-9 ? "" : nf().format(v < 0 ? -Math.ceil(-v - 1e-9) : Math.ceil(v - 1e-9))); // whole units, rounded up (Louis)
const qd = (v: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(v);
const mHead = (m: string) => (isEn() ? `${monShort(Number(m.slice(5, 7)))} ${m.slice(2, 4)}` : `T${Number(m.slice(5, 7))}/${m.slice(2, 4)}`);
const dm = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "");
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

type Key = "opening" | "receipts" | "gross" | "before" | "safety" | "net" | "planned" | "orderBy" | "end" | "prev" | "max" | "forecast" | "actual" | "diff" | "order";
type RowDef = { k: Key; vi: string; en: string; tip: [string, string]; total: "sum" | "first" | "last" | "none" };
const BTP_GROUP: Partial<Record<Key, string>> = { safety: "policy", max: "policy", opening: "supply", receipts: "supply", planned: "supply", forecast: "sales", actual: "sales", diff: "sales", end: "result", order: "result" };
/* Louis 2026-12-29 (variant B + "viết chữ ra luôn, không viết tắt"): the Havas BTP block per mattress set, months across. */
const BTP_ROWS: RowDef[] = [
  { k: "safety", vi: "Tồn an toàn", en: "Safety stock", tip: ["Làm tròn lên của MIN(1,645 × độ lệch forecast × √(lead time tháng), forecast TB 3 tháng tới)", "Rounded up MIN(1.645 × forecast error × √(lead time months), average forecast of the next 3 months)"], total: "none" },
  { k: "max", vi: "Tồn tối đa", en: "Maximum stock", tip: ["Tổng bán thực tế 4 tháng gần nhất đã đủ tháng. Chỉ để cảnh báo, không cắt số đặt", "Actual sales of the last 4 complete months. A warning only, quantities are never cut"], total: "none" },
  { k: "opening", vi: "Tồn đầu kỳ", en: "Opening stock", tip: ["Tồn đầu tháng: thành phẩm + Cover/Qpad trong kho tính theo bộ (tháng đầu của lần chạy MRP = tồn lúc chạy; nếu đã ẩn tháng đã qua thì là số dự kiến, nên Chạy MRP lại)", "Stock at the start of the month: finished goods + Cover/QPAD in stock as sets (first month of the run = stock at run time; when past months are hidden it is projected, run MRP again)"], total: "first" },
  { k: "receipts", vi: "Hàng đang về", en: "On the way", tip: ["PO Cover/Qpad đang mở, đổi thành bộ, tính vào tháng hàng về (ETA + 5 ngày; từ ngày 20 tính sang tháng sau)", "Open Cover/QPAD POs as sets, in the arrival month (ETA + 5 days; from the 20th it counts next month)"], total: "sum" },
  { k: "planned", vi: "Hàng về theo đơn mới", en: "Arriving from new orders", tip: ["Số bộ cần về trong tháng từ các đơn sẽ đặt (đã làm tròn theo MOQ)", "Sets that must arrive in the month from new orders (whole MOQs)"], total: "sum" },
  { k: "forecast", vi: "Forecast bán", en: "Sales forecast", tip: ["Forecast bán của nệm trong tháng", "Sales forecast of the mattress for the month"], total: "sum" },
  { k: "actual", vi: "Bán thực tế", en: "Actual sales", tip: ["Số bán thực tế của tháng đã kết thúc; tháng đang chạy để trống", "Actual sales of complete months; the running month is left blank"], total: "sum" },
  { k: "diff", vi: "Chênh lệch (thực tế − forecast)", en: "Difference (actual − forecast)", tip: ["Bán thực tế trừ forecast, chỉ ở tháng đã kết thúc", "Actual minus forecast, complete months only"], total: "sum" },
  { k: "end", vi: "Tồn cuối kỳ", en: "Closing stock", tip: ["Tồn cuối tháng sau khi nhận hàng; số âm là thiếu, dồn sang tháng sau", "Stock at month end after receipts; negative is a shortfall carried over"], total: "last" },
  { k: "order", vi: "Số cần đặt", en: "To order", tip: ["Đặt ở tháng = tháng hàng về − lead time (ô viền cam = PO kỳ này)", "Placed in the month = arrival month − lead time (orange outline = PO this cycle)"], total: "sum" },
];
const BTP_DEFAULT: Key[] = BTP_ROWS.map((r) => r.k);
export const LEVEL: Record<string, [string, string, string]> = {
  short_before_arrival: ["Thiếu trước khi hàng về", "Short before arrival", "red"],
  order: ["Đặt hàng", "Order", "blue"],
  order_review: ["Đặt hàng - cần duyệt", "Order - needs review", "orange"],
  excess: ["Dư - không đặt", "Excess - do not order", "yellow"],
  below_ss_covered: ["Dưới tồn an toàn, chưa tới kỳ đặt", "Below safety stock, not yet time to order", "grey"],
  ok: ["Đủ hàng", "Enough stock", "grey"],
};
const ROWS: { k: Key; vi: string; en: string; tip: [string, string]; total: "sum" | "first" | "last" | "none" }[] = [
  { k: "opening", vi: "Tồn đầu kỳ", en: "Opening stock", tip: ["Tồn đầu tháng (tháng đầu của lần chạy MRP = tồn lúc chạy; nếu đã ẩn tháng đã qua thì là số dự kiến, nên Chạy MRP lại)", "Stock at the start of the month (first month of the run = stock at run time; when past months are hidden it is projected, run MRP again)"], total: "first" },
  { k: "receipts", vi: "Hàng đang về", en: "On the way", tip: ["PO đang mở dự kiến về trong tháng", "Open POs due in the month"], total: "sum" },
  { k: "gross", vi: "Nhu cầu", en: "Demand", tip: ["Nhu cầu gộp = MPS × BOM (+ đơn hàng mở)", "Gross demand = MPS × BOM (+ open orders)"], total: "sum" },
  { k: "before", vi: "Tồn trước khi đặt", en: "Stock before ordering", tip: ["Tồn đầu kỳ + hàng đang về − nhu cầu; số âm là thiếu", "Opening + on the way − demand; negative means short"], total: "none" },
  { k: "safety", vi: "Tồn an toàn", en: "Safety stock", tip: ["Mức tồn tối thiểu cần giữ", "Minimum stock to keep"], total: "none" },
  { k: "net", vi: "Nhu cầu thuần", en: "Net requirement", tip: ["Lượng thiếu cần bù (sau tồn và hàng đang về)", "Shortfall to cover after stock and receipts"], total: "sum" },
  { k: "planned", vi: "Hàng về theo đơn mới", en: "Arriving from new orders", tip: ["Lượng hàng cần về trong tháng từ các đơn sẽ đặt, đã áp MOQ / bội số", "Quantity that must arrive in the month from new orders, after MOQ / multiples"], total: "sum" },
  { k: "order", vi: "Số cần đặt", en: "To order", tip: ["Đặt ở tháng phải đặt = tháng hàng về − lead time NCC (ô viền cam = PO kỳ này). Đơn lẽ ra phải đặt ở tháng đã qua được cộng vào tháng hiện tại", "Placed in the order month = arrival month − supplier lead time (orange outline = PO this cycle). Orders due in past months are added to the current month"], total: "sum" },
  { k: "orderBy", vi: "Ngày phải đặt", en: "Order by", tip: ["Hạn đặt hàng = ngày cần hàng − lead time NCC", "Order-by date = need date − supplier lead time"], total: "none" },
  { k: "prev", vi: "Cần đặt kỳ trước", en: "Last cycle's order", tip: ["Lượng cần đặt của lần chạy MRP trước, để so sánh", "Quantity to order in the previous MRP run, for comparison"], total: "sum" },
  { k: "end", vi: "Tồn cuối kỳ", en: "Closing stock", tip: ["Tồn cuối tháng sau khi nhận hàng đã đặt", "Stock at month end after planned receipts"], total: "last" },
];
const GEN_ROWS = ROWS;
const DEFAULT: Key[] = ["opening", "receipts", "gross", "before", "planned", "end", "order"]; // Louis 2027-01-01: same standard as BTP (to order in the order month)
const PAGE = 60;

/** Louis 2027-01-01: the grid starts at the current month. Months before it (the MRP ran in an earlier month) are hidden;
 *  orders that were due in those months are added to "to order" in the current month. */
type Rec = MrpRec & { pastOrder?: number };
const PER_MONTH = ["opening", "receipts", "gross", "before", "safety", "net", "planned", "end", "prev", "orderBy", "zone", "forecast", "actual"] as const;
export function fromCurrentMonth(data: FlowData): FlowData & { hidden: string[] } {
  const now = todayIso().slice(0, 7), off = data.months.findIndex((m) => m.slice(0, 7) >= now);
  if (off <= 0) return { ...data, hidden: [] };
  const recs = data.recs.map((r) => {
    const x: any = { ...r };
    for (const k of PER_MONTH) if (Array.isArray((r as any)[k])) x[k] = (r as any)[k].slice(off);
    x.pastOrder = r.planned.slice(0, off).reduce((t, v) => t + (v > 0 ? v : 0), 0);
    return x as Rec;
  });
  // U238: material rows without a supplier ("Chưa có NCC") and their pegging follow the same months
  const mats = data.mats.map((m) => ({ ...m, demand: m.demand.slice(off), pegs: m.pegs.map((p) => ({ ...p, qty: Array.isArray(p.qty) ? p.qty.slice(off) : p.qty })) }));
  return { ...data, months: data.months.slice(off), recs, mats, hidden: data.months.slice(0, off) };
}

export default function MrpGrid({ data: raw, onRan, scope = "general" }: { data: FlowData; onRan: () => void; scope?: "general" | "btp" }) {
  const data = useMemo(() => fromCurrentMonth(raw), [raw]);
  // Louis 2026-12-28 09:48: Havas BTP sets (ordered per mattress) and general suppliers (ordered per material) are separate screens.
  const btp = scope === "btp";
  const pickRef = useRef<HTMLDetailsElement>(null);
  /* U163: the menu opens toward the side with room inside the card */
  const placeMenu = () => { const d = pickRef.current, m = d?.querySelector<HTMLElement>(".mg-rowmenu"); if (!d?.open || !m) return; const card = d.closest(".mrp-card") || document.body, cr = card.getBoundingClientRect(), dr = d.getBoundingClientRect(); m.style.left = "0"; m.style.right = "auto"; const w = m.offsetWidth; if (dr.left + w > cr.right - 8) { m.style.left = "auto"; m.style.right = "0"; if (dr.right - w < cr.left + 8) { m.style.right = "auto"; m.style.left = `${Math.round(cr.left + 8 - dr.left)}px`; } } };
  useEffect(() => { const h = (e: MouseEvent) => { const d = pickRef.current; if (d?.open && !d.contains(e.target as Node)) d.open = false; }; document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h); }, []);
  const pool = useMemo(() => data.recs.filter((r) => r.isSet === btp), [data.recs, btp]);
  const H = data.months;
  const ALL: RowDef[] = btp ? BTP_ROWS : GEN_ROWS, DEF = btp ? BTP_DEFAULT : DEFAULT, LS = btp ? "mrp-grid-rows-btp" : "mrp-grid-rows";
  const [shown, setShown] = useState<Key[]>(() => { try { const v = JSON.parse(localStorage.getItem(LS) || "null"); if (!btp && Array.isArray(v) && v.length && !v.includes("order") && !localStorage.getItem("mrp-grid-rows-order")) { localStorage.setItem("mrp-grid-rows-order", "1"); return [...v.filter((k: string) => k !== "orderBy"), "order"]; } return Array.isArray(v) && v.length ? v : DEF; } catch { return DEF; } });
  const [q, setQ] = useState(""), [by, setBy] = useState<"supplier" | "group">("supplier"), [pick, setPick] = useState("all");
  const [lvl, setLvl] = useState("all");
  const [onlyOrder, setOnlyOrder] = useState(false), [noSup, setNoSup] = useState(false), [open, setOpen] = useState(""), [limit, setLimit] = useState(PAGE);
  useEffect(() => { localStorage.setItem(LS, JSON.stringify(shown)); }, [shown, LS]);
  useEffect(() => setLimit(PAGE), [q, by, pick, onlyOrder, noSup]);
  const noPast = !data.months.some((m, i) => i > 0 && m.slice(0, 7) < todayIso().slice(0, 7)); // U239: grid starts at the current month → no complete month to compare
  const rows = ALL.filter((r) => shown.includes(r.k) && !(noPast && (r.k === "actual" || r.k === "diff")));
  const toggle = (k: Key) => setShown((s) => (s.includes(k) ? (s.length > 1 ? s.filter((x) => x !== k) : s) : ALL.map((r) => r.k).filter((x) => x === k || s.includes(x))));

  const matById = useMemo(() => new Map<string, MatRow>(data.mats.map((m) => [m.itemId, m])), [data.mats]);
  // Materials with demand but no supplier are skipped by the MRP run: list them at the end with their MPS × BOM demand only.
  const orphans = useMemo(() => (btp ? [] : data.mats.filter((m) => m.noSupplier)), [data.mats, btp]);
  const keyOf = (r: { supplier: string; group: string }) => (by === "supplier" ? r.supplier || V("Chưa có NCC", "No supplier") : r.group || "—");
  const choices = useMemo(() => [...new Set([...pool.map(keyOf), ...(orphans.length && by === "supplier" ? [V("Chưa có NCC", "No supplier")] : orphans.map((m) => m.group || "—"))])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [pool, orphans, by]); // eslint-disable-line react-hooks/exhaustive-deps
  const Q = q.trim().toUpperCase();
  // U150: a finished-good code finds the materials in its BOM
  const fgCodes = (id: string) => (matById.get(id)?.pegs || []).map((p) => p.fgCode).join(" ");
  const hit = (code: string, name: string, extra: string) => !Q || `${code} ${name} ${extra}`.toUpperCase().includes(Q);
  const recs = noSup ? [] : pool.filter((r) => (pick === "all" || keyOf(r) === pick) && (!onlyOrder || r.planned.some((v) => v > 0) || !!(r as Rec).pastOrder) && (!btp || lvl === "all" || (r.plan?.level || "none") === lvl) && hit(r.code, r.name, `${r.supplier} ${r.group} ${fgCodes(r.itemId)}`));
  const orph = onlyOrder ? [] : orphans.filter((m) => (pick === "all" || (by === "supplier" ? V("Chưa có NCC", "No supplier") : m.group || "—") === pick) && hit(m.code, m.name, `${m.group} ${fgCodes(m.itemId)}`));
  const groups = useMemo(() => { const g = new Map<string, MrpRec[]>(); for (const r of recs) { const k = keyOf(r); g.set(k, [...(g.get(k) || []), r]); } return [...g].map(([k, l]) => [k, l.sort(cmpBySize) /* Louis 2027-01-01: one model together, sizes in the set order (urgency = level chips) */] as [string, MrpRec[]]); }, [recs]); // eslint-disable-line react-hooks/exhaustive-deps
  const lvlCount = useMemo(() => { const m = new Map<string, number>(); for (const r of pool) { const k = r.plan?.level || "none"; m.set(k, (m.get(k) || 0) + 1); } return m; }, [pool]);
  const toOrder = pool.filter((r) => r.planned.some((v) => v > 0) || !!(r as Rec).pastOrder).length, today = todayIso();

  const nowYm = today.slice(0, 7);
  /** BTP: the month an order is placed = its arrival month − lead time (order_by_date); overdue orders sit in the first month */
  const orderOf = (r: Rec) => { const q = H.map(() => 0), firm = H.map(() => false); if (r.pastOrder) { q[0] += r.pastOrder; firm[0] = true; } r.planned.forEach((v, j) => { if (v <= 0) return; const d = r.orderBy[j]; let i = d ? H.indexOf(d.slice(0, 7)) : j; if (i < 0) i = d && d.slice(0, 7) < H[0] ? 0 : j; q[i] += v; if (r.zone[j] === "firm") firm[i] = true; }); return { q, firm }; };
  const series = (r: MrpRec, k: Key): number[] => {
    if (k === "max") return H.map(() => (r.plan?.maxStock == null ? NaN : Number(r.plan.maxStock)));
    if (k === "forecast") return r.forecast;
    if (k === "actual") return H.map((m, i) => (i > 0 && m < nowYm ? r.actual[i] : NaN)); /* U215: the run month forecast is only the days left */ /* U210: complete months only */
    if (k === "diff") return H.map((m, i) => (i > 0 && m < nowYm ? r.actual[i] - r.forecast[i] : NaN));
    if (k === "order") return orderOf(r).q;
    return r[k as "opening"] as number[];
  };
  const cell = (r: MrpRec, k: Key, i: number) => {
    if (k === "orderBy") { const d = r.orderBy[i]; return <td key={i} className={`mg-date ${d && d < today ? "late" : ""}`} title={d ? `${d.split("-").reverse().join("/")}${d < today ? V(" · đã quá hạn", " · overdue") : ""}` : undefined}>{dm(d)}</td>; }
    if (k === "order") { const o = orderOf(r), v = o.q[i]; return <td key={i} className={`${v > 0 ? "mg-order" : ""} ${o.firm[i] ? "mg-firm" : ""}`} title={o.firm[i] ? V("PO kỳ này: đặt ngay ở lần đặt hàng này", "PO this cycle: place it now") : undefined}>{qn(v)}</td>; }
    const a = series(r, k), v = a[i];
    if (Number.isNaN(v)) return <td key={i} />;
    if (k === "actual" || k === "diff") return <td key={i} className={k === "diff" ? (v < -1e-9 ? "mg-neg" : v > 1e-9 ? "mg-pos" : "") : ""}>{k === "diff" && v > 0 ? "+" : ""}{qn(v) || (k === "actual" ? "0" : "")}</td>;
    const mx = r.plan?.maxStock == null ? null : Number(r.plan.maxStock);
    const cls = k === "planned" && v > 0 ? "mg-in-new" : (k === "before" || k === "end") && v < -1e-9 ? "mg-short"
      : btp && k === "end" && r.safety[i] > 0 && v < r.safety[i] - 1e-9 ? "btp-low" : btp && k === "end" && mx != null && v > mx + 1e-9 ? "btp-over" : btp && k === "end" ? "btp-okend" : k === "receipts" && v > 0 ? "mg-in" : "";
    const why = btp && k === "end" ? (v < -1e-9 ? V("Thiếu hàng", "Short") : cls === "btp-low" ? V(`Dưới tồn an toàn ${qn(r.safety[i])}`, `Below safety stock ${qn(r.safety[i])}`) : cls === "btp-over" ? V(`Vượt tồn tối đa ${qn(mx || 0)}`, `Over maximum ${qn(mx || 0)}`) : undefined) : undefined;
    const firm = false; // the PO-this-cycle outline now sits on the "Số cần đặt" row (order month)
    return <td key={i} className={`${cls} ${!btp && r.zone[i] === "locked" ? "mg-locked" : ""} ${firm ? "mg-firm" : ""}`} title={firm ? V("PO kỳ này: tháng cần đặt PO ngay ở lần đặt hàng này", "PO this cycle: the month to place a PO for now") : why}>{qn(v) || (btp && k === "end" ? "0" : "")}</td>;
  };
  const total = (r: MrpRec, def: RowDef) => {
    if (def.total === "none" || def.k === "orderBy") return "";
    const a = series(r, def.k).filter((x) => !Number.isNaN(x));
    if (!a.length) return "";
    return qn(def.total === "sum" ? sum(a) : def.total === "first" ? a[0] : a[a.length - 1]);
  };
  const peg = (r: MrpRec, span: number) => {
    const m = matById.get(r.itemId);
    return (
      <tr className="demand-detail-row"><td colSpan={span}>
        <StockChart r={r} months={H} />
        {btp ? <SetParts parts={data.setComps[r.itemId] || []} planned={sum(r.planned)} /> : null}
        {btp ? null : <div className="demand-pegging">
          <header><div><span>{V("NGUỒN TẠO NHU CẦU (MPS × BOM HIỆN TẠI)", "WHERE THE DEMAND COMES FROM (CURRENT MPS × BOM)")}</span><strong>{m ? V(`${m.pegs.length} thành phẩm dùng mã này`, `${m.pegs.length} finished goods use this material`) : V("Không có thành phẩm nào trong MPS dùng mã này (nhu cầu có thể từ đơn hàng mở hoặc bộ Havas).", "No finished good in the MPS uses this material (demand may come from open orders or a Havas set).")}</strong></div></header>
          {m ? <div><table>
            <thead><tr><th>{V("Thành phẩm", "Finished good")}</th><th>{V("Định mức / 1 TP", "Qty per FG")}</th><th>{V("MPS (tổng)", "MPS (total)")}</th><th>{V("Nhu cầu NVL (tổng)", "Material demand (total)")}</th></tr></thead>
            <tbody>{[...m.pegs].sort((a, b) => sum(b.qty) - sum(a.qty)).map((p) => { const f = data.fg.find((x) => x.itemId === p.fgId); return <tr key={p.fgId}><td><strong>{p.fgCode}</strong><small>{f?.name}</small></td><td>{qd(p.qtyPer)} {m.uom}</td><td>{qn(f ? sum(f.mps) : 0)}</td><td><strong>{qn(sum(p.qty))} {m.uom}</strong></td></tr>; })}</tbody>
          </table></div> : null}
        </div>}
      </td></tr>
    );
  };
  const span = H.length + 3;
  let count = 0;
  return (
    <section className="demand-table-card mrp-card mrp-grid-card">
      {/* Louis 10:41: one compact toolbar so the grid shows more rows */}
      <div className="mg-toolbar">
        <h3 className="mg-title" title={btp ? V("Đặt bán thành phẩm (BTP) từ Havas, theo bộ nệm", "Havas semi-finished (BTP) orders, per mattress set") : V("Đặt hàng NCC chung, theo mã NVL", "General supplier orders, per material")}>
          {btp ? V(`BTP Havas · ${pool.length} bộ · ${toOrder} cần đặt`, `Havas BTP · ${pool.length} sets · ${toOrder} to order`) : V(`NCC chung · ${pool.length} mã · ${toOrder} cần đặt`, `General · ${pool.length} items · ${toOrder} to order`)}
        </h3>
        <label className="demand-search"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={btp ? V("Tìm nệm, collection…", "Mattress, collection…") : V("Tìm NVL, NCC…", "Material, supplier…")} title={btp ? V("Tìm theo mã nệm hoặc collection", "Search by mattress code or collection") : V("Tìm theo mã / tên NVL, NCC, nhóm hàng hoặc mã thành phẩm", "Search by material, supplier, group or finished-good code")} /></label>
        {btp ? null : <select value={by} onChange={(e) => { setBy(e.target.value as "supplier" | "group"); setPick("all"); }} aria-label={V("Nhóm theo", "Group by")}><option value="supplier">{V("Theo NCC", "By supplier")}</option><option value="group">{V("Theo nhóm hàng", "By part group")}</option></select>}
        {btp ? null : <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label={V("Lọc", "Filter")}><option value="all">{by === "supplier" ? V("Tất cả NCC", "All suppliers") : V("Tất cả nhóm", "All groups")}</option>{choices.map((c) => <option key={c} value={c}>{c}</option>)}</select>}
        <label className="mrp-check"><input type="checkbox" checked={onlyOrder} onChange={(e) => setOnlyOrder(e.target.checked)} />{V(`Cần đặt (${toOrder})`, `To order (${toOrder})`)}</label>
        {btp ? null : <label className="mrp-check"><input type="checkbox" checked={noSup} onChange={(e) => setNoSup(e.target.checked)} />{V(`Chưa có NCC (${orphans.length})`, `No supplier (${orphans.length})`)}</label>}
        <details className="mg-rowpick" ref={pickRef} onToggle={placeMenu} onKeyDown={(e) => { if (e.key === "Escape" && pickRef.current?.open) { pickRef.current.open = false; pickRef.current.querySelector("summary")?.focus(); } }}>
          <summary>{V(`Hiện mục (${rows.length}/${ALL.length})`, `Rows (${rows.length}/${ALL.length})`)}</summary>
          <div className="mg-rowmenu" role="group" aria-label={V("Chọn mục hiển thị", "Rows to show")}>
            {ALL.map((r) => <label key={r.k} title={V(...r.tip)}><input type="checkbox" checked={shown.includes(r.k)} onChange={() => toggle(r.k)} />{V(r.vi, r.en)}</label>)}
            <div><button type="button" className="mg-reset" onClick={() => setShown(ALL.map((r) => r.k))}>{V("Tất cả", "All")}</button><button type="button" className="mg-reset" onClick={() => setShown(DEF)}>{V("Mặc định", "Default")}</button></div>
          </div>
        </details>
        <span className="mg-info" tabIndex={0} title={V("Từng ô làm tròn lên khi hiển thị nên các dòng có thể lệch nhau 1–2 đơn vị. Ô nền xám = trong lead time (đã quá muộn để đặt thêm). Viền cam = PO kỳ này.", "Each cell is rounded up for display, so rows can differ by 1–2 units. Grey cells = inside the lead time. Orange outline = PO this cycle.")}><Info /></span>
        <span className="mg-gap" />
        {!btp && data.noBom.length ? <a className="mg-badge" href="#/bom" title={data.noBom.map((f) => f.code).join(", ")}><TriangleAlert />{V(`${data.noBom.length} TP chưa có BOM`, `${data.noBom.length} FG without BOM`)}</a> : null}
        {data.hidden.length ? <span className="mg-badge warn" title={V(`Lần chạy MRP ngày ${raw.runDate} bắt đầu từ ${mHead(data.hidden[0])}. Tháng đã qua được ẩn, số cần đặt của các tháng đó được cộng vào tháng hiện tại. Bấm Chạy MRP để tính lại chính xác từ tháng này.`, `The MRP run of ${raw.runDate} starts in ${mHead(data.hidden[0])}. Past months are hidden and their orders are added to the current month. Run MRP to recalculate from this month.`)}>{V(`Đã ẩn ${data.hidden.map(mHead).join(", ")} · nên Chạy MRP lại`, `Hidden ${data.hidden.map(mHead).join(", ")} · run MRP again`)}</span> : null}
        {data.stale.length ? <span className="mg-badge" title={V(`${data.stale.map((x) => ({ bom: "BOM", route: "phương thức sản xuất", stock: "tồn kho", settings: "cài đặt MRP" }[x] || x)).join(", ")} đã đổi sau lần chạy MRP ngày ${data.runDate.split("-").reverse().join("/")}. Hãy chạy lại MRP.`, `${data.stale.join(", ")} changed after the MRP run of ${data.runDate}. Re-run MRP.`)}><TriangleAlert />{V("Cần chạy lại", "Re-run needed")}</span> : null}
        <RunMrpBar onRan={onRan} />
      </div>
      {btp ? <div className="btp-levels" role="group" aria-label={V("Lọc theo mức cảnh báo", "Filter by warning level")}>
        <button type="button" className={lvl === "all" ? "on" : ""} onClick={() => setLvl("all")}>{V("Tất cả", "All")} <b>{pool.length}</b></button>
        {Object.keys(LEVEL).map((k) => lvlCount.get(k) ? <button type="button" key={k} className={`${LEVEL[k][2]} ${lvl === k ? "on" : ""}`} onClick={() => setLvl(lvl === k ? "all" : k)}><i />{V(LEVEL[k][0], LEVEL[k][1])} <b>{lvlCount.get(k)}</b></button> : null)}
        {lvlCount.get("none") ? <button type="button" className={lvl === "none" ? "on" : ""} onClick={() => setLvl(lvl === "none" ? "all" : "none")}>{V("Chưa có cảnh báo", "No warning yet")} <b>{lvlCount.get("none")}</b></button> : null}
        <span className="btp-legend"><i className="lg-open" />{V("Tồn đầu kỳ", "Opening stock")}<i className="lg-short" />{V("Tồn âm", "Negative stock")}<i className="lg-low" />{V("Dưới tồn an toàn", "Below safety stock")}<i className="lg-over" />{V("Vượt tồn tối đa", "Over maximum")}<i className="lg-in" />{V("Hàng về", "Arrival")}<i className="lg-ord" />{V("Đặt hàng", "Order")}</span>
      </div> : null}
      <div className="demand-table-scroll">
        <table className="mrp-grid-table">
          <thead><tr><th>{btp ? V("Bộ nệm (BTP)", "Mattress set (BTP)") : V("Mã NVL", "Material")}</th><th>{V("Mục", "Row")}</th>{H.map((m) => <th key={m} className={btp && m === nowYm ? "btp-now" : ""}>{mHead(m)}{btp && m === nowYm ? <small>{V("tháng này", "this month")}</small> : null}</th>)}<th>{V("Tổng", "Total")}</th></tr></thead>
          <tbody>
            {groups.map(([g, rs]) => {
              if (count >= limit) return null;
              const sp = rs[0];
              return (
                <Fragment key={g}>
                  <tr className="demand-group-row"><td colSpan={span}><span className="mg-stick"><strong>{g}</strong><small>{rs.length} {V("mã", "items")}{by === "supplier" && sp.leadTime ? ` · lead time ${sp.leadTime} ${V("ngày", "days")}` : ""} · {rs.filter((r) => r.planned.some((v) => v > 0) || !!(r as Rec).pastOrder).length} {V("cần đặt", "to order")}</small></span></td></tr>
                  {rs.map((r) => {
                    if (count++ >= limit) return null;
                    const isOpen = open === `${r.itemId}|${r.supplierId}`;
                    return (
                      <Fragment key={`${r.itemId}|${r.supplierId}`}>
                        {btp ? <BtpHead r={r} span={span} /> : null}
                        {rows.map((def, j) => (
                          <tr key={def.k} className={`mg-row mg-${def.k} ${j === 0 ? "mg-first" : ""} ${btp ? `btp-g-${BTP_GROUP[def.k] || "x"} ${j > 0 && BTP_GROUP[rows[j - 1].k] !== BTP_GROUP[def.k] ? "btp-gstart" : ""}` : ""}`}>
                            {j === 0 ? <td rowSpan={rows.length} className="mg-item" title={`${r.code}\n${r.name}`}><div className="mg-itembox"><button type="button" className="demand-part-toggle" onClick={() => setOpen(isOpen ? "" : `${r.itemId}|${r.supplierId}`)}>{isOpen ? <ChevronDown /> : <ChevronRight />}{btp ? <span><strong>{r.code}</strong>{r.name && r.name !== r.code ? <span className="mg-desc">{r.name}</span> : null}<small className="btp-more">{isOpen ? V("Ẩn biểu đồ & chi tiết bộ", "Hide chart & set parts") : V("Xem biểu đồ & chi tiết bộ", "Chart & set parts")}</small></span> : <span><strong>{r.code}</strong><span className="mg-desc">{r.name}</span><small>{[r.uom, by === "group" ? r.supplier : r.group].filter(Boolean).join(" · ")}</small></span>}</button>{btp ? <SetPanel r={r} /> : null}</div></td> : null}
                            <td className="mg-label" title={V(...def.tip)}>{V(def.vi, def.en)}</td>
                            {H.map((_, i) => cell(r, def.k, i))}
                            <td className="mg-total">{total(r, def)}</td>
                          </tr>
                        ))}
                        {isOpen ? peg(r, span) : null}
                      </Fragment>
                    );
                  })}
                </Fragment>
              );
            })}
            {orph.length && count < limit ? (
              <>
                <tr className="demand-group-row mg-orphans"><td colSpan={span}><span className="mg-stick"><strong><TriangleAlert />{V("Chưa có NCC: MRP bỏ qua các mã này", "No supplier: MRP skips these")}</strong><small>{V("Chỉ có nhu cầu (MPS × BOM). Khai báo NCC ở tab Lead time & chính sách NCC rồi chạy lại MRP.", "Demand only (MPS × BOM). Set a supplier in Lead time & supplier policy, then re-run MRP.")}</small></span></td></tr>
                {orph.slice(0, Math.max(0, limit - count)).map((m) => (
                  <tr key={m.itemId} className="mg-row mg-first">
                    <td className="mg-item" title={`${m.code}\n${m.name}`}><span className="mg-orphan mg-itembox"><strong>{m.code}</strong><span className="mg-desc">{m.name}</span><small>{[m.uom, m.group].filter(Boolean).join(" · ")}</small></span></td>
                    <td className="mg-label">{V("Nhu cầu", "Demand")}</td>
                    {m.demand.map((v, i) => <td key={i}>{qn(v)}</td>)}
                    <td className="mg-total">{qn(sum(m.demand))}</td>
                  </tr>
                ))}
              </>
            ) : null}
            {!recs.length && !orph.length ? <tr><td colSpan={span} className="mz-empty">{!pool.length && !orphans.length
                ? (btp ? V("Lần chạy MRP này chưa có bộ nệm BTP Havas nào. Kiểm tra: phương thức sản xuất của collection là \"Đặt BTP Havas\" (màn Forecast), BOM có Cover/QPAD của Havas (màn BOM), rồi Chạy MRP lại.", "This MRP run has no Havas BTP sets. Check that the collection route is \"Havas BTP\" (Forecast screen) and that the BOM holds Havas Cover/QPAD (BOM screen), then run MRP again.")
                  : V("Lần chạy MRP này chưa có vật tư cần đặt. Kiểm tra forecast đã duyệt (màn Forecast) và BOM đã chọn (màn BOM), rồi Chạy MRP lại.", "This MRP run has no materials to plan. Check the approved forecast (Forecast screen) and the chosen BOMs (BOM screen), then run MRP again."))
                : btp ? V("Không có bộ nệm nào khớp bộ lọc. Bấm \"Tất cả\" hoặc xoá ô tìm kiếm.", "No set matches the filter. Press \"All\" or clear the search.") : V("Không có vật tư nào khớp bộ lọc. Chọn lại NCC / nhóm hoặc xoá ô tìm kiếm.", "No material matches the filter. Pick another supplier / group or clear the search.")}</td></tr> : null}
          </tbody>
        </table>
      </div>
      {recs.length + orph.length > limit ? <div className="mg-more"><button type="button" className="secondary" onClick={() => setLimit((l) => l + PAGE * 2)}>{V(`Xem thêm (${recs.length + orph.length - limit} mã nữa)`, `Show more (${recs.length + orph.length - limit} more)`)}</button></div> : null}
    </section>
  );
}

/** U149: the old calculation tab's per-item chart: stock before ordering and closing stock against safety stock, planned receipts as bars. */
function StockChart({ r, months }: { r: MrpRec; months: string[] }) {
  const W = 760, Hh = 150, L = 44, B = 18, n = months.length, step = (W - L - 8) / n;
  const all = [...r.before, ...r.end, ...r.safety, ...r.planned, 0];
  const max = Math.max(...all), min = Math.min(...all), span = max - min || 1;
  const y = (v: number) => 6 + (Hh - 6 - B) * (1 - (v - min) / span), x = (i: number) => L + step * i + step / 2;
  const line = (a: number[]) => a.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <div className="mg-chart">
      <header><strong>{r.code}</strong><span><i style={{ background: "#2f6da1" }} />{V("Cần đặt (nhận về)", "To order (receipt)")}</span><span><i style={{ background: "#102a43" }} />{V("Tồn cuối kỳ", "Closing stock")}</span><span><i style={{ background: "#b42318" }} />{V("Tồn trước khi đặt", "Stock before ordering")}</span><span><i style={{ background: "#d97706" }} />{V("Tồn an toàn", "Safety stock")}</span></header>
      <svg viewBox={`0 0 ${W} ${Hh}`} role="img" aria-label={V("Biểu đồ tồn kho theo tháng", "Stock by month")}>
        <line x1={L} x2={W - 8} y1={y(0)} y2={y(0)} stroke="#9fb3c8" strokeWidth="1" />
        <text x={L - 6} y={y(max) + 4} textAnchor="end">{qn(max) || 0}</text>
        {min < 0 ? <text x={L - 6} y={y(min)} textAnchor="end">{qn(min)}</text> : null}
        <text x={L - 6} y={y(0) + 4} textAnchor="end">0</text>
        {r.planned.map((v, i) => (v > 0 ? <rect key={i} x={x(i) - step * 0.28} width={step * 0.56} y={y(v)} height={Math.max(1, y(0) - y(v))} rx="3" fill="#2f6da1" opacity="0.85"><title>{`${mHead(months[i])}: ${qn(v)}`}</title></rect> : null))}
        {r.safety.some((v) => v > 0) ? <path d={line(r.safety)} fill="none" stroke="#d97706" strokeWidth="2" strokeDasharray="5 4" /> : null}
        <path d={line(r.before)} fill="none" stroke="#b42318" strokeWidth="2" />
        <path d={line(r.end)} fill="none" stroke="#102a43" strokeWidth="2" />
        {r.end.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="3" fill="#102a43"><title>{`${mHead(months[i])}: ${V("tồn cuối", "closing")} ${qn(v) || 0} · ${V("trước khi đặt", "before ordering")} ${qn(r.before[i]) || 0}`}</title></circle>)}
        {months.map((m, i) => <text key={m} x={x(i)} y={Hh - 4} textAnchor="middle">{mHead(m)}</text>)}
      </svg>
    </div>
  );
}

/** Havas BTP side panel (Louis 2026-12-29, variant B): warning level, months of cover, MOQ, order now, arrival month. */
function SetPanel({ r }: { r: MrpRec }) {
  const p: SetPlan | undefined = r.plan;
  if (!p) return <div className="mg-setpanel"><small className="mg-sp-none">{V("Chạy lại MRP để có cảnh báo theo bộ.", "Re-run MRP for the set warning.")}</small></div>;
  // Louis 2027-01-01 "rối mắt": two headline numbers, then the last 4 months as mini bars against the forecast average
  const arr = p.orderNowArrival ? String(p.orderNowArrival).slice(0, 7) : "", order = Number(p.orderNow) || 0;
  const nf1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
  const rec = r.recent || [], a = rec.length ? rec.reduce((x, y) => x + y.qty, 0) / rec.length : 0;
  const f = r.forecast.slice(1, 5), fa = f.length ? f.reduce((x, y) => x + y, 0) / f.length : 0, d = rec.length && fa ? (a - fa) / fa : null;
  const top = Math.max(1, fa, ...rec.map((x) => x.qty)) * 1.2;
  return (
    <div className="mg-setpanel sp">
      <div className="sp-kpis">
        <div className={`sp-k ${order > 0 ? "go" : ""}`}><span>{V("Cần đặt", "To order")}</span><b>{qn(order) || "0"}</b><small>{order > 0 && arr ? V(`bộ · về ${mHead(arr)}`, `sets · arrives ${mHead(arr)}`) : V("bộ", "sets")}</small></div>
        <div className="sp-k"><span title={V("Số tháng bán hết (tồn + hàng đang về)", "Months of cover (stock + on the way)")}>{V("Bán hết sau", "Cover")}</span><b>{p.monthsOfCover == null ? "∞" : nf1.format(p.monthsOfCover)}</b><small>{p.monthsOfCover == null ? V("quá kỳ kế hoạch", "beyond horizon") : V("tháng", "months")}</small></div>
      </div>
      {p.shortBeforeArrival ? <div className="sp-alert">{V(`Thiếu ${qn(p.shortBeforeArrival)} bộ trước khi hàng về`, `Short ${qn(p.shortBeforeArrival)} sets before arrival`)}</div> : null}
      {rec.length ? (
        <div className="sp-sales">
          <div className="sp-sh"><span>{V("Bán thực tế", "Actual sales")}</span>{d != null ? <em className={d < -0.2 || d > 0.2 ? "bad" : ""}>{d > 0 ? "+" : ""}{Math.round(d * 100)}% {V("so với forecast", "vs forecast")}</em> : null}</div>
          <div className="sp-bars" role="img" aria-label={rec.map((x) => `${mHead(x.month)} ${qn(x.qty) || 0}`).join(", ")}>
            {fa ? <i className="sp-fc" style={{ bottom: `${(fa / top) * 100}%` }} title={V(`Forecast TB 4 tháng tới: ${qn(fa)}`, `Forecast avg next 4 months: ${qn(fa)}`)} /> : null}
            {rec.map((x) => <span key={x.month} title={`${mHead(x.month)}: ${qn(x.qty) || 0}`}><b>{qn(x.qty) || "0"}</b><i style={{ height: `${Math.max(2, (x.qty / top) * 100)}%` }} /><small>{mHead(x.month)}</small></span>)}
          </div>
          <div className="sp-avg"><span>{V("TB thực tế", "Actual avg")} <b>{qn(a) || "0"}</b></span><span><i className="sp-fc-key" />{V("TB forecast", "Forecast avg")} <b>{qn(fa) || "0"}</b></span></div>
        </div>
      ) : null}
      <div className="sp-foot">MOQ {r.moq ? qn(r.moq) : "—"}{r.pack?.pcsPerBale ? ` · ${qn(r.pack.pcsPerBale)} ${V("bộ/kiện", "sets/bale")}` : ""}</div>
    </div>
  );
}

/** Havas BTP block header, like Louis's Excel: mattress, warning level and what to do, on one dark bar. */
function BtpHead({ r, span }: { r: MrpRec; span: number }) {
  const p = r.plan, lv = p ? LEVEL[p.level || "ok"] || LEVEL.ok : null;
  return (
    <tr className={`btp-head ${lv ? lv[2] : ""}`}><td colSpan={span}><span className="mg-stick">
      <strong>{r.code}</strong><small>{r.name}</small>
      {lv ? <span className={`mg-level ${lv[2]}`}>{V(lv[0], lv[1])}</span> : null}
      {p?.message ? <em>{setMsgText(p.message, lv ? lv[1] : "")}</em> : null}
    </span></td></tr>
  );
}

/** U148: the Run MRP control, also shown when there is no completed run yet. */
/** Louis 2027-01-01: a run in progress (this one or someone else's) shows a spinner, and the screen reloads by itself when it ends. */
// U241: a run cut off midway (tab closed) stays "running" in the DB; real runs take 30-50 s, so one older than 4 minutes counts as interrupted
const RUN_MAX_MS = 4 * 60000;
const runningRun = async (): Promise<string | null> => { const r = (await rest<any[]>("mrp_run?select=id,started_at,created_at&status=eq.running&order=created_at.desc&limit=1"))[0]; return r && Date.now() - new Date(r.started_at || r.created_at).getTime() < RUN_MAX_MS ? String(r.id) : null; };
const runState = async (id: string): Promise<{ status: string; age: number }> => { const r = (await rest<any[]>(`mrp_run?select=status,started_at,created_at&id=eq.${encodeURIComponent(id)}`))[0]; return r ? { status: String(r.status), age: Date.now() - new Date(r.started_at || r.created_at).getTime() } : { status: "missing", age: 0 }; };
export function RunMrpBar({ onRan }: { onRan: () => void }) {
  const [canRun, setCanRun] = useState(false), [runDate, setRunDate] = useState(todayIso()), [running, setRunning] = useState(false), [busy, setBusy] = useState<string | null>(null), [fetching, setFetching] = useState(false), [msg, setMsg] = useState(""), [warn, setWarn] = useState(false);
  useEffect(() => { void canRunMrp().then(setCanRun).catch(() => setCanRun(false)); void runningRun().then((id) => id && setBusy(id)).catch(() => undefined); }, []);
  useEffect(() => {
    if (!busy) return;
    let on = true;
    const t = setInterval(() => { void runState(busy).then(({ status, age }) => {
      if (!on) return;
      if (status === "running" && age < RUN_MAX_MS) return;
      setBusy(null);
      if (status === "completed") { setWarn(false); setMsg(V("Lần chạy MRP đã xong, đã tải kết quả mới.", "The MRP run finished and the new results were loaded.")); void loadNew(); }
      else if (status === "running") { setWarn(true); setMsg(V("Lần chạy MRP trước bị ngắt giữa chừng (quá 4 phút chưa xong). Kết quả đang hiện là của lần chạy xong gần nhất. Hãy bấm Chạy MRP lại.", "The previous MRP run was interrupted (not finished after 4 minutes). The results shown are from the last completed run. Press Run MRP again.")); }
      else { setWarn(true); setMsg(V("Lần chạy MRP không thành công. Kết quả đang hiện là của lần chạy xong gần nhất. Hãy bấm Chạy MRP lại.", "The MRP run failed. The results shown are from the last completed run. Press Run MRP again.")); }
    }).catch(() => undefined); }, 10000);
    return () => { on = false; clearInterval(t); };
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  // Louis 2027-01-01 "vòng tròn chạy xong là load xong": the spinner stops only once the new results are loaded
  const loadNew = async () => { setFetching(true); try { await loadFlow(true); } catch { /* the screen shows its own error */ } finally { setFetching(false); onRan(); } };
  const run = async () => {
    const ask = await runConfirmText(); if (ask && !window.confirm(ask)) return; /* U288 */
    setRunning(true); setWarn(false); setMsg(V("Đang chạy MRP… (khoảng 1 phút)", "Running MRP… (about a minute)"));
    try { const w = await runMrpNow(runDate); setWarn(!!w); setMsg(w || V("Đã chạy xong MRP, đã tải kết quả mới.", "MRP run finished, new results loaded.")); setFetching(true); setRunning(false); await loadNew(); }
    catch (e) { const m = e instanceof Error ? e.message : String(e); const id = await runningRun().catch(() => null); if (id) { setBusy(id); setMsg(""); } else { setWarn(true); setMsg(m); } }
    finally { setRunning(false); }
  };
  const spin = running || !!busy || fetching;
  return (
    <div className="mg-run">
      {spin ? <span className="mg-running" role="status"><Loader2 className="spin" />{fetching ? V("Đang tải kết quả MRP mới…", "Loading the new MRP results…") : running ? V("Đang chạy MRP… (khoảng 1 phút)", "Running MRP… (about a minute)") : V("Đang có lần chạy MRP chưa xong · tự tải lại khi xong", "An MRP run is in progress · reloads when done")}</span>
        : msg ? <small className={`mg-runmsg ${warn ? "warn" : ""}`} title={msg} role={warn ? "alert" : undefined}>{warn ? <TriangleAlert /> : null}{msg}</small> : null}
      {canRun ? <>
        <span className="date-echo"><input type="date" value={runDate} onChange={(e) => setRunDate(e.target.value)} disabled={spin} aria-label={V("Ngày chạy MRP", "MRP run date")} title={V("Ngày chạy MRP", "MRP run date")} />{runDate ? <small>{runDate.slice(8, 10)}/{runDate.slice(5, 7)}/{runDate.slice(0, 4)}</small> : null}</span>
        <button type="button" className="primary" onClick={run} disabled={spin} aria-busy={spin}>{spin ? <Loader2 className="spin" /> : <Play />}{spin ? V("Đang chạy…", "Running…") : V("Chạy MRP", "Run MRP")}</button>
      </> : <small className="mrp-note">{V("Chỉ planner / admin được chạy MRP.", "Only planners / admins can run MRP.")}</small>}
    </div>
  );
}

/** BTP screen: the Havas set parts in one mattress set, and how many the planned sets need. */
function SetParts({ parts, planned }: { parts: { code: string; name: string; uom: string; qty: number }[]; planned: number }) {
  if (!parts.length) return <div className="mrp-warn mg-nobtp"><TriangleAlert /><span>{V("Chưa có BOM BTP: nệm này đặt BTP Havas nhưng chưa có BOM chứa Cover / Foam Box Havas, nên chưa tách được chi tiết bộ. Bổ sung ở màn BOM.", "No BTP BOM: this mattress is ordered as Havas BTP but has no BOM with the Havas Cover / Foam Box, so the set contents are unknown. Add it on the BOM screen.")}</span><a href="#/bom">{V("Mở BOM", "Open BOM")}</a></div>;
  return (
    <div className="demand-pegging mg-setparts">
      <header><div><span>{V("CHI TIẾT BỘ BTP HAVAS", "HAVAS BTP SET CONTENTS")}</span><strong>{V(`${parts.length} chi tiết trong 1 bộ`, `${parts.length} parts per set`)}</strong></div></header>
      <div><table>
        <thead><tr><th>{V("Chi tiết", "Part")}</th><th>{V("SL / 1 bộ", "Qty per set")}</th><th>{V("Cho số bộ cần đặt", "For the sets to order")}</th></tr></thead>
        <tbody>{parts.map((p) => <tr key={p.code}><td><strong>{p.code}</strong><small>{p.name}</small></td><td>{qd(p.qty)} {p.uom}</td><td><strong>{qn(p.qty * planned)} {p.uom}</strong></td></tr>)}</tbody>
      </table></div>
    </div>
  );
}
