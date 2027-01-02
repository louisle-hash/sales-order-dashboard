// Tổng quan cung ứng (Louis 2027-01-02): a management report with several views instead of a detail list.
// Money to order by month / supplier / item group (supplier plans of the latest MRP run), stock cover and status per
// item (mrp_item_month of the same run), PO deadlines, and a detail table that every chart filters (drill-down).
// Tab "BTP Havas" = the former MRP tab "Tổng quan Havas" (moved here by Louis's request).
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlarmClock, Boxes, CalendarClock, CircleDollarSign, LayoutDashboard, PackageX, RefreshCw, Search, ShieldAlert, Truck, X } from "lucide-react";
import PlanStatusBar from "../../components/PlanStatusBar";
import { LoadError } from "../../components/ui";
import { isEn, monShort } from "../../lib/i18n";
import { loadFlow, peekFlow, storedFlow, type FlowData, type MrpRec } from "../../lib/mrpFlow";
import { cmpBySize } from "../../lib/supplyCommon";
import { planSnapshot, type PlanSnap, type SnapLine } from "../plan/planModule";
import HavasOverview from "./HavasOverview";
import { fromCurrentMonth } from "./MrpGrid";

const V = (vi: string, en: string) => (isEn() ? en : vi);
const nf = (d = 0) => new Intl.NumberFormat("en-US", { maximumFractionDigits: d, minimumFractionDigits: 0 });
const q0 = (v: number) => (Math.abs(v) < 1e-9 ? "–" : nf().format(Math.ceil(v - 1e-9)));
const usd = (v: number) => "$" + nf().format(Math.round(v));
const usdK = (v: number) => (Math.abs(v) >= 1e6 ? `$${nf(2).format(v / 1e6)}M` : Math.abs(v) >= 1e4 ? `$${nf(0).format(v / 1e3)}k` : usd(v));
const mHead = (m: string) => (isEn() ? `${monShort(Number(m.slice(5, 7)))} ${m.slice(2, 4)}` : `T${Number(m.slice(5, 7))}/${m.slice(2, 4)}`);
const dmy = (d: string) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "");

/* status of one item over its lead time (same words as the MRP grid; sets use the engine's level) */
type St = "short" | "order" | "below" | "ok" | "excess";
const ST: Record<St, { vi: string; en: string; color: string; tip: [string, string] }> = {
  short: { vi: "Thiếu trước khi hàng về", en: "Short before arrival", color: "#c73737", tip: ["Tồn + hàng đang về không đủ trong thời gian chờ hàng (lead time): đặt mới cũng không kịp", "Stock + on the way runs out within the lead time: a new order cannot arrive in time"] },
  order: { vi: "Cần đặt kỳ này", en: "Order this period", color: "#2f6da1", tip: ["MRP đề xuất đặt PO trong kỳ này", "MRP proposes a PO this period"] },
  below: { vi: "Dưới tồn an toàn", en: "Below safety stock", color: "#d97706", tip: ["Chưa hết hàng nhưng xuống dưới tồn an toàn trong lead time", "Not out of stock but below safety stock within the lead time"] },
  ok: { vi: "Đủ hàng", en: "Enough stock", color: "#139c8c", tip: ["Đủ hàng, chưa cần đặt kỳ này", "Enough stock, nothing to order this period"] },
  excess: { vi: "Dư / không có nhu cầu", en: "Excess / no demand", color: "#7c5aa6", tip: ["Tồn + đang về đủ bán hơn lead time + 3 tháng, hoặc còn tồn mà không có nhu cầu", "Stock + on the way lasts longer than lead time + 3 months, or stock with no demand"] },
};
const ST_ORDER: St[] = ["short", "order", "below", "ok", "excess"];
const LEVEL_ST: Record<string, St> = { short_before_arrival: "short", order: "order", order_review: "order", below_ss_covered: "below", excess: "excess", ok: "ok" };
/* months of cover buckets: stock + on the way ÷ coming demand */
const BUCKETS: { k: string; vi: string; en: string; color: string; lo: number; hi: number }[] = [
  { k: "b0", vi: "< 1", en: "< 1", color: "#c73737", lo: -1, hi: 1 },
  { k: "b1", vi: "1–2", en: "1–2", color: "#d97706", lo: 1, hi: 2 },
  { k: "b2", vi: "2–3", en: "2–3", color: "#e8a94b", lo: 2, hi: 3 },
  { k: "b3", vi: "3–6", en: "3–6", color: "#139c8c", lo: 3, hi: 6 },
  { k: "b6", vi: "6–12", en: "6–12", color: "#2f6da1", lo: 6, hi: 12 },
  { k: "b12", vi: "> 12", en: "> 12", color: "#7c5aa6", lo: 12, hi: 1e9 },
];

interface Item { r: MrpRec; st: St; stock: number; onWay: number; avg: number; cover: number | null; runOut: string; bucket: string; orderQty: number; orderVal: number; orderBy: string; noDemand: boolean }
interface Filter { supplier?: string; group?: string; st?: St; bucket?: string; month?: string }

function classify(r: MrpRec, H: string[], firmVal: Map<string, number>): Item {
  const L = Math.max(1, Math.ceil((r.leadTime || 0) / 30));
  const stock = r.opening[0] || 0, onWay = r.receipts.reduce((t, v) => t + v, 0), dem = r.gross;
  const totalDem = dem.reduce((t, v) => t + v, 0), noDemand = totalDem < 1e-9;
  const f3 = dem.slice(0, 3), avg = f3.length ? f3.reduce((t, v) => t + v, 0) / f3.length : 0;
  // cover: months until stock + receipts (as they land) fall below zero
  let cover: number | null = null, runOut = "", bal = stock;
  if (!noDemand) {
    cover = H.length;
    for (let i = 0; i < H.length; i++) {
      bal += r.receipts[i] || 0;
      const d = dem[i] || 0;
      if (bal - d < -1e-9) { cover = i + (d > 0 ? Math.max(0, bal) / d : 0); runOut = H[i]; break; }
      bal -= d;
    }
  }
  const firm = r.zone.map((z, i) => (z === "firm" ? r.planned[i] || 0 : 0)).reduce((t, v) => t + v, 0);
  const iFirm = r.zone.findIndex((z, i) => z === "firm" && (r.planned[i] || 0) > 0);
  let st: St;
  if (r.isSet && r.plan?.level) st = LEVEL_ST[r.plan.level] || "ok";
  else if (r.before.slice(0, L).some((v) => v < -1e-9)) st = "short";
  else if (firm > 0) st = "order";
  else if (r.before.slice(0, L).some((v, i) => v < (r.safety[i] || 0) - 1e-9)) st = "below";
  else if ((noDemand && stock + onWay > 0) || (cover != null && cover > L + 3 && !runOut)) st = "excess";
  else st = "ok";
  const orderQty = r.isSet ? Number(r.plan?.orderNow) || firm : firm;
  const bucket = cover == null ? "" : (BUCKETS.find((b) => cover! >= b.lo && cover! < b.hi) || BUCKETS[BUCKETS.length - 1]).k;
  return { r, st, stock, onWay, avg, cover, runOut, bucket, orderQty, orderVal: firmVal.get(`${r.supplier}|${r.code}`.toUpperCase()) || 0, orderBy: iFirm >= 0 ? r.orderBy[iFirm] || "" : "", noDemand };
}

export default function SupplyReport() {
  const [view, setView] = useState<"all" | "havas">(() => (/tong-quan\/havas/.test(location.hash) ? "havas" : "all"));
  useEffect(() => { const f = () => setView(/tong-quan\/havas/.test(location.hash) ? "havas" : "all"); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  const go = (v: "all" | "havas") => { setView(v); history.replaceState(null, "", v === "havas" ? "#/tong-quan/havas" : "#/tong-quan"); };

  const cached = peekFlow();
  const [flow, setFlow] = useState<FlowData | null>(cached ?? null), [snap, setSnap] = useState<PlanSnap | null>(null);
  const [err, setErr] = useState(""), [snapErr, setSnapErr] = useState(""), [loading, setLoading] = useState(cached === undefined), [reload, setReload] = useState({ n: 0, force: false });
  useEffect(() => {
    let on = true; setErr("");
    void (async () => {
      if (peekFlow() === undefined) { const s = await storedFlow(); if (on && s !== undefined) { setFlow(s); setLoading(false); } }
      try { const d = await loadFlow(reload.force); if (on) setFlow(d); } catch (e) { if (on) setErr(e instanceof Error ? e.message : String(e)); } finally { if (on) setLoading(false); }
    })();
    planSnapshot(reload.force).then((s) => { if (on) { setSnap(s); setSnapErr(""); } }).catch((e) => on && setSnapErr(e instanceof Error ? e.message : String(e)));
    return () => { on = false; };
  }, [reload]);
  useEffect(() => {
    const f = () => setReload((r) => ({ n: r.n + 1, force: false }));
    const g = () => planSnapshot().then((s) => { setSnap(s); setSnapErr(""); }).catch(() => undefined);
    addEventListener("planning-data-changed", f); addEventListener("plan-run-finished", f); addEventListener("plan-data-loaded", g);
    return () => { removeEventListener("planning-data-changed", f); removeEventListener("plan-run-finished", f); removeEventListener("plan-data-loaded", g); };
  }, []);

  const data = useMemo(() => (flow ? fromCurrentMonth(flow) : null), [flow]);
  const lines = useMemo(() => (snap?.plans || []).flatMap((p) => p.lines.map((l) => ({ ...l, supplier: p.name }))), [snap]);
  const firmVal = useMemo(() => { const m = new Map<string, number>(); for (const l of lines) if (l.zone === "firm") { const k = `${l.supplier}|${l.code}`.toUpperCase(); m.set(k, (m.get(k) || 0) + l.val); } return m; }, [lines]);
  const items = useMemo<Item[]>(() => (data ? data.recs.filter((r) => r.gross.some((v) => v > 0) || (r.opening[0] || 0) > 0 || r.receipts.some((v) => v > 0) || r.planned.some((v) => v > 0)).map((r) => classify(r, data.months, firmVal)) : []), [data, firmVal]);

  const [flt, setFlt] = useState<Filter>({});
  const [by, setBy] = useState<"supplier" | "group">("supplier");
  const toggle = (k: keyof Filter, v: string) => setFlt((f) => ({ ...f, [k]: f[k] === v ? undefined : v }));

  /* money: arrival months of the next 12 months, split PO this period vs forecast sent to suppliers */
  const lineOk = (l: SnapLine & { supplier: string }) => (!flt.supplier || l.supplier === flt.supplier) && (!flt.group || (l.group || V("Chưa phân nhóm", "No group")) === flt.group);
  const months = useMemo(() => [...new Set(lines.map((l) => l.month))].sort().slice(0, 12), [lines]);
  const byMonth = useMemo(() => months.map((m) => { const x = { m, label: mHead(m), firm: 0, fc: 0 }; for (const l of lines) if (l.month === m && lineOk(l)) { if (l.zone === "firm") x.firm += l.val; else x.fc += l.val; } return x; }), [months, lines, flt.supplier, flt.group]); // eslint-disable-line react-hooks/exhaustive-deps
  const six = new Set(months.slice(0, 6));
  const byDim = useMemo(() => {
    const m = new Map<string, { k: string; firm: number; fc: number; other?: boolean }>();
    for (const l of lines) {
      if (!six.has(l.month)) continue;
      if (by === "supplier" ? flt.group && (l.group || V("Chưa phân nhóm", "No group")) !== flt.group : flt.supplier && l.supplier !== flt.supplier) continue;
      const k = by === "supplier" ? l.supplier : l.group || V("Chưa phân nhóm", "No group"), e = m.get(k) || { k, firm: 0, fc: 0 };
      if (l.zone === "firm") e.firm += l.val; else e.fc += l.val; m.set(k, e);
    }
    const all = [...m.values()].sort((a, b) => b.firm + b.fc - (a.firm + a.fc));
    if (all.length <= 12) return all;
    const rest = all.slice(11);
    return [...all.slice(0, 11), { k: V(`Khác (${rest.length})`, `Other (${rest.length})`), firm: rest.reduce((t, x) => t + x.firm, 0), fc: rest.reduce((t, x) => t + x.fc, 0), other: true }];
  }, [lines, by, flt.supplier, flt.group, months]); // eslint-disable-line react-hooks/exhaustive-deps

  /* item views */
  const itemOk = (x: Item, skip?: keyof Filter) => (skip === "supplier" || !flt.supplier || x.r.supplier === flt.supplier) && (skip === "group" || !flt.group || (x.r.group || V("Chưa phân nhóm", "No group")) === flt.group) && (skip === "st" || !flt.st || x.st === flt.st) && (skip === "bucket" || !flt.bucket || x.bucket === flt.bucket) && (skip === "month" || !flt.month || x.runOut === flt.month);
  const cover = useMemo(() => BUCKETS.map((b) => ({ ...b, label: V(b.vi, b.en), n: items.filter((x) => x.bucket === b.k && itemOk(x, "bucket")).length })), [items, flt]); // eslint-disable-line react-hooks/exhaustive-deps
  const noDem = items.filter((x) => x.noDemand && itemOk(x, "bucket")).length;
  const groups = useMemo(() => {
    const m = new Map<string, Record<St, number> & { g: string; n: number }>();
    for (const x of items) { if (!itemOk(x, "group")) continue; const g = x.r.group || V("Chưa phân nhóm", "No group"); const e = m.get(g) || { g, n: 0, short: 0, order: 0, below: 0, ok: 0, excess: 0 }; e[x.st]++; e.n++; m.set(g, e); }
    const all = [...m.values()].sort((a, b) => b.short + b.order - (a.short + a.order) || b.n - a.n);
    if (all.length <= 12) return all;
    const rest = all.slice(11), o: any = { g: V(`Khác (${rest.length} nhóm)`, `Other (${rest.length} groups)`), n: 0, short: 0, order: 0, below: 0, ok: 0, excess: 0, other: true };
    for (const r of rest) for (const k of ["n", ...ST_ORDER] as const) o[k] += r[k];
    return [...all.slice(0, 11), o];
  }, [items, flt]); // eslint-disable-line react-hooks/exhaustive-deps
  const runOuts = useMemo(() => (data ? data.months.slice(0, 12).map((m) => ({ m, label: mHead(m), short: items.filter((x) => x.runOut === m && x.st === "short" && itemOk(x, "month")).length, later: items.filter((x) => x.runOut === m && x.st !== "short" && itemOk(x, "month")).length })) : []), [data, items, flt]); // eslint-disable-line react-hooks/exhaustive-deps

  const price = useMemo(() => {
    const f = lines.filter((l) => l.zone === "firm" || six.has(l.month)), none = f.filter((l) => l.price === "none");
    const bySup = new Map<string, number>(); for (const l of none) bySup.set(l.supplier, (bySup.get(l.supplier) || 0) + 1);
    const top = [...bySup.entries()].sort((a, b) => b[1] - a[1])[0];
    const keyOf = (l: SnapLine & { supplier: string }) => `${l.supplier}|${l.code}`;
    return { none: none.length, noneQty: none.reduce((t, l) => t + l.qty, 0), noneSup: top && top[1] >= none.length / 2 ? top[0] : "", partial: new Set(f.filter((l) => l.price === "partial").map(keyOf)).size, incomplete: new Set(f.filter((l) => l.incomplete).map(keyOf)).size, firmNone: new Set(lines.filter((l) => l.zone === "firm" && l.price !== "ok").map(keyOf)) };
  }, [lines, months]); // eslint-disable-line react-hooks/exhaustive-deps
  const priceMiss = useMemo(() => { const m = new Map<string, string>(); for (const l of lines) if (l.zone === "firm" && l.price !== "ok") { const k = `${l.supplier}|${l.code}`.toUpperCase(); if (m.get(k) !== "none") m.set(k, l.price); } return m; }, [lines]);
  const noSup = useMemo(() => (data ? data.mats.filter((m) => m.noSupplier && m.demand.some((v) => v > 0)) : []), [data]);
  const active = !!(flt.supplier || flt.group || flt.st || flt.bucket || flt.month);
  const k = useMemo(() => {
    const firm = lines.filter((l) => l.zone === "firm"), sixV = lines.filter((l) => six.has(l.month)).reduce((t, l) => t + l.val, 0);
    const plans = snap?.plans || [], over = plans.filter((p) => p.deadline.k === "over"), soon = plans.filter((p) => p.deadline.k === "soon");
    const next = plans.filter((p) => p.firm && p.deadline.k !== "sent" && p.lines.some((l) => l.zone === "firm")).sort((a, b) => a.firm!.orderByDate.localeCompare(b.firm!.orderByDate))[0];
    const cnt = (s: St) => items.filter((x) => x.st === s).length, ordered = items.filter((x) => x.orderQty > 0).length;
    const withDem = items.filter((x) => x.cover != null).map((x) => x.cover!).sort((a, b) => a - b);
    return { firmVal: firm.reduce((t, l) => t + l.val, 0), firmSup: new Set(firm.map((l) => l.supplier)).size, firmItems: new Set(firm.map((l) => l.code)).size, noCost: firm.filter((l) => !l.cost).length, sixV, over, soon, next, short: cnt("short"), below: cnt("below"), order: cnt("order"), excess: cnt("excess"), ordered, median: withDem.length ? withDem[Math.floor(withDem.length / 2)] : null, under1: withDem.filter((c) => c < 1).length, onWay: items.filter((x) => x.onWay > 0).length };
  }, [lines, snap, items, months]); // eslint-disable-line react-hooks/exhaustive-deps

  const headline = !data ? "" : k.over.length ? V(`${k.over.length} nhà cung cấp đã quá hạn đặt PO · ${k.short} mã sẽ thiếu trước khi hàng về`, `${k.over.length} suppliers are past their PO deadline · ${k.short} items short before arrival`)
    : k.short ? (snap ? V(`${k.short} mã sẽ thiếu hàng trước khi kịp về · cần đặt ${usdK(k.firmVal)} kỳ này`, `${k.short} items run short before goods can arrive · ${usdK(k.firmVal)} to order this period`) : V(`${k.short} mã sẽ thiếu hàng trước khi kịp về`, `${k.short} items run short before goods can arrive`))
    : !snap ? V("Tổng quan cung ứng", "Supply overview") /* U307: no amount until the plans load */
    : V(`Cần đặt ${usdK(k.firmVal)} kỳ này cho ${k.firmSup} nhà cung cấp`, `${usdK(k.firmVal)} to order this period from ${k.firmSup} suppliers`);
  const headNote = price.firmNone.size && headline ? V(` (chưa tính ${price.firmNone.size} mã/bộ chưa có giá)`, ` (excl. ${price.firmNone.size} unpriced items/sets)`) : "";

  const havasN = data ? data.recs.filter((r) => r.isSet).length : 0;
  return (
    <div className="srp">
      <PlanStatusBar />
      <section className="srp-head">
        <div>
          <span>{V("HOẠCH ĐỊNH CUNG ỨNG · BÁO CÁO QUẢN TRỊ", "SUPPLY PLANNING · MANAGEMENT REPORT")}{data ? V(` · MRP ngày ${dmy(data.runDate)}`, ` · MRP run ${dmy(data.runDate)}`) : ""}{data?.versionName ? ` · Forecast ${data.versionName}` : ""}</span>
          <h2>{view === "havas" ? V("BTP Havas: tồn, đang về và cần đặt theo bộ nệm", "Havas BTP: stock, on the way and orders per mattress set") : headline + headNote || V("Tổng quan cung ứng", "Supply overview")}</h2>
        </div>
        <nav className="srp-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={view === "all"} className={view === "all" ? "on" : ""} onClick={() => go("all")}><LayoutDashboard />{V("Toàn cảnh", "Overview")}</button>
          <button type="button" role="tab" aria-selected={view === "havas"} className={view === "havas" ? "on" : ""} onClick={() => go("havas")}><Boxes />{V("BTP Havas (bộ nệm)", "Havas BTP (sets)")}{havasN ? <b>{havasN}</b> : null}</button>
          <button type="button" className="srp-reload" onClick={() => setReload((r) => ({ n: r.n + 1, force: true }))} disabled={loading} title={V("Dữ liệu chỉ tải lại khi có thay đổi. Bấm để tải lại ngay.", "Data reloads only when it changed. Press to reload now.")}><RefreshCw className={loading ? "spin" : ""} />{V("Tải lại", "Reload")}</button>
        </nav>
      </section>

      {err ? <LoadError what={V("Không tải được kết quả MRP", "MRP results did not load")} error={err} onRetry={() => setReload((r) => ({ n: r.n + 1, force: true }))} /> : null}
      {loading && !data ? <div className="demand-empty"><RefreshCw className="spin" /><strong>{V("Đang tải báo cáo…", "Loading the report…")}</strong></div> : null}
      {!loading && !data && !err ? <div className="demand-empty"><LayoutDashboard /><strong>{V("Chưa có lần chạy MRP hoàn tất", "No completed MRP run yet")}</strong><span>{V("Vào MRP và bấm Chạy MRP để có báo cáo.", "Open MRP and press Run MRP to get the report.")}</span></div> : null}

      {data && view === "havas" ? <HavasOverview data={data} /> : null}
      {data && view === "all" ? (
        <>
          <div className="srp-kpis">
            <Kpi icon={CircleDollarSign} label={V("Tiền hàng PO kỳ này", "PO value this period")} tone={price.firmNone.size ? "blue warnp" : "blue"} value={snap ? usd(k.firmVal) + (price.firmNone.size ? "+" : "") : "…"} note={snap ? (price.firmNone.size ? V(`chưa tính ${price.firmNone.size} mã/bộ chưa đủ giá · `, `excl. ${price.firmNone.size} items/sets not fully priced · `) : "") + V(`${k.firmSup} NCC · ${k.firmItems} mã${k.noCost ? ` · ${k.noCost} dòng chưa có giá` : ""}`, `${k.firmSup} suppliers · ${k.firmItems} items${k.noCost ? ` · ${k.noCost} lines without price` : ""}`) : ""} />
            <Kpi icon={CalendarClock} label={V("Tiền hàng 6 tháng tới", "Next 6 months value")} tone={price.none ? "warnp" : ""} value={snap ? usd(k.sixV) + (price.none ? "+" : "") : "…"} note={price.none ? V(`chưa tính ${price.none} dòng chưa có giá`, `excl. ${price.none} unpriced lines`) : V("PO kỳ này + forecast gửi NCC", "PO this period + forecast sent to suppliers")} />
            <Kpi tone={k.over.length ? "red" : k.soon.length ? "amber" : ""} icon={AlarmClock} label={V("Hạn đặt PO", "PO deadline")} value={!snap ? "…" : k.over.length ? V(`${k.over.length} NCC quá hạn`, `${k.over.length} overdue`) : k.next?.firm ? dmy(k.next.firm.orderByDate) : "–"} note={!snap ? "" : k.next ? `${k.next.name} · ${k.next.deadline.txt.toLowerCase()}` : V("Không còn PO chờ gửi", "No PO waiting")} onClick={() => (location.hash = "#/purchase-order")} />
            <Kpi tone={k.short ? "red" : ""} icon={PackageX} label={V("Thiếu trước khi hàng về", "Short before arrival")} value={`${k.short}`} note={V("mã · đặt mới cũng không kịp", "items · a new order is too late")} active={flt.st === "short"} onClick={() => toggle("st", "short")} />
            <Kpi tone={k.below ? "amber" : ""} icon={ShieldAlert} label={V("Dưới tồn an toàn", "Below safety stock")} value={`${k.below}`} note={V(`mã · ${k.ordered} mã có PO kỳ này`, `items · ${k.ordered} with a PO this period`)} active={flt.st === "below"} onClick={() => toggle("st", "below")} />
            <Kpi icon={Truck} label={V("Tồn kho đủ bán (trung vị)", "Stock cover (median)")} value={k.median == null ? "–" : V(`${nf(1).format(k.median)} tháng`, `${nf(1).format(k.median)} mo`)} note={V(`${k.under1} mã < 1 tháng · ${k.onWay} mã có hàng đang về`, `${k.under1} items < 1 month · ${k.onWay} with goods on the way`)} />
          </div>
          {snapErr ? <div className="hvo-warn" role="alert">{V(`Không tải được kế hoạch đặt hàng NCC (${snapErr}), nên chưa có số tiền hàng.`, `The supplier order plans did not load (${snapErr}), so order values are missing.`)}<button type="button" className="secondary" onClick={() => setReload((r) => ({ n: r.n + 1, force: true }))}>{V("Thử lại", "Retry")}</button></div> : null}
          {price.none || price.partial || price.incomplete ? <div className="srp-warn" role="note"><CircleDollarSign /><span>{V(`Tiền hàng đang thấp hơn thực tế: ${price.none} dòng đặt hàng chưa có giá (${nf().format(price.noneQty)} sp/bộ${price.noneSup ? `, chủ yếu ${price.noneSup}` : ""})${price.partial ? `, ${price.partial} bộ mới có giá một phần linh kiện` : ""}${price.incomplete ? `, ${price.incomplete} bộ Havas thiếu Cover hoặc Foam Box trong BOM` : ""}. Nhập giá mua ở MRP → Lead time & chính sách NCC.`, `Values are understated: ${price.none} order lines have no price (${nf().format(price.noneQty)} units${price.noneSup ? `, mostly ${price.noneSup}` : ""})${price.partial ? `, ${price.partial} sets priced on some parts only` : ""}${price.incomplete ? `, ${price.incomplete} Havas sets lack a Cover or Foam Box in the BOM` : ""}. Enter purchase prices in MRP → Lead time & supplier policy.`)}</span><a href="#/mrp/policy">{V("Nhập giá", "Enter prices")}</a></div> : null}
          {noSup.length ? <div className="srp-warn amber" role="note"><PackageX /><span>{V(`${noSup.length} mã NVL có nhu cầu nhưng chưa có nhà cung cấp nên không có trong báo cáo (không có số đặt, không có tiền hàng).`, `${noSup.length} materials have demand but no supplier, so they are not in this report (no orders, no value).`)}</span><a href="#/mrp/demand">{V("Xem ở MRP", "See in MRP")}</a></div> : null}
          {active ? <div className="srp-fbar"><span>{V("Đang lọc:", "Filtered:")}</span><FilterChips flt={flt} setFlt={setFlt} /><small>{V("Chỉ số đầu trang luôn tính toàn bộ. Lọc NCC / nhóm hàng áp cho mọi biểu đồ và bảng; lọc tình trạng, số tháng đủ bán, tháng hết hàng chỉ áp cho biểu đồ tồn kho và bảng chi tiết.", "The KPIs above always count everything. Supplier / group filters apply to every chart and the table; status, cover and run-out filters apply to the stock charts and the table only.")}</small></div> : null}

          <div className="srp-grid">
            <Panel cls="span8" title={V("Tiền hàng cần đặt theo tháng hàng về", "Order value by arrival month")} sub={V(`PO kỳ này (đậm) và forecast gửi NCC (nhạt), 12 tháng tới. Lọc theo NCC hoặc nhóm hàng ở các biểu đồ bên dưới.${price.none ? " Chưa tính các dòng chưa có giá." : ""}`, "PO this period (dark) and forecast sent to suppliers (light), next 12 months.")}
              legend={[["#163e6c", V("PO kỳ này", "PO this period")], ["#9ec1e0", V("Forecast gửi NCC", "Forecast to suppliers")]]}>
              <ResponsiveContainer width="100%" height={230}>
                <BarChart data={byMonth} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="22%">
                  <CartesianGrid vertical={false} stroke="#e6ecf2" />
                  <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "#c9d5e1" }} interval={0} tick={{ fontSize: 10 }} />
                  <YAxis tickFormatter={usdK} tickLine={false} axisLine={false} width={52} />
                  <Tooltip cursor={{ fill: "#eef3f8" }} content={<MoneyTip />} />
                  <Bar dataKey="firm" stackId="a" fill="#163e6c" stroke="#fff" strokeWidth={1} name={V("PO kỳ này", "PO this period")} />
                  <Bar dataKey="fc" stackId="a" fill="#9ec1e0" stroke="#fff" strokeWidth={1} radius={[4, 4, 0, 0]} name={V("Forecast gửi NCC", "Forecast to suppliers")} />
                </BarChart>
              </ResponsiveContainer>
            </Panel>

            <Panel cls="span4" title={V("Hạn đặt PO theo nhà cung cấp", "PO deadlines by supplier")} sub={V("NCC có PO kỳ này, hạn gần nhất trước", "Suppliers with a PO this period, nearest first")}>
              <ol className="srp-dl">
                {(snap?.plans || []).filter((p) => p.lines.some((l) => l.zone === "firm")).sort((a, b) => (a.firm?.orderByDate || "9").localeCompare(b.firm?.orderByDate || "9")).map((p) => {
                  const v = p.lines.filter((l) => l.zone === "firm").reduce((t, l) => t + l.val, 0);
                  return (
                    <li key={p.id} className={`dl-${p.deadline.k} ${flt.supplier === p.name ? "on" : ""}`}>
                      <button type="button" onClick={() => toggle("supplier", p.name)} title={V("Lọc báo cáo theo NCC này", "Filter the report by this supplier")}>
                        <b>{p.name}</b><small>{V(`PO ${p.firm ? mHead(p.firm.month) : ""} · LT ${p.leadTime} ngày`, `PO ${p.firm ? mHead(p.firm.month) : ""} · LT ${p.leadTime} d`)}</small>
                        <span className="dl-v">{usdK(v)}{p.lines.some((l) => l.zone === "firm" && l.price !== "ok") ? <em title={V(`${p.lines.filter((l) => l.zone === "firm" && l.price !== "ok").length} dòng PO kỳ này chưa có đủ giá, số tiền đang thấp hơn thực tế`, "Some PO lines have no full price, so the value is understated")}>{V(" + chưa có giá", " + unpriced")}</em> : null}</span><span className="dl-chip">{p.deadline.txt}</span>
                      </button>
                    </li>
                  );
                })}
                {snap && !snap.plans.some((p) => p.lines.some((l) => l.zone === "firm")) ? <li className="srp-none">{V("Kỳ này không có PO cần đặt.", "No PO to place this period.")}</li> : null}
                {!snap && !snapErr ? <li className="srp-none">{V("Đang tải…", "Loading…")}</li> : null}
              </ol>
              <a className="srp-link" href="#/purchase-order">{V("Mở Purchase Order →", "Open Purchase Order →")}</a>
            </Panel>

            <Panel cls="span6" title={by === "supplier" ? V("Tiền hàng 6 tháng tới theo nhà cung cấp", "Next 6 months value by supplier") : V("Tiền hàng 6 tháng tới theo nhóm hàng", "Next 6 months value by item group")} sub={V(`Bấm một thanh để lọc các biểu đồ và bảng chi tiết.${price.none ? " Chưa tính các dòng chưa có giá." : ""}`, `Click a bar to filter the charts and the detail table.${price.none ? " Unpriced lines not counted." : ""}`)}
              right={<div className="srp-seg"><button type="button" className={by === "supplier" ? "on" : ""} onClick={() => setBy("supplier")}>{V("Theo NCC", "By supplier")}</button><button type="button" className={by === "group" ? "on" : ""} onClick={() => setBy("group")}>{V("Theo nhóm hàng", "By group")}</button></div>}>
              <ResponsiveContainer width="100%" height={Math.max(160, byDim.length * 24 + 24)}>
                <BarChart data={byDim} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }} barCategoryGap="20%">
                  <CartesianGrid horizontal={false} stroke="#e6ecf2" />
                  <XAxis type="number" tickFormatter={usdK} tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="k" width={150} tickLine={false} axisLine={false} tick={{ fontSize: 10 }} interval={0} />
                  <Tooltip cursor={{ fill: "#eef3f8" }} content={<MoneyTip />} />
                  <Bar dataKey="firm" stackId="a" fill="#163e6c" stroke="#fff" strokeWidth={1} cursor="pointer" onClick={(d: any) => { if (!d.other) toggle(by, d.k); }} name={V("PO kỳ này", "PO this period")}>
                    {byDim.map((d) => <Cell key={d.k} fillOpacity={(by === "supplier" ? flt.supplier : flt.group) && (by === "supplier" ? flt.supplier : flt.group) !== d.k ? 0.35 : 1} />)}
                  </Bar>
                  <Bar dataKey="fc" stackId="a" fill="#9ec1e0" stroke="#fff" strokeWidth={1} radius={[0, 4, 4, 0]} cursor="pointer" onClick={(d: any) => { if (!d.other) toggle(by, d.k); }} name={V("Forecast gửi NCC", "Forecast to suppliers")}>
                    {byDim.map((d) => <Cell key={d.k} fillOpacity={(by === "supplier" ? flt.supplier : flt.group) && (by === "supplier" ? flt.supplier : flt.group) !== d.k ? 0.35 : 1} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Panel>

            <Panel cls="span6" title={V("Tồn kho đủ bán bao nhiêu tháng (số tháng)", "Months of stock cover")} sub={V(`Số mã theo (tồn + hàng đang về) ÷ nhu cầu sắp tới${noDem ? ` · ${noDem} mã còn tồn nhưng không có nhu cầu` : ""}. Bấm cột để lọc.`, `Items by (stock + on the way) ÷ coming demand${noDem ? ` · ${noDem} items with stock but no demand` : ""}. Click to filter.`)}>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={cover} margin={{ top: 14, right: 8, left: 0, bottom: 0 }} barCategoryGap="18%">
                  <CartesianGrid vertical={false} stroke="#e6ecf2" />
                  <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "#c9d5e1" }} interval={0} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={34} />
                  <Tooltip cursor={{ fill: "#eef3f8" }} labelFormatter={(l: any) => `${l} ${V("tháng", "months")}`} formatter={(v: any) => [`${nf().format(Number(v))} ${V("mã", "items")}`, V("Số mã", "Items")]} />
                  <Bar dataKey="n" radius={[4, 4, 0, 0]} cursor="pointer" onClick={(d: any) => toggle("bucket", d.k)} label={{ position: "top", fontSize: 10, fill: "#334e68" }}>
                    {cover.map((b) => <Cell key={b.k} fill={b.color} fillOpacity={flt.bucket && flt.bucket !== b.k ? 0.3 : 1} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Panel>

            <Panel cls="span7" title={V("Tình trạng tồn kho theo nhóm hàng", "Stock status by item group")} sub={V("Số mã trong mỗi nhóm: thiếu / cần đặt / dưới tồn an toàn / đủ / dư. Bấm một đoạn để lọc.", "Items per group by status. Click a segment to filter.")}
              legend={ST_ORDER.map((s) => [ST[s].color, V(ST[s].vi, ST[s].en)] as [string, string])}>
              <ResponsiveContainer width="100%" height={Math.max(160, groups.length * 24 + 24)}>
                <BarChart data={groups} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }} barCategoryGap="20%">
                  <CartesianGrid horizontal={false} stroke="#e6ecf2" />
                  <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="g" width={150} tickLine={false} axisLine={false} tick={{ fontSize: 10 }} interval={0} />
                  <Tooltip cursor={{ fill: "#eef3f8" }} content={<StatusTip />} />
                  {ST_ORDER.map((s, i) => (
                    <Bar key={s} dataKey={s} stackId="s" fill={ST[s].color} stroke="#fff" strokeWidth={1} radius={i === ST_ORDER.length - 1 ? [0, 4, 4, 0] : undefined} cursor="pointer" name={V(ST[s].vi, ST[s].en)} onClick={(d: any) => !d.other && setFlt((f) => (f.group === d.g && f.st === s ? { ...f, group: undefined, st: undefined } : { ...f, group: d.g, st: s }))}>
                      {groups.map((g) => <Cell key={g.g} fillOpacity={(flt.st && flt.st !== s) || (flt.group && flt.group !== g.g) ? 0.3 : 1} />)}
                    </Bar>
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </Panel>

            <Panel cls="span5" title={V("Tháng hết hàng dự kiến", "Expected run-out month")} sub={V("Số mã hết tồn trong tháng (đã tính hàng đang về, chưa tính đơn mới). Đỏ: rơi vào lead time.", "Items whose stock runs out that month (with goods on the way, before new orders). Red: inside the lead time.")}
              legend={[["#c73737", V("Trong lead time (không kịp)", "Inside lead time")], ["#e8a94b", V("Còn kịp đặt", "Still time to order")]]}>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={runOuts} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="22%">
                  <CartesianGrid vertical={false} stroke="#e6ecf2" />
                  <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "#c9d5e1" }} interval={0} tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={30} />
                  <Tooltip cursor={{ fill: "#eef3f8" }} />
                  <Bar dataKey="short" stackId="r" fill="#c73737" stroke="#fff" strokeWidth={1} cursor="pointer" name={V("Trong lead time", "Inside lead time")} onClick={(d: any) => toggle("month", d.m)}>
                    {runOuts.map((x) => <Cell key={x.m} fillOpacity={flt.month && flt.month !== x.m ? 0.3 : 1} />)}
                  </Bar>
                  <Bar dataKey="later" stackId="r" fill="#e8a94b" stroke="#fff" strokeWidth={1} radius={[4, 4, 0, 0]} cursor="pointer" name={V("Còn kịp đặt", "Still time to order")} onClick={(d: any) => toggle("month", d.m)}>
                    {runOuts.map((x) => <Cell key={x.m} fillOpacity={flt.month && flt.month !== x.m ? 0.3 : 1} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Panel>
          </div>

          <DetailTable items={items.filter((x) => itemOk(x))} flt={flt} setFlt={setFlt} priceMiss={priceMiss} />
          <p className="srp-foot">{V(`Nguồn: lần chạy MRP ngày ${dmy(data.runDate)} (chỉ tính tồn ở kho WC-Stock, WC-Receiving, WC-Material, MNX-Stock) và kế hoạch đặt hàng NCC của lần chạy đó. Tiền hàng = số lượng × đơn giá trong chính sách NCC. Báo cáo gồm các mã có trong lần chạy MRP; mã còn tồn nhưng không nằm trong MRP xem ở màn Tồn kho.`, `Source: MRP run of ${dmy(data.runDate)} (stock in WC-Stock, WC-Receiving, WC-Material, MNX-Stock only) and its supplier order plans. Value = quantity × supplier policy price. Only items in the MRP run are included; stocked items outside MRP are on the Inventory screen.`)}{data.hidden.length ? V(` Các tháng đã qua (${data.hidden.map(mHead).join(", ")}) không hiện.`, ` Past months (${data.hidden.map(mHead).join(", ")}) are hidden.`) : ""}</p>
        </>
      ) : null}
    </div>
  );
}

function Kpi({ icon: Icon, label, value, note, tone = "", active, onClick }: { icon: typeof Boxes; label: string; value: string; note: string; tone?: string; active?: boolean; onClick?: () => void }) {
  const body = <><Icon /><span>{label}</span><strong>{value}</strong><small>{note}</small></>;
  return onClick ? <button type="button" className={`srp-kpi ${tone} ${active ? "on" : ""}`} onClick={onClick} aria-pressed={active}>{body}</button> : <div className={`srp-kpi ${tone}`}>{body}</div>;
}
function Panel({ title, sub, cls = "", legend, right, children }: { title: string; sub?: string; cls?: string; legend?: [string, string][]; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`srp-panel ${cls}`}>
      <header><div><h3>{title}</h3>{sub ? <p>{sub}</p> : null}</div>{right}</header>
      {legend ? <div className="srp-legend">{legend.map(([c, t]) => <span key={t}><i style={{ background: c }} />{t}</span>)}</div> : null}
      {children}
    </section>
  );
}
function MoneyTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload, tot = (row.firm || 0) + (row.fc || 0);
  return <div className="srp-tip"><b>{row.k || label}</b><div><i style={{ background: "#163e6c" }} />{V("PO kỳ này", "PO this period")}<span>{usd(row.firm || 0)}</span></div><div><i style={{ background: "#9ec1e0" }} />{V("Forecast gửi NCC", "Forecast to suppliers")}<span>{usd(row.fc || 0)}</span></div><div className="t">{V("Tổng", "Total")}<span>{usd(tot)}</span></div></div>;
}
function StatusTip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const g = payload[0].payload;
  return <div className="srp-tip"><b>{g.g}</b>{ST_ORDER.filter((s) => g[s]).map((s) => <div key={s}><i style={{ background: ST[s].color }} />{V(ST[s].vi, ST[s].en)}<span>{g[s]}</span></div>)}<div className="t">{V("Tổng", "Total")}<span>{g.n}</span></div></div>;
}

type SortK = "model" | "st" | "stock" | "onWay" | "avg" | "cover" | "order" | "val";
function DetailTable({ items, flt, setFlt, priceMiss }: { items: Item[]; flt: Filter; setFlt: (f: Filter) => void; priceMiss: Map<string, string> }) {
  const [q, setQ] = useState(""), [sort, setSort] = useState<{ k: SortK; asc: boolean }>({ k: "model", asc: true }), [max, setMax] = useState(100);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    const l = items.filter((x) => !t || `${x.r.code} ${x.r.name} ${x.r.supplier} ${x.r.group}`.toLowerCase().includes(t));
    const val = (x: Item) => ({ model: 0, st: ST_ORDER.indexOf(x.st), stock: x.stock, onWay: x.onWay, avg: x.avg, cover: x.cover ?? 1e9, order: x.orderQty, val: x.orderVal }[sort.k]);
    return l.sort((a, b) => (sort.k === "model" ? cmpBySize(a.r, b.r) : val(a) - val(b) || cmpBySize(a.r, b.r)) * (sort.asc ? 1 : -1));
  }, [items, q, sort]);
  return <DetailBody items={items} flt={flt} setFlt={setFlt} q={q} setQ={setQ} sort={sort} setSort={setSort} max={max} setMax={setMax} list={list} priceMiss={priceMiss} />;
}
function chipsOf(flt: Filter): [keyof Filter, string][] {
  const chips: [keyof Filter, string][] = [];
  if (flt.supplier) chips.push(["supplier", `${V("NCC", "Supplier")}: ${flt.supplier}`]);
  if (flt.group) chips.push(["group", `${V("Nhóm", "Group")}: ${flt.group}`]);
  if (flt.st) chips.push(["st", V(ST[flt.st].vi, ST[flt.st].en)]);
  if (flt.bucket) { const b = BUCKETS.find((x) => x.k === flt.bucket); if (b) chips.push(["bucket", `${V("Đủ bán", "Cover")} ${V(b.vi, b.en)} ${V("tháng", "months")}`]); }
  if (flt.month) chips.push(["month", `${V("Hết hàng", "Runs out")} ${mHead(flt.month)}`]);
  return chips;
}
function FilterChips({ flt, setFlt }: { flt: Filter; setFlt: (f: Filter) => void }) {
  const chips = chipsOf(flt);
  return chips.length ? <div className="srp-chips">{chips.map(([k, t]) => <button key={k} type="button" onClick={() => setFlt({ ...flt, [k]: undefined })}>{t}<X /></button>)}<button type="button" className="clear" onClick={() => setFlt({})}>{V("Bỏ tất cả bộ lọc", "Clear all filters")}</button></div> : null;
}
type SortS = { k: SortK; asc: boolean };
function DetailBody({ flt, setFlt, q, setQ, sort, setSort, max, setMax, list, priceMiss }: { items: Item[]; flt: Filter; setFlt: (f: Filter) => void; q: string; setQ: (v: string) => void; sort: SortS; setSort: React.Dispatch<React.SetStateAction<SortS>>; max: number; setMax: React.Dispatch<React.SetStateAction<number>>; list: Item[]; priceMiss: Map<string, string> }) {
  const th = (k: SortK, vi: string, en: string, cls = "num") => <th className={cls} aria-sort={sort.k === k ? (sort.asc ? "ascending" : "descending") : "none"}><button type="button" onClick={() => setSort((s) => ({ k, asc: s.k === k ? !s.asc : k === "model" || k === "cover" || k === "st" }))}>{V(vi, en)}{sort.k === k ? (sort.asc ? " ↑" : " ↓") : ""}</button></th>;
  const tot = list.reduce((t, x) => t + x.orderVal, 0);
  return (
    <section className="srp-panel srp-detail">
      <header>
        <div><h3>{V("Chi tiết theo mã hàng", "Detail per item")}</h3><p>{V(`${nf().format(list.length)} mã · tiền hàng PO kỳ này ${usd(tot)}. Sắp xếp theo model rồi size; bấm tiêu đề cột để đổi.`, `${nf().format(list.length)} items · PO value this period ${usd(tot)}. Sorted by model then size; click a header to change.`)}</p></div>
        <label className="hvo-search"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={V("Tìm mã, mô tả, NCC…", "Search code, description, supplier…")} /></label>
      </header>
      <FilterChips flt={flt} setFlt={setFlt} />
      <div className="srp-scroll">
        <table className="srp-table">
          <thead><tr>
            {th("model", "Mã hàng / Mô tả", "Item / Description", "pin")}<th>{V("Nhóm hàng", "Group")}</th><th>{V("Nhà cung cấp", "Supplier")}</th>{th("st", "Tình trạng", "Status", "")}
            {th("stock", "Tồn hiện tại", "On hand")}{th("onWay", "Đang về", "On the way")}{th("avg", "Nhu cầu TB/tháng", "Demand / month")}{th("cover", "Đủ bán (tháng)", "Cover (months)")}
            <th>{V("Hết hàng", "Runs out")}</th>{th("order", "Cần đặt kỳ này", "Order now")}{th("val", "Tiền hàng", "Value")}<th>{V("Ngày phải đặt", "Order by")}</th>
          </tr></thead>
          <tbody>
            {list.slice(0, max).map((x) => (
              <tr key={x.r.itemId + x.r.supplierId}>
                <td className="pin"><strong>{x.r.code}</strong><small className="mg-desc">{x.r.name}</small></td>
                <td>{x.r.group || "–"}</td><td>{x.r.supplier || <span className="muted">{V("Chưa có NCC", "No supplier")}</span>}</td>
                <td><span className="srp-st" title={V(...ST[x.st].tip)}><i style={{ background: ST[x.st].color }} />{V(ST[x.st].vi, ST[x.st].en)}</span></td>
                <td className="num">{q0(x.stock)}</td><td className="num">{q0(x.onWay)}</td><td className="num">{q0(x.avg)}</td>
                <td className="num"><span className={`srp-cv ${x.cover == null ? "" : x.cover < 1 ? "bad" : x.cover < 3 ? "warn" : ""}`}>{x.cover == null ? "–" : x.runOut ? nf(1).format(x.cover) : `> ${x.cover}`}</span></td>
                <td>{x.runOut ? mHead(x.runOut) : "–"}</td>
                <td className="num"><b>{q0(x.orderQty)}</b></td><td className="num">{x.orderQty > 0 && priceMiss.get(`${x.r.supplier}|${x.r.code}`.toUpperCase()) ? <span className="srp-nop" title={V("Chưa có giá mua (hoặc bộ mới có giá một phần linh kiện): tiền hàng đang thấp hơn thực tế", "No purchase price (or a set priced on some parts only): value understated")}>{priceMiss.get(`${x.r.supplier}|${x.r.code}`.toUpperCase()) === "none" ? V("chưa có giá", "no price") : `${usd(x.orderVal)} ${V("(thiếu giá)", "(part)")}`}</span> : x.orderVal ? usd(x.orderVal) : "–"}</td><td>{x.orderBy ? dmy(x.orderBy) : "–"}</td>
              </tr>
            ))}
            {!list.length ? <tr><td colSpan={12} className="hvo-empty">{V("Không có mã nào khớp bộ lọc. Bấm \"Bỏ tất cả bộ lọc\" hoặc xoá ô tìm kiếm.", "No item matches. Clear the filters or the search.")}</td></tr> : null}
          </tbody>
        </table>
      </div>
      {list.length > max ? <button type="button" className="secondary srp-more" onClick={() => setMax((m) => m + 200)}>{V(`Hiện thêm (${nf().format(list.length - max)} mã nữa)`, `Show more (${nf().format(list.length - max)} more)`)}</button> : null}
    </section>
  );
}
