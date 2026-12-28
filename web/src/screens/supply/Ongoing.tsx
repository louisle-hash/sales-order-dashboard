// Ongoing — PO đang về: 1:1 port of legacy p2e.
import { useMemo, useState } from "react";
import { CalendarClock, DollarSign, FileSpreadsheet, Search, TriangleAlert, Truck } from "lucide-react";
import type { PartRow } from "../../lib/partMaster";
import { cmpBySize, partResolver } from "../../lib/supplyCommon";
import { ONGOING, dayVi, linesWord, moneyK, num2, statusName, sumOf, usd0, usd2, type PoRow } from "../../lib/purchasing";
import { Kpi } from "./Purchasing";

export default function Ongoing({ rows, parts }: { rows: PoRow[]; parts: PartRow[] }) {
  const [q, setQ] = useState(""), [status, setStatus] = useState("all"), [vendor, setVendor] = useState("all"), [group, setGroup] = useState("all");
  const res = useMemo(() => partResolver(parts), [parts]);
  const open = useMemo(() => rows.filter((r) => ONGOING.has(r.statusId) && r.remainingQuantity > 0), [rows]);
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
  const late = list.filter((r) => r.scheduledReceiptDate && r.scheduledReceiptDate < today);
  const soon = list.filter((r) => { if (!r.scheduledReceiptDate) return false; const d = (new Date(`${r.scheduledReceiptDate}T00:00:00Z`).getTime() - Date.now()) / 864e5; return d >= 0 && d <= 30; });
  const byStatus = [10, 20, 40].map((id) => { const l = list.filter((r) => r.statusId === id); return { id, po: new Set(l.map((r) => r.poNumber)).size, lines: l.length, value: sumOf(l.map((r) => r.remainingValue)) }; });
  const byMonth = Object.values(list.reduce<Record<string, { month: string; value: number; quantity: number }>>((m, r) => { const k = r.scheduledReceiptDate?.slice(0, 7) || "Chưa có lịch"; (m[k] ||= { month: k, value: 0, quantity: 0 }); m[k].value += r.remainingValue; m[k].quantity += r.remainingQuantity; return m; }, {})).sort((a, b) => a.month.localeCompare(b.month));
  return (
    <>
      <div className="po-filter-bar">
        <label><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm PO, vật tư, NCC…" /></label>
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">Tất cả trạng thái ongoing</option>{[10, 20, 40].map((s) => <option key={s} value={s}>{s} · {statusName(s)}</option>)}</select>
        <select value={vendor} onChange={(e) => setVendor(e.target.value)}><option value="all">Tất cả nhà cung cấp</option>{vendors.map((v) => <option key={v}>{v}</option>)}</select>
        <select value={group} onChange={(e) => setGroup(e.target.value)}><option value="all">Tất cả CF Part Group</option>{groups.map((g) => <option key={g}>{g}</option>)}</select>
      </div>
      <div className="po-kpi-grid">
        <Kpi icon={Truck} label="PO đang thực hiện" value={pos.toLocaleString()} note="Status ID 10, 20, 40" tone="blue" />
        <Kpi icon={FileSpreadsheet} label="Dòng chưa nhận đủ" value={list.length.toLocaleString()} note={`${num2.format(sumOf(list.map((r) => r.remainingQuantity)))} đơn vị đang về`} />
        <Kpi icon={DollarSign} label="Giá trị còn lại" value={moneyK(sumOf(list.map((r) => r.remainingValue)))} note="SL còn lại × đơn giá PO" />
        <Kpi icon={TriangleAlert} label="Quá Date Scheduled" value={late.length.toLocaleString()} note={moneyK(sumOf(late.map((r) => r.remainingValue)))} tone="danger" />
        <Kpi icon={CalendarClock} label="Về trong 30 ngày" value={soon.length.toLocaleString()} note={moneyK(sumOf(soon.map((r) => r.remainingValue)))} tone="amber" />
      </div>
      <section className="po-status-grid">
        {byStatus.map((s) => <article key={s.id} className={`status-${s.id}`}><span>{s.id}</span><div><strong>{statusName(s.id)}</strong><small>{s.po} PO · {s.lines} {linesWord()} · {moneyK(s.value)}</small></div></article>)}
      </section>
      <section className="po-month-strip">
        <header><div><span>LỊCH NGUỒN CUNG</span><h3>Giá trị đang về theo Date Scheduled</h3></div></header>
        <div>{byMonth.map((m) => <article key={m.month}><span>{m.month}</span><strong>{moneyK(m.value)}</strong><small>{num2.format(m.quantity)} đơn vị</small></article>)}</div>
      </section>
      <section className="po-table-card">
        <header><div><span>CHI TIẾT ONGOING</span><h3>PO và vật tư chưa nhận đủ</h3></div><b>{list.length.toLocaleString()} {linesWord()}</b></header>
        <div className="po-table-scroll">
          <table>
            <thead><tr><th>CF-Part Group</th><th>Trạng thái</th><th>PO</th><th>Nhà cung cấp</th><th>Part Number</th><th>Đặt</th><th>Đã nhận</th><th>Còn lại</th><th>Đơn giá</th><th>Giá trị còn lại</th><th>Date Scheduled</th><th>Kho nhận</th></tr></thead>
            <tbody>
              {list.slice(0, 500).map((r) => {
                const isLate = !!(r.scheduledReceiptDate && r.scheduledReceiptDate < today), m = res.resolve(r.partNumber, r.vendorPartNumber, r.description);
                return (
                  <tr key={`${r.sourceRow}-${r.poNumber}`}>
                    <td>{m?.partGroup || "Chưa có Master"}</td>
                    <td><span className={`po-status-badge status-${r.statusId}`}>{r.statusId} · {statusName(r.statusId)}</span></td>
                    <td><strong>{r.poNumber}</strong><small>{r.buyer}</small></td>
                    <td>{r.vendorName}</td>
                    <td><strong>{m?.partNumber || r.partNumber || "—"}</strong><small>{m?.description || r.vendorPartNumber || r.description}</small></td>
                    <td className="number">{num2.format(r.orderedQuantity)}</td>
                    <td className="number">{num2.format(r.fulfilledQuantity)}</td>
                    <td className="number emphasis">{num2.format(r.remainingQuantity)} {r.uom}</td>
                    <td className="number">{usd2.format(r.unitPrice)}</td>
                    <td className="number emphasis">{usd0.format(r.remainingValue)}</td>
                    <td className={isLate ? "late" : ""}>{dayVi(r.scheduledReceiptDate)}{isLate ? <small>Quá lịch</small> : null}</td>
                    <td>{r.locationGroup || r.shipToName || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
