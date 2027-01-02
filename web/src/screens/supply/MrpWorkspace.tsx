// MRP (Louis 2026-12-28): one screen for the whole flow, built on the old "Nhu cầu vật tư" layout.
// Forecast FG → − FG stock → MPS → × BOM = material demand → MRP calculation → Purchase Order (PO + forecast per supplier).
// Steps 1–4 are computed here from the latest MRP run (lib/mrpFlow.ts); calculation, purchase order and supplier
// policy are the supply/ module screens (planModule.js) mounted in their tab.
import { Fragment, useEffect, useMemo, useState } from "react";
import { rest } from "../../lib/supabase";
import { LoadError } from "../../components/ui";
import { ArrowRight, Boxes, LayoutDashboard, Calculator, Factory, FileSpreadsheet, Layers, PackageMinus, RefreshCw, Search, Send, Settings2, TrendingUp, TriangleAlert } from "lucide-react";
import PlanPage from "../plan/PlanPage";
import PlanStatusBar from "../../components/PlanStatusBar";
import HavasOverview from "./HavasOverview";
import MrpGrid, { RunMrpBar } from "./MrpGrid";
import { isEn, monShort } from "../../lib/i18n";
import { loadFlow, peekFlow, storedFlow, sum, type FgRow, type FlowData } from "../../lib/mrpFlow";

const V = (vi: string, en: string) => (isEn() ? en : vi);
type Tab = "mps" | "demand" | "btp" | "havas" | "calc" | "po" | "policy" | "import";
const PLAN_ROUTE: Partial<Record<Tab, string>> = { po: "ke-hoach-ncc", policy: "lead-time", import: "nap-du-lieu" };
const TABS: Tab[] = ["mps", "demand", "btp", "havas", "calc", "po", "policy", "import"];
const OLD: Record<string, Tab> = { "ke-hoach-ncc": "po", "chay-mrp": "demand", "lead-time": "policy", "nap-du-lieu": "import", demand: "demand" };
// Louis 2026-12-28 06:09: MPS and Purchase Order are their own menu items (#/mps under Forecast, #/purchase-order after Ongoing);
// #/mrp keeps material demand, calculation, supplier policy and Excel import. All three share this header and flow stepper.
export type WsPage = "mrp" | "mps" | "purchase-order";
const PAGE_TAB: Record<WsPage, Tab | null> = { mrp: null, mps: "mps", "purchase-order": "po" };
const TAB_PAGE: Partial<Record<Tab, WsPage>> = { mps: "mps", po: "purchase-order" };
const tabFromHash = (): Tab => {
  if (/^#\/?mrp\/havaspo/.test(location.hash)) { sessionStorage.setItem("ongoing-view", "havas"); location.replace("#/ongoing"); } // Louis 2027-01-01: Havas PO analysis lives under Ongoing
  const h = location.hash.replace(/^#\/?/, "").split("?")[0], [p, s] = h.split("/"); const fixed = PAGE_TAB[p as WsPage]; if (fixed) return fixed; const t = s as Tab; return OLD[h] || (TABS.includes(t) && !TAB_PAGE[t] && t !== "calc" ? t : "demand"); }; // Louis 06:41: calculation merged into the demand grid
const nf = (d: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: d });
const q0 = (v: number) => (v ? nf(0).format(Math.ceil(v - 1e-9)) : ""); // whole units, rounded up (Louis 2026-12-28)
const mHead = (m: string) => (isEn() ? `${monShort(Number(m.slice(5, 7)))} ${m.slice(2, 4)}` : `T${Number(m.slice(5, 7))}/${m.slice(2, 4)}`);
const dmy = (d: string) => d.split("-").reverse().join("/");
const ROUTE: Record<string, [string, string]> = { as_make: ["Tự SX tại AS", "Made at AS"], havas_btp: ["BTP Havas", "Havas BTP"], havas_set: ["Bộ Havas", "Havas set"], "": ["Theo BOM", "Per BOM"] };

export default function MrpWorkspace({ page = "mrp", canEdit = false }: { page?: WsPage; canEdit?: boolean }) {
  const [tab, setTabState] = useState<Tab>(tabFromHash);
  const cached = peekFlow();
  const [data, setData] = useState<FlowData | null>(cached ?? null), [loading, setLoading] = useState(cached === undefined), [err, setErr] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [reload, setReload] = useState({ n: 0, force: false });
  useEffect(() => { const f = () => setTabState(tabFromHash()); addEventListener("hashchange", f); addEventListener("popstate", f); return () => { removeEventListener("hashchange", f); removeEventListener("popstate", f); }; }, []);
  useEffect(() => {
    /* Louis 2026-12-28: show cached data at once (this tab or browser storage), check for changes quietly, reload only what changed */
    let alive = true; setErr("");
    void (async () => {
      let have = peekFlow() !== undefined;
      if (!have) { const s = await storedFlow(); if (alive && s !== undefined) { setData(s); setLoading(false); have = true; } }
      if (alive) setRefreshing(true);
      try { const d = await loadFlow(reload.force); if (alive) setData(d); }
      catch (e) { if (alive) setErr(e instanceof Error ? e.message : String(e)); }
      finally { if (alive) { setLoading(false); setRefreshing(false); } }
    })();
    return () => { alive = false; };
  }, [reload]);
  useEffect(() => { const f = () => setReload((r) => ({ n: r.n + 1, force: false })); addEventListener("planning-data-changed", f); addEventListener("plan-run-finished", f); return () => { removeEventListener("planning-data-changed", f); removeEventListener("plan-run-finished", f); }; }, []);
  const setTab = (t: Tab) => { if (t === tab) return; const other = TAB_PAGE[t]; if (other || page !== "mrp") { location.hash = other ? `#/${other}` : `#/mrp/${t}`; return; } setTabState(t); history.pushState(null, "", `#/mrp/${t}`); }; // U140: Back returns to the previous tab

  const k = useMemo(() => {
    if (!data) return null;
    const fc = sum(data.fg.map((f) => sum(f.forecast))), used = sum(data.fg.map((f) => sum(f.stockUsed))), mps = sum(data.fg.map((f) => sum(f.mps)));
    return { fc, used, mps, fgMps: data.fg.filter((f) => f.mps.some((x) => x > 0)).length, mats: data.mats.length };
  }, [data]);
  const steps: { tab: Tab; icon: typeof TrendingUp; label: [string, string]; value: string; note: string; tone?: string }[] = [
    { tab: "mps", icon: TrendingUp, label: ["Forecast thành phẩm", "FG forecast"], value: k ? q0(k.fc) || "0" : "—", note: data ? V(`${data.fg.length} mã · ${data.months.length} tháng`, `${data.fg.length} items · ${data.months.length} months`) : "" },
    { tab: "mps", icon: PackageMinus, label: ["− Tồn thành phẩm", "− FG stock"], value: k ? q0(k.used) || "0" : "—", note: V("dùng trước cho forecast", "used first") },
    { tab: "mps", icon: Factory, label: ["MPS", "MPS"], value: k ? q0(k.mps) || "0" : "—", note: k ? V(`${k.fgMps} thành phẩm cần làm/đặt`, `${k.fgMps} FG to make / order`) : "" },
    { tab: "demand", icon: Layers, label: ["× BOM = Nhu cầu NVL", "× BOM = material demand"], value: k ? String(k.mats) : "—", note: data?.noBom.length ? V(`${data.noBom.length} TP chưa có BOM`, `${data.noBom.length} FG without BOM`) : V("mã NVL có nhu cầu", "materials with demand"), tone: data?.noBom.length ? "warn" : "" },
    { tab: "demand", icon: Calculator, label: ["Tính toán MRP", "MRP calculation"], value: data ? String(data.plannedItems) : "—", note: data ? V(`mã cần đặt · ${data.alerts} cảnh báo`, `items to order · ${data.alerts} alerts`) : "", tone: data?.alerts ? "warn" : "" },
    { tab: "po", icon: Send, label: ["Purchase Order", "Purchase order"], value: data ? String(data.plannedSuppliers) : "—", note: V("NCC: gửi PO + forecast", "suppliers: send PO + forecast") },
  ];
  return (
    <div className="mrp-ws">
      <PlanStatusBar />
      {PLAN_ROUTE[tab] ? null : <section className="mrp-ws-head">
        <div>
          <span>{V("HOẠCH ĐỊNH CUNG ỨNG", "SUPPLY PLANNING")}{page === "mps" ? " · MPS" : page === "purchase-order" ? " · PURCHASE ORDER" : " · MRP"}</span>
          <h2>{page === "mps" ? V("MPS: thành phẩm cần sản xuất / đặt hàng", "MPS: finished goods to make / order") : page === "purchase-order" ? V("Purchase Order: gửi PO + forecast cho NCC", "Purchase order: send PO + forecast to suppliers") : V("MRP: nhu cầu NVL và tính toán đặt hàng", "MRP: material demand and order calculation")}</h2>
          <p>{data ? V(`Theo lần chạy MRP ngày ${dmy(data.runDate)}${data.versionName ? ` · Forecast ${data.versionName}` : ""}. Chạy lại MRP ở bước Tính toán khi forecast, tồn kho, PO hoặc BOM thay đổi.`, `From the MRP run of ${dmy(data.runDate)}${data.versionName ? ` · forecast ${data.versionName}` : ""}. Re-run MRP in the Calculation step when forecast, stock, POs or BOMs change.`) : V("Forecast thành phẩm − tồn thành phẩm = MPS; MPS × BOM = nhu cầu NVL; trừ tồn và PO đang về = lượng cần đặt.", "FG forecast − FG stock = MPS; MPS × BOM = material demand; minus stock and POs on the way = quantity to order.")}</p>
        </div>
        <button type="button" className="secondary" onClick={() => setReload((r) => ({ n: r.n + 1, force: true }))} disabled={loading || refreshing} title={V("Dữ liệu chỉ tải lại khi có thay đổi. Bấm để tải lại ngay.", "Data reloads only when it changed. Press to reload now.")}><RefreshCw className={loading || refreshing ? "spin" : ""} />{refreshing && !loading ? V("Đang kiểm tra…", "Checking…") : V("Tải lại", "Reload")}</button>
      </section>}
      <nav className="mrp-flow" aria-label={V("Quy trình MRP", "MRP flow")}>
        {steps.map((s, i) => {
          const on = s.tab === tab;
          return (
            <Fragment key={i}>
              {i ? <ArrowRight className="mrp-flow-arrow" aria-hidden /> : null}
              <button type="button" className={`mrp-step ${on ? "active" : ""} ${s.tone || ""}`} title={`${V(...s.label)}: ${s.value} · ${s.note}`} onClick={() => setTab(s.tab)}>
                <s.icon /><span>{V(...s.label)}</span><strong>{s.value}</strong><small>{s.note}</small>
              </button>
            </Fragment>
          );
        })}
      </nav>
      {page === "mrp" ? <nav className="mrp-tabs" role="tablist">
        {([["demand", Layers, "Đặt NCC chung (theo mã NVL)", "General suppliers (per material)"], ["btp", Boxes, "Đặt BTP Havas (theo bộ nệm)", "Havas BTP (per mattress set)"], ["havas", LayoutDashboard, "Tổng quan Havas (ban giám đốc)", "Havas overview (board)"]] as const).map(([t, Icon, vi, en]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}><Icon />{V(vi, en)}</button>
        ))}
        <span className="mrp-tabs-gap" />
        <button type="button" role="tab" aria-selected={tab === "policy"} className={`minor ${tab === "policy" ? "active" : ""}`} onClick={() => setTab("policy")}><Settings2 />{V("Lead time & chính sách NCC", "Lead time & supplier policy")}</button>
        <button type="button" role="tab" aria-selected={tab === "import"} className={`minor ${tab === "import" ? "active" : ""}`} onClick={() => setTab("import")}><FileSpreadsheet />{V("Nạp Excel", "Excel import")}</button>
      </nav> : null}
      {data?.stale.length && tab === "mps" ? (
        <div className="mrp-warn mrp-stale"><TriangleAlert /><span>{V(`${data.stale.map((s) => ({ bom: "BOM", route: "phương thức sản xuất", stock: "tồn kho", settings: "cài đặt MRP (kho tính tồn…)" }[s])).join(", ")} đã đổi sau lần chạy MRP ngày ${dmy(data.runDate)}. Hãy chạy lại MRP để MPS, nhu cầu và lượng cần đặt khớp với dữ liệu mới.`, `${data.stale.map((s) => ({ bom: "BOM", route: "production route", stock: "stock", settings: "MRP settings (counted stock locations…)" }[s])).join(", ")} changed after the MRP run of ${dmy(data.runDate)}. Re-run MRP so MPS, demand and order quantities match the new data.`)}</span><a href="#/mrp/demand" onClick={(e) => { e.preventDefault(); if (page === "mrp") document.querySelector(".mg-run")?.scrollIntoView({ block: "center" }); else location.hash = "#/mrp/demand"; }}>{V("Chạy lại MRP", "Re-run MRP")}</a></div>
      ) : null}
      {PLAN_ROUTE[tab] ? <div className={`mrp-plan-tab pt-${tab}`}><PlanPage id={PLAN_ROUTE[tab]!} /></div> : (
        <>
          {err ? <LoadError what={V("Không tải được kết quả MRP", "MRP results did not load")} error={err} onRetry={() => setReload((r) => ({ n: r.n + 1, force: true }))} /> : null}
          {loading && !data ? <div className="demand-empty"><RefreshCw className="spin" /><strong>{V("Đang tải kết quả MRP…", "Loading the MRP result…")}</strong></div> : null}
          {!loading && !data && !err ? <div className="demand-empty"><Calculator /><strong>{V("Chưa có lần chạy MRP hoàn tất", "No completed MRP run yet")}</strong><span>{V("Bấm Chạy MRP để tính.", "Press Run MRP to calculate.")}</span><RunMrpBar onRan={() => setReload((r) => ({ n: r.n + 1, force: false }))} /></div> : null}
          {data && tab === "mps" ? <MpsTab data={data} /> : null}
          {data && tab === "havas" ? <HavasOverview data={data} /> : null}
          {data && (tab === "demand" || tab === "btp") ? <MrpGrid key={tab} scope={tab === "btp" ? "btp" : "general"} data={data} onRan={() => setReload((r) => ({ n: r.n + 1, force: false }))} /> : null}
        </>
      )}
    </div>
  );
}

type Measure = "forecast" | "stockUsed" | "mps";
const SUB: [Measure, string, string][] = [["forecast", "Forecast", "Forecast"], ["stockUsed", "Tồn kho", "Stock"], ["mps", "Cần SX", "To produce"]];

function MpsTab({ data }: { data: FlowData }) {
  // U269: the stock file date, so a difference from Fishbowl today is easy to explain
  const [stockAt, setStockAt] = useState<{ date: string; file: string } | null>(null);
  useEffect(() => { let on = true; rest<any[]>("v_latest_inventory_import?select=snapshot_date,imported_at,file_name&limit=1").then((r) => { const x = r[0]; if (on && x) setStockAt({ date: String(x.snapshot_date || x.imported_at || "").slice(0, 10), file: String(x.file_name || "") }); }).catch(() => undefined); return () => { on = false; }; }, []);
  const [q, setQ] = useState(""), [route, setRoute] = useState("all"), [onlyMps, setOnlyMps] = useState(false);
  const Q = q.trim().toUpperCase();
  const rows = data.fg.filter((f) => (route === "all" || f.route === route) && (!onlyMps || f.mps.some((x) => x > 0)) && (!Q || `${f.code} ${f.name} ${f.collection}`.toUpperCase().includes(Q)));
  const groups = useMemo(() => { const m = new Map<string, FgRow[]>(); for (const f of rows) { const k = f.collection || V("Chưa có collection", "No collection"); m.set(k, [...(m.get(k) || []), f]); } return [...m]; }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const H = data.months;
  // Louis 2026-12-28 06:11: every month shows Forecast, stock used and quantity to produce side by side (no toggle).
  const cells = (get: (k2: Measure, i: number) => number) => [...H.map((_, i) => i), -1].flatMap((i) => SUB.map(([k2]) => { const v = get(k2, i); return <td key={`${i}-${k2}`} className={`num mrp-${k2}${k2 === "mps" && v > 0 ? " mrp-pos" : ""}${i < 0 ? " tot" : ""}`}>{q0(v)}</td>; }));
  return (
    <section className="demand-table-card mrp-card">
      <header>
        <div><span>{V("BƯỚC 1–3 · LỊCH SẢN XUẤT / ĐẶT HÀNG THÀNH PHẨM", "STEPS 1–3 · MASTER PRODUCTION SCHEDULE")}</span><h3>{V("MPS = Forecast − tồn thành phẩm (tồn dùng trước cho tháng sớm nhất)", "MPS = forecast − FG stock (stock used for the earliest months first)")}</h3></div>
        <div className="mrp-legend"><i className="fc" />Forecast<i className="st" />{V("Tồn kho", "Stock")}{stockAt?.date ? <small className="mps-stock-date" title={stockAt.file}>{V(`(file ngày ${dmy(stockAt.date)})`, `(file of ${dmy(stockAt.date)})`)}</small> : null}<i className="mps" />{V("Cần sản xuất", "To produce")}</div>
      </header>
      <div className="mrp-filters">
        <label className="demand-search"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={V("Tìm thành phẩm, collection…", "Search item, collection…")} /></label>
        <select value={route} onChange={(e) => setRoute(e.target.value)}>
          <option value="all">{V("Mọi phương thức", "All routes")}</option>
          {Object.keys(ROUTE).map((r) => <option key={r} value={r}>{V(...ROUTE[r])}</option>)}
        </select>
        <label className="mrp-check"><input type="checkbox" checked={onlyMps} onChange={(e) => setOnlyMps(e.target.checked)} />{V("Chỉ mã có MPS", "Only items with MPS")}</label>
        {data.firstFrac < 1 ? <small className="mrp-note">{V(`Tháng ${mHead(H[0])} chỉ tính ${Math.round(data.firstFrac * 100)}% forecast (số ngày còn lại từ ngày chạy), giống MRP.`, `${mHead(H[0])} counts ${Math.round(data.firstFrac * 100)}% of its forecast (days left from the run date), like MRP.`)}</small> : null}
      </div>
      <div className="demand-table-scroll">
        <table className="mrp-mps-table">
          <thead><tr><th>{V("Thành phẩm", "Finished good")}</th><th>{V("Phương thức", "Route")}</th><th className="num">{V("Tồn TP", "FG stock")}</th>{[...H, ""].map((m) => <th key={m || "t"} colSpan={3} className="mrp-mhead">{m ? mHead(m) : V("Tổng", "Total")}</th>)}</tr>
            <tr className="mrp-subhead"><th /><th /><th />{[...H, ""].flatMap((m) => SUB.map(([k2, vi, en]) => <th key={`${m}-${k2}`} className={`num mrp-${k2}`}>{V(vi, en)}</th>))}</tr></thead>
          <tbody>
            {groups.flatMap(([g, fs]) => {
              const tot = (k2: Measure) => H.map((_, i) => sum(fs.map((f) => f[k2][i])));
              const T = { forecast: tot("forecast"), stockUsed: tot("stockUsed"), mps: tot("mps") };
              return [
                <tr key={`g-${g}`} className="demand-group-row"><td colSpan={2}><strong>{g}</strong><small>{fs.length} {V("mã", "items")}</small></td><td className="num">{q0(sum(fs.map((f) => f.stock)))}</td>{cells((k2, i) => (i < 0 ? sum(T[k2]) : T[k2][i]))}</tr>,
                ...fs.map((f) => (
                  <tr key={f.itemId}>
                    <td><span className="mrp-fg" title={`${f.code}\n${f.name}`}><strong>{f.code}</strong><span className="mg-desc">{f.name}</span>{!f.hasBom ? <em className="mrp-tag red">{V("Chưa có BOM", "No BOM")}</em> : null}</span></td>
                    <td><span className={`mrp-route ${f.route || "none"}`}>{V(...ROUTE[f.route])}</span></td>
                    <td className="num">{q0(f.stock)}</td>
                    {cells((k2, i) => (i < 0 ? sum(f[k2]) : f[k2][i]))}
                  </tr>
                )),
              ];
            })}
            {!rows.length ? <tr><td colSpan={3 * H.length + 6} className="mz-empty">{V("Không có thành phẩm khớp bộ lọc.", "No finished good matches the filter.")}</td></tr> : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}
