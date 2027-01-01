// MRP tab "Tổng quan Havas" (Louis 2027-01-01): one line per Havas BTP mattress set for the board — opening stock,
// on the way split at sea / in production (from PO goods status on Ongoing), months of cover against the coming
// forecast, and what to order this period in sets, bales and 40HC containers. Read-only; numbers from the MRP run.
import { useEffect, useMemo, useState } from "react";
import { Anchor, Boxes, CalendarClock, Container, Factory, PackageCheck, Search, TriangleAlert } from "lucide-react";
import { isEn } from "../../lib/i18n";
import type { FlowData, MrpRec } from "../../lib/mrpFlow";
import { isHavas, loadPurchasing, ONGOING, type PoRow } from "../../lib/purchasing";
import { loadPoTracking, type PoTrack } from "../../lib/poTracking";
import { cmpBySize } from "../../lib/supplyCommon";
import { LEVEL, fromCurrentMonth } from "./MrpGrid";
import { representativeParts, shellNameOf } from "../../../../packages/mrp-engine/src/bundle.ts"; // U242: same name rule as the engine (U226)

const V = (vi: string, en: string) => (isEn() ? en : vi);
const nf = (d = 0) => new Intl.NumberFormat(isEn() ? "en-US" : "vi-VN", { maximumFractionDigits: d, minimumFractionDigits: 0 });
const q0 = (v: number) => (Math.abs(v) < 1e-9 ? "–" : nf().format(Math.ceil(v - 1e-9)));
const mHead = (m: string) => (isEn() ? `${new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(`${m.slice(0, 7)}-01T00:00:00Z`))} ${m.slice(2, 4)}` : `T${Number(m.slice(5, 7))}/${m.slice(2, 4)}`);
/** QPAD-X and Cover-X are one shell (Louis 2026-12-29): same key */
const shellKey = (code: string) => String(code || "").toUpperCase().replace(/^(Q-?PAD|COVER)[\s\-_]*/, "").trim();
const isShell = (code: string) => /Q-?PAD|COVER/i.test(code || "");
const RANK: Record<string, number> = { short_before_arrival: 0, order_review: 1, order: 2, below_ss_covered: 3, excess: 4, ok: 5 };

interface Row { miss: "" | "pcs" | "bpc"; r: MrpRec; level: string; opening: number; sea: number; prod: number; onWay: number; fc: number; cover: number | null; order: number; arrival: string; bales: number | null; cont: number | null; short: number }
type SortKey = "model" | "level" | "opening" | "onWay" | "cover" | "order" | "cont";

export default function HavasOverview({ data: raw }: { data: FlowData }) {
  const data = useMemo(() => fromCurrentMonth(raw), [raw]);
  const [po, setPo] = useState<PoRow[] | null>(null), [track, setTrack] = useState<Map<string, PoTrack> | null>(null);
  const [poErr, setPoErr] = useState(false), [trErr, setTrErr] = useState(false);
  const [q, setQ] = useState(""), [lvl, setLvl] = useState("all"), [sort, setSort] = useState<{ k: SortKey; asc: boolean }>({ k: "model", asc: true });
  useEffect(() => {
    let on = true;
    loadPurchasing().then((d) => on && setPo(d ? d.rows.filter((r) => isHavas(r.vendorName) && ONGOING.has(r.statusId) && r.remainingQuantity > 0) : [])).catch(() => { if (on) { setPo([]); setPoErr(true); } });
    loadPoTracking().then((m) => on && setTrack(m)).catch(() => { if (on) { setTrack(new Map()); setTrErr(true); } });
    return () => { on = false; };
  }, []);
  // share of open shell quantity that is at sea, per shell key (PO goods status set on Ongoing)
  const seaShare = useMemo(() => {
    const m = new Map<string, { sea: number; all: number }>();
    for (const r of po || []) { if (!isShell(r.partNumber)) continue; const k = shellKey(r.partNumber), e = m.get(k) || { sea: 0, all: 0 }; e.all += r.remainingQuantity; if (track?.get(r.poNumber)?.status === "at_sea") e.sea += r.remainingQuantity; m.set(k, e); }
    return m;
  }, [po, track]);
  // U242 rest: open qty per exact part code, for sets with no shell at all (engine falls back to representativeParts)
  const partShare = useMemo(() => {
    const m = new Map<string, { sea: number; all: number }>();
    for (const r of po || []) { const k = String(r.partNumber || "").toUpperCase(), e = m.get(k) || { sea: 0, all: 0 }; e.all += r.remainingQuantity; if (track?.get(r.poNumber)?.status === "at_sea") e.sea += r.remainingQuantity; m.set(k, e); }
    return m;
  }, [po, track]);
  const rows = useMemo<Row[]>(() => data.recs.filter((r) => r.isSet).map((r) => {
    const p = r.plan || {}, onWay = r.receipts.reduce((t, v) => t + v, 0);
    let keys = [...new Set((data.setComps[r.itemId] || []).filter((c) => isShell(c.code)).map((c) => shellKey(c.code)))];
    // U242: a set whose BOM has no Cover/QPAD gets its shell by mattress name, as the engine does (Cover-/QPAD-<name>)
    if (!keys.length) keys = [shellNameOf(r.code).toUpperCase()];
    let s = keys.reduce((t, k) => { const e = seaShare.get(k); return e ? { sea: t.sea + e.sea, all: t.all + e.all } : t; }, { sea: 0, all: 0 });
    if (!s.all) { // no shell in the BOM or by name: the engine's representative parts (e.g. the Foam Box)
      const reps = representativeParts((data.setComps[r.itemId] || []).map((c) => ({ itemCode: c.code, qtyPer: Number(c.qty) || 0 })));
      s = reps.reduce((t, c) => { const e = partShare.get(c.itemCode.toUpperCase()); return e ? { sea: t.sea + e.sea, all: t.all + e.all } : t; }, { sea: 0, all: 0 });
    }
    const sea = s.all > 0 ? Math.round(onWay * (s.sea / s.all)) : 0;
    const f = r.forecast.slice(0, 3), fc = f.length ? f.reduce((t, v) => t + v, 0) / f.length : 0;
    const order = Number(p.orderNow) || 0, pcs = r.pack?.pcsPerBale || 0, bpc = r.pack?.balesPerContainer || 0;
    const bales = order > 0 ? (pcs > 0 ? Math.ceil(order / pcs - 1e-9) : null) : 0;
    const miss: Row["miss"] = order > 0 ? (pcs > 0 ? (bpc > 0 ? "" : "bpc") : "pcs") : "";
    return { miss, r, level: p.level || "ok", opening: r.opening[0] || 0, sea, prod: Math.max(0, onWay - sea), onWay, fc, cover: p.monthsOfCover ?? null, order, arrival: p.orderNowArrival ? String(p.orderNowArrival).slice(0, 7) : "", bales, cont: bales == null ? null : bales && bpc ? bales / bpc : bales ? null : 0, short: Number(p.shortBeforeArrival) || 0 };
  }), [data, seaShare, partShare]);
  const counts = useMemo(() => { const m = new Map<string, number>(); for (const x of rows) m.set(x.level, (m.get(x.level) || 0) + 1); return m; }, [rows]);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    const l = rows.filter((x) => (lvl === "all" || x.level === lvl) && (!t || `${x.r.code} ${x.r.name}`.toLowerCase().includes(t)));
    const val = (x: Row): number => ({ model: 0, level: RANK[x.level] ?? 9, opening: x.opening, onWay: x.onWay, cover: x.cover ?? 1e9, order: x.order, cont: x.cont ?? -1 }[sort.k]);
    return l.sort((a, b) => (sort.k === "model" ? cmpBySize(a.r, b.r) : val(a) - val(b) || cmpBySize(a.r, b.r)) * (sort.asc ? 1 : -1));
  }, [rows, q, lvl, sort]);
  const tot = useMemo(() => {
    const sum = (f: (x: Row) => number) => rows.reduce((t, x) => t + f(x), 0), ord = rows.filter((x) => x.order > 0);
    const fc = sum((x) => x.fc);
    return { sets: rows.length, opening: sum((x) => x.opening), sea: sum((x) => x.sea), prod: sum((x) => x.prod), order: sum((x) => x.order), nOrder: ord.length, cont: sum((x) => x.cont || 0), noPack: ord.filter((x) => x.miss === "pcs").length, noBpc: ord.filter((x) => x.miss === "bpc").length, short: rows.filter((x) => x.level === "short_before_arrival").length, cover: fc > 0 ? (sum((x) => x.opening + x.onWay)) / fc : null };
  }, [rows]);
  const th = (k: SortKey, vi: string, en: string, cls = "") => <th className={`${cls} hvo-sort${sort.k === k ? " on" : ""}`} aria-sort={sort.k === k ? (sort.asc ? "ascending" : "descending") : "none"}><button type="button" onClick={() => setSort((s) => ({ k, asc: s.k === k ? !s.asc : k === "model" || k === "cover" || k === "level" }))}>{V(vi, en)}{sort.k === k ? (sort.asc ? " ↑" : " ↓") : ""}</button></th>;
  const coverCls = (c: number | null) => (c == null ? "ok" : c < 3 ? "low" : c > 6 ? "high" : "ok");
  return (
    <section className="hvo">
      <div className="ong-stats hvo-stats">
        <div className="ong-stat blue"><Boxes /><span>{V("Bộ nệm Havas", "Havas sets")}</span><strong>{tot.sets}</strong><small>{V(`tồn đầu kỳ ${q0(tot.opening)} bộ`, `opening ${q0(tot.opening)} sets`)}</small></div>
        <div className="ong-stat blue"><Anchor /><span>{V("Đang trên biển", "At sea")}</span><strong>{q0(tot.sea)}</strong><small>{V("bộ", "sets")}</small></div>
        <div className="ong-stat amber"><Factory /><span>{V("Đang sản xuất tại NCC", "In production")}</span><strong>{q0(tot.prod)}</strong><small>{V("bộ (gồm PO chưa chọn trạng thái)", "sets (incl. POs without status)")}</small></div>
        <div className="ong-stat"><CalendarClock /><span>{V("Bán hết sau (toàn bộ)", "Cover (all sets)")}</span><strong>{tot.cover == null ? "–" : nf(1).format(tot.cover)}</strong><small>{V("tháng · tồn + đang về ÷ forecast TB 3 tháng", "months · stock + on way ÷ 3-month forecast")}</small></div>
        <div className={`ong-stat ${tot.order ? "go" : ""}`}><PackageCheck /><span>{V("Cần đặt kỳ này", "To order now")}</span><strong>{q0(tot.order)}</strong><small>{V(`bộ · ${tot.nOrder} mã nệm`, `sets · ${tot.nOrder} SKUs`)}</small></div>
        <div className={`ong-stat ${tot.order ? "go" : ""}`}><Container /><span>{V("Container 40HC", "40HC containers")}</span><strong>{tot.cont ? nf(1).format(tot.cont) : "–"}</strong><small>{tot.noPack || tot.noBpc ? V(`chưa tính ${tot.noPack + tot.noBpc} mã thiếu số bộ/kiện hoặc kiện/cont`, `excludes ${tot.noPack + tot.noBpc} SKUs lacking sets/bale or bales/container`) : V("kỳ này", "this period")}</small></div>
        <div className={`ong-stat ${tot.short ? "danger" : ""}`}><TriangleAlert /><span>{V("Thiếu trước khi hàng về", "Short before arrival")}</span><strong>{tot.short}</strong><small>{V("mã nệm", "SKUs")}</small></div>
      </div>
      {poErr || trErr ? <div className="hvo-warn" role="alert"><TriangleAlert />{poErr ? V("Không tải được danh sách PO Havas, nên chưa tách được hàng trên biển / đang sản xuất (tạm tính hết là đang sản xuất). Hãy tải lại trang.", "Could not load the Havas PO lines, so at sea / in production cannot be split (all shown as in production). Reload the page.") : V("Không tải được trạng thái PO (trên biển / đang sản xuất), nên tạm tính hết là đang sản xuất. Hãy tải lại trang.", "Could not load the PO goods status (at sea / in production), so everything is shown as in production. Reload the page.")}</div> : null}
      <div className="hvo-bar">
        <label className="hvo-search"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={V("Tìm mã nệm…", "Search mattress…")} /></label>
        <div className="btp-levels">
          <button type="button" className={lvl === "all" ? "on" : ""} onClick={() => setLvl("all")}>{V("Tất cả", "All")} <b>{rows.length}</b></button>
          {Object.keys(RANK).filter((k) => counts.get(k)).map((k) => <button key={k} type="button" className={`${lvl === k ? "on" : ""} ${LEVEL[k]?.[2] || ""}`} onClick={() => setLvl(k)}><i />{V(LEVEL[k]?.[0] || k, LEVEL[k]?.[1] || k)} <b>{counts.get(k)}</b></button>)}
        </div>
        <small className="hvo-note">{V(`Từ lần chạy MRP ${raw.runDate}. Trên biển / đang sản xuất theo trạng thái PO ở màn Ongoing.`, `From the MRP run of ${raw.runDate}. At sea / in production from the PO status on Ongoing.`)}</small>
      </div>
      <div className="hvo-scroll">
        <table className="hvo-table">
          <thead><tr>
            {th("model", "Bộ nệm", "Mattress set", "hvo-pin")}{th("level", "Tình trạng", "Status")}{th("opening", "Tồn đầu kỳ", "Opening", "num")}
            <th className="num">{V("Trên biển", "At sea")}</th><th className="num">{V("Đang sản xuất", "In production")}</th>{th("onWay", "Tổng đang về", "Total on way", "num")}
            <th className="num">{V("Forecast TB/tháng", "Forecast / month")}</th>{th("cover", "Bán hết sau (tháng)", "Cover (months)", "num")}
            {th("order", "Cần đặt kỳ này (bộ)", "Order now (sets)", "num")}<th className="num">{V("Kiện", "Bales")}</th>{th("cont", "Cont 40HC", "40HC", "num")}<th>{V("Hàng về", "Arrives")}</th>
          </tr></thead>
          <tbody>
            {list.map((x) => { const lv = LEVEL[x.level] || LEVEL.ok; return (
              <tr key={x.r.itemId} className={`lv-${lv[2]}`}>
                <td className="hvo-pin"><strong>{x.r.code}</strong><small>{x.r.name}</small></td>
                <td><span className={`mg-level ${lv[2]}`} title={V(lv[0], lv[1])}>{x.level === "below_ss_covered" ? V("Dưới tồn an toàn", "Below safety stock") : V(lv[0], lv[1])}</span>{x.short ? <small className="bad">{V(`thiếu ${q0(x.short)} bộ`, `short ${q0(x.short)}`)}</small> : null}</td>
                <td className="num">{q0(x.opening)}</td>
                <td className="num sea">{q0(x.sea)}</td>
                <td className="num prod">{q0(x.prod)}</td>
                <td className="num"><b>{q0(x.onWay)}</b></td>
                <td className="num">{q0(x.fc)}</td>
                <td className={`num cover ${coverCls(x.cover)}`}><span className="hvo-cv"><i style={{ width: `${Math.min(100, ((x.cover ?? 12) / 12) * 100)}%` }} /></span><b>{x.cover == null ? "∞" : nf(1).format(x.cover)}</b></td>
                <td className={`num ${x.order ? "order" : ""}`}><b>{q0(x.order)}</b></td>
                <td className="num">{x.bales == null ? <span className="miss" title={V("Chưa có số bộ/kiện", "Sets per bale missing")}>?</span> : q0(x.bales)}</td>
                <td className="num">{x.cont == null ? <span className="miss" title={x.miss === "bpc" ? V("Chưa có số kiện/container", "Bales per container missing") : V("Chưa có số bộ/kiện", "Sets per bale missing")}>?</span> : x.cont ? nf(2).format(x.cont) : "–"}</td>
                <td>{x.order && x.arrival ? mHead(x.arrival) : "–"}</td>
              </tr>
            ); })}
            {!list.length ? <tr><td colSpan={12} className="hvo-empty">{!rows.length
              ? V("Lần chạy MRP này chưa có bộ nệm BTP Havas nào. Kiểm tra: phương thức sản xuất của collection là \"Đặt BTP Havas\" (màn Forecast), BOM có Cover/QPAD của Havas (màn BOM), rồi Chạy MRP lại ở tab Đặt BTP Havas.", "This MRP run has no Havas BTP sets. Check that the collection route is \"Havas BTP\" (Forecast screen) and that the BOM holds Havas Cover/QPAD (BOM screen), then run MRP again.")
              : V("Không có bộ nệm nào khớp bộ lọc. Bấm \"Tất cả\" hoặc xoá ô tìm kiếm.", "No set matches the filter. Press \"All\" or clear the search.")}</td></tr> : null}
          </tbody>
          <tfoot><tr>
            <td className="hvo-pin">{V("Tổng", "Total")} · {list.length}</td><td />
            <td className="num">{q0(list.reduce((t, x) => t + x.opening, 0))}</td><td className="num">{q0(list.reduce((t, x) => t + x.sea, 0))}</td><td className="num">{q0(list.reduce((t, x) => t + x.prod, 0))}</td>
            <td className="num">{q0(list.reduce((t, x) => t + x.onWay, 0))}</td><td className="num">{q0(list.reduce((t, x) => t + x.fc, 0))}</td><td />
            <td className="num">{q0(list.reduce((t, x) => t + x.order, 0))}</td><td className="num">{q0(list.reduce((t, x) => t + (x.bales || 0), 0))}{list.some((x) => x.bales == null) ? <small className="miss-note">{V(`chưa tính ${list.filter((x) => x.bales == null).length} mã "?"`, `excl. ${list.filter((x) => x.bales == null).length} "?"`)}</small> : null}</td><td className="num">{list.reduce((t, x) => t + (x.cont || 0), 0) ? nf(1).format(list.reduce((t, x) => t + (x.cont || 0), 0)) : "–"}{list.some((x) => x.cont == null) ? <small className="miss-note">{V(`chưa tính ${list.filter((x) => x.cont == null).length} mã "?"`, `excl. ${list.filter((x) => x.cont == null).length} "?"`)}</small> : null}</td><td />
          </tr></tfoot>
        </table>
      </div>
    </section>
  );
}
