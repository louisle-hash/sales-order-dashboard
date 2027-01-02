// Ongoing — PO đang về: 1:1 port of legacy p2e.
import { Fragment, useEffect, useMemo, useState } from "react";
import { dmy } from "../../lib/format";
import { Anchor, CalendarCheck, CalendarClock, ChevronDown, CircleHelp, Factory, ChevronRight, DollarSign, RotateCcw, Search, TriangleAlert, Truck } from "lucide-react";
import { isEn } from "../../lib/i18n";
import { SHIP_LABEL, loadPoTracking, savePoTracking, type PoTrack, type ShipStatus } from "../../lib/poTracking";
import type { PartRow } from "../../lib/partMaster";
import { cmpBySize, partResolver } from "../../lib/supplyCommon";
import { ONGOING, dayVi, linesWord, moneyK, num2, statusName, sumOf, usd0, usd2, type PoRow } from "../../lib/purchasing";

/** U227: typed date is a local draft, saved on blur / Enter only, year 2020–2100. */
function EtaInput({ value, set, disabled, label, onSave }: { value: string; set: boolean; disabled: boolean; label: string; onSave: (d: string | null) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft === value) return;
    if (!draft) { setDraft(value); return; } // U233: an empty or half-typed date never clears the ETA (use the reset button)
    const y = Number(draft.slice(0, 4));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft) || y < 2020 || y > 2100) { setDraft(value); return; }
    onSave(draft);
  };
  // U268: a confirmed ETA in the past or more than 6 months ahead is probably a typing slip: warn, never block
  const odd = (() => {
    if (!value) return "";
    const t = new Date(), today = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
    const lim = new Date(t.getFullYear(), t.getMonth() + 6, t.getDate()), max = `${lim.getFullYear()}-${String(lim.getMonth() + 1).padStart(2, "0")}-${String(lim.getDate()).padStart(2, "0")}`;
    return value < today ? (isEn() ? "This ETA is in the past: check the date" : "ETA này đã qua: kiểm tra lại ngày") : value > max ? (isEn() ? "This ETA is more than 6 months ahead: check the date" : "ETA này xa hơn 6 tháng: kiểm tra lại ngày") : "";
  })();
  // U254: the browser may show mm/dd/yyyy in the box; the chosen date is repeated as dd/mm/yyyy beside it
  return <span className="date-echo"><input type="date" min="2020-01-01" max="2100-12-31" value={draft} disabled={disabled} className={set ? "set" : ""} aria-label={label} title={draft ? dmy(draft) : undefined}
    onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } else if (e.key === "Escape") setDraft(value); }} />{draft ? <small>{dmy(draft)}</small> : null}{set && odd ? <b className="eta-odd" role="img" aria-label={odd} title={odd}>!</b> : null}</span>;
}

export default function Ongoing({ rows, parts, canEdit = false, mode = "all" }: { rows: PoRow[]; parts: PartRow[]; canEdit?: boolean; mode?: "all" | "havas" }) {
  const havas = mode === "havas";
  const [q, setQ] = useState(""), [status, setStatus] = useState("all"), [vendor, setVendor] = useState("all"), [group, setGroup] = useState("all");
  const res = useMemo(() => partResolver(parts), [parts]);
  const en = isEn(), V = (vi: string, e: string) => (en ? e : vi);
  // Louis 2027-01-01: PO level = goods status + official ETA (his date wins over the PO's imported date)
  const [track, setTrack] = useState<Map<string, PoTrack>>(new Map()), [trackErr, setTrackErr] = useState(""), [openPo, setOpenPo] = useState<Set<string>>(new Set()), [saving, setSaving] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false), [loadN, setLoadN] = useState(0);
  // U228: editing only once the saved values are loaded, so a save never overwrites a value we could not read
  useEffect(() => { let on = true; setLoaded(false); loadPoTracking().then((m) => { if (on) { setTrack(m); setTrackErr(""); setLoaded(true); } }).catch(() => on && setTrackErr(V("Chưa đọc được Trạng thái hàng / ETA chính thức từ hệ thống, nên chưa sửa được.", "Could not load goods status / official ETA, so editing is off."))); return () => { on = false; }; }, [loadN]); // eslint-disable-line react-hooks/exhaustive-deps
  const editable = canEdit && loaded;
  const etaOf = (r: PoRow) => track.get(r.poNumber)?.eta || r.scheduledReceiptDate;
  const save = async (po: string, next: PoTrack) => {
    const prev = track.get(po) || { status: null, eta: null };
    setTrack((m) => new Map(m).set(po, next)); setSaving(po); setTrackErr("");
    try { await savePoTracking(po, next); const back = (await loadPoTracking()).get(po) || { status: null, eta: null }; if (back.status !== next.status || back.eta !== next.eta) throw new Error("not saved"); } catch { setTrack((m) => new Map(m).set(po, prev)); setTrackErr(V(`Chưa lưu được PO ${po}. Vui lòng thử lại.`, `Could not save PO ${po}. Please try again.`)); }
    finally { setSaving(null); }
  };
  const open = useMemo(() => rows.filter((r) => ONGOING.has(r.statusId) && r.remainingQuantity > 0), [rows]);
  // U230: PO date from all open lines of the PO (not only the filtered ones)
  const poDates = useMemo(() => { const m = new Map<string, string[]>(); for (const r of open) if (r.scheduledReceiptDate) m.set(r.poNumber, [...(m.get(r.poNumber) || []), r.scheduledReceiptDate]); for (const [k, l] of m) m.set(k, [...new Set(l)].sort()); return m; }, [open]);
  const vendors = useMemo(() => [...new Set(open.map((r) => r.vendorName))].sort(), [open]);
  const groups = useMemo(() => [...new Set(open.map((r) => res.resolve(r.partNumber, r.vendorPartNumber, r.description)?.partGroup || "").filter(Boolean))].sort(), [open, res]);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return open.filter((r) => (status === "all" || r.statusId === Number(status)) && (vendor === "all" || r.vendorName === vendor) && (group === "all" || res.resolve(r.partNumber, r.vendorPartNumber, r.description)?.partGroup === group) && (!t || [r.poNumber, r.partNumber, r.vendorName, r.description].some((x) => x.toLowerCase().includes(t))))
      .sort((a, b) => {
        const x = res.resolve(a.partNumber, a.vendorPartNumber, a.description), y = res.resolve(b.partNumber, b.vendorPartNumber, b.description);
        return (x?.partGroup || "ZZZ").localeCompare(y?.partGroup || "ZZZ", undefined, { sensitivity: "base" }) || cmpBySize({ code: x?.partNumber || a.partNumber, name: a.description }, { code: y?.partNumber || b.partNumber, name: b.description });
      });
  }, [open, q, status, vendor, group, res]);
  const today = new Date().toISOString().slice(0, 10);
  const pos = new Set(list.map((r) => r.poNumber)).size;
  const late = list.filter((r) => { const d = etaOf(r); return !!d && d < today; });
  const soon = list.filter((r) => { const e = etaOf(r); if (!e) return false; const d = (new Date(`${e}T00:00:00Z`).getTime() - Date.now()) / 864e5; return d >= 0 && d <= 30; });
  const byStatus = [10, 20, 40].map((id) => { const l = list.filter((r) => r.statusId === id); return { id, po: new Set(l.map((r) => r.poNumber)).size, lines: l.length, value: sumOf(l.map((r) => r.remainingValue)) }; });
  const byMonth = Object.values(list.reduce<Record<string, { month: string; value: number; quantity: number }>>((m, r) => { const k = etaOf(r)?.slice(0, 7) || "Chưa có lịch"; (m[k] ||= { month: k, value: 0, quantity: 0 }); m[k].value += r.remainingValue; m[k].quantity += r.remainingQuantity; return m; }, {})).sort((a, b) => a.month.localeCompare(b.month));
  const poGroups = useMemo(() => {
    const g = new Map<string, PoRow[]>();
    for (const r of list) g.set(r.poNumber, [...(g.get(r.poNumber) || []), r]);
    return [...g].map(([po, lines]) => {
      const dates = poDates.get(po) || [];
      return { po, lines, vendor: lines[0].vendorName, buyer: lines[0].buyer, statusId: Math.min(...lines.map((r) => r.statusId)), qty: sumOf(lines.map((r) => r.remainingQuantity)), value: sumOf(lines.map((r) => r.remainingValue)), poDate: dates[0] || null, poDateLast: dates[dates.length - 1] || null, dates };
    }).sort((a, b) => (track.get(a.po)?.eta || a.poDate || "9999").localeCompare(track.get(b.po)?.eta || b.poDate || "9999") || a.po.localeCompare(b.po, undefined, { numeric: true }));
  }, [list, track, poDates]);
  // Louis 2027-01-01: Havas PO analysis (MRP tab) — KPI cards per PO, using goods status + official ETA
  const hv = useMemo(() => {
    if (!havas) return null;
    const by = (f: (g: (typeof poGroups)[number]) => boolean) => { const l = poGroups.filter(f); return { n: l.length, qty: sumOf(l.map((g) => g.qty)), value: sumOf(l.map((g) => g.value)) }; };
    const in30 = (d: string | null) => { if (!d) return false; const x = (new Date(`${d}T00:00:00Z`).getTime() - Date.now()) / 864e5; return x >= 0 && x <= 30; };
    const grp = new Map<string, { qty: number; value: number; pos: Set<string> }>();
    for (const r of list) { const k = res.resolve(r.partNumber, r.vendorPartNumber, r.description)?.partGroup || V("Chưa có Master", "Not in Part Master"); const e = grp.get(k) || { qty: 0, value: 0, pos: new Set<string>() }; e.qty += r.remainingQuantity; e.value += r.remainingValue; e.pos.add(r.poNumber); grp.set(k, e); }
    // U234: value by line ETA (same as the Ongoing strip and MRP); statuses = distinct POs with lines in that month
    const months = new Map<string, { value: number; sea: Set<string>; prod: Set<string>; none: Set<string> }>();
    for (const r of list) { const k = etaOf(r)?.slice(0, 7) || V("Chưa có ngày", "No date"); const e = months.get(k) || { value: 0, sea: new Set<string>(), prod: new Set<string>(), none: new Set<string>() }; e.value += r.remainingValue; const st = track.get(r.poNumber)?.status; (st === "at_sea" ? e.sea : st === "production" ? e.prod : e.none).add(r.poNumber); months.set(k, e); }
    const byLines = (l: PoRow[]) => ({ n: new Set(l.map((r) => r.poNumber)).size, qty: sumOf(l.map((r) => r.remainingQuantity)), value: sumOf(l.map((r) => r.remainingValue)) });
    return {
      all: by(() => true), sea: by((g) => track.get(g.po)?.status === "at_sea"), prod: by((g) => track.get(g.po)?.status === "production"), none: by((g) => !track.get(g.po)?.status),
      late: byLines(list.filter((r) => { const d = etaOf(r); return !!d && d < today; })), soon: byLines(list.filter((r) => in30(etaOf(r) || null))), confirmed: poGroups.filter((g) => track.get(g.po)?.eta).length,
      groups: [...grp].sort((a, b) => b[1].value - a[1].value), months: [...months].sort((a, b) => a[0].localeCompare(b[0])),
    };
  }, [havas, poGroups, track, list, res, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (po: string) => setOpenPo((s) => { const n = new Set(s); if (n.has(po)) n.delete(po); else n.add(po); return n; });
  return (
    <>
      <div className="po-filter-bar ong-filter">
        <label><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm PO, vật tư, NCC…" /></label>
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">Tất cả trạng thái ongoing</option>{[10, 20, 40].map((s) => <option key={s} value={s}>{s} · {statusName(s)}</option>)}</select>
        {havas ? null : <select value={vendor} onChange={(e) => setVendor(e.target.value)}><option value="all">Tất cả nhà cung cấp</option>{vendors.map((v) => <option key={v}>{v}</option>)}</select>}
        <select value={group} onChange={(e) => setGroup(e.target.value)}><option value="all">Tất cả CF Part Group</option>{groups.map((g) => <option key={g}>{g}</option>)}</select>
      </div>
      {hv ? (
        <>
          <div className="ong-stats">
            <div className="ong-stat blue"><Truck /><span>{V("PO Havas đang mở", "Open Havas POs")}</span><strong>{hv.all.n.toLocaleString("en-US")}</strong><small>{list.length} {linesWord()} · {num2.format(hv.all.qty)} {V("đơn vị", "units")}</small></div>
            <div className="ong-stat"><DollarSign /><span>{V("Giá trị còn lại", "Remaining value")}</span><strong>{moneyK(hv.all.value)}</strong><small>{V("SL còn lại × đơn giá", "Qty × PO price")}</small></div>
            <div className="ong-stat blue"><Anchor /><span>{V("Đang trên biển", "At sea")}</span><strong>{hv.sea.n}</strong><small>PO · {moneyK(hv.sea.value)}</small></div>
            <div className="ong-stat amber"><Factory /><span>{V("Đang sản xuất", "In production")}</span><strong>{hv.prod.n}</strong><small>PO · {moneyK(hv.prod.value)}</small></div>
            <div className={`ong-stat ${hv.none.n ? "amber" : ""}`}><CircleHelp /><span>{V("Chưa cập nhật trạng thái", "Status not set")}</span><strong>{hv.none.n}</strong><small>PO · {moneyK(hv.none.value)}</small></div>
            <div className={`ong-stat ${hv.late.n ? "danger" : ""}`}><TriangleAlert /><span>{V("PO có dòng quá ETA", "POs with lines past ETA")}</span><strong>{hv.late.n}</strong><small>{V("giá trị quá", "late value")} {moneyK(hv.late.value)}</small></div>
            <div className="ong-stat"><CalendarClock /><span>{V("PO có dòng về trong 30 ngày", "POs arriving in 30 days")}</span><strong>{hv.soon.n}</strong><small>{moneyK(hv.soon.value)}</small></div>
            <div className={`ong-stat ${hv.confirmed < hv.all.n ? "amber" : ""}`}><CalendarCheck /><span>{V("ETA đã xác nhận", "ETA confirmed")}</span><strong>{hv.confirmed}/{hv.all.n}</strong><small>{V("còn lại theo ngày PO", "others use PO date")}</small></div>
          </div>
          <div className="ong-months" aria-label={V("Giá trị PO Havas theo tháng ETA", "Havas PO value by ETA month")}>
            <span className="ong-months-t">{V("Về theo ETA", "By ETA")}</span>
            {hv.months.map(([m, x]) => <span key={m} className={`ong-m${m < today.slice(0, 7) ? " late" : ""}`} title={V(`${x.sea.size} PO trên biển · ${x.prod.size} PO đang sản xuất · ${x.none.size} PO chưa rõ`, `${x.sea.size} at sea · ${x.prod.size} in production · ${x.none.size} not set`)}><em>{m}</em>{moneyK(x.value)}<i>{V(`${x.sea.size} trên biển · ${x.prod.size} sản xuất${x.none.size ? ` · ${x.none.size} chưa rõ` : ""}`, `${x.sea.size} at sea · ${x.prod.size} production${x.none.size ? ` · ${x.none.size} not set` : ""}`)}</i></span>)}
          </div>
          <div className="ong-months" aria-label={V("Theo nhóm hàng", "By item group")}>
            <span className="ong-months-t">{V("Theo nhóm hàng", "By item group")}</span>
            {hv.groups.map(([k, x]) => <span key={k} className="ong-m" title={V(`${num2.format(x.qty)} đơn vị · ${x.pos.size} PO`, `${num2.format(x.qty)} units · ${x.pos.size} POs`)}><em>{k}</em>{moneyK(x.value)}</span>)}
          </div>
        </>
      ) : (
        <>
      {/* Louis 2027-01-01 "thu gọn": KPIs + PO status in one compact row, calendar as a slim strip */}
      <div className="ong-stats">
        <div className="ong-stat blue"><Truck /><span>{V("PO đang thực hiện", "Open POs")}</span><strong>{pos.toLocaleString("en-US")}</strong><small>{list.length.toLocaleString("en-US")} {linesWord()}</small></div>
        <div className="ong-stat"><DollarSign /><span>{V("Giá trị còn lại", "Remaining value")}</span><strong>{moneyK(sumOf(list.map((r) => r.remainingValue)))}</strong><small>{num2.format(sumOf(list.map((r) => r.remainingQuantity)))} {V("đơn vị", "units")}</small></div>
        <div className={`ong-stat ${late.length ? "danger" : ""}`}><TriangleAlert /><span>{V("Quá ETA", "Past ETA")}</span><strong>{late.length.toLocaleString("en-US")}</strong><small>{linesWord()} · {moneyK(sumOf(late.map((r) => r.remainingValue)))}</small></div>
        <div className="ong-stat amber"><CalendarClock /><span>{V("Về trong 30 ngày", "Within 30 days")}</span><strong>{soon.length.toLocaleString("en-US")}</strong><small>{linesWord()} · {moneyK(sumOf(soon.map((r) => r.remainingValue)))}</small></div>
        {byStatus.map((x) => <div key={x.id} className={`ong-stat st status-${x.id}`}><b>{x.id}</b><span>{statusName(x.id)}</span><strong>{x.po}</strong><small>PO · {moneyK(x.value)}</small></div>)}
      </div>
      <div className="ong-months" aria-label={V("Giá trị đang về theo tháng ETA", "Incoming value by ETA month")}>
        <span className="ong-months-t">{V("Đang về theo ETA", "Incoming by ETA")}</span>
        {byMonth.map((m) => <span key={m.month} className={`ong-m${m.month < today.slice(0, 7) ? " late" : ""}`} title={`${num2.format(m.quantity)} ${V("đơn vị", "units")}`}><em>{m.month}</em>{moneyK(m.value)}</span>)}
      </div>
        </>
      )}
      <section className="po-table-card ongoing-po">
        <header><div><span>{havas ? V("CHI TIẾT PO HAVAS", "HAVAS PO DETAIL") : "CHI TIẾT ONGOING"}</span><h3>{V("PO đang về: bấm PO để xem vật tư", "Open POs: click a PO to see its items")}</h3></div><b>{poGroups.length.toLocaleString("en-US")} PO · {list.length.toLocaleString("en-US")} {linesWord()}</b></header>
        <p className="ongoing-note">{V("ETA chính thức: nếu chọn ngày thì dùng ngày đã chọn, để trống thì theo ngày của PO. MRP dùng ngày này từ lần Chạy MRP tiếp theo.", "Official ETA: a chosen date wins, empty = the PO date. MRP uses it from the next MRP run.")}</p>
        {trackErr ? <p className="ongoing-err" role="alert">{trackErr}{!loaded ? <button type="button" onClick={() => setLoadN((n) => n + 1)}>{V("Tải lại", "Reload")}</button> : null}</p> : null}
        {!canEdit ? <p className="ongoing-note">{V("Chỉ Quản trị hệ thống, Quản trị cung ứng và Nhân viên kế hoạch được sửa Trạng thái hàng / ETA chính thức.", "Only admins, supply admins and planners can edit goods status / official ETA.")}</p> : null}
        <div className="po-table-scroll">
          <table>
            <thead><tr><th className="ongoing-pin">PO · {V("Nhà cung cấp", "Supplier")}</th><th>{V("Trạng thái PO", "PO status")}</th><th className="number">{V("Số dòng", "Lines")}</th><th className="number">{V("Còn lại", "Remaining")}</th><th className="number">{V("Giá trị còn lại", "Remaining value")}</th><th>{V("Ngày theo PO", "PO date")}</th><th>{V("Trạng thái hàng", "Goods status")}</th><th>{V("ETA chính thức", "Official ETA")}</th></tr></thead>
            <tbody>
              {poGroups.map((g) => {
                const t = track.get(g.po) || { status: null, eta: null }, eta = t.eta || g.poDate, isLate = !!(eta && eta < today), isOpen = openPo.has(g.po);
                return (
                  <Fragment key={g.po}>
                    <tr className={`ongoing-po-row${isOpen ? " open" : ""}`}>
                      <td className="ongoing-pin"><button type="button" className="ongoing-po-btn" aria-expanded={isOpen} onClick={() => toggle(g.po)}>{isOpen ? <ChevronDown /> : <ChevronRight />}<strong>{g.po}</strong></button><small>{g.vendor}</small></td>
                      <td><span className={`po-status-badge status-${g.statusId}`}>{g.statusId} · {statusName(g.statusId)}</span></td>
                      <td className="number">{g.lines.length}</td>
                      <td className="number emphasis">{num2.format(g.qty)}</td>
                      <td className="number emphasis">{usd0.format(g.value)}</td>
                      <td>{dayVi(g.poDate)}{g.poDateLast && g.poDateLast !== g.poDate ? <small>{V("đến", "to")} {dayVi(g.poDateLast)}</small> : null}</td>
                      <td><select className={`ongoing-ship ${t.status || "none"}`} value={t.status || ""} disabled={!editable || saving === g.po} aria-label={V(`Trạng thái hàng PO ${g.po}`, `Goods status of PO ${g.po}`)} onChange={(e) => save(g.po, { ...t, status: (e.target.value || null) as ShipStatus | null })}>
                        <option value="">{V("— Chưa chọn", "— Not set")}</option>{(Object.keys(SHIP_LABEL) as ShipStatus[]).map((k) => <option key={k} value={k}>{V(SHIP_LABEL[k][0], SHIP_LABEL[k][1])}</option>)}
                      </select></td>
                      <td className={isLate ? "late" : ""}><div className="ongoing-eta">
                        <EtaInput value={t.eta || (g.dates.length <= 1 ? g.poDate || "" : "")} set={!!t.eta} disabled={!editable || saving === g.po} label={V(`ETA chính thức PO ${g.po}`, `Official ETA of PO ${g.po}`)} onSave={(d) => save(g.po, { ...t, eta: d && !(g.dates.length === 1 && d === g.poDate) ? d : null })} />
                        {t.eta && editable ? <button type="button" title={V("Bỏ ngày đã chọn, quay về ngày theo PO", "Clear and use the PO date")} aria-label={V("Dùng lại ngày theo PO", "Use the PO date")} disabled={saving === g.po} onClick={() => save(g.po, { ...t, eta: null })}><RotateCcw /></button> : null}
                      </div><small>{t.eta ? V("Đã xác nhận", "Confirmed") : V("Theo PO", "From PO")}{isLate ? ` · ${V("Quá lịch", "Overdue")}` : ""}</small></td>
                    </tr>
                    {isOpen ? g.lines.map((r) => {
                      const m = res.resolve(r.partNumber, r.vendorPartNumber, r.description), lateL = !!(r.scheduledReceiptDate && r.scheduledReceiptDate < today);
                      return (
                        <tr key={`${r.sourceRow}-${r.poNumber}`} className="ongoing-line">
                          <td className="ongoing-pin"><strong>{m?.partNumber || r.partNumber || "—"}</strong><span className="mg-desc">{m?.description || r.description || r.vendorPartNumber}</span>{!m ? <span className="ong-nomrp" title={V("Mã này không có trong Part Master nên MRP không tính dòng PO này vào hàng đang về.", "This part is not in Part Master, so MRP does not count this PO line as supply.")}>{V("MRP không tính", "Not in MRP")}</span> : null}</td>
                          <td>{m?.partGroup || V("Chưa có Master", "Not in Part Master")}</td>
                          <td className="number">{num2.format(r.orderedQuantity)}<small>{V("đặt", "ordered")}</small></td>
                          <td className="number emphasis">{num2.format(r.remainingQuantity)} {r.uom}<small>{V("đã nhận", "received")} {num2.format(r.fulfilledQuantity)}</small></td>
                          <td className="number">{usd0.format(r.remainingValue)}<small>{usd2.format(r.unitPrice)}</small></td>
                          <td className={lateL && !t.eta ? "late" : ""}>{dayVi(r.scheduledReceiptDate)}</td>
                          <td colSpan={2}>{r.locationGroup || r.shipToName || "—"}</td>
                        </tr>
                      );
                    }) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
