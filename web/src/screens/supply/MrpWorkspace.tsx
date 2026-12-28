// MRP (Louis 2026-12-28): one screen for the whole flow, built on the old "Nhu cầu vật tư" layout.
// Forecast FG → − FG stock → MPS → × BOM = material demand → MRP calculation → Purchase Order (PO + forecast per supplier).
// Steps 1–4 are computed here from the latest MRP run (lib/mrpFlow.ts); calculation, purchase order and supplier
// policy are the supply/ module screens (planModule.js) mounted in their tab.
import { Fragment, useEffect, useMemo, useState } from "react";
import { ArrowRight, Boxes, Calculator, ChevronDown, ChevronRight, Factory, FileSpreadsheet, Layers, PackageMinus, RefreshCw, Search, Send, Settings2, TrendingUp, TriangleAlert } from "lucide-react";
import PlanPage from "../plan/PlanPage";
import { isEn, monShort } from "../../lib/i18n";
import { loadFlow, sum, type FgRow, type FlowData, type MatRow } from "../../lib/mrpFlow";

const V = (vi: string, en: string) => (isEn() ? en : vi);
type Tab = "mps" | "demand" | "calc" | "po" | "policy" | "import";
const PLAN_ROUTE: Partial<Record<Tab, string>> = { calc: "chay-mrp", po: "ke-hoach-ncc", policy: "lead-time", import: "nap-du-lieu" };
const TABS: Tab[] = ["mps", "demand", "calc", "po", "policy", "import"];
const OLD: Record<string, Tab> = { "ke-hoach-ncc": "po", "chay-mrp": "calc", "lead-time": "policy", "nap-du-lieu": "import", demand: "demand" };
// Louis 2026-12-28 06:09: MPS and Purchase Order are their own menu items (#/mps under Forecast, #/purchase-order after Ongoing);
// #/mrp keeps material demand, calculation, supplier policy and Excel import. All three share this header and flow stepper.
export type WsPage = "mrp" | "mps" | "purchase-order";
const PAGE_TAB: Record<WsPage, Tab | null> = { mrp: null, mps: "mps", "purchase-order": "po" };
const TAB_PAGE: Partial<Record<Tab, WsPage>> = { mps: "mps", po: "purchase-order" };
const tabFromHash = (): Tab => { const h = location.hash.replace(/^#\/?/, "").split("?")[0], [p, s] = h.split("/"); const fixed = PAGE_TAB[p as WsPage]; if (fixed) return fixed; const t = s as Tab; return OLD[h] || (TABS.includes(t) && !TAB_PAGE[t] ? t : "demand"); };
const nf = (d: number) => new Intl.NumberFormat(isEn() ? "en-US" : "vi-VN", { maximumFractionDigits: d });
const q0 = (v: number) => (v ? nf(0).format(Math.ceil(v - 1e-9)) : ""); // whole units, rounded up (Louis 2026-12-28)
const qd = (v: number) => (v ? nf(Math.abs(v) < 1 ? 4 : Math.abs(v) < 100 ? 2 : 0).format(v) : "");
const mHead = (m: string) => (isEn() ? `${monShort(Number(m.slice(5, 7)))} ${m.slice(2, 4)}` : `T${Number(m.slice(5, 7))}/${m.slice(2, 4)}`);
const dmy = (d: string) => d.split("-").reverse().join("/");
const ROUTE: Record<string, [string, string]> = { as_make: ["Tự SX tại AS", "Made at AS"], havas_btp: ["BTP Havas", "Havas BTP"], havas_set: ["Bộ Havas", "Havas set"], "": ["Theo BOM", "Per BOM"] };

export default function MrpWorkspace({ page = "mrp" }: { page?: WsPage }) {
  const [tab, setTabState] = useState<Tab>(tabFromHash);
  const [data, setData] = useState<FlowData | null>(null), [loading, setLoading] = useState(true), [err, setErr] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => { const f = () => setTabState(tabFromHash()); addEventListener("hashchange", f); addEventListener("popstate", f); return () => { removeEventListener("hashchange", f); removeEventListener("popstate", f); }; }, []);
  useEffect(() => {
    let alive = true; setLoading(true); setErr("");
    loadFlow(reload > 0).then((d) => alive && setData(d)).catch((e) => alive && setErr(e instanceof Error ? e.message : String(e))).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [reload]);
  useEffect(() => { const f = () => setReload((r) => r + 1); addEventListener("planning-data-changed", f); addEventListener("plan-run-finished", f); return () => { removeEventListener("planning-data-changed", f); removeEventListener("plan-run-finished", f); }; }, []);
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
    { tab: "calc", icon: Calculator, label: ["Tính toán MRP", "MRP calculation"], value: data ? String(data.plannedItems) : "—", note: data ? V(`mã cần đặt · ${data.alerts} cảnh báo`, `items to order · ${data.alerts} alerts`) : "", tone: data?.alerts ? "warn" : "" },
    { tab: "po", icon: Send, label: ["Purchase Order", "Purchase order"], value: data ? String(data.plannedSuppliers) : "—", note: V("NCC: gửi PO + forecast", "suppliers: send PO + forecast") },
  ];
  return (
    <div className="mrp-ws">
      <section className="mrp-ws-head">
        <div>
          <span>{V("HOẠCH ĐỊNH CUNG ỨNG", "SUPPLY PLANNING")}{page === "mps" ? " · MPS" : page === "purchase-order" ? " · PURCHASE ORDER" : " · MRP"}</span>
          <h2>{page === "mps" ? V("MPS: thành phẩm cần sản xuất / đặt hàng", "MPS: finished goods to make / order") : page === "purchase-order" ? V("Purchase Order: gửi PO + forecast cho NCC", "Purchase order: send PO + forecast to suppliers") : V("MRP: nhu cầu NVL và tính toán đặt hàng", "MRP: material demand and order calculation")}</h2>
          <p>{data ? V(`Theo lần chạy MRP ngày ${dmy(data.runDate)}${data.versionName ? ` · Forecast ${data.versionName}` : ""}. Chạy lại MRP ở bước Tính toán khi forecast, tồn kho, PO hoặc BOM thay đổi.`, `From the MRP run of ${dmy(data.runDate)}${data.versionName ? ` · forecast ${data.versionName}` : ""}. Re-run MRP in the Calculation step when forecast, stock, POs or BOMs change.`) : V("Forecast thành phẩm − tồn thành phẩm = MPS; MPS × BOM = nhu cầu NVL; trừ tồn và PO đang về = lượng cần đặt.", "FG forecast − FG stock = MPS; MPS × BOM = material demand; minus stock and POs on the way = quantity to order.")}</p>
        </div>
        <button type="button" className="secondary" onClick={() => setReload((r) => r + 1)} disabled={loading}><RefreshCw className={loading ? "spin" : ""} />{V("Tải lại", "Reload")}</button>
      </section>
      <nav className="mrp-flow" aria-label={V("Quy trình MRP", "MRP flow")}>
        {steps.map((s, i) => {
          const on = s.tab === tab;
          return (
            <Fragment key={i}>
              {i ? <ArrowRight className="mrp-flow-arrow" aria-hidden /> : null}
              <button type="button" className={`mrp-step ${on ? "active" : ""} ${s.tone || ""}`} onClick={() => setTab(s.tab)}>
                <s.icon /><span>{V(...s.label)}</span><strong>{s.value}</strong><small>{s.note}</small>
              </button>
            </Fragment>
          );
        })}
      </nav>
      {page === "mrp" ? <nav className="mrp-tabs" role="tablist">
        {([["demand", Layers, "Nhu cầu NVL", "Material demand"], ["calc", Calculator, "Tính toán MRP", "MRP calculation"]] as const).map(([t, Icon, vi, en]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}><Icon />{V(vi, en)}</button>
        ))}
        <span className="mrp-tabs-gap" />
        <button type="button" role="tab" aria-selected={tab === "policy"} className={`minor ${tab === "policy" ? "active" : ""}`} onClick={() => setTab("policy")}><Settings2 />{V("Lead time & chính sách NCC", "Lead time & supplier policy")}</button>
        <button type="button" role="tab" aria-selected={tab === "import"} className={`minor ${tab === "import" ? "active" : ""}`} onClick={() => setTab("import")}><FileSpreadsheet />{V("Nạp Excel", "Excel import")}</button>
      </nav> : null}
      {data?.stale.length && !PLAN_ROUTE[tab] ? (
        <div className="mrp-warn mrp-stale"><TriangleAlert /><span>{V(`${data.stale.map((s) => ({ bom: "BOM", route: "phương thức sản xuất", stock: "tồn kho" }[s])).join(", ")} đã đổi sau lần chạy MRP ngày ${dmy(data.runDate)}. Số MPS / nhu cầu dưới đây dùng dữ liệu mới nhất, còn bước Tính toán vẫn theo lần chạy cũ: hãy chạy lại MRP.`, `${data.stale.map((s) => ({ bom: "BOM", route: "production route", stock: "stock" }[s])).join(", ")} changed after the MRP run of ${dmy(data.runDate)}. MPS / demand below use the latest data while the calculation still follows the old run: re-run MRP.`)}</span><a href="#/mrp/calc" onClick={(e) => { e.preventDefault(); setTab("calc"); }}>{V("Chạy lại MRP", "Re-run MRP")}</a></div>
      ) : null}
      {PLAN_ROUTE[tab] ? <PlanPage id={PLAN_ROUTE[tab]!} /> : (
        <>
          {err ? <div className="demand-message error"><TriangleAlert />{err}</div> : null}
          {loading && !data ? <div className="demand-empty"><RefreshCw className="spin" /><strong>{V("Đang tải kết quả MRP…", "Loading the MRP result…")}</strong></div> : null}
          {!loading && !data && !err ? <div className="demand-empty"><Calculator /><strong>{V("Chưa có lần chạy MRP hoàn tất", "No completed MRP run yet")}</strong><span>{V("Mở bước 3. Tính toán MRP để chạy.", "Open step 3, MRP calculation, to run it.")}</span></div> : null}
          {data && tab === "mps" ? <MpsTab data={data} /> : null}
          {data && tab === "demand" ? <DemandTab data={data} /> : null}
        </>
      )}
    </div>
  );
}

type Measure = "forecast" | "stockUsed" | "mps";
const SUB: [Measure, string, string][] = [["forecast", "Forecast", "Forecast"], ["stockUsed", "Tồn kho", "Stock"], ["mps", "Cần SX", "To produce"]];

function MpsTab({ data }: { data: FlowData }) {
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
        <div className="mrp-legend"><i className="fc" />Forecast<i className="st" />{V("Tồn kho", "Stock")}<i className="mps" />{V("Cần sản xuất", "To produce")}</div>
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
                    <td><span className="mrp-fg"><strong>{f.code}</strong><small>{f.name}</small>{!f.hasBom ? <em className="mrp-tag red">{V("Chưa có BOM", "No BOM")}</em> : null}</span></td>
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

function DemandTab({ data }: { data: FlowData }) {
  const [q, setQ] = useState(""), [group, setGroup] = useState("all"), [open, setOpen] = useState(""), [noSup, setNoSup] = useState(false);
  const Q = q.trim().toUpperCase();
  const groupsAll = useMemo(() => [...new Set(data.mats.map((m) => m.group || "—"))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [data.mats]);
  const rows = data.mats.filter((m) => (!noSup || m.noSupplier) && (group === "all" || (m.group || "—") === group) && (!Q || `${m.code} ${m.name} ${m.group} ${m.pegs.map((p) => p.fgCode).join(" ")}`.toUpperCase().includes(Q)));
  const grouped = useMemo(() => { const m = new Map<string, MatRow[]>(); for (const r of rows) { const k = r.group || "—"; m.set(k, [...(m.get(k) || []), r]); } return [...m]; }, [rows]);
  const H = data.months;
  return (
    <section className="demand-table-card mrp-card">
      <header>
        <div><span>{V("BƯỚC 4 · NHU CẦU NGUYÊN VẬT LIỆU", "STEP 4 · MATERIAL DEMAND")}</span><h3>{V("Nhu cầu NVL = MPS × định mức BOM đang chọn cho MRP", "Material demand = MPS × the BOM chosen for MRP")}</h3></div>
        <div className="demand-legend"><small>{V("Bấm một mã để xem thành phẩm tạo ra nhu cầu", "Click a material to see which FG create its demand")}</small></div>
      </header>
      {data.noBom.length ? <div className="mrp-warn"><TriangleAlert /><span>{V(`${data.noBom.length} thành phẩm có MPS nhưng chưa có BOM nên chưa tính được NVL: `, `${data.noBom.length} FG with MPS have no BOM, so their materials are not counted: `)}{data.noBom.slice(0, 8).map((f) => f.code).join(", ")}{data.noBom.length > 8 ? "…" : ""}</span><a href="#/bom">{V("Mở BOM", "Open BOM")}</a></div> : null}
      <div className="mrp-filters">
        <label className="demand-search"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={V("Tìm NVL hoặc thành phẩm…", "Search material or FG…")} /></label>
        <select value={group} onChange={(e) => setGroup(e.target.value)}><option value="all">{V("Tất cả nhóm", "All groups")}</option>{groupsAll.map((g) => <option key={g} value={g}>{g}</option>)}</select>
        <label className="mrp-check"><input type="checkbox" checked={noSup} onChange={(e) => setNoSup(e.target.checked)} />{V(`Chưa có NCC (${data.mats.filter((m) => m.noSupplier).length})`, `No supplier (${data.mats.filter((m) => m.noSupplier).length})`)}</label>
        <small className="mrp-note">{V(`${rows.length} mã NVL`, `${rows.length} materials`)}</small>
        <small className="mrp-note">{V("Từng tháng làm tròn lên khi hiển thị; cột Tổng làm tròn một lần nên có thể nhỏ hơn tổng các tháng.", "Each month is rounded up for display; Total is rounded once, so it can be less than the sum of the months.")}</small>
      </div>
      <div className="demand-table-scroll">
        <table className="mrp-demand-table">
          <thead><tr><th>{V("Nhóm", "Group")}</th><th>{V("Mã NVL", "Material")}</th><th>UOM</th>{H.map((m) => <th key={m} className="forecast">{mHead(m)}</th>)}<th className="num">{V("Tổng", "Total")}</th></tr></thead>
          <tbody>
            {grouped.flatMap(([g, ms]) => {
              const tot = H.map((_, i) => sum(ms.map((m) => m.demand[i]))), uoms = new Set(ms.map((m) => m.uom)), one = uoms.size === 1; // U138: never add yd to ea
              return [
                <tr key={`g-${g}`} className="demand-group-row"><td colSpan={2}><strong>{g}</strong><small>{ms.length} {V("mã", "items")}</small></td><td>{one ? [...uoms][0] : <small title={[...uoms].join(", ")}>{V("nhiều ĐVT", "mixed UOM")}</small>}</td>{tot.map((t, i) => <td key={i}>{one ? q0(t) : ""}</td>)}<td>{one ? q0(sum(tot)) : ""}</td></tr>,
                ...ms.flatMap((m) => {
                  const isOpen = open === m.itemId;
                  return [
                    <tr key={m.itemId} className={isOpen ? "expanded" : ""}>
                      <td>{m.group}</td>
                      <td><button type="button" className="demand-part-toggle" onClick={() => setOpen(isOpen ? "" : m.itemId)}>{isOpen ? <ChevronDown /> : <ChevronRight />}<span><strong>{m.code}{m.inSet ? <em className="mrp-tag">{V("trong bộ Havas", "in Havas set")}</em> : null}{m.noSupplier ? <em className="mrp-tag red" title={V("Chưa có NCC nên bước Tính toán MRP bỏ qua mã này. Khai báo NCC ở tab Lead time & chính sách NCC.", "No supplier, so the MRP calculation skips it. Set one in Lead time & supplier policy.")}>{V("Chưa có NCC", "No supplier")}</em> : null}</strong><small>{m.name}</small></span></button></td>
                      <td>{m.uom}</td>
                      {m.demand.map((v, i) => <td key={i} className="forecast">{q0(v)}</td>)}
                      <td><strong>{q0(sum(m.demand))}</strong></td>
                    </tr>,
                    isOpen ? (
                      <tr key={`${m.itemId}-d`} className="demand-detail-row"><td colSpan={H.length + 4}>
                        <div className="demand-pegging">
                          <header><div><span>{V("NGUỒN TẠO NHU CẦU", "WHERE THE DEMAND COMES FROM")}</span><strong>{V(`${m.pegs.length} thành phẩm dùng mã này`, `${m.pegs.length} finished goods use this material`)}</strong></div></header>
                          <div><table>
                            <thead><tr><th>{V("Thành phẩm", "Finished good")}</th><th>{V("Định mức / 1 TP", "Qty per FG")}</th><th>{V("MPS (tổng)", "MPS (total)")}</th><th>{V("Nhu cầu NVL (tổng)", "Material demand (total)")}</th></tr></thead>
                            <tbody>{[...m.pegs].sort((a, b) => sum(b.qty) - sum(a.qty)).map((p) => { const f = data.fg.find((x) => x.itemId === p.fgId); return <tr key={p.fgId}><td><strong>{p.fgCode}</strong><small>{f?.name}</small></td><td>{qd(p.qtyPer)} {m.uom}</td><td>{q0(f ? sum(f.mps) : 0)}</td><td><strong>{q0(sum(p.qty))} {m.uom}</strong></td></tr>; })}</tbody>
                          </table></div>
                        </div>
                      </td></tr>
                    ) : null,
                  ];
                }),
              ];
            })}
            {!rows.length ? <tr><td colSpan={H.length + 4} className="mz-empty">{V("Không có NVL khớp bộ lọc.", "No material matches the filter.")}</td></tr> : null}
          </tbody>
        </table>
      </div>
      <footer><Boxes /><span>{V("Bước tiếp theo: 3. Tính toán MRP trừ tồn kho và PO đang về, áp lead time, MOQ, bội số để ra lượng cần đặt theo từng NCC.", "Next: 3. MRP calculation nets stock and POs on the way and applies lead time, MOQ and multiples to get the quantity to order per supplier.")}</span></footer>
    </section>
  );
}
