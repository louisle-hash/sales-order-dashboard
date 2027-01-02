// Nhu cầu vật tư: 1:1 port of legacy K0e (level-one BOM gross demand by Raw Good with pegging to Finished Goods).
import { useEffect, useMemo, useState } from "react";
import { LoadError } from "../../components/ui";
import { CalendarRange, ChevronDown, ChevronRight, CircleCheck, Layers, Link2, PackageSearch, RefreshCw, Search, ShieldCheck } from "lucide-react";
import type { SalesRow } from "../../lib/sales";
import type { PartRow } from "../../lib/partMaster";
import { buildForecast } from "../../lib/forecastPlan";
import { buildDefinitions, fmtUsage, loadBomMeta, loadBomRows, loadSelections, materialDemand, type BomDef, type BomMeta, type BomSelection, type MaterialLine } from "../../lib/bom";
import { sum, type ForecastSettingsData } from "../../lib/supplyCommon";
import { isEn, loc, monShort } from "../../lib/i18n";

const nfs: Record<string, Intl.NumberFormat> = {};
const qty = (v: number) => (nfs["en-US"] ||= new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 5 })).format(v);

export default function Demand({ salesRows, parts, settings }: { salesRows: SalesRow[]; parts: PartRow[]; settings: ForecastSettingsData }) {
  const [defs, setDefs] = useState<BomDef[]>([]), [selections, setSelections] = useState<BomSelection[]>([]), [meta, setMeta] = useState<BomMeta | null>(null);
  const [loading, setLoading] = useState(true), [err, setErr] = useState("");
  const [year, setYear] = useState("2026"), [group, setGroup] = useState("all"), [q, setQ] = useState(""), [open, setOpen] = useState("");
  const [tryN, setTryN] = useState(0);
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true); setErr("");
      try {
        const m = await loadBomMeta();
        if (!alive) return;
        if (!m) { setMeta(null); setDefs([]); setSelections([]); return; }
        const [rows, sel] = await Promise.all([loadBomRows(m), loadSelections().catch(() => [])]);
        if (!alive) return;
        setDefs(buildDefinitions(rows).definitions); setSelections(sel); setMeta(m);
      } catch (e) { if (alive) setErr(e instanceof Error ? e.message : String(e)); } finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [tryN]);
  const plan = useMemo(() => buildForecast(salesRows, parts, settings), [salesRows, parts, settings]);
  const demand = useMemo(() => materialDemand(plan, defs, selections, parts), [plan, defs, selections, parts]);
  const months = useMemo(() => demand.targetMonths.filter((m) => m.startsWith(year)), [demand.targetMonths, year]);
  const groups = useMemo(() => [...new Set(demand.lines.map((l) => l.partGroup))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [demand.lines]);
  const Q = q.trim().toUpperCase();
  const lines = useMemo(() => demand.lines.filter((l) => (group !== "all" && l.partGroup !== group ? false : Q ? `${l.partGroup} ${l.partNumber} ${l.description}`.toUpperCase().includes(Q) : true)), [demand.lines, group, Q]);
  const grouped = useMemo(() => { const m = new Map<string, MaterialLine[]>(); lines.forEach((l) => m.set(l.partGroup, [...(m.get(l.partGroup) || []), l])); return [...m.entries()]; }, [lines]);
  const fcMonths = months.filter((m) => m > demand.cutoffMonth);
  const withDemand = lines.filter((l) => l.cells.some((c) => months.includes(c.month) && c.qty > 0)).length;
  return (
    <div className="demand-page">
      <section className="demand-hero">
        <div>
          <span>HOẠCH ĐỊNH NHU CẦU VẬT TƯ</span>
          <h2>Demand vật tư — BOM cấp 1</h2>
          <p>Liên kết Forecast thành phẩm với Finished Good theo Part Number và nhân trực tiếp với Raw Good trong BOM.</p>
        </div>
        <div className="demand-level-lock"><ShieldCheck /><div><small>QUY TẮC ĐÃ KHÓA</small><strong>Chỉ BOM cấp 1</strong><span>Không truy BOM của Raw Good</span></div></div>
      </section>
      <section className="demand-formula">
        <Link2 />
        <div><strong>Công thức duy nhất đang áp dụng</strong><span>Nhu cầu Raw Good = Số lượng Forecast/Actual của Finished Good × Định mức Raw Good trực tiếp ÷ Số lượng đầu ra BOM.</span></div>
        <em>KHÔNG NỔ BOM CON</em>
      </section>
      {err ? <LoadError what="Không tải được nhu cầu vật tư" error={err} onRetry={() => setTryN((n) => n + 1)} /> : null}
      <div className="demand-kpis">
        <article><Link2 /><div><span>THÀNH PHẨM ĐÃ NỐI BOM</span><strong>{demand.linkedFinishedGoods.toLocaleString("en-US")}</strong><small>Theo Part Number</small></div></article>
        <article><Layers /><div><span>RAW GOOD CẤP 1</span><strong>{withDemand.toLocaleString("en-US")}</strong><small>{`Có nhu cầu trong ${year}`}</small></div></article>
        <article className={demand.missingBomPartNumbers.length ? "warning" : "ready"}><PackageSearch /><div><span>FORECAST CHƯA CÓ BOM</span><strong>{demand.missingBomPartNumbers.length.toLocaleString("en-US")}</strong><small>Không tham gia Demand</small></div></article>
        <article className={demand.selectionRequiredPartNumbers.length ? "warning" : "ready"}><CircleCheck /><div><span>CẦN CHỌN BOM</span><strong>{demand.selectionRequiredPartNumbers.length.toLocaleString("en-US")}</strong><small>Thành phẩm có nhiều BOM</small></div></article>
      </div>
      <section className="demand-controls">
        <label><span>NĂM KẾ HOẠCH</span><div className="demand-year-buttons">{["2026", "2027"].map((y) => <button key={y} type="button" className={year === y ? "active" : ""} onClick={() => setYear(y)}>{y}</button>)}</div></label>
        <label><span>CF-PART GROUP</span><select value={group} onChange={(e) => setGroup(e.target.value)}><option value="all">Tất cả nhóm</option>{groups.map((g) => <option key={g} value={g}>{g}</option>)}</select></label>
        <label><span>TÌM VẬT TƯ</span><div className="demand-search"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Part Number hoặc mô tả..." /></div></label>
        <div className="demand-snapshot"><CalendarRange /><div><small>BOM SNAPSHOT</small><strong>{meta ? `R${meta.revision}` : "—"}</strong><span>{meta ? new Date(meta.updatedAt).toLocaleDateString(loc()) : "Chưa có dữ liệu"}</span></div></div>
      </section>
      <section className="demand-table-card">
        <header>
          <div><span>GROSS DEMAND THEO PART NUMBER</span><h3>Tháng nằm ngang · Raw Good cấp 1 nằm dọc</h3></div>
          <div className="demand-legend"><b className="actual" />Thực tế<b className="forecast" />Forecast <small>{fcMonths.length} tháng dự báo</small></div>
        </header>
        {loading ? <div className="demand-empty"><RefreshCw className="spin" /><strong>Đang tải BOM từ Supabase</strong></div> : null}
        {!loading && !defs.length ? <div className="demand-empty"><PackageSearch /><strong>Chưa có BOM để tính Demand</strong></div> : null}
        {!loading && defs.length && !lines.length ? <div className="demand-empty"><Search /><strong>Không có vật tư khớp bộ lọc</strong></div> : null}
        {!loading && lines.length ? (
          <div className="demand-table-scroll">
            <table>
              <thead>
                <tr>
                  <th>CF-PART GROUP</th><th>PART NUMBER</th><th>UOM</th>
                  {months.map((m) => <th key={m} className={m <= demand.cutoffMonth ? "actual" : "forecast"}>{isEn() ? monShort(Number(m.slice(5, 7))) : `T${Number(m.slice(5, 7))}`}<small>{m}</small></th>)} {/* U45: the running month is forecast now */}
                  <th>{`TỔNG ${year}`}</th>
                </tr>
              </thead>
              <tbody>
                {grouped.flatMap(([g, ls]) => {
                  const totals = months.map((m) => sum(ls.map((l) => l.cells.find((c) => c.month === m)?.qty || 0)));
                  return [
                    <tr key={`${g}-group`} className="demand-group-row">
                      <td colSpan={3}><strong>{g}</strong><small>{ls.length.toLocaleString("en-US")} {isEn() ? "Raw Goods" : "Raw Good"}</small></td>
                      {totals.map((t, i) => <td key={months[i]}>{t ? qty(t) : ""}</td>)}
                      <td>{qty(sum(totals))}</td>
                    </tr>,
                    ...ls.flatMap((l) => {
                      const isOpen = open === l.key, cells = months.map((m) => l.cells.find((c) => c.month === m)), tot = sum(cells.map((c) => c?.qty || 0));
                      return [
                        <tr key={l.key} className={isOpen ? "expanded" : ""}>
                          <td>{l.partGroup}</td>
                          <td><button type="button" className="demand-part-toggle" onClick={() => setOpen(isOpen ? "" : l.key)}>{isOpen ? <ChevronDown /> : <ChevronRight />}<span><strong>{l.partNumber}</strong><small>{l.description}</small></span></button></td>
                          <td>{l.uom}</td>
                          {cells.map((c, i) => <td key={months[i]} className={c?.kind || "actual"}>{c?.qty ? qty(c.qty) : ""}</td>)}
                          <td><strong>{tot ? qty(tot) : ""}</strong></td>
                        </tr>,
                        isOpen ? (
                          <tr key={`${l.key}-detail`} className="demand-detail-row">
                            <td colSpan={months.length + 4}>
                              <div className="demand-pegging">
                                <header><div><span>NGUỒN TẠO NHU CẦU</span><strong>Chỉ Finished Good sử dụng trực tiếp Raw Good này</strong></div><em>CẤP 1</em></header>
                                <div>
                                  <table>
                                    <thead><tr><th>Finished Good</th><th>BOM</th><th>Định mức/1 FG</th><th>{`SL FG ${year}`}</th><th>{`Nhu cầu NVL ${year}`}</th></tr></thead>
                                    <tbody>
                                      {l.sources.map((s) => (
                                        <tr key={`${s.finishedGoodPartNumber}-${s.bomNumber}-${s.revision}`}>
                                          <td><strong>{s.finishedGoodPartNumber}</strong><small>{s.finishedGoodDescription}</small></td>
                                          <td>{s.bomNumber}<small>Rev {s.revision}</small></td>
                                          <td>{fmtUsage(s.usagePerFinishedUnit)} {l.uom}</td>
                                          <td>{qty(sum(months.map((m) => s.finishedGoodQty[m] || 0)))}</td>
                                          <td><strong>{qty(sum(months.map((m) => s.materialQty[m] || 0)))} {l.uom}</strong></td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            </td>
                          </tr>
                        ) : null,
                      ];
                    }),
                  ];
                })}
              </tbody>
            </table>
          </div>
        ) : null}
        <footer><ShieldCheck /><span>Raw Good có BOM riêng vẫn dừng tại dòng này. Hệ thống không tự động nổ xuống cấp 2.</span></footer>
      </section>
    </div>
  );
}
