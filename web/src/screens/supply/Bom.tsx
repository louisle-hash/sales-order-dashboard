// BOM — Bill of Materials: 1:1 port of legacy H0e / F0e (structures with MRP BOM choice, multilevel parts, excluded BOMs).
import { useEffect, useMemo, useState } from "react";
import { LoadError } from "../../components/ui";
import { ChevronDown, ChevronRight, CircleCheck, GitBranch, Layers, PackageCheck, PackageX, RefreshCw, Search, TriangleAlert } from "lucide-react";
import type { PartRow } from "../../lib/partMaster";
import { cmpBySize, normPn } from "../../lib/supplyCommon";
import { syncPlanningMaster } from "../../lib/sourceImports";
import { bomKey, buildDefinitions, byOutput, fmtUsage, loadBomMeta, loadBomRows, loadSelections, mergedComponents, multilevel, saveSelection, type BomDef, type BomMeta, type BomSelection } from "../../lib/bom";
import { isEn, loc } from "../../lib/i18n";
import { cachedLoad, peekCached } from "../../lib/dataCache";
import { api, restAll } from "../../lib/supabase";
import { applyBomChoices, ROUTE_LABEL, type Route } from "../../lib/productionRoute";
interface BomRoute { route: Route; req: Route | null; ok: boolean }
const routeName = (r: Route | null | undefined) => (r ? V(...ROUTE_LABEL[r]) : "");
const V = (vi: string, en: string) => (isEn() ? en : vi); /* U79 */

function BomLines({ def }: { def: BomDef }) {
  const merged = mergedComponents(def), repeated = new Set(merged.filter((c) => c.lineCount > 1).map((c) => `${c.partNumber}\u001f${c.uom}`));
  return (
    <div className="bom-line-detail">
      <div className="bom-line-summary">
        <span>ĐẦU RA</span><strong>{def.output.partNumber}</strong><b>{fmtUsage(def.output.quantity)} {def.output.uom}</b>
        <small>{`${def.components.length.toLocaleString("en-US")} dòng cấu tạo · ${merged.length.toLocaleString("en-US")} mã vật tư + UOM`}</small>
      </div>
      <div className="bom-line-scroll">
        <table>
          <thead><tr><th>Lớp / Thứ tự</th><th>Part Number</th><th>Mô tả</th><th>Định mức</th><th>UOM</th><th>Tổng trong BOM</th></tr></thead>
          <tbody>
            {def.components.map((c, i) => {
              const k = `${c.partNumber}\u001f${c.uom}`, m = merged.find((x) => x.partNumber === c.partNumber && x.uom === c.uom);
              return (
                <tr key={`${c.sourceRow}-${i}`}>
                  <td>{c.sortOrder || i + 1}</td><td><strong>{c.partNumber}</strong></td><td>{c.itemDescription || "—"}</td>
                  <td className="number">{fmtUsage(c.quantity)}</td><td>{c.uom}</td>
                  <td className="number">{repeated.has(k) && m ? <><strong>{fmtUsage(m.quantity)}</strong><small>{m.lineCount} lớp được cộng</small></> : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type Status = "all" | "automatic" | "selected" | "required" | "missing" | "routemissing" | "other";
/* Louis 2026-12-28: BOM data kept across screens; reloaded only when a BOM import, a BOM choice or a route changed */
interface BomScreenData { meta: BomMeta | null; sel: BomSelection[]; defs: BomDef[] }
const BOM_DEPS = ["bom_imports", "bom_mrp_selections", "production_route", "production_route_item"];
const loadBomScreen = (force = false) => cachedLoad<BomScreenData>("bom-screen", BOM_DEPS, async () => {
  const [m, s] = await Promise.all([loadBomMeta(), loadSelections().catch(() => [] as BomSelection[])]);
  return { meta: m, sel: s, defs: m ? buildDefinitions(await loadBomRows(m)).definitions : [] };
}, { force, persist: false });
export default function Bom({ parts, canManage }: { parts: PartRow[]; canManage: boolean }) {
  const pre = peekCached<BomScreenData>("bom-screen");
  const [defs, setDefs] = useState<BomDef[]>(pre?.defs || []), [excluded, setExcluded] = useState<BomMeta["excludedBoms"]>(pre?.meta?.excludedBoms || []), [meta, setMeta] = useState<BomMeta | null>(pre?.meta || null);
  const [selections, setSelections] = useState<BomSelection[]>(pre?.sel || []);
  /* Louis 2026-12-27 15:37 UTC: production route per collection. v_bom_route says which route each BOM is and whether
     it fits the route chosen for its output; BOMs of the wrong route can't be chosen. */
  const [routes, setRoutes] = useState<Map<string, BomRoute>>(new Map()), [routeIssues, setRouteIssues] = useState<Map<string, string>>(new Map());
  const loadRouteInfo = () => Promise.all([
    restAll<any>("v_bom_route?select=bom_number,revision,bom_route,required_route,route_ok&order=bom_number.asc,revision.asc").then((r) => setRoutes(new Map(r.map((x) => [bomKey(x.bom_number, x.revision), { route: x.bom_route, req: x.required_route || null, ok: x.route_ok !== false }])))),
    api<any[]>("/rest/v1/v_mrp_data_issues?select=issue_type,entity_code,message&issue_type=in.(bom_missing_route,bom_btp_incomplete)&limit=2000").then((r) => setRouteIssues(new Map((r.data || []).map((x) => { const [out, bom] = String(x.entity_code || "").split(" / "); return [x.issue_type === "bom_btp_incomplete" ? `bom_btp_incomplete|${bom || out}` : `${x.issue_type}|${normPn(out)}`, x.message || ""]; })))),
  ]).catch(() => undefined);
  useEffect(() => { void loadRouteInfo(); }, []);
  const [loading, setLoading] = useState(true), [err, setErr] = useState(""), [ok, setOk] = useState("");
  const [tab, setTab] = useState<"structures" | "multilevel" | "excluded">("structures"), [status, setStatus] = useState<Status>("all");
  const [q, setQ] = useState(""), [open, setOpen] = useState(""), [openMl, setOpenMl] = useState(""), [preview, setPreview] = useState<Record<string, string>>({});
  const [tryN, setTryN] = useState(0);
  useEffect(() => {
    (async () => {
      setLoading(!peekCached("bom-screen")); setErr("");
      try {
        const d = await loadBomScreen();
        setSelections(d.sel);
        if (!d.meta) { setDefs([]); setMeta(null); return; }
        setDefs(d.defs); setExcluded(d.meta.excludedBoms); setMeta(d.meta);
      } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setLoading(false); }
    })();
  }, [tryN]);
  const outs = useMemo(() => byOutput(defs), [defs]);
  const ml = useMemo(() => multilevel(defs), [defs]);
  const pm = useMemo(() => new Map(parts.map((p) => [normPn(p.partNumber), p])), [parts]);
  const sel = useMemo(() => new Map(selections.map((s) => [s.outputPartNumber, s])), [selections]);
  const Q = q.trim().toUpperCase();
  // Louis 2026-12-27: a BOM choice is only needed for parts with Forecast on (not Khai tử, active), plus the
  // semi-finished parts their BOMs use. One version = automatic; several = Cần chọn. A selection whose BOM is
  // no longer in the latest BOM file counts as not chosen.
  const reqOf = (list: BomDef[]) => { for (const d of list) { const r = routes.get(d.key); if (r?.req) return r.req; } return null; };
  const allowed = (list: BomDef[]) => list.filter((d) => routes.get(d.key)?.ok !== false); // BOMs that fit the chosen route
  const validSel = (pn: string, list: BomDef[]) => { const s = sel.get(pn); return s && allowed(list).some((d) => d.key === bomKey(s.bomNumber, s.revision)) ? s : undefined; };
  const fcParts = useMemo(() => parts.filter((p) => p.forecastEnabled && p.lifecycleStatus !== "death" && p.isActive), [parts]);
  const outByNorm = useMemo(() => new Map([...outs.keys()].map((pn) => [normPn(pn), pn])), [outs]);
  const { needed, subOf } = useMemo(() => {
    const need = new Set<string>(), sub = new Map<string, string>(), queue: string[] = [];
    for (const p of fcParts) { const pn = outByNorm.get(normPn(p.partNumber)); if (pn && !need.has(pn)) { need.add(pn); queue.push(pn); } }
    while (queue.length) {
      const pn = queue.shift()!, list = outs.get(pn) || [], s = validSel(pn, list);
      const use = s ? list.filter((d) => d.key === bomKey(s.bomNumber, s.revision)) : list;
      for (const d of use) for (const c of d.components) { const cpn = outByNorm.get(normPn(c.partNumber)); if (cpn && !need.has(cpn)) { need.add(cpn); sub.set(cpn, pn); queue.push(cpn); } }
    }
    return { needed: need, subOf: sub };
  }, [fcParts, outByNorm, outs, sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const missingBom = useMemo(() => fcParts.filter((p) => !outByNorm.has(normPn(p.partNumber))).sort((a, b) => cmpBySize({ code: a.partNumber, name: a.description }, { code: b.partNumber, name: b.description })), [fcParts, outByNorm]);
  /* U130: with route Havas BTP, a BTP BOM without Cover or Foam Box also needs completing (MRP still uses it). */
  const btpGap = (pn: string, list: BomDef[]) => { if (reqOf(list) !== "havas_btp") return ""; const a = allowed(list), s = validSel(pn, list); const d = s ? a.find((x) => x.key === bomKey(s.bomNumber, s.revision)) : a.length === 1 ? a[0] : undefined; return d ? routeIssues.get(`bom_btp_incomplete|${d.bomNumber} ${d.revision}`) || "" : ""; };
  const stateOf = (pn: string, list: BomDef[]): Status => { if (!needed.has(pn)) return "other"; const a = allowed(list); return !a.length || btpGap(pn, list) ? "routemissing" : a.length === 1 ? "automatic" : validSel(pn, list) ? "selected" : "required"; };
  const counts = useMemo(() => {
    const c = { all: needed.size, automatic: 0, selected: 0, required: 0, missing: missingBom.length, routemissing: 0, other: 0 };
    outs.forEach((l, pn) => { c[stateOf(pn, l) as "automatic"]++; });
    return c;
  }, [outs, sel, needed, missingBom, routes, routeIssues]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => [...outs.entries()].filter(([pn, l]) => {
    const st = stateOf(pn, l);
    if (status === "all" ? st === "other" : st !== status) return false;
    return Q ? pn.toUpperCase().includes(Q) || l.some((d) => d.bomNumber.toUpperCase().includes(Q) || d.bomDescription.toUpperCase().includes(Q)) : true;
  }).sort(([a, la], [b, lb]) => cmpBySize({ code: a, name: la[0]?.bomDescription }, { code: b, name: lb[0]?.bomDescription })), [outs, Q, status, sel, needed, routes, routeIssues]); // eslint-disable-line react-hooks/exhaustive-deps
  const missingRows = useMemo(() => missingBom.filter((p) => !Q || p.partNumber.toUpperCase().includes(Q) || (p.description || "").toUpperCase().includes(Q)), [missingBom, Q]);
  const mlRows = useMemo(() => ml.filter((m) => !Q || m.partNumber.toUpperCase().includes(Q) || m.parentBoms.some((d) => d.output.partNumber.toUpperCase().includes(Q))), [ml, Q]);
  const ready = [...outs.entries()].filter(([pn, l]) => needed.has(pn) && (allowed(l).length === 1 || validSel(pn, l))).length;
  const multi = [...outs.entries()].filter(([pn, l]) => needed.has(pn) && allowed(l).length > 1).length;
  const repeated = defs.filter((d) => mergedComponents(d).some((c) => c.lineCount > 1)).length;
  const choose = async (pn: string, key: string) => {
    if (!key) return;
    const d = outs.get(pn)?.find((x) => x.key === key); if (!d) return;
    setErr("");
    try {
      const s = { outputPartNumber: pn, bomNumber: d.bomNumber, revision: d.revision };
      await saveSelection(s);
      let syncFailed = false; await syncPlanningMaster().catch(() => { syncFailed = true; }); // the MRP engine reads BOMs from the planning master
      const applied = await applyBomChoices(); // Agent 2: re-applies the BOM choice now instead of at the next sync
      window.dispatchEvent(new Event("planning-data-changed"));
      setSelections((cur) => [...cur.filter((x) => x.outputPartNumber !== pn), s]);
      setPreview((p) => ({ ...p, [pn]: d.key }));
      setOk(`Đã chọn “${d.bomNumber}” cho MRP của ${pn}.`);
      if (syncFailed) setErr(V("Đã lưu lựa chọn BOM, nhưng chưa đồng bộ được sang dữ liệu hoạch định, nên MRP vẫn dùng BOM cũ. Hãy chọn lại hoặc tải lại trang rồi thử lần nữa.", "The BOM choice was saved, but the planning data could not be synced, so MRP still uses the old BOM. Pick it again or reload and retry."));
      else if (!applied) setErr(V("Đã lưu, nhưng chưa áp lại được lựa chọn BOM ngay; lần chạy MRP tới sẽ tự áp dụng.", "Saved, but the BOM choice could not be re-applied now; the next MRP run applies it.")); /* U131 */
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  const quickRequired = () => { setTab("structures"); setStatus("required"); };
  return (
    <div className="bom-workspace">
      <section className="bom-hero">
        <div>
          <span>CẤU TRÚC SẢN PHẨM · FISHBOWL</span>
          <h2>BOM — Bill of Materials</h2>
          <p>Finished Good là mã thành phẩm liên kết Forecast/MRP. Chỉ BOM Active được nhập; toàn bộ lớp vật tư lặp được giữ và cộng đầy đủ.</p>
        </div>
        <div className="bom-hero-actions">
          <div><small>SNAPSHOT HIỆN TẠI</small><strong>{meta ? `R${meta.revision} · ${new Date(meta.updatedAt).toLocaleDateString(loc())}` : "—"}</strong><span>{meta?.fileName || "Chưa có dữ liệu BOM"}</span></div>
          <b>Nhập BOM tại Quản trị dữ liệu</b>
        </div>
      </section>
      {err ? <LoadError what="Không tải được BOM" error={err} onRetry={() => setTryN((n) => n + 1)} /> : null}
      {ok ? <div className="bom-message success"><CircleCheck />{ok}</div> : null}
      <div className="bom-kpis">
        <article><span>THÀNH PHẨM</span><strong>{outs.size.toLocaleString("en-US")}</strong><small>Finished Good hợp lệ</small></article>
        <article><span>BOM ACTIVE HỢP LỆ</span><strong>{defs.length.toLocaleString("en-US")}</strong><small>Đã bỏ BOM có 2 đầu ra</small></article>
        <article className="amber clickable" role="button" tabIndex={0} onClick={quickRequired} onKeyDown={(e) => { if (e.key === "Enter") quickRequired(); }}>
          <span>{V("CẦN CHỌN BOM MRP", "MRP BOM REQUIRED")}</span><strong>{Math.max(needed.size - ready, 0).toLocaleString("en-US")}</strong><small>{V(`Chỉ mã có Forecast · ${multi} mã có nhiều phương thức · Bấm để lọc nhanh`, `Forecast parts only · ${multi} with several methods · Click to filter`)}</small>
        </article>
        <article className="red clickable" role="button" tabIndex={0} onClick={() => { setTab("structures"); setStatus("missing"); }} onKeyDown={(e) => { if (e.key === "Enter") { setTab("structures"); setStatus("missing"); } }}>
          <span>{V("CÓ FORECAST, CHƯA CÓ BOM", "FORECAST, NO BOM")}</span><strong>{missingBom.length.toLocaleString("en-US")}</strong><small>{V("Cần làm BOM · Bấm để xem", "BOM to be made · Click to view")}</small>
        </article>
        <article><span>BOM LẶP VẬT TƯ</span><strong>{repeated.toLocaleString("en-US")}</strong><small>Giữ đủ từng lớp và cộng tổng</small></article>
        <article className="blue"><span>BOM NHIỀU TẦNG</span><strong>{ml.length.toLocaleString("en-US")}</strong><small>Vừa là đầu ra, vừa là vật tư</small></article>
      </div>
      <section className="bom-table-card">
        <header className="bom-controls">
          <div className="bom-tabs">
            <button className={tab === "structures" ? "active" : ""} onClick={() => setTab("structures")}><Layers />Cấu trúc BOM</button>
            <button className={tab === "multilevel" ? "active" : ""} onClick={() => setTab("multilevel")}><GitBranch />{`BOM nhiều tầng (${ml.length})`}</button>
            <button className={tab === "excluded" ? "active" : ""} onClick={() => setTab("excluded")}><TriangleAlert />{`Đã bỏ qua (${meta?.excludedBomCount || excluded.length})`}</button>
          </div>
          <label><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm Part Number hoặc BOM..." /></label>
        </header>
        {!loading && defs.length && tab === "structures" ? (
          <div className="bom-status-filter">
            <button type="button" className={status === "all" ? "active" : ""} onClick={() => setStatus("all")} title={V("Mã có Forecast và bán thành phẩm trong BOM của chúng", "Forecast parts and the semi-finished parts in their BOMs")}>{V("Có forecast", "With forecast")} ({counts.all.toLocaleString("en-US")})</button>
            <button type="button" className={status === "required" ? "active" : ""} onClick={() => setStatus("required")}><TriangleAlert />Cần chọn ({counts.required.toLocaleString("en-US")})</button>
            <button type="button" className={status === "selected" ? "active" : ""} onClick={() => setStatus("selected")}><CircleCheck />Đã chọn ({counts.selected.toLocaleString("en-US")})</button>
            <button type="button" className={status === "automatic" ? "active" : ""} onClick={() => setStatus("automatic")}>Tự động ({counts.automatic.toLocaleString("en-US")})</button>
            <button type="button" className={`missing ${status === "missing" ? "active" : ""}`} onClick={() => setStatus("missing")}><PackageX />{V("Có forecast nhưng chưa có BOM", "Forecast but no BOM")} ({counts.missing.toLocaleString("en-US")})</button>
            {counts.routemissing ? <button type="button" className={`missing ${status === "routemissing" ? "active" : ""}`} onClick={() => setStatus("routemissing")} title={V("Collection đã chọn phương thức nhưng chưa có BOM theo phương thức đó", "The collection has a route but no BOM of that route")}><PackageX />{V("Cần bổ sung BOM theo phương thức", "BOM for the chosen route needed")} ({counts.routemissing.toLocaleString("en-US")})</button> : null}
            <button type="button" className={`other ${status === "other" ? "active" : ""}`} onClick={() => setStatus("other")} title={V("BOM của mã không có Forecast hoặc đã Khai tử: không cần chọn, MRP không dùng", "BOMs of parts without Forecast or Discontinued: no choice needed, not used by MRP")}>{V("Không forecast", "No forecast")} ({counts.other.toLocaleString("en-US")})</button>
          </div>
        ) : null}
        {loading ? <div className="bom-empty"><RefreshCw className="spin" /><strong>Đang tải BOM từ Supabase</strong></div> : null}
        {!loading && !defs.length ? <div className="bom-empty"><PackageCheck /><strong>Chưa có snapshot BOM</strong><span>Nhấn Nhập BOM để tải file Fishbowl lên Supabase.</span></div> : null}
        {!loading && defs.length && tab === "structures" && status === "missing" ? (missingRows.length ? (
          <div className="bom-table-scroll">
            <table>
              <thead><tr><th>Part Number</th><th>{V("Mô tả", "Description")}</th><th>Collection</th><th>Product Model</th><th>{V("Trạng thái", "Status")}</th></tr></thead>
              <tbody>{missingRows.map((p) => <tr key={p.sourceRow}><td><strong>{p.partNumber}</strong></td><td>{p.description || "—"}</td><td>{p.consolidatedProductName || "—"}</td><td>{p.productModelName || "—"}</td><td><span className="bom-status required"><PackageX />{V("Chưa có BOM", "No BOM")}</span></td></tr>)}</tbody>
            </table>
          </div>) : <div className="bom-empty"><CircleCheck /><strong>{V("Mọi mã có Forecast đều đã có BOM", "Every forecast part has a BOM")}</strong></div>) : null}
        {!loading && defs.length && tab === "structures" && status !== "missing" && !rows.length ? <div className="bom-empty"><Search /><strong>Không có thành phẩm khớp bộ lọc</strong><span>Thử đổi trạng thái hoặc xoá từ khoá tìm kiếm.</span></div> : null}
        {!loading && defs.length && tab === "structures" && status !== "missing" && rows.length ? (
          <div className="bom-table-scroll">
            <table>
              <thead><tr><th>Thành phẩm / Finished Good</th><th>Số phương thức</th><th>{V("Sản xuất", "Route")}</th><th>BOM dùng cho MRP</th><th>Dòng vật tư</th><th>Mã vật tư</th><th>Trạng thái</th></tr></thead>
              <tbody>
                {rows.map(([pn, list]) => {
                  const ok = allowed(list), req = reqOf(list), st = stateOf(pn, list);
                  const s = validSel(pn, list), chosen = s ? bomKey(s.bomNumber, s.revision) : ok.length === 1 ? ok[0].key : "";
                  const chosenDef = list.find((d) => d.key === chosen), shown = list.find((d) => d.key === preview[pn]) || chosenDef || list[0];
                  const isOpen = open === pn;
                  const comps = chosenDef ? mergedComponents(chosenDef).length : new Set(list.flatMap((d) => d.components.map((c) => `${c.partNumber}\u001f${c.uom}`))).size;
                  return [
                    <tr key={pn} className={isOpen ? "expanded" : ""}>
                      <td><button className="bom-output-toggle" onClick={() => setOpen(isOpen ? "" : pn)}>{isOpen ? <ChevronDown /> : <ChevronRight />}<span><strong>{pn}</strong><small>{pm.get(normPn(pn))?.description || shown.output.itemDescription || "—"}</small></span></button></td>
                      <td className="number"><strong>{list.length}</strong><small>{list.length === 1 ? V("tự động", "automatic") : stateOf(pn, list) === "required" ? V("cần chọn", "choose") : null /* U81 */}</small>{subOf.has(pn) ? <small className="bom-sub-tag" title={V(`Bán thành phẩm dùng trong BOM của ${subOf.get(pn)}`, `Semi-finished part used in the BOM of ${subOf.get(pn)}`)}>{V("bán thành phẩm", "semi-finished")}</small> : null}</td>
                      <td>{req ? <span className={`bom-route ${req}`} title={V("Phương thức đã chọn cho collection / mã", "Route chosen for the collection / part")}>{routeName(req)}</span> : chosenDef && routes.get(chosenDef.key) ? <span className="bom-route suggest" title={V("Chưa chọn phương thức: theo BOM đang dùng", "No route chosen: follows the BOM in use")}>{routeName(routes.get(chosenDef.key)!.route)}</span> : "—"}</td>
                      <td>
                        <select value={chosen} disabled={!canManage || ok.length <= 1} onChange={(e) => void choose(pn, e.target.value)} className={chosen ? "" : "required"}>
                          <option value="">{st === "routemissing" ? V(`— Chưa có BOM ${routeName(req)} —`, `— No ${routeName(req)} BOM —`) : "— Chọn BOM cho MRP —"}</option>
                          {list.map((d) => { const r = routes.get(d.key); return <option key={d.key} value={d.key} disabled={r?.ok === false}>{d.bomNumber} · Rev {d.revision}{r ? ` · ${routeName(r.route)}` : ""}{r?.ok === false ? V(" (sai phương thức)", " (wrong route)") : ""}</option>; })}
                        </select>
                        {chosenDef && routeIssues.get(`bom_btp_incomplete|${chosenDef.bomNumber} ${chosenDef.revision}`) ? <small className="bom-route-warn"><TriangleAlert />{isEn() ? (/Cover/.test(routeIssues.get(`bom_btp_incomplete|${chosenDef.bomNumber} ${chosenDef.revision}`) || "") ? "BTP BOM has no Cover (check it; MRP still uses this BOM)" : "BTP BOM has no Foam Box (check it; MRP still uses this BOM)") : routeIssues.get(`bom_btp_incomplete|${chosenDef.bomNumber} ${chosenDef.revision}`)}</small> : null}
                      </td>
                      <td className="number">{chosenDef ? chosenDef.components.length.toLocaleString("en-US") : "—"}</td>
                      <td className="number">{comps.toLocaleString("en-US")}</td>
                      <td>{st === "routemissing" && ok.length ? <span className="bom-status required" title={btpGap(pn, list)}><PackageX />{/Cover/.test(btpGap(pn, list)) ? V("BOM BTP thiếu Cover", "BTP BOM lacks Cover") : V("BOM BTP thiếu Foam Box", "BTP BOM lacks Foam Box")}</span> : st === "routemissing" ? <span className="bom-status required" title={routeIssues.get(`bom_missing_route|${normPn(pn)}`) || ""}><PackageX />{req === "havas_btp" ? V("Cần bổ sung BOM đặt BTP từ HV", "Havas BTP BOM needed") : V("Cần bổ sung BOM sản xuất tại AS", "AS production BOM needed")}</span> : !needed.has(pn) ? <span className="bom-status other">{V("Không forecast", "No forecast")}</span> : chosen ? <span className="bom-status ready"><CircleCheck />{list.length === 1 ? "Tự động" : "Đã chọn"}</span> : <span className="bom-status required"><TriangleAlert />{sel.has(pn) ? <span title={V("BOM đã chọn không còn trong file BOM mới, hãy chọn lại", "The chosen BOM is not in the latest BOM file, choose again")}>{V("BOM cũ đã mất", "Old BOM gone")}</span> : V("Chưa chọn", "Not chosen")}</span>}</td>
                    </tr>,
                    isOpen ? (
                      <tr key={`${pn}-detail`} className="bom-detail-row">
                        <td colSpan={7}>
                          {list.length > 1 ? (
                            <div className="bom-method-preview">
                              <div className="bom-method-preview-heading">
                                <div><span>CÁC PHƯƠNG THỨC BOM</span><strong>{`Có ${list.length} BOM cho thành phẩm này`}</strong></div>
                                <small>Bấm từng phương thức để xem cấu tạo. Thao tác này không thay đổi BOM dùng cho MRP.</small>
                              </div>
                              <div className="bom-method-preview-list">
                                {list.map((d, i) => (
                                  <button key={d.key} type="button" className={d.key === shown.key ? "active" : ""} onClick={() => setPreview((p) => ({ ...p, [pn]: d.key }))}>
                                    <span>Phương thức {i + 1}</span><strong>{d.bomNumber} · Rev {d.revision}</strong>
                                    <small>{d.components.length.toLocaleString("en-US")} dòng vật tư</small>
                                    {d.key === chosen ? <b><CircleCheck />BOM MRP</b> : null}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ) : null}
                          <BomLines def={shown} />
                          {list.length > 1 && !chosenDef ? <div className="bom-detail-warning"><TriangleAlert />Bạn đang xem trước cấu tạo. Hãy chọn BOM chính thức tại cột “BOM dùng cho MRP” trước khi chạy MRP.</div> : null}
                        </td>
                      </tr>
                    ) : null,
                  ];
                })}
              </tbody>
            </table>
          </div>
        ) : null}
        {!loading && defs.length && tab === "multilevel" ? (
          <div className="bom-table-scroll multilevel">
            <table>
              <thead><tr><th>Part Number</th><th>BOM riêng của bán thành phẩm</th><th>Số BOM cha sử dụng</th><th>Ví dụ thành phẩm cha</th></tr></thead>
              <tbody>
                {mlRows.map((m) => {
                  const isOpen = openMl === m.partNumber;
                  return [
                    <tr key={m.partNumber} className={isOpen ? "expanded" : ""}>
                      <td><button className="bom-output-toggle" onClick={() => setOpenMl(isOpen ? "" : m.partNumber)}>{isOpen ? <ChevronDown /> : <ChevronRight />}<span><strong>{m.partNumber}</strong><small>{pm.get(normPn(m.partNumber))?.description || "Bán thành phẩm có BOM riêng"}</small></span></button></td>
                      <td className="number">{m.childBoms.length}</td>
                      <td className="number"><strong>{m.parentBoms.length.toLocaleString("en-US")}</strong></td>
                      <td>{m.parentBoms.slice(0, 3).map((d) => d.output.partNumber).join(" · ")}</td>
                    </tr>,
                    isOpen ? (
                      <tr key={`${m.partNumber}-parents`} className="bom-detail-row">
                        <td colSpan={4}>
                          <div className="bom-parent-grid">
                            <section><span>BOM tạo bán thành phẩm này</span>{m.childBoms.map((d) => <strong key={d.key}>{d.bomNumber} · Rev {d.revision}</strong>)}</section>
                            <section><span>Được dùng trong các BOM cha</span>{m.parentBoms.map((d) => <strong key={d.key}>{d.output.partNumber}<small>{d.bomNumber}</small></strong>)}</section>
                          </div>
                        </td>
                      </tr>
                    ) : null,
                  ];
                })}
              </tbody>
            </table>
          </div>
        ) : null}
        {!loading && defs.length && tab === "excluded" ? (
          <div className="bom-excluded-list">
            <div className="bom-rule-note"><TriangleAlert /><div><strong>Quy tắc đã chốt</strong><span>BOM tạo ra hai Finished Good được bỏ qua hoàn toàn, không tham gia Forecast hoặc MRP.</span></div></div>
            {excluded.length ? excluded.map((x) => <article key={bomKey(x.bomNumber, x.revision)}><strong>{x.bomNumber}</strong><span>Rev {x.revision}</span><small>{(x.finishedGoods || []).join(" · ")}</small></article>)
              : <p>{`Snapshot hiện tại ghi nhận ${meta?.excludedBomCount || 0} BOM đã bỏ qua. Chi tiết ngoại lệ chỉ có trong phiên nhập gốc.`}</p>}
          </div>
        ) : null}
      </section>
    </div>
  );
}
