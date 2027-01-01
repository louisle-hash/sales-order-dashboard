// Quản lý NCC: 1:1 port of legacy v2e (overview + CF-Part Group price comparison + Excel export) and m2e (supplier drill-down).
import { Fragment, useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartColumn, ChevronDown, ChevronRight, DollarSign, Download, Layers, Search, TriangleAlert, Truck, X } from "lucide-react";
import writeXlsxFile from "write-excel-file/browser";
import type { PartRow } from "../../lib/partMaster";
import { partResolver } from "../../lib/supplyCommon";
import { isEn } from "../../lib/i18n";
import { dayVi, linesWord, moneyK, num2, statusName, sumOf, usd0, usd2, type PoRow } from "../../lib/purchasing";
import { Kpi } from "./Purchasing";

export interface PriceRow extends PoRow { canonicalPartNumber: string; masterDescription: string; partGroup: string; priceDate: string; poValue: number }
const MISSING = "Chưa có CF-Part Group";
const maxDate = (l: PriceRow[]) => l.reduce((t, r) => (r.priceDate > t ? r.priceDate : t), "");
const groupBy = <T,>(l: T[], k: (x: T) => string) => l.reduce<Record<string, T[]>>((m, x) => ((m[k(x)] ||= []).push(x), m), {});
interface CellStat { supplier: string; poValue: number; quantity: number; averageUnitPrice: number; share: number; latestDate: string }
function cells(list: PriceRow[], total: number): Record<string, CellStat> {
  return Object.fromEntries(Object.entries(groupBy(list, (r) => r.vendorName)).map(([s, l]) => {
    const v = sumOf(l.map((r) => r.poValue)), q = sumOf(l.map((r) => r.orderedQuantity));
    return [s, { supplier: s, poValue: v, quantity: q, averageUnitPrice: q ? v / q : 0, share: total ? v / total : 0, latestDate: maxDate(l) }];
  }));
}
const shift = (d: string, months: number, day?: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + months, ...(day ? [day] : [])); return x.toISOString().slice(0, 10); };
const axisMoney = (w: number) => (Math.abs(w) >= 1e6 ? `$${(w / 1e6).toFixed(1)}M` : Math.abs(w) >= 1e3 ? `$${(w / 1e3).toFixed(0)}K` : `$${w.toFixed(0)}`);

export default function Suppliers({ rows, parts }: { rows: PoRow[]; parts: PartRow[] }) {
  const [tab, setTab] = useState<"overview" | "comparison">("overview"), [q, setQ] = useState(""), [group, setGroup] = useState("all"), [period, setPeriod] = useState("all"), [hideIdle, setHideIdle] = useState(false);
  const [open, setOpen] = useState(""), [openGroup, setOpenGroup] = useState("");
  const [drill, setDrill] = useState<{ supplier: string; group: string; part: string; view: View } | null>(null);
  const res = useMemo(() => partResolver(parts), [parts]);
  const base = useMemo<PriceRow[]>(() => rows.filter((w) => w.poItemTypeId === 10 && w.partNumber && w.uom && w.unitPrice > 0 && ![10, 80].includes(w.statusId)).map((w) => {
    const z = res.resolve(w.partNumber, w.vendorPartNumber, w.description);
    return { ...w, canonicalPartNumber: z?.partNumber || w.partNumber, masterDescription: z?.description || w.vendorPartNumber || w.description, partGroup: z?.partGroup || MISSING, priceDate: w.issuedDate || w.createdDate || w.scheduledReceiptDate || "1900-01-01", poValue: Math.max(w.orderedQuantity, 0) * w.unitPrice };
  }), [rows, res]);
  const last = useMemo(() => maxDate(base), [base]);
  const years = useMemo(() => [...new Set(base.map((w) => w.priceDate.slice(0, 4)).filter((w) => w !== "1900"))].sort((a, b) => b.localeCompare(a)), [base]);
  const groups = useMemo(() => [...new Set(base.map((w) => w.partGroup))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })), [base]);
  const vendorLast = useMemo(() => base.reduce<Record<string, string>>((m, r) => ((!m[r.vendorName] || r.priceDate > m[r.vendorName]) && (m[r.vendorName] = r.priceDate), m), {}), [base]);
  const yearAgo = last ? shift(last, -12) : "", from12 = period === "12m" && last ? shift(last, -11, 1) : "";
  const G = useMemo(() => base.filter((w) => (group === "all" || w.partGroup === group) && (period === "all" || (period === "12m" ? w.priceDate >= from12 : w.priceDate.startsWith(period))) && (!hideIdle || vendorLast[w.vendorName] >= yearAgo)), [base, group, period, from12, hideIdle, vendorLast, yearAgo]);
  const suppliers = useMemo(() => Object.entries(groupBy(G, (r) => r.vendorName)).map(([name, l]) => {
    const v = sumOf(l.map((r) => r.poValue)), qn = sumOf(l.map((r) => r.orderedQuantity));
    return { name, poValue: v, poQuantity: qn, receivedQuantity: sumOf(l.map((r) => r.fulfilledQuantity)), averageUnitPrice: qn ? v / qn : 0, latestDate: maxDate(l), partGroups: [...new Set(l.map((r) => r.partGroup))].sort(), partCount: new Set(l.map((r) => r.canonicalPartNumber)).size };
  }).sort((a, b) => b.poValue - a.poValue), [G]);
  const groupStats = useMemo(() => Object.entries(groupBy(G, (r) => r.partGroup)).map(([name, l]) => {
    const v = sumOf(l.map((r) => r.poValue)), qn = sumOf(l.map((r) => r.orderedQuantity));
    return { name, poValue: v, quantity: qn, averageUnitPrice: qn ? v / qn : 0, latestDate: maxDate(l), supplierCount: new Set(l.map((r) => r.vendorName)).size, partCount: new Set(l.map((r) => r.canonicalPartNumber)).size, uoms: [...new Set(l.map((r) => r.uom).filter(Boolean))].sort(), supplierCells: cells(l, v) };
  }).sort((a, b) => b.poValue - a.poValue), [G]);
  const partStats = useMemo(() => {
    const out: Record<string, { key: string; partGroup: string; partNumber: string; description: string; uom: string; poValue: number; quantity: number; latestDate: string; supplierCount: number; supplierCells: Record<string, CellStat> }[]> = {};
    Object.entries(groupBy(G, (r) => `${r.partGroup}|||${r.canonicalPartNumber}|||${r.uom}`)).forEach(([key, l]) => {
      const lastRow = [...l].sort((a, b) => a.priceDate.localeCompare(b.priceDate) || a.sourceRow - b.sourceRow).at(-1)!;
      const v = sumOf(l.map((r) => r.poValue)), sc = cells(l, v);
      (out[lastRow.partGroup] ||= []).push({ key, partGroup: lastRow.partGroup, partNumber: lastRow.canonicalPartNumber, description: lastRow.masterDescription, uom: lastRow.uom, poValue: v, quantity: sumOf(l.map((r) => r.orderedQuantity)), latestDate: maxDate(l), supplierCount: Object.keys(sc).length, supplierCells: sc });
    });
    Object.values(out).forEach((l) => l.sort((a, b) => b.poValue - a.poValue || a.partNumber.localeCompare(b.partNumber)));
    return out;
  }, [G]);
  const total = sumOf(G.map((w) => w.poValue)), top5 = total ? sumOf(suppliers.slice(0, 5).map((w) => w.poValue)) / total : 0;
  const stale = last ? shift(last, -6) : "", staleGroups = groupStats.filter((w) => w.latestDate < stale);
  const topChart = suppliers.slice(0, 12).map((w) => ({ name: w.name, value: w.poValue })), groupChart = groupStats.slice(0, 12).map((w) => ({ name: w.name, value: w.poValue }));
  const monthly = Object.values(G.reduce<Record<string, { month: string; value: number }>>((m, r) => { const k = r.priceDate.slice(0, 7); (m[k] ||= { month: k, value: 0 }).value += r.poValue; return m; }, {})).sort((a, b) => a.month.localeCompare(b.month));
  const term = q.trim().toLowerCase();
  const cols = suppliers.filter((w) => !term || w.name.toLowerCase().includes(term)).slice(0, 14);
  const matrix = groupStats.filter((w) => !term || w.name.toLowerCase().includes(term) || Object.keys(w.supplierCells).some((s) => s.toLowerCase().includes(term)));
  const go = (supplier: string, g = "", part = "", view: View = "analysis") => setDrill({ supplier, group: g, part, view });

  const exportXlsx = async () => {
    const H = { fontWeight: "bold", color: "#FFFFFF", backgroundColor: "#143753" } as const;
    const s1 = [["Nhà cung cấp", "CF-Part Group", "Số Part", "Giá trị PO", "SL đặt", "SL đã nhận", "Giá BQ/U", "PO gần nhất"].map((v) => ({ value: v, ...H })),
      ...suppliers.map((p) => [{ value: p.name }, { value: p.partGroups.join(" | ") }, { value: p.partCount, type: Number }, { value: p.poValue, type: Number, format: "$#,##0.00" }, { value: p.poQuantity, type: Number, format: "#,##0.00" }, { value: p.receivedQuantity, type: Number, format: "#,##0.00" }, { value: p.averageUnitPrice, type: Number, format: "$#,##0.00" }, { value: p.latestDate }])];
    const head2 = ["CF-Part Group", "Số Part", "Giá trị PO", "SL đặt", "Số NCC", "PO gần nhất", ...cols.map((c) => `${c.name} · Giá BQ/U`)];
    const s2 = [head2.map((v) => ({ value: v, ...H })), ...matrix.map((p) => [{ value: p.name }, { value: p.partCount, type: Number }, { value: p.poValue, type: Number, format: "$#,##0.00" }, { value: p.quantity, type: Number, format: "#,##0.00" }, { value: p.supplierCount, type: Number }, { value: p.latestDate }, ...cols.map((c) => ({ value: p.supplierCells[c.name]?.averageUnitPrice ?? null, type: Number, format: "$#,##0.00" }))])];
    await writeXlsxFile([
      { data: s1, sheet: "Tổng quan NCC", columns: [28, 40, 12, 18, 16, 18, 18, 16].map((width) => ({ width })) },
      { data: s2, sheet: "So sánh CF Group", columns: head2.map((_, i) => ({ width: i === 0 ? 28 : i >= 6 ? 22 : 16 })) },
    ] as any, { fontFamily: "Segoe UI", fontSize: 12 } as any).toFile("Quan-ly-NCC-theo-CF-Part-Group.xlsx");
  };

  return (
    <>
      <section className="supplier-tabs">
        <button type="button" className={tab === "overview" ? "active" : ""} onClick={() => setTab("overview")}><ChartColumn />{isEn() ? "Supplier overview" : "Tổng quan NCC"}</button>
        <button type="button" className={tab === "comparison" ? "active" : ""} onClick={() => setTab("comparison")}><Layers />So sánh giá theo CF-Part Group</button>
        <button type="button" className="supplier-export" onClick={() => void exportXlsx()}><Download />Excel</button>
      </section>
      <div className="supplier-control-bar">
        <label><span>Ngành hàng (CF-Part Group)</span><select value={group} onChange={(e) => setGroup(e.target.value)}><option value="all">Tất cả nhóm CF-Part Group</option>{groups.map((g) => <option key={g}>{g}</option>)}</select></label>
        <label className="supplier-period"><span>Thời gian</span><select value={period} onChange={(e) => setPeriod(e.target.value)}><option value="all">Toàn kỳ (PO đầy đủ)</option><option value="12m">12 tháng gần nhất</option>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
        <label className="supplier-checkbox"><input type="checkbox" checked={hideIdle} onChange={(e) => setHideIdle(e.target.checked)} /><span>Ẩn NCC ngưng giao dịch ≥12 tháng</span></label>
        <div className="supplier-source-note">{`Nguồn: PO đầy đủ · giá nhóm = Σ giá trị PO ÷ Σ số lượng · dữ liệu đến ${last || "—"}`}</div>
      </div>
      {tab === "overview" ? (
        <>
          <div className="supplier-kpi-grid">
            <Kpi icon={DollarSign} label="Tổng giá trị PO" value={moneyK(total)} note="Theo phạm vi đang lọc" tone="blue" />
            <Kpi icon={Truck} label="NCC đang hiển thị" value={suppliers.length.toLocaleString("en-US")} note={hideIdle ? "Đã ẩn NCC ngưng giao dịch" : "Gồm toàn bộ NCC"} />
            <Kpi icon={ChartColumn} label="Top 5 NCC tập trung" value={`${(top5 * 100).toFixed(1)}%`} note="% giá trị PO của 5 NCC lớn nhất" />
            <Kpi icon={TriangleAlert} label="Nhóm cần cập nhật giá" value={staleGroups.length.toLocaleString("en-US")} note="PO gần nhất trên 6 tháng" tone="amber" />
          </div>
          <section className="supplier-chart-card supplier-top-chart">
            <header><div><span>TOP NCC THEO GIÁ TRỊ PO</span><h3>Xếp hạng theo tổng giá trị đặt hàng</h3></div><b data-no-i18n>{suppliers.length} NCC</b></header>
            <div className="supplier-chart tall">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topChart} layout="vertical" margin={{ top: 4, right: 46, left: 18, bottom: 4 }}>
                  <CartesianGrid stroke="#dfe7ed" horizontal={false} />
                  <XAxis type="number" tickFormatter={axisMoney} tick={{ fontSize: 10 }} />
                  <YAxis type="category" dataKey="name" width={150} tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(w) => usd0.format(Number(w))} />
                  <Bar dataKey="value" radius={[0, 4, 4, 0]}>{topChart.map((w) => <Cell key={w.name} fill="#173f6b" cursor="pointer" onClick={() => go(w.name)} />)}</Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
          <div className="supplier-chart-grid">
            <section className="supplier-chart-card">
              <header><div><span>PO VALUE THEO CF-PART GROUP</span><h3>Phân bổ giá trị mua theo nhóm vật tư</h3></div></header>
              <div className="supplier-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={groupChart} margin={{ top: 12, right: 12, left: 8, bottom: 62 }}>
                    <CartesianGrid stroke="#dfe7ed" vertical={false} />
                    <XAxis dataKey="name" angle={-35} textAnchor="end" interval={0} height={78} tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={axisMoney} tick={{ fontSize: 10 }} width={62} />
                    <Tooltip formatter={(w) => usd0.format(Number(w))} />
                    <Bar dataKey="value" radius={[4, 4, 0, 0]}>{groupChart.map((_, i) => <Cell key={i} fill={i === 0 ? "#173f6b" : "#2e78ad"} />)}</Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
            <section className="supplier-chart-card">
              <header><div><span>NHỊP ĐẶT HÀNG PO THEO THÁNG</span><h3>Theo ngày phát hành hoặc ngày tạo PO</h3></div></header>
              <div className="supplier-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={monthly} margin={{ top: 16, right: 18, left: 8, bottom: 8 }}>
                    <CartesianGrid stroke="#dfe7ed" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={axisMoney} tick={{ fontSize: 10 }} width={62} />
                    <Tooltip formatter={(w) => usd0.format(Number(w))} />
                    <Line type="monotone" dataKey="value" stroke="#173f6b" strokeWidth={3} dot={{ r: 3, fill: "#173f6b" }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>
          <section className="po-table-card supplier-list-card">
            <header><div><span>DANH SÁCH NCC</span><h3>Bấm tên NCC để phân tích đào sâu; dùng mũi tên để xem nhóm đang cung cấp</h3></div><b data-no-i18n>{suppliers.length} NCC</b></header>
            <div className="po-table-scroll">
              <table>
                <thead><tr><th>Nhà cung cấp</th><th>CF-Part Group</th><th>Số Part</th><th>Giá trị PO</th><th>{isEn() ? "PO quantity" : "SL đặt"}</th><th>Đã nhận</th><th>{isEn() ? "Avg price/unit" : "Giá BQ/U"}</th><th>PO gần nhất</th></tr></thead>
                <tbody>
                  {suppliers.map((w) => (
                    <Fragment key={w.name}>
                      <tr className={open === w.name ? "selected" : ""}>
                        <td><div className="supplier-name-cell"><button type="button" className="supplier-list-toggle" aria-expanded={open === w.name} onClick={() => setOpen(open === w.name ? "" : w.name)}>{open === w.name ? <ChevronDown /> : <ChevronRight />}</button><button type="button" className="supplier-name-drill" onClick={() => go(w.name)}>{w.name}</button></div></td>
                        <td>{w.partGroups.length}</td>
                        <td className="number">{w.partCount}</td>
                        <td className="number emphasis">{usd0.format(w.poValue)}</td>
                        <td className="number">{num2.format(w.poQuantity)}</td>
                        <td className="number">{num2.format(w.receivedQuantity)}</td>
                        <td className="number">{usd2.format(w.averageUnitPrice)}</td>
                        <td className={w.latestDate < stale ? "late" : ""}>{w.latestDate.slice(0, 7)}{w.latestDate < stale ? <small>Cần cập nhật</small> : null}</td>
                      </tr>
                      {open === w.name ? <tr className="supplier-expanded-row"><td colSpan={8}><div>{w.partGroups.map((g) => <span key={g}>{g}</span>)}</div></td></tr> : null}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="supplier-group-panels">
            <header><span>NCC THEO TỪNG CF-PART GROUP</span><h3>Các nhà cung cấp dẫn đầu trong từng nhóm vật tư</h3></header>
            <div>
              {groupStats.slice(0, 12).map((w) => (
                <article key={w.name}>
                  <h4>{w.name}</h4>
                  <small>{w.partCount} Part · {w.supplierCount} NCC · {moneyK(w.poValue)}</small>
                  <table>
                    <thead><tr><th>NCC</th><th>PO value</th><th>Tỷ trọng</th><th>Gần nhất</th></tr></thead>
                    <tbody>{Object.values(w.supplierCells).sort((a, b) => b.poValue - a.poValue).slice(0, 6).map((v) => <tr key={v.supplier}><td><button type="button" className="supplier-name-drill" onClick={() => go(v.supplier, w.name)}>{v.supplier}</button></td><td>{moneyK(v.poValue)}</td><td>{(v.share * 100).toFixed(1)}%</td><td>{v.latestDate.slice(0, 7)}</td></tr>)}</tbody>
                  </table>
                </article>
              ))}
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="supplier-comparison-intro">
            <div><span>SO SÁNH GIÁ MUA THEO CF-PART GROUP × NCC</span><p>Class trong bảng này chính là CF-Part Group. Giá BQ/U = tổng giá trị PO ÷ tổng số lượng; dấu ● là NCC chiếm tỷ trọng PO lớn nhất; ô xanh là giá BQ/U thấp nhất trong cùng nhóm.</p></div>
            <label><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm CF-Part Group hoặc NCC…" /></label>
          </section>
          <section className="supplier-matrix-card">
            <div className="supplier-matrix-scroll">
              <table>
                <thead><tr><th>CF-Part Group</th><th>Số Part</th><th>PO value</th><th>PO Qty</th><th>Số NCC</th><th>PO gần nhất</th>{cols.map((c) => <th key={c.name}><button type="button" className="supplier-matrix-name" onClick={() => go(c.name)}>{c.name}</button></th>)}</tr></thead>
                <tbody>
                  {matrix.map((w) => {
                    const expanded = openGroup === w.name;
                    return (
                      <Fragment key={w.name}>
                        <tr className={`supplier-group-row ${expanded ? "expanded" : ""}`}>
                          <td><button type="button" className="supplier-group-toggle" aria-expanded={expanded} onClick={() => setOpenGroup(expanded ? "" : w.name)}>{expanded ? <ChevronDown /> : <ChevronRight />}<span><strong>{w.name}</strong><small>{w.uoms.length === 1 ? w.uoms[0] : `${w.uoms.length} UOM`} · {w.partCount} Part</small></span></button></td>
                          <td className="number">{w.partCount}</td>
                          <td className="number emphasis">{moneyK(w.poValue)}</td>
                          <td className="number">{num2.format(w.quantity)}</td>
                          <td className="number">{w.supplierCount}</td>
                          <td className={w.latestDate < stale ? "late" : ""}>{w.latestDate.slice(0, 7)}{w.latestDate < stale ? " ⚠" : ""}</td>
                          <PriceCells cells={w.supplierCells} cols={cols.map((c) => c.name)} multi={w.supplierCount > 1} of={w.name} onPick={(s) => go(s, w.name, "", "poDetail")} />
                        </tr>
                        {expanded ? (partStats[w.name] || []).map((p) => (
                          <tr key={p.key} className="supplier-part-row">
                            <td><div className="supplier-part-detail"><span>{p.partNumber}</span><strong>{p.description || "—"}</strong><small>{p.uom}</small></div></td>
                            <td className="number">1</td>
                            <td className="number emphasis">{moneyK(p.poValue)}</td>
                            <td className="number">{num2.format(p.quantity)}</td>
                            <td className="number">{p.supplierCount}</td>
                            <td className={p.latestDate < stale ? "late" : ""}>{p.latestDate.slice(0, 7)}{p.latestDate < stale ? " ⚠" : ""}</td>
                            <PriceCells cells={p.supplierCells} cols={cols.map((c) => c.name)} multi={p.supplierCount > 1} of={p.partNumber} onPick={(s) => go(s, w.name, `${p.partNumber}|||${p.uom}`, "poDetail")} />
                          </tr>
                        )) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <footer>Lưu ý: CF-Part Group có nhiều UOM hoặc nhiều loại Part chỉ phù hợp để nhìn xu hướng cấp nhóm; quyết định mua cuối cùng vẫn cần kiểm tra Part Number và UOM.</footer>
          </section>
        </>
      )}
      {drill ? <SupplierDrill supplier={drill.supplier} rows={G.filter((w) => w.vendorName === drill.supplier && (!drill.group || w.partGroup === drill.group))} initialPartKey={drill.part} initialView={drill.view} scopeLabel={drill.group ? `CF-Part Group: ${drill.group}` : ""} onClose={() => setDrill(null)} /> : null}
    </>
  );
}

function PriceCells({ cells: c, cols, multi, onPick, of }: { cells: Record<string, CellStat>; cols: string[]; multi: boolean; onPick: (s: string) => void; of: string }) {
  const all = Object.values(c), best = Math.min(...all.filter((x) => x.averageUnitPrice > 0).map((x) => x.averageUnitPrice)), lead = Math.max(...all.map((x) => x.share));
  return <>{cols.map((name) => {
    const s = c[name];
    if (!s) return <td key={name} className="supplier-empty-cell">·</td>;
    return (
      <td key={name} className={Math.abs(s.averageUnitPrice - best) < 1e-6 && multi ? "supplier-best-cell" : ""}>
        <button type="button" className="supplier-price-drill" onClick={() => onPick(name)} aria-label={`${isEn() ? "Analyze" : "Phân tích"} ${name} · ${of}`}>
          <strong>{usd2.format(s.averageUnitPrice)}{Math.abs(s.share - lead) < 1e-6 ? " ●" : ""}</strong><span>{(s.share * 100).toFixed(1)}%</span><small>PO {s.latestDate.slice(0, 7)}</small>
        </button>
      </td>
    );
  })}</>;
}

type View = "analysis" | "poSummary" | "poDetail";
function SupplierDrill({ supplier, rows, initialPartKey, initialView, scopeLabel, onClose }: { supplier: string; rows: PriceRow[]; initialPartKey: string; initialView: View; scopeLabel: string; onClose: () => void }) {
  const [partKey, setPartKey] = useState(initialPartKey), [view, setView] = useState<View>(initialView);
  useEffect(() => setPartKey(initialPartKey), [initialPartKey, supplier]);
  useEffect(() => setView(initialView), [initialView, supplier, scopeLabel]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const partsList = useMemo(() => Object.entries(groupBy(rows, (r) => `${r.canonicalPartNumber}|||${r.uom}`)).map(([key, l]) => ({ key, partNumber: l[0].canonicalPartNumber, description: l[0].masterDescription, uom: l[0].uom, partGroup: l[0].partGroup, value: sumOf(l.map((r) => r.poValue)) })).sort((a, b) => b.value - a.value), [rows]);
  const sel = partKey || partsList[0]?.key || "", cur = partsList.find((p) => p.key === sel);
  const history = Object.values(rows.filter((r) => `${r.canonicalPartNumber}|||${r.uom}` === sel).reduce<Record<string, { key: string; date: string; poNumber: string; value: number; quantity: number }>>((m, r) => { const k = `${r.priceDate}|||${r.poNumber}`; const o = (m[k] ||= { key: k, date: r.priceDate, poNumber: r.poNumber, value: 0, quantity: 0 }); o.value += r.poValue; o.quantity += r.orderedQuantity; return m; }, {})).map((r) => ({ ...r, label: r.date, price: r.quantity ? r.value / r.quantity : 0 })).sort((a, b) => a.key.localeCompare(b.key));
  const monthly = Object.values(rows.reduce<Record<string, { month: string; value: number; quantity: number }>>((m, r) => { const k = r.priceDate.slice(0, 7); const o = (m[k] ||= { month: k, value: 0, quantity: 0 }); o.value += r.poValue; o.quantity += r.orderedQuantity; return m; }, {})).sort((a, b) => a.month.localeCompare(b.month));
  const mix = Object.values(rows.reduce<Record<string, { name: string; value: number; parts: Set<string> }>>((m, r) => { const o = (m[r.partGroup] ||= { name: r.partGroup, value: 0, parts: new Set() }); o.value += r.poValue; o.parts.add(r.canonicalPartNumber); return m; }, {})).sort((a, b) => b.value - a.value);
  const pos = Object.values(rows.reduce<Record<string, { poNumber: string; date: string; scheduledDate: string | null; statusId: number; value: number; ordered: number; received: number; lines: number; groups: Set<string>; parts: Set<string> }>>((m, r) => {
    const o = (m[r.poNumber] ||= { poNumber: r.poNumber, date: r.priceDate, scheduledDate: r.scheduledReceiptDate, statusId: r.statusId, value: 0, ordered: 0, received: 0, lines: 0, groups: new Set(), parts: new Set() });
    o.value += r.poValue; o.ordered += r.orderedQuantity; o.received += r.fulfilledQuantity; o.lines += 1; o.groups.add(r.partGroup); o.parts.add(r.canonicalPartNumber); if (r.priceDate > o.date) o.date = r.priceDate; return m;
  }, {})).sort((a, b) => b.date.localeCompare(a.date) || b.poNumber.localeCompare(a.poNumber));
  const lines = [...rows].sort((a, b) => b.priceDate.localeCompare(a.priceDate) || b.poNumber.localeCompare(a.poNumber) || a.sourceRow - b.sourceRow);
  const moves = useMemo(() => Object.entries(groupBy(rows, (r) => `${r.canonicalPartNumber}|||${r.uom}`)).flatMap(([key, l]) => {
    const h = Object.values(l.reduce<Record<string, { key: string; date: string; value: number; quantity: number }>>((m, r) => { const k = `${r.priceDate}|||${r.poNumber}`; const o = (m[k] ||= { key: k, date: r.priceDate, value: 0, quantity: 0 }); o.value += r.poValue; o.quantity += r.orderedQuantity; return m; }, {})).map((x) => ({ ...x, price: x.quantity ? x.value / x.quantity : 0 })).sort((a, b) => a.key.localeCompare(b.key));
    const H = h.at(-1), K = h.at(-2), V = [...l].sort((a, b) => a.priceDate.localeCompare(b.priceDate) || a.sourceRow - b.sourceRow).at(-1);
    return !V || !H || !K || K.price <= 0 ? [] : [{ key, partNumber: V.canonicalPartNumber, uom: V.uom, partGroup: V.partGroup, latestPrice: H.price, priorPrice: K.price, movement: H.price / K.price - 1 }];
  }).sort((a, b) => Math.abs(b.movement) - Math.abs(a.movement)), [rows]);
  const N = sumOf(rows.map((r) => r.poValue)), P = sumOf(rows.map((r) => r.orderedQuantity)), recv = sumOf(rows.map((r) => r.fulfilledQuantity)), rate = P ? Math.min(recv / P, 1) : 0;
  const latest = maxDate(rows), ups = moves.filter((m) => m.movement > 0).length;
  return (
    <div className="supplier-inside-layer" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="supplier-inside" role="dialog" aria-modal="true" aria-label={`${isEn() ? "Supplier analysis" : "Phân tích nhà cung cấp"} ${supplier}`}>
        <header className="supplier-inside-header">
          <div><span>NHÀ CUNG CẤP · PHÂN TÍCH ĐÀO SÂU</span><h2>{supplier}</h2><p>Phân tích trong phạm vi bộ lọc hiện tại{scopeLabel ? ` · ${scopeLabel}` : ""}</p></div>
          <button type="button" onClick={onClose} aria-label="Đóng"><X /></button>
        </header>
        <div className="supplier-inside-body">
          <section className="supplier-inside-kpis">
            <article><span>GIÁ TRỊ PO</span><strong>{moneyK(N)}</strong><small>{pos.length} PO</small></article>
            <article><span>{isEn() ? "CF-PART GROUPS" : "CF-PART GROUP"}</span><strong>{mix.length}</strong><small>{partsList.length} Part + UOM</small></article>
            <article><span>SL ĐẶT</span><strong>{num2.format(P)}</strong><small>{rows.length.toLocaleString("en-US")} {isEn() ? "PO lines" : "dòng PO"}</small></article>
            <article><span>TỶ LỆ ĐÃ NHẬN</span><strong>{(rate * 100).toFixed(1)}%</strong><small>{num2.format(recv)} đã nhận</small></article>
            <article className={ups ? "warning" : ""}><span>PART TĂNG GIÁ</span><strong>{ups}</strong><small>So với lần mua trước</small></article>
            <article><span>PO GẦN NHẤT</span><strong>{latest.slice(0, 7) || "—"}</strong><small>{latest ? dayVi(latest) : "—"}</small></article>
          </section>
          <nav className="supplier-inside-tabs" aria-label="Nội dung phân tích NCC">
            <button type="button" className={view === "analysis" ? "active" : ""} onClick={() => setView("analysis")}>Phân tích giá & mua hàng</button>
            <button type="button" className={view === "poSummary" ? "active" : ""} onClick={() => setView("poSummary")}>{`PO đã mua (${pos.length})`}</button>
            <button type="button" className={view === "poDetail" ? "active" : ""} onClick={() => setView("poDetail")}>{`Chi tiết dòng PO (${lines.length})`}</button>
          </nav>
          {view === "analysis" ? (
            <>
              <div className="supplier-inside-chart-grid">
                <section className="supplier-inside-card">
                  <header><div><span>NHỊP MUA HÀNG</span><h3>Giá trị PO theo tháng</h3></div></header>
                  <div className="supplier-inside-chart">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={monthly} margin={{ top: 12, right: 16, left: 8, bottom: 8 }}>
                        <CartesianGrid stroke="#e0e8ee" vertical={false} />
                        <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                        <YAxis tickFormatter={(v) => moneyK(Number(v))} width={60} tick={{ fontSize: 10 }} />
                        <Tooltip formatter={(v) => usd0.format(Number(v))} />
                        <Bar dataKey="value" fill="#1f527e" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>
                <section className="supplier-inside-card price-history-card">
                  <header>
                    <div><span>LỊCH SỬ BIẾN ĐỘNG GIÁ</span><h3>{cur?.partNumber || "—"}</h3></div>
                    <select value={sel} onChange={(e) => setPartKey(e.target.value)}>{partsList.map((p) => <option key={p.key} value={p.key}>{p.partNumber} · {p.uom} · {p.description}</option>)}</select>
                  </header>
                  <p>{cur ? `${cur.partGroup} · ${cur.description} · ${cur.uom}` : "—"}</p>
                  <div className="supplier-inside-chart">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={history} margin={{ top: 12, right: 18, left: 8, bottom: 8 }}>
                        <CartesianGrid stroke="#e0e8ee" vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                        <YAxis tickFormatter={(v) => usd2.format(Number(v))} width={66} tick={{ fontSize: 10 }} domain={["auto", "auto"]} />
                        <Tooltip formatter={(v) => usd2.format(Number(v))} labelFormatter={(_, p: any) => (p?.[0]?.payload ? `${p[0].payload.date} · ${p[0].payload.poNumber}` : "")} />
                        <Line type="monotone" dataKey="price" stroke="#d97706" strokeWidth={3} dot={{ r: 4, fill: "#d97706" }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              </div>
              <div className="supplier-inside-analysis-grid">
                <section className="supplier-inside-card">
                  <header><div><span>CƠ CẤU MUA HÀNG</span><h3>Đóng góp theo CF-Part Group</h3></div></header>
                  <div className="supplier-group-mix">
                    {mix.slice(0, 12).map((m) => { const pct = N ? (m.value / N) * 100 : 0; return <article key={m.name}><div><strong>{m.name}</strong><span>{m.parts.size} Part</span></div><div className="supplier-mix-track"><i style={{ width: `${pct}%` }} /></div><b>{moneyK(m.value)} · {pct.toFixed(1)}%</b></article>; })}
                  </div>
                </section>
                <section className="supplier-inside-card">
                  <header><div><span>BIẾN ĐỘNG GẦN NHẤT</span><h3>Part thay đổi giá mạnh nhất</h3></div></header>
                  <div className="supplier-movement-list">
                    {moves.slice(0, 12).map((m) => <button key={m.key} type="button" onClick={() => setPartKey(m.key)}><div><strong>{m.partNumber}</strong><span>{m.partGroup} · {m.uom}</span></div><small>{usd2.format(m.priorPrice)} → {usd2.format(m.latestPrice)}</small><b className={m.movement > 0 ? "price-up" : "price-down"}>{m.movement > 0 ? "+" : ""}{(m.movement * 100).toFixed(1)}%</b></button>)}
                    {moves.length ? null : <p>Chưa đủ hai lần mua trên cùng Part + UOM để so sánh.</p>}
                  </div>
                </section>
              </div>
            </>
          ) : null}
          {view === "poSummary" ? (
            <section className="supplier-inside-card supplier-po-history">
              <header><div><span>LỊCH SỬ PURCHASE ORDER</span><h3>Các PO đã mua từ nhà cung cấp</h3></div><b>{pos.length} PO</b></header>
              <div><table>
                <thead><tr><th>PO</th><th>Ngày PO</th><th>Trạng thái</th><th>CF-Part Group</th><th>Số Part</th><th>Giá trị PO</th><th>{isEn() ? "PO quantity" : "SL đặt"}</th><th>Đã nhận</th><th>Date Scheduled</th></tr></thead>
                <tbody>{pos.slice(0, 300).map((r) => <tr key={r.poNumber}><td><strong>{r.poNumber}</strong><small>{r.lines} {linesWord()}</small></td><td>{dayVi(r.date)}</td><td>{r.statusId} · {statusName(r.statusId)}</td><td>{[...r.groups].join(" · ")}</td><td className="number">{r.parts.size}</td><td className="number emphasis">{usd0.format(r.value)}</td><td className="number">{num2.format(r.ordered)}</td><td className="number">{num2.format(r.received)}</td><td>{dayVi(r.scheduledDate)}</td></tr>)}</tbody>
              </table></div>
            </section>
          ) : null}
          {view === "poDetail" ? (
            <section className="supplier-inside-card supplier-po-history supplier-po-line-history">
              <header><div><span>CHI TIẾT VẬT TƯ THEO TỪNG PO</span><h3>Part, số lượng và đơn giá trên từng dòng mua hàng</h3></div><b>{lines.length.toLocaleString("en-US")} {linesWord()}</b></header>
              <div><table>
                <thead><tr><th>PO</th><th>Ngày PO</th><th>CF-Part Group</th><th>Part Number</th><th>UOM</th><th>{isEn() ? "PO quantity" : "SL đặt"}</th><th>Đã nhận</th><th>Đơn giá NVL</th><th>Giá trị dòng</th><th>Trạng thái</th><th>Date Scheduled</th></tr></thead>
                <tbody>{lines.slice(0, 600).map((r) => <tr key={`${r.poNumber}-${r.sourceRow}`}><td><strong>{r.poNumber}</strong><small>Line {r.itemLine}</small></td><td>{dayVi(r.priceDate)}</td><td>{r.partGroup}</td><td><strong>{r.canonicalPartNumber}</strong><small>{r.masterDescription}</small></td><td>{r.uom}</td><td className="number">{num2.format(r.orderedQuantity)}</td><td className="number">{num2.format(r.fulfilledQuantity)}</td><td className="number emphasis">{usd2.format(r.unitPrice)}</td><td className="number">{usd0.format(r.poValue)}</td><td>{r.statusId} · {statusName(r.statusId)}</td><td>{dayVi(r.scheduledReceiptDate)}</td></tr>)}</tbody>
              </table></div>
            </section>
          ) : null}
        </div>
      </section>
    </div>
  );
}
