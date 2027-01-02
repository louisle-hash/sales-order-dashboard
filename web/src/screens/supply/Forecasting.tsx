// Forecasting: the old app's Part Number forecast table (legacy B0e: actuals, $ values, yearly totals, Collection subtotals).
// Louis 2026-12-27: this is the ONLY table on #/forecast. Forecast follows the rule (same as forecast-run / MRP); declared category
// is editable per row (saved to Part Master); "Xuất Excel" exports this layout; clicking a Part opens its analysis; "Duyệt cho MRP" sits in the table header.
import { useEffect, useMemo, useRef, useState } from "react";
import { Ban, CalendarRange, Info, ChevronDown, ChevronRight, CheckCircle2, FileDown, PackageSearch, Search, TrendingUp, TriangleAlert } from "lucide-react";
import type { SalesRow } from "../../lib/sales";
import { RetireConfirm, type RetireAsk } from "./RetireConfirm";
import { savePart, LIFECYCLE_VI, type PartRow } from "../../lib/partMaster";
import { forecastWorkbook } from "../../lib/forecastExcel";
import { approvedForecast, publishForecast } from "../plan/planModule";
import PlanStatusBar from "../../components/PlanStatusBar";
import { restAll } from "../../lib/supabase";
import PartDrill from "./PartDrill";
import { loadRoutes, saveCollectionRoute, savePartRoutes, ROUTE_LABEL, type Route, type RouteData } from "../../lib/productionRoute";
import { buildForecast, monthTotals, type Cell, type ForecastLine } from "../../lib/forecastPlan";
import { isEn, monShort } from "../../lib/i18n";
import { moneyShort, qtyFmt, sum, type ForecastSettingsData } from "../../lib/supplyCommon";

/** approvedQty: the approved (MRP) version's qty for this month; a different live number is outlined (Louis 2027-01-02) */
function Value({ cell, total = false, approvedQty }: { cell?: Cell; total?: boolean; approvedQty?: number }) {
  const diff = !!cell && cell.kind === "forecast" && approvedQty != null && Math.abs(Math.ceil(cell.qty - 1e-9) - Math.ceil(approvedQty - 1e-9)) >= 1;
  const tip = diff ? (isEn() ? `Approved for MRP: ${qtyFmt.format(approvedQty!)}` : `Bản đã duyệt cho MRP: ${qtyFmt.format(approvedQty!)}`) : undefined;
  if (!cell || Math.abs(cell.qty) < 1e-6) return <div className={`forecast-value ${cell?.kind || "actual"} ${total ? "total" : ""} empty${diff ? " fc-diff" : ""}`} aria-label="0" title={tip} />;
  return <div className={`forecast-value ${cell.kind} ${total ? "total" : ""}${diff ? " fc-diff" : ""}`} title={tip}><strong>{qtyFmt.format(cell.qty)}</strong><small>{moneyShort(cell.revenue)}</small></div>;
}
const agg = (cells: Cell[], month: string): Cell => ({ month, qty: sum(cells.map((c) => c.qty)), revenue: sum(cells.map((c) => c.revenue)), kind: cells.some((c) => c.kind === "forecast") ? "forecast" : "actual" });
const yearCell = (l: ForecastLine, y: string) => agg(l.cells.filter((c) => c.month.startsWith(y)), y);
const label = (m: string) => (isEn() ? monShort(Number(m.slice(5, 7))) : `T${m.slice(5, 7)}`);

const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export default function Forecasting({ salesRows, parts, settings, settingsError = "", canApprove = false, partsImport = "", onPartSaved, view = "table" }: {
  /** Louis 2026-12-27: "table" = forecast only; "alerts" = sub-page Cảnh báo forecast (#/forecast-alerts) */
  view?: "table" | "alerts";
  salesRows: SalesRow[]; parts: PartRow[]; settings: ForecastSettingsData; settingsError?: string; canApprove?: boolean; partsImport?: string; onPartSaved?: (p: PartRow) => void;
}) {
  const en = isEn();
  const plan = useMemo(() => buildForecast(salesRows, parts, settings), [salesRows, parts, settings]);
  // U29: keep each Part's place (group and order) as first shown until the screen reloads, so a category edit doesn't make the row jump.
  const place = useRef(new Map<string, { cat: string; idx: number }>());
  for (const l of plan.lines) if (!place.current.has(l.key)) place.current.set(l.key, { cat: l.category, idx: place.current.size });
  const catOf = (l: ForecastLine) => place.current.get(l.key)?.cat ?? l.category;
  const [q, setQ] = useState(""), [cat, setCat] = useState("all"), [col, setCol] = useState("all");
  const cats = useMemo(() => [...new Set(plan.lines.map(catOf))].sort((a, b) => {
    const fa = plan.lines.some((l) => catOf(l) === a && l.industry === "Foam"), fb = plan.lines.some((l) => catOf(l) === b && l.industry === "Foam");
    return Number(fa) - Number(fb) || a.localeCompare(b, undefined, { sensitivity: "base" });
  }), [plan.lines]);
  const cols = useMemo(() => [...new Set(plan.lines.filter((l) => cat === "all" || catOf(l) === cat).map((l) => l.productName))].sort(), [plan.lines, cat]);
  const lines = useMemo(() => {
    const t = q.trim().toLowerCase();
    return plan.lines.filter((l) => (cat === "all" || catOf(l) === cat) && (col === "all" || l.productName === col) && (!t || [l.category, l.productName, l.partNumber, l.description, l.sizeLabel].some((v) => v.toLowerCase().includes(t))))
      .sort((a, b) => (place.current.get(a.key)?.idx ?? 0) - (place.current.get(b.key)?.idx ?? 0));
  }, [plan.lines, cat, col, q]);
  const groups = useMemo(() => {
    const g: Record<string, { key: string; category: string; productName: string; lines: ForecastLine[] }> = {};
    for (const l of lines) { const k = `${catOf(l)}|||${l.productName}`; (g[k] ||= { key: k, category: catOf(l), productName: l.productName, lines: [] }).lines.push(l); }
    return Object.values(g);
  }, [lines]);
  const years = [...new Set(plan.targetMonths.map((m) => m.slice(0, 4)))]; // U33: 2026, 2027 (+2028 once the horizon reaches it)
  const ym = (y: string) => plan.targetMonths.filter((m) => m.startsWith(y));
  const factorOf = (m: string) => { const f = Number(settings.monthlyFactors[Number(m.slice(5, 7)) - 1]) || 1; /* Louis 2026-12-31: his configured factor, as typed */ return (Number.isFinite(f) ? f : 1).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  // Louis 2026-12-27 (Excel rule): the running month is forecast too (actual to date is in the Part analysis)
  const headClass = (m: string) => (m <= plan.cutoffMonth ? "actual-head" : "forecast-head");

  // Declared category, editable per row (Louis 2026-12-27): saved to the same Part Master row as Quản trị Master Data.
  const categories = useMemo(() => [...new Set(parts.map((p) => p.declaredCategory).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })), [parts]);
  const partOf = (l: ForecastLine) => parts.find((p) => p.partNumber === l.partNumber && (p.uom || "—") === l.uom) || parts.find((p) => p.partNumber === l.partNumber);
  const [saving, setSaving] = useState(""), [msg, setMsg] = useState(""), [err, setErr] = useState("");
  /* Louis 2026-12-27 15:37 UTC: production route per collection (AS makes it / semi-finished BTP from Havas). */
  const [routes, setRoutes] = useState<RouteData | null>(null);
  useEffect(() => { loadRoutes().then(setRoutes).catch(() => setRoutes(null)); }, []);
  /* U129: the collection comes only from Part Master; a group whose parts have no Collection is set part by part. */
  const groupCollection = (ls: ForecastLine[]) => { for (const l of ls) { const c = routes?.byPart.get(l.partNumber.toUpperCase())?.collection; if (c) return c; } return ""; };
  const setRoute = async (collection: string, v: string, ls: ForecastLine[]) => {
    setSaving(`route:${collection}`); setErr(""); setMsg("");
    try {
      const norm = ls.map((l) => routes?.byPart.get(l.partNumber.toUpperCase())?.normalized).filter((x): x is string => !!x);
      const applied = groupCollection(ls) ? await saveCollectionRoute(collection, (v || null) as Route | null) : await savePartRoutes(norm, (v || null) as Route | null);
      if (!applied) setErr(en ? "Saved, but the BOM choice could not be re-applied now; the next MRP run applies it." : "Đã lưu, nhưng chưa áp lại được lựa chọn BOM ngay; lần chạy MRP tới sẽ tự áp dụng.");
      setRoutes(await loadRoutes());
      window.dispatchEvent(new Event("planning-data-changed"));
      setMsg(v ? (en ? `${collection}: ${ROUTE_LABEL[v as Route][1]}. The BOM screen now only allows BOMs of this route.` : `${collection}: ${ROUTE_LABEL[v as Route][0]}. Màn BOM chỉ cho chọn BOM đúng phương thức này.`) : (en ? `${collection}: route cleared (follows the chosen BOM).` : `${collection}: bỏ chọn phương thức (theo BOM đang chọn).`));
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setSaving(""); }
  };
  const routeSelect = (ls: ForecastLine[], name: string) => {
    if (!routes) return null;
    const col = groupCollection(ls), info = ls.map((l) => routes.byPart.get(l.partNumber.toUpperCase()));
    if (!col && !info.some((p) => p?.normalized)) return null;
    const own = info.map((p) => p?.route || ""), same = own.every((r) => r === own[0]);
    const cur = col ? routes.byCollection.get(col.toUpperCase()) || "" : same ? own[0] : "";
    const overrides = col ? info.filter((p) => p?.source === "part").length : 0;
    const key = col || name;
    return (
      <select className={`fc-route ${cur}`} value={cur} disabled={!partsImport || !!saving} title={en ? "Production route of this collection" : "Phương thức sản xuất của collection"} onClick={(e) => e.stopPropagation()} onChange={(e) => void setRoute(key, e.target.value, ls)} data-scope={col ? "collection" : "parts"}>
        <option value="">{en ? "Route: follow BOM" : "PT: theo BOM"}</option>
        <option value="as_make">{en ? ROUTE_LABEL.as_make[1] : ROUTE_LABEL.as_make[0]}</option>
        <option value="havas_btp">{en ? ROUTE_LABEL.havas_btp[1] : ROUTE_LABEL.havas_btp[0]}</option>
        {overrides ? <option disabled value="x">{en ? `${overrides} part(s) set separately` : `${overrides} mã đặt riêng`}</option> : null}
      </select>
    );
  };
  const [approveNotes, setApproveNotes] = useState<string[]>([]);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(""), 5000); return () => clearTimeout(t); }, [msg]);
  const setCategory = async (l: ForecastLine, v: string) => {
    const p = partOf(l); if (!p || !partsImport) return;
    setSaving(l.key); setErr(""); setMsg("");
    try { const n = await savePart(partsImport, { ...p, declaredCategory: v }); onPartSaved?.(n); setMsg(en ? `Saved category of ${n.partNumber}: ${n.declaredCategory || "not declared"}. The row keeps its place until the page reloads.` : `Đã lưu danh mục của ${n.partNumber}: ${n.declaredCategory || "chưa khai báo"}. Dòng giữ nguyên vị trí tới khi tải lại trang.`); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setSaving("");
  };
  const categoryCell = (l: ForecastLine) => {
    const p = partOf(l), cur = p?.declaredCategory || "";
    if (!partsImport || !p) return <span>{l.category}</span>;
    return <select className="forecast-cat-select" value={cur} disabled={saving === l.key} onClick={(e) => e.stopPropagation()} aria-label={`${en ? "Declared category" : "Danh mục khai báo"} ${l.partNumber}`} onChange={(e) => void setCategory(l, e.target.value)}>
      <option value="">{en ? "Not declared" : "Chưa khai báo"}</option>
      {(cur && !categories.includes(cur) ? [cur, ...categories] : categories).map((c) => <option key={c} value={c}>{c}</option>)}
    </select>;
  };

  // Louis 2026-12-27: parts with sales in the last 3 complete months but no forecast (Khai tử / Forecast off / inactive).
  // Status is editable here with the same Part Master save as the category select (same permission as Quản trị Master Data).
  const missedStatus = (m: { lifecycleStatus: string; forecastEnabled: boolean; isActive: boolean; notInPartMaster?: boolean }) => m.notInPartMaster ? (en ? "Not in Part Master" : "Chưa có trong Part Master") : [
    m.lifecycleStatus === "death" ? (en ? "Discontinued" : "Khai tử") : "",
    !m.forecastEnabled ? (en ? "Forecast off" : "Không forecast") : "",
    !m.isActive ? (en ? "Inactive in Part Master" : "Ngừng hoạt động") : "",
  ].filter(Boolean).join(" · ");
  const setMissed = async (key: string, partNumber: string, patch: Partial<PartRow>) => {
    const p = parts.find((x) => `${x.partNumber}|||${x.uom || "—"}` === key) || parts.find((x) => x.partNumber === partNumber); if (!p || !partsImport) return;
    setSaving(key); setErr(""); setMsg("");
    try { const n = await savePart(partsImport, { ...p, ...patch }); onPartSaved?.(n); setMsg(en ? `Saved ${n.partNumber}. The forecast table updates with it.` : `Đã lưu ${n.partNumber}. Bảng forecast cập nhật theo.`); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setSaving("");
  };
  // U63 suggestion: turn Forecast on for every listed part of one Product Model (Part Master rows only, confirm first)
  const fcOffModels = useMemo(() => { const g = new Map<string, typeof plan.missed>(); for (const m of plan.missed) if (!m.notInPartMaster && !m.forecastEnabled && m.lifecycleStatus !== "death" && m.isActive) g.set(m.modelName, [...(g.get(m.modelName) || []), m]); return [...g].sort((a, b) => a[0].localeCompare(b[0])); }, [plan.missed]);
  const [fcModel, setFcModel] = useState("");
  const enableModel = async () => {
    const rs = fcOffModels.find(([k]) => k === fcModel)?.[1] || []; if (!rs.length) return;
    if (!window.confirm(en ? `Turn Forecast on for ${rs.length} parts of ${fcModel}?\n\n${rs.map((r) => r.partNumber).join("\n")}` : `Bật Forecast cho ${rs.length} mã của ${fcModel}?\n\n${rs.map((r) => r.partNumber).join("\n")}`)) return;
    let done = 0; setErr(""); setMsg("");
    for (const r of rs) {
      const p = parts.find((x) => `${x.partNumber}|||${x.uom || "—"}` === r.key) || parts.find((x) => x.partNumber === r.partNumber); if (!p || !partsImport) continue;
      setSaving(r.key);
      try { const n = await savePart(partsImport, { ...p, forecastEnabled: true }); onPartSaved?.(n); done++; }
      catch (e) { setErr(e instanceof Error ? e.message : String(e)); break; }
    }
    setSaving(""); setFcModel(""); setMsg(en ? `Forecast turned on for ${done}/${rs.length} parts of ${fcModel}.` : `Đã bật Forecast cho ${done}/${rs.length} mã của ${fcModel}.`);
  };
  const retireNote = (r: { method: string; sizeStopped: boolean; fc12: number }) =>
    r.method === "no_recent_sales" ? (en ? "Engine: model with no sales in 3 months, forecast 0" : "Engine: model không bán 3 tháng, forecast 0")
    : r.sizeStopped ? (en ? `Engine: size not sold in 6 months, still forecast ${r.fc12.toLocaleString("en-US")}` : `Engine: size 6 tháng không bán, vẫn forecast ${r.fc12.toLocaleString("vi-VN")}`)
    : r.fc12 > 0 ? (en ? `Still forecast ${r.fc12.toLocaleString("en-US")} (model still sells)` : `Vẫn forecast ${r.fc12.toLocaleString("vi-VN")} (model vẫn bán)`) : (en ? "Forecast 0" : "Forecast 0");
  // Louis 2026-12-27: every Khai tử goes through RetireConfirm (tick box first) and can be undone from the toast
  const [retireAsk, setRetireAsk] = useState<RetireAsk | null>(null);
  const [undo, setUndo] = useState<{ label: string; prev: PartRow[] } | null>(null);
  useEffect(() => { if (!undo) return; const t = setTimeout(() => setUndo(null), 60000); return () => clearTimeout(t); }, [undo]);
  const findPart = (key: string, pn: string) => parts.find((x) => `${x.partNumber}|||${x.uom || "—"}` === key) || parts.find((x) => x.partNumber === pn);
  const runRetire = async (name: string, ps: PartRow[], tag: string) => {
    if (!partsImport) return;
    const prev: PartRow[] = [];
    setErr(""); setMsg(""); setUndo(null);
    for (const p of ps) {
      setSaving(tag);
      try { const n = await savePart(partsImport, { ...p, lifecycleStatus: "death", forecastEnabled: false }); onPartSaved?.(n); prev.push(p); }
      catch (e) { setErr(e instanceof Error ? e.message : String(e)); break; }
    }
    setSaving("");
    if (prev.length) setUndo({ label: en ? `Discontinued ${prev.length}/${ps.length} parts of ${name}.` : `Đã khai tử ${prev.length}/${ps.length} mã của ${name}.`, prev });
  };
  const undoRetire = async () => {
    if (!undo || !partsImport) return;
    const { prev } = undo; let done = 0;
    setUndo(null); setErr("");
    for (const p of prev) {
      setSaving("undo");
      try { const n = await savePart(partsImport, p); onPartSaved?.(n); done++; }
      catch (e) { setErr(e instanceof Error ? e.message : String(e)); const left = prev.slice(done); setUndo({ label: en ? `Undo stopped: ${left.length} parts not restored yet.` : `Hoàn tác bị dừng: còn ${left.length} mã chưa khôi phục.`, prev: left }); break; } /* U75: keep Undo for the rest */
    }
    setSaving(""); setMsg(en ? `Undone: ${done}/${prev.length} parts restored.` : `Đã hoàn tác: khôi phục ${done}/${prev.length} mã.`);
  };
  const soldKeys = useMemo(() => new Set(plan.missed.map((m) => m.key)), [plan.missed]);
  const retirePart = (r: { key: string; partNumber: string }) => {
    const p = findPart(r.key, r.partNumber); if (!p || !partsImport) return;
    setRetireAsk({ title: en ? `Discontinue ${r.partNumber}?` : `Khai tử ${r.partNumber}?`, items: [{ key: r.key, partNumber: r.partNumber, selling: soldKeys.has(r.key) }], run: () => runRetire(r.partNumber, [p], r.key) });
  };
  // U59: parts that never sold (maybe not launched yet) are kept apart, never in a whole-collection action
  const NEVER = "\u0000never";
  const retireGroups = useMemo(() => { const g = new Map<string, typeof plan.retire>(); for (const r of plan.retire) { const k = r.neverSold ? NEVER : r.collection; g.set(k, [...(g.get(k) || []), r]); } return [...g]; }, [plan.retire]);
  const neverCount = plan.retire.filter((r) => r.neverSold).length;
  const retireCollection = (colName: string, rs: { key: string; partNumber: string }[]) => {
    const never = plan.retire.filter((r) => r.neverSold && r.collection === colName).length;
    const selling = plan.lines.filter((l) => l.productName === colName).length - rs.length - never;
    const ps = rs.map((r) => findPart(r.key, r.partNumber)).filter((p): p is PartRow => !!p);
    if (!ps.length || !partsImport) return;
    const note = en
      ? `Only parts with no sales in the last 3 months.` + (selling > 0 ? ` ${selling} other parts of this collection still sell and stay as they are.` : "") + (never > 0 ? ` ${never} parts that never sold are not included.` : "")
      : `Chỉ các mã không bán 3 tháng gần nhất.` + (selling > 0 ? ` ${selling} mã khác của collection vẫn đang bán, giữ nguyên.` : "") + (never > 0 ? ` ${never} mã chưa từng bán không tính vào.` : "");
    setRetireAsk({ title: en ? `Discontinue collection ${colName}?` : `Khai tử collection ${colName}?`, note, items: rs.map((r) => ({ key: r.key, partNumber: r.partNumber })), run: () => runRetire(colName, ps, `col:${colName}`) });
  };
  // Louis 2026-12-27: Khai tử a whole product group from its header row in the Forecast table
  const retireGroup = (name: string, cat: string, ls: ForecastLine[]) => {
    if (!partsImport || !ls.length) return;
    /* U72/U76: "still selling" = own sale in the 3 base months or the running month (lastSale), whatever the lifecycle */
    const from = plan.missedMonths[0] || "";
    const items = ls.map((l) => ({ key: `${l.partNumber}|||${l.uom}`, partNumber: l.partNumber, selling: !!l.lastSale && l.lastSale.slice(0, 7) >= from }));
    const ps = ls.map(partOf).filter((p): p is PartRow => !!p);
    /* U73: act on the parts shown; say how many of this product the filter hides */
    const hidden = plan.lines.filter((l) => l.productName === name && catOf(l) === cat).length - ls.length;
    const note = hidden > 0 ? (en ? `${hidden} other parts of this product are hidden by the filter and stay as they are.` : `${hidden} mã khác của sản phẩm đang bị ẩn bởi bộ lọc, giữ nguyên.`) : undefined;
    setRetireAsk({ title: en ? `Discontinue the group ${name}?` : `Khai tử cả nhóm ${name}?`, note, items, run: () => runRetire(name, ps, `grp:${name}`) });
  };
  const [openCols, setOpenCols] = useState<Set<string>>(new Set());
  const toggleCol = (k: string) => setOpenCols((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  // U61: distinct parts (a part can be in several lists)
  const alertCount = new Set([...plan.missed.map((m) => m.key), ...plan.retire.map((r) => r.key)]).size;
  const [alertTab, setAlertTab] = useState<"missed" | "retire">("missed");
  const mlab = (m: string) => `${label(m)}/${m.slice(0, 4)}`;
  const fmtDay = (d: string) => (d ? d.split("-").reverse().join("/") : "—");

  // Approve for MRP (admin / supply_admin): forecast-run saves this same rule forecast as a version, then it is approved.
  const [approved, setApproved] = useState<Awaited<ReturnType<typeof approvedForecast>>>(null), [busy, setBusy] = useState(false);
  useEffect(() => { approvedForecast().then(setApproved).catch(() => setApproved(null)); }, []);
  // the approved version's lines, to outline live numbers that differ from what MRP uses
  const [apLines, setApLines] = useState<Map<string, number> | null>(null);
  useEffect(() => {
    let on = true; if (!approved?.id) { setApLines(null); return; }
    restAll<any>(`forecast_line?select=demand_month,final_qty,item:item_master(item_code)&version_id=eq.${approved.id}&order=id.asc`).then((rows) => {
      const m = new Map<string, number>(); for (const r of rows) { const k = `${String(r.item?.item_code || "").toUpperCase()}|${String(r.demand_month).slice(0, 7)}`; m.set(k, (m.get(k) || 0) + (Number(r.final_qty) || 0)); }
      if (on) setApLines(m);
    }).catch(() => on && setApLines(null));
    return () => { on = false; };
  }, [approved?.id]);
  const apQty = (pn: string, m: string) => { if (!apLines || !approved) return undefined; const mm = m.slice(0, 7); if (mm < String(approved.start_month).slice(0, 7) || mm > String(approved.end_month).slice(0, 7)) return undefined; return apLines.get(`${pn.toUpperCase()}|${mm}`) ?? 0; };
  const diffN = useMemo(() => { let n = 0; for (const l of lines) for (const c of l.cells) { if (c.kind !== "forecast") continue; const q = apQty(l.partNumber, c.month); if (q != null && Math.abs(Math.ceil(c.qty - 1e-9) - Math.ceil(q - 1e-9)) >= 1) n++; } return n; }, [lines, apLines, approved]); // eslint-disable-line react-hooks/exhaustive-deps
  const publish = async () => {
    if (!window.confirm(en ? "Save this forecast as a new version and approve it for MRP? The previous approved version is archived." : "Lưu forecast này thành phiên bản mới và duyệt cho MRP? Bản đang được duyệt sẽ chuyển sang lưu trữ.")) return;
    setBusy(true); setErr(""); setMsg("");
    try {
      const r = await publishForecast();
      const notes = [...(r.warnings || []).map((w) => (en ? `engine note (VI): ${w}` : w)), ...(r.skipped_item_codes?.length ? [en ? `${r.skipped_item_codes.length} codes skipped: ${r.skipped_item_codes.slice(0, 10).join(", ")}${r.skipped_item_codes.length > 10 ? "…" : ""}` : `Bỏ qua ${r.skipped_item_codes.length} mã: ${r.skipped_item_codes.slice(0, 10).join(", ")}${r.skipped_item_codes.length > 10 ? "…" : ""}`] : [])];
      setMsg((en ? `Saved and approved ${r.version_name || ""}. The next MRP run uses it.` : `Đã lưu và duyệt ${r.version_name || ""}. Lần chạy MRP sau sẽ dùng bản này.`));
      setApproveNotes(notes); /* U68: notes inline, kept until closed */
      setApproved(await approvedForecast());
      dispatchEvent(new CustomEvent("plan-forecast-approved"));
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };

  // Excel: same layout as this table (groups, Qty + $, year totals).
  const [exporting, setExporting] = useState(false);
  const exportExcel = async () => {
    setExporting(true); setErr("");
    try {
      const buf = await forecastWorkbook({
        groups: groups.map((g) => ({ title: g.productName, subtitle: `${g.category} · ${g.lines.length} Part`, lines: g.lines.map((l) => ({ category: partOf(l)?.declaredCategory || l.category, collection: l.productName, partNumber: l.partNumber, cells: Object.fromEntries(l.cells.map((c) => [c.month, { qty: c.qty, revenue: c.revenue }])), inputs: { level: l.level, part12: l.part12, model12: l.model12, mix: l.sizeMix, asp: l.asp } })) })),
        missed: plan.missed.map((m) => ({ partNumber: m.partNumber, description: m.description, model: m.modelName, status: missedStatus(m), qty: m.qty, lastSale: fmtDay(m.lastSale) })), missedMonths: plan.missedMonths.map(mlab),
        retire: plan.retire.map((r) => ({ collection: r.collection, partNumber: r.partNumber, description: r.description, model: r.modelName, lifecycle: LIFECYCLE_VI[r.lifecycleStatus] || "", lastSale: fmtDay(r.lastSale), monthsSince: r.monthsSince, qtyBefore: r.qtyBefore, fc12: r.fc12, note: retireNote(r) })),
        retireBeforeLabel: `${mlab(plan.retireBefore[0])}–${mlab(plan.retireBefore[1])}`,
        months: plan.targetMonths, factors: plan.seasonalIndex.used, plannerFactors: settings.monthlyFactors, runningMonth: "", actualThrough: plan.cutoffMonth, dataThrough: plan.dataThrough, baseMonth: plan.baseMonth,
        filter: [cat !== "all" ? cat : "", col !== "all" ? col : "", q.trim()].filter(Boolean).join(" · "), en, monthLabel: label,
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      a.download = `Forecast_Part_Number_${localDay()}.xlsx`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setExporting(false);
  };
  const [drill, setDrill] = useState<ForecastLine | null>(null);
  const totals = monthTotals(lines, plan.targetMonths);
  const actYear = plan.cutoffMonth.slice(0, 4); // U41: actual of the current data year only
  const actual = lines.flatMap((l) => l.cells.filter((c) => c.kind === "actual" && c.month.startsWith(actYear))), fc = lines.flatMap((l) => l.cells.filter((c) => c.kind === "forecast"));
  const sparse = lines.filter((l) => l.sparse).length;
  const yearTotal = (ls: ForecastLine[], y: string) => <Value total cell={agg(Object.values(monthTotals(ls, plan.targetMonths)).filter((c) => c.month.startsWith(y)), y)} />;
  const grand = (ls: ForecastLine[]) => <Value total cell={agg(ls.flatMap((l) => l.cells), "all")} />;

  const tabsEl = (cur: "table" | "alerts") => (
      <nav className="forecast-tabs" role="tablist">
        <a role="tab" aria-selected={cur === "table"} className={cur === "table" ? "active" : ""} href="#/forecast"><TrendingUp />Forecast</a>
        <a role="tab" aria-selected={cur === "alerts"} className={cur === "alerts" ? "active" : ""} href="#/forecast-alerts"><TriangleAlert />{en ? "Warnings" : "Cảnh báo"}{alertCount ? <b>{alertCount}</b> : null}</a>
      </nav>
  );
  if (view === "alerts") return (
    <div className="forecasting-page forecast-alerts-page">
      {tabsEl("alerts")}
      <section className="forecasting-hero">
        <div>
          <span>{en ? "FORECAST CHECKS" : "KIỂM TRA FORECAST"}</span>
          <h2>{en ? "Forecast warnings" : "Cảnh báo forecast"}</h2>
          <p>{en ? `Base month ${plan.baseMonth}. Parts that sell but get no forecast, and parts proposed to discontinue.` : `Tháng chốt ${label(plan.baseMonth)}/${plan.baseMonth.slice(0, 4)}. Mã có bán nhưng không forecast và mã đề xuất khai tử.`}</p>
        </div>
      </section>
      <nav className="forecast-subtabs" role="tablist">
        <button type="button" role="tab" aria-selected={alertTab === "missed"} className={alertTab === "missed" ? "active" : ""} onClick={() => setAlertTab("missed")}>{en ? "Sold, no forecast" : "Có bán nhưng không forecast"} <b>{plan.missed.length}</b></button>
        <button type="button" role="tab" aria-selected={alertTab === "retire"} className={alertTab === "retire" ? "active" : ""} onClick={() => setAlertTab("retire")}>{en ? "Proposed to discontinue" : "Đề xuất khai tử"} <b>{plan.retire.length}</b></button>
      </nav>
      {err ? <div className="forecast-msg error">{err}</div> : null}{retireAsk ? <RetireConfirm ask={retireAsk} en={en} onClose={() => setRetireAsk(null)} /> : null}{undo ? <div className={`forecast-toast retire-undo${msg ? " stacked" : ""}`} role="status"><span>{undo.label}</span><button type="button" onClick={() => void undoRetire()}>{en ? "Undo" : "Hoàn tác"}</button><button type="button" className="x" aria-label={en ? "Close" : "Đóng"} onClick={() => setUndo(null)}>×</button></div> : null}{approveNotes.length ? <details className="forecast-notes"><summary>{en ? `Engine notes for the approved version: ${approveNotes.length}` : `Lưu ý của engine cho bản vừa duyệt: ${approveNotes.length}`}<button type="button" onClick={(e) => { e.preventDefault(); setApproveNotes([]); }} aria-label={en ? "Close" : "Đóng"}>×</button></summary><ul>{approveNotes.map((n, i) => <li key={i}>{n}</li>)}</ul></details> : null}{msg ? <div className="forecast-toast" role="status">{msg}</div> : null}
      {alertTab === "missed" ? <div id="fa-missed">
      {plan.missed.length ? (
          <div className="forecast-missed forecasting-panel" role="region" aria-label={en ? "Parts with sales but no forecast" : "Mã có bán nhưng không forecast"}>
            <header><TriangleAlert /><div><strong>{en ? `${plan.missed.length} parts sold in the last 3 months but get no forecast` : `${plan.missed.length} mã có bán trong 3 tháng gần nhất nhưng không được forecast`}</strong>
              <small>{en ? `Forecast off, inactive or not in Part Master (Discontinued parts are not listed: Discontinued = no forecast). Check for missed forecasts (${plan.missedMonths.map(mlab).join(", ")}).` : `Đang tắt Forecast, ngừng hoạt động hoặc chưa có trong Part Master (mã Khai tử không nằm ở đây: Khai tử = không forecast). Kiểm tra chéo để không bỏ sót forecast (${plan.missedMonths.map(mlab).join(", ")}).`}</small>
              {plan.missed.some((m) => m.notInPartMaster) ? <small><b>{en ? `${plan.missed.filter((m) => m.notInPartMaster).length} codes are not in Part Master: load a newer Part Master under Data management so they can be forecast.` : `${plan.missed.filter((m) => m.notInPartMaster).length} mã chưa có trong Part Master: hãy nạp Part Master mới ở Quản trị dữ liệu để các mã này được forecast.`}</b></small> : null}
              {plan.missedDeath ? <small>{en ? `${plan.missedDeath} Discontinued parts still sold in these months are not listed: Discontinued = no forecast.` : `${plan.missedDeath} mã Khai tử vẫn có bán trong các tháng này không nằm trong danh sách: Khai tử = không forecast.`}</small> : null}{plan.missedLeftOut ? <small>{en ? `${plan.missedLeftOut} other codes sold (materials, services, non-mattress) are left out of this list.` : `${plan.missedLeftOut} mã khác có bán (nguyên vật liệu, dịch vụ, không phải nệm) không đưa vào danh sách này.`}</small> : null}</div></header>
            {partsImport && fcOffModels.length ? <div className="missed-bulk"><span>{en ? "Turn Forecast on for a whole Product Model:" : "Bật Forecast cả Product Model:"}</span>
              <select className="forecast-cat-select" value={fcModel} onChange={(e) => setFcModel(e.target.value)} aria-label="Product Model"><option value="">{en ? "Choose a model" : "Chọn Product Model"}</option>{fcOffModels.map(([k, rs]) => <option key={k} value={k}>{`${k} (${rs.length})`}</option>)}</select>
              <button type="button" className="retire-btn" disabled={!fcModel || !!saving} onClick={() => void enableModel()}>{en ? "Turn Forecast on" : "Bật Forecast"}</button></div> : null}
            <div className="forecast-missed-scroll"><table>
              <thead><tr><th>Part Number</th><th>{en ? "Description" : "Mô tả"}</th><th>Product Model</th><th>{en ? "Status" : "Trạng thái"}</th>{plan.missedMonths.map((m) => <th key={m} className="num">{mlab(m)}</th>)}<th className="num">{en ? "Total 3M" : "Tổng 3T"}</th><th>{en ? "Last sale" : "Bán gần nhất"}</th>{partsImport ? <th>{en ? "Lifecycle · Forecast" : "Vòng đời · Forecast"}</th> : null}</tr></thead>
              <tbody>{plan.missed.map((m) => <tr key={m.key}>
                <td><b>{m.partNumber}</b></td><td className="missed-desc" title={m.description}>{m.description}</td><td>{m.modelName}</td><td className="missed-status">{missedStatus(m)}</td>
                {m.qty.map((v, i) => <td key={i} className="num">{v ? v.toLocaleString("en-US", { maximumFractionDigits: 1 }) : "—"}</td>)}
                <td className="num"><b>{m.qty.reduce((s, v) => s + v, 0).toLocaleString("en-US", { maximumFractionDigits: 1 })}</b></td><td>{fmtDay(m.lastSale)}</td>
                {partsImport && m.notInPartMaster ? <td>—</td> : null}
                {partsImport && !m.notInPartMaster ? <td className="missed-actions"><select className="forecast-cat-select" value={m.lifecycleStatus || ""} disabled={saving === m.key} aria-label={`${en ? "Lifecycle" : "Vòng đời"} ${m.partNumber}`} onChange={(e) => { if (e.target.value === "death") retirePart(m); else void setMissed(m.key, m.partNumber, { lifecycleStatus: e.target.value }); }}>
                  <option value="">{en ? "Not set" : "Chưa chọn"}</option>{Object.entries(LIFECYCLE_VI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                <label className="missed-toggle"><input type="checkbox" checked={m.forecastEnabled} disabled={saving === m.key} onChange={(e) => { if (e.target.checked && m.lifecycleStatus === "death") { if (window.confirm(en ? `${m.partNumber} is Discontinued. Turning Forecast on also removes Discontinued. Continue?` : `${m.partNumber} đang Khai tử. Bật Forecast sẽ bỏ trạng thái Khai tử. Tiếp tục?`)) void setMissed(m.key, m.partNumber, { forecastEnabled: true, lifecycleStatus: "" }); return; } void setMissed(m.key, m.partNumber, { forecastEnabled: e.target.checked }); }} />{m.forecastEnabled ? (en ? "Yes" : "Có") : (en ? "No" : "Không")}</label></td> : null}
              </tr>)}</tbody>
            </table></div>
          </div>
        ) : null}
      </div> : null}
      {alertTab === "retire" ? <div id="fa-retire">
      {plan.retire.length ? (
        <div className="forecast-retire forecasting-panel" role="region" aria-label={en ? "Proposed to discontinue" : "Đề xuất khai tử"}>
          <header><TriangleAlert /><div><strong>{en ? `Proposed to discontinue: ${plan.retire.length} parts with no sales in the last 3 months` : `Đề xuất khai tử: ${plan.retire.length} mã không phát sinh bán trong 3 tháng gần nhất`}</strong>
            <small>{en ? `Still active with Forecast on, no sales in ${plan.missedMonths.map(mlab).join(", ")}. Running-month sales are taken into account. New products are left out.${neverCount ? ` ${neverCount} never-sold parts are listed apart at the end and not in whole-collection actions.` : ""} No sales can also mean a stockout: check stock and open POs before discontinuing.` : `Đang hoạt động và bật Forecast nhưng không bán trong ${plan.missedMonths.map(mlab).join(", ")}. Đã tính cả số bán tháng đang chạy. Không tính sản phẩm mới.${neverCount ? ` ${neverCount} mã chưa từng bán để riêng ở cuối, không nằm trong nút khai tử cả collection.` : ""} Không bán cũng có thể do hết hàng: kiểm tra tồn kho và PO đang về trước khi khai tử.`}</small></div></header>
          <div className="retire-expand-all"><button type="button" onClick={() => setOpenCols(openCols.size ? new Set() : new Set(retireGroups.map(([k]) => k)))}>{openCols.size ? (en ? "Collapse all" : "Thu gọn tất cả") : (en ? "Expand all" : "Xổ tất cả")}</button></div>
          <div className="forecast-missed-scroll"><table>
            <thead><tr><th>{en ? "Collection / Part Number" : "Collection / Part Number"}</th><th>{en ? "Description" : "Mô tả"}</th><th>Product Model</th><th>{en ? "Last sale" : "Bán gần nhất"}</th><th className="num">{en ? "Months without sales" : "Số tháng không bán"}</th><th className="num">{en ? `Qty ${mlab(plan.retireBefore[0])}–${mlab(plan.retireBefore[1])}` : `SL ${mlab(plan.retireBefore[0])}–${mlab(plan.retireBefore[1])}`}</th><th>{en ? "Forecast next 12 months" : "Forecast 12 tháng tới"}</th>{partsImport ? <th></th> : null}</tr></thead>
            {retireGroups.map(([colName, rs]) => { const open = openCols.has(colName), last = rs.map((r) => r.lastSale).filter(Boolean).sort().pop() || ""; return <tbody key={colName}>
              <tr className="retire-group" onClick={() => toggleCol(colName)} aria-expanded={open}>
                <td colSpan={3}><button type="button" className="retire-toggle" aria-label={open ? (en ? "Hide parts" : "Ẩn part") : (en ? "Show parts" : "Xem part")}>{open ? <ChevronDown /> : <ChevronRight />}</button>
                  {colName === NEVER ? <><b>{en ? "Never sold" : "Chưa từng bán"}</b> · {en ? `${rs.length} parts, may not be launched yet: check one by one` : `${rs.length} mã, có thể chưa ra mắt: xem từng mã`}</> : <><b>{colName}</b> · {en ? `${rs.length} of ${plan.lines.filter((l) => l.productName === colName).length} parts with no sales` : `${rs.length}/${plan.lines.filter((l) => l.productName === colName).length} mã không bán`}</>}</td>
                <td>{last ? fmtDay(last) : "—"}</td>
                <td className="num"><b>{colName === NEVER ? "—" : Math.min(...rs.map((r) => r.monthsSince ?? 999))}</b></td>
                <td className="num">{sum(rs.map((r) => r.qtyBefore)) ? sum(rs.map((r) => r.qtyBefore)).toLocaleString("en-US", { maximumFractionDigits: 1 }) : "—"}</td>
                <td>{sum(rs.map((r) => r.fc12)) ? (en ? `Still forecast ${sum(rs.map((r) => r.fc12)).toLocaleString("en-US")}` : `Vẫn forecast ${sum(rs.map((r) => r.fc12)).toLocaleString("vi-VN")}`) : "Forecast 0"}</td>
                {partsImport ? <td onClick={(e) => e.stopPropagation()}>{colName !== NEVER ? <button type="button" className="retire-btn" disabled={!!saving} onClick={() => void retireCollection(colName, rs)}>{en ? "Discontinue collection" : "Khai tử cả collection"}</button> : null}</td> : null}
              </tr>
              {open ? rs.map((r) => <tr key={r.key} className="retire-part">
              <td><b>{r.partNumber}</b></td><td className="missed-desc" title={r.description}>{r.description}</td><td>{r.modelName}</td>
              <td>{r.lastSale ? fmtDay(r.lastSale) : (en ? "Never sold" : "Chưa từng bán")}</td>
              <td className="num"><b>{r.monthsSince == null ? "—" : r.monthsSince}</b></td>
              <td className="num">{r.qtyBefore ? r.qtyBefore.toLocaleString("en-US", { maximumFractionDigits: 1 }) : "—"}</td>
              <td className="missed-status">{retireNote(r)}</td>
              {partsImport ? <td><button type="button" className="retire-btn" disabled={saving === r.key} onClick={() => void retirePart(r)}>{en ? "Discontinue" : "Khai tử"}</button></td> : null}
            </tr>) : null}</tbody>; })}
          </table></div>
        </div>
      ) : null}
      </div> : null}
      {!alertCount ? <section className="forecasting-panel forecast-empty"><strong>{en ? "No warnings" : "Không có cảnh báo"}</strong></section> : null}
    </div>
  );

  return (
    <div className="forecasting-page">
      <PlanStatusBar />
      {tabsEl("table")}
      {/* Louis 2026-12-27: compact top so the table gets the screen */}
      <section className="forecast-compact-head">
        <div className="fch-title"><h2>Forecast Sale {years[0]}–{years[years.length - 1]}</h2>
          <span className="fch-info" tabIndex={0} aria-label={en ? "Forecast method" : "Phương pháp forecast"}><Info /><span className="fch-tip" role="tooltip"><b>{en ? "Base forecast method" : "Phương pháp forecast cơ sở"}</b>{en ? "Forecast = Product Model level × your seasonal factors chained from the base month up to the month × Part mix (last 12 months), each month rounded up. Level = average of the last 3 complete months, each brought to the base month (÷ its chained factor) (Croston/SBA for models that sell sporadically; 0 if nothing sold in 3 months). The factors are the growth-vs-previous-month factors set in Forecast settings, used as typed." : "Forecast = mức nền Product Model × hệ số mùa vụ nhân dồn từ tháng nền đến tháng đó × tỷ trọng Part 12 tháng, mỗi tháng làm tròn lên. Mức nền = bình quân 3 tháng đủ gần nhất, mỗi tháng quy về tháng nền (÷ hệ số nhân dồn của nó) (model bán lác đác dùng Croston/SBA; 3 tháng không bán thì bằng 0). Hệ số là hệ số so với tháng trước đã cài ở Cài đặt Forecast, dùng đúng số đã cài."}<em>{en ? "Forecast = Yes only · Discontinued excluded" : "Chỉ Forecast = Yes · Không gồm Khai tử"}</em><small className="fch-tip-legend">{en ? "In the table: large number = Qty, small number = $." : "Trong bảng: số lớn là Qty, số nhỏ là $."}</small></span></span></div>
        <span className="fch-chip date"><CalendarRange />{en ? "Actual to" : "Actual đến"} <b>{plan.dataThrough ? plan.dataThrough.split("-").reverse().join("/") : plan.cutoffMonth}</b> · {en ? "base" : "nền"} {label(plan.baseMonth)}{plan.runningMonth ? ` · ${label(plan.runningMonth)} ${en ? "running (forecast)" : "chưa hết tháng (hiện forecast)"}` : ""}</span>
        <span className="fch-chip">{en ? "Actual" : "Actual"} {actYear} <b>{qtyFmt.format(sum(actual.map((c) => c.qty)))}</b> <small>{moneyShort(sum(actual.map((c) => c.revenue)))}</small></span>
        <span className="fch-chip">{en ? "Future forecast" : "Forecast tương lai"} <b>{qtyFmt.format(sum(fc.map((c) => c.qty)))}</b> <small>{moneyShort(sum(fc.map((c) => c.revenue)))}</small></span>
        <span className="fch-chip">Part <b>{lines.length.toLocaleString("en-US")}</b> <small>{groups.length} {en ? "products" : "sản phẩm"}</small></span>
        <span className={`fch-chip${sparse ? " warn" : ""}`} title={en ? "Fewer than 3 months with sales" : "Dưới 3 tháng có bán"}>{en ? "Sparse data" : "Dữ liệu thưa"} <b>{sparse}</b></span>
      </section>
      <section className="forecast-toolbar">
        <label className="forecast-search"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm Part Number hoặc sản phẩm…" /></label>
        <select aria-label="Danh mục khai báo" value={cat} onChange={(e) => { setCat(e.target.value); setCol("all"); }}><option value="all">Tất cả danh mục</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>
        <select aria-label="Collection" value={col} onChange={(e) => setCol(e.target.value)}><option value="all">Tất cả Collection</option>{cols.map((c) => <option key={c}>{c}</option>)}</select>
        <div className="forecast-legend" title={en ? "Large number: Qty · small number: $" : "Số lớn: Qty · Số nhỏ: $"}><span className="actual">Thực tế</span><span className="forecast">Forecast</span><small>Qty · $</small></div>
        <div className="forecast-table-actions">
            <button type="button" className="forecast-export" disabled={exporting || !lines.length} onClick={() => void exportExcel()}><FileDown />{exporting ? (en ? "Exporting…" : "Đang xuất…") : en ? "Export Excel" : "Xuất Excel"}</button>
            <span className="forecast-mrp" title={approved?.approved_at ? `${en ? "approved" : "duyệt"} ${dmy(approved.approved_at)}` : undefined}>
              {en ? "MRP uses" : "MRP đang dùng"}: <em className="forecast-mrp-name" title={approved?.version_name || undefined}>{approved ? approved.version_name : en ? "none approved" : "chưa có bản duyệt"}</em>
              {diffN ? <small className="fc-diff-note" title={en ? "The table is recalculated from the latest data. Outlined cells differ from the version MRP uses; hover a cell for the approved number." : "Bảng tính lại từ dữ liệu mới nhất. Ô viền cam khác bản MRP đang dùng; rê chuột vào ô để xem số đã duyệt."}>{en ? `Draft: ${diffN} cells differ` : `Bản nháp: ${diffN} ô khác bản duyệt`}</small> : null}
              {canApprove ? <button type="button" disabled={busy || !!settingsError} title={settingsError ? (en ? "Forecast settings did not load" : "Chưa tải được Cài đặt Forecast") : undefined} onClick={() => void publish()}><CheckCircle2 />{busy ? (en ? "Saving…" : "Đang lưu…") : en ? "Approve for MRP" : "Duyệt cho MRP"}</button> : null}
            </span>
        </div>
      </section>
      <section className="forecast-table-card compact">
        {settingsError ? <div className="forecast-msg error">{en ? `Forecast settings did not load (${settingsError}). The table uses default seasonality factors and cannot be approved. Reload the page.` : `Không tải được Cài đặt Forecast (${settingsError}). Bảng đang dùng hệ số mùa vụ mặc định và không duyệt được. Hãy tải lại trang.`}</div> : null}
        {err ? <div className="forecast-msg error">{err}</div> : null}{retireAsk ? <RetireConfirm ask={retireAsk} en={en} onClose={() => setRetireAsk(null)} /> : null}{undo ? <div className={`forecast-toast retire-undo${msg ? " stacked" : ""}`} role="status"><span>{undo.label}</span><button type="button" onClick={() => void undoRetire()}>{en ? "Undo" : "Hoàn tác"}</button><button type="button" className="x" aria-label={en ? "Close" : "Đóng"} onClick={() => setUndo(null)}>×</button></div> : null}{approveNotes.length ? <details className="forecast-notes"><summary>{en ? `Engine notes for the approved version: ${approveNotes.length}` : `Lưu ý của engine cho bản vừa duyệt: ${approveNotes.length}`}<button type="button" onClick={(e) => { e.preventDefault(); setApproveNotes([]); }} aria-label={en ? "Close" : "Đóng"}>×</button></summary><ul>{approveNotes.map((n, i) => <li key={i}>{n}</li>)}</ul></details> : null}{msg ? <div className="forecast-toast" role="status">{msg}</div> : null}
        <div className="forecast-table-scroll">
          <table>
            <thead>
              <tr>
                <th rowSpan={2} className="forecast-fixed-category">Danh mục khai báo</th>
                <th rowSpan={2} className="forecast-fixed-product">Collection</th>
                <th rowSpan={2} className="forecast-fixed-part">Part Number</th>
                {years.map((y) => <th key={y} colSpan={ym(y).length + 1}>{y}</th>)}
                <th rowSpan={3}>{years.length === 2 ? "TỔNG 2 NĂM" : `TỔNG ${years.length} NĂM`}</th>
              </tr>
              <tr>
                {years.map((y) => [
                  ...ym(y).map((m) => <th key={m} className={headClass(m)} title={m === plan.runningMonth ? (en ? "Month still running: forecast shown" : "Tháng chưa hết: hiện forecast") : undefined}>{label(m)}</th>),
                  <th key={`t${y}`} className="year-total-head">Total {y}</th>,
                ])}
              </tr>
              <tr className="forecast-factor-row">
                <th colSpan={3} className="forecast-factor-label">{en ? "Seasonal factor vs previous month (settings)" : "Hệ số mùa vụ so với tháng trước (cài đặt)"}</th>
                {years.map((y) => [
                  ...ym(y).map((m) => <th key={m} className={m <= plan.cutoffMonth ? "factor-actual" : ""} title={m <= plan.cutoffMonth ? (en ? "Actual month: factor not used" : "Tháng actual: không dùng hệ số") : (en ? "Forecast = previous month × this factor (chained from the base month)" : "Forecast = tháng trước × hệ số này (nhân dồn từ tháng nền)")}>{factorOf(m)}</th>),
                  <th key={`t${y}`} className="year-total-head" />,
                ])}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const t = monthTotals(g.lines, plan.targetMonths);
                return [
                  <tr key={`${g.key}-subtotal`} className="forecast-product-subtotal">
                    <td colSpan={3}><div className="fc-group-head">{partsImport ? <button type="button" className="fc-group-retire" disabled={!!saving} title={en ? "Discontinue whole group" : "Khai tử cả nhóm"} aria-label={en ? "Discontinue whole group" : "Khai tử cả nhóm"} onClick={(e) => { e.stopPropagation(); retireGroup(g.productName, g.category, g.lines); }}>{saving === `grp:${g.productName}` ? "…" : <Ban size={12} strokeWidth={2.4} />}</button> : null}<div><strong>{g.productName}</strong><span>{g.category} · {g.lines.length} Part</span></div>{routeSelect(g.lines, g.productName)}</div></td>
                    {years.map((y) => [...ym(y).map((m) => <td key={m}><Value total cell={t[m]} /></td>), <td key={`t${y}`}>{yearTotal(g.lines, y)}</td>])}
                    <td>{grand(g.lines)}</td>
                  </tr>,
                  ...g.lines.map((l) => (
                    <tr key={l.key} className={`forecast-part-row${l.discontinued ? " discontinued" : ""}`} tabIndex={0} title={en ? "Open the analysis of this Part" : "Mở phân tích mã hàng này"}
                      onClick={() => setDrill(l)} onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); setDrill(l); } }}>
                      <td>{categoryCell(l)}</td>
                      <td><strong>{l.productName}</strong></td>
                      <td>
                        <strong className="forecast-part-link" title={l.description}>{l.partNumber}</strong>
                        {l.description && l.description !== l.partNumber ? <span className="mg-desc fc-desc">{l.description}</span> : null}
                        {l.historySourceProduct ? <small className={`forecast-line-history-note${l.historySourceApplied ? "" : " missing"}`}>{l.historySourceApplied ? `Dùng lịch sử sale của ${l.historySourceProduct}` : `Chưa tìm thấy lịch sử của ${l.historySourceProduct}`}</small> : null}
                      </td>
                      {years.map((y) => [...ym(y).map((m) => <td key={m}><Value cell={l.cells.find((c) => c.month === m)} approvedQty={apQty(l.partNumber, m)} /></td>), <td key={`t${y}`}><Value total cell={yearCell(l, y)} /></td>])}
                      <td>{grand([l])}</td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}><strong>TỔNG TẤT CẢ SẢN PHẨM</strong><small>{lines.length} Part</small></td>
                {years.map((y) => [...ym(y).map((m) => <td key={m}><Value total cell={totals[m]} /></td>), <td key={`t${y}`}>{yearTotal(lines, y)}</td>])}
                <td>{grand(lines)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        {lines.length ? null : <div className="forecast-empty"><PackageSearch /><strong>Không có Part phù hợp bộ lọc</strong></div>}
        {drill ? <PartDrill line={drill} salesRows={salesRows} parts={parts} settings={settings} plan={plan} onClose={() => setDrill(null)} /> : null}
        {sparse ? <footer><TriangleAlert />{`${sparse} Part có dưới 3 tháng phát sinh bán hàng; forecast của các Part này là run-rate và cần planner kiểm tra.`}</footer> : null}
      </section>
    </div>
  );
}
