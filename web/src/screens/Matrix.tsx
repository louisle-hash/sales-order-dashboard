// Ma trận sản phẩm: ported from legacy abe / ibe.
import { useMemo, useState } from "react";
import { Download, LayoutGrid, Search } from "lucide-react";
import { Panel } from "../components/ui";
import { isEn, toEn } from "../lib/i18n";
import Drilldown, { type DrillSel } from "../components/Drilldown";
import { money, money2, num1 } from "../lib/format";
import { aspBands, familyOrder, LIFECYCLE_ORDER, LIFECYCLE_VI, matrixItems, productKey, type Classification, type Lifecycle, type SalesRow } from "../lib/sales";

const LABEL: Record<string, string> = { "(Chưa khai báo)": "(Chưa khai báo)", "(Chưa gán nhóm mẹ)": "(Chưa gán nhóm mẹ)", "(Missing)": "(Thiếu dữ liệu)", "(Missing SKU)": "(Thiếu SKU)", "(Unclassified product)": "(Sản phẩm chưa phân loại)" };
const lbl = (s: string) => LABEL[s] || s;

export default function Matrix({ rows, cls }: { rows: SalesRow[]; cls: Classification }) {
  const [sel, setSel] = useState<DrillSel | null>(null);
  const all = useMemo(() => matrixItems(rows, cls.mappings, cls.definitions), [rows, cls]);
  const [status, setStatus] = useState<"" | Lifecycle>("");
  const [q, setQ] = useState("");
  const uoms = [...new Set(all.map((i) => i.uom))];
  const uom = uoms.includes("ea") ? "ea" : uoms[0] || "";
  const items = all.filter((i) => (!uom || i.uom === uom) && (!status || i.lifecycleStatus === status) && (!q || `${i.product} ${i.family} ${i.parent}`.toLowerCase().includes(q.toLowerCase())));
  const parents = [...cls.parents, ...[...new Set(items.map((i) => i.parent))].filter((p) => !cls.parents.includes(p))];
  const undeclared = useMemo(() => [...new Set(rows.map((r) => productKey(r.product, r.description)))].filter((k) => k && k !== "(Unclassified product)" && !cls.mappings[k]).length, [rows, cls]);
  const exportCsv = () => {
    const csv = [["Danh mục sản phẩm", "SKU", "ĐVT", "ASP", "Doanh thu", "Đơn hàng", "Tồn đơn"], ...items.map((i) => [i.family, i.product, i.uom, i.asp, i.revenue, i.orders, i.backlog])]
      .map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `product-matrix-${status || "all-statuses"}.csv`;
    a.click();
  };
  return (
    <>
      <div className="matrix-hero">
        <div>
          <span>MA TRẬN SẢN PHẨM · VỊ TRÍ ASP THỰC TẾ</span>
          <h2>Ma trận sản phẩm</h2>
          <p>Sản phẩm được gom theo các kích thước Twin, Full, Queen và King. Các dòng danh mục lấy từ Master Data; ASP được tính lại từ doanh thu và số lượng đã giao sau khi gom.</p>
        </div>
        <div className="matrix-controls">
          <label>
            Trạng thái sản phẩm
            <select value={status} onChange={(e) => setStatus(e.target.value as Lifecycle | "")}>
              <option value="">Tất cả trạng thái</option>
              {LIFECYCLE_ORDER.map((s) => <option key={s} value={s}>{LIFECYCLE_VI[s]}</option>)}
            </select>
          </label>
          <label>
            Tìm sản phẩm
            <div className="search-box"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Sản phẩm hoặc danh mục" /></div>
          </label>
          <button className="secondary" onClick={exportCsv}><Download />Xuất CSV</button>
        </div>
      </div>
      <div className="matrix-legend">
        <span><i className="leader" />Dẫn đầu doanh thu</span>
        <span><i className="healthy" />Luồng ổn định</span>
        <span><i className="watch" />Cần theo dõi tồn đơn</span>
        <span><i className="inactive" />Chưa có số lượng giao</span>
        <span><i className="death" />{LIFECYCLE_VI.death}</span>
        <b>{`${num1.format(items.length)} sản phẩm · ${num1.format(parents.length)} nhóm mẹ · ${undeclared} chưa khai báo`}</b>
      </div>
      <div className="parent-matrices">
        {parents.map((parent) => {
          const its = items.filter((i) => i.parent === parent);
          if (!its.length)
            return (
              <Panel key={parent} title={lbl(parent)} sub="Chưa có sản phẩm đã gom nào được gán vào nhóm mẹ này.">
                <div className="matrix-empty"><LayoutGrid /><strong>Chưa có sản phẩm</strong><span>Hãy gán nhóm mẹ, danh mục chi tiết và sản phẩm trong Master Data.</span></div>
              </Panel>
            );
          const bands = aspBands(its);
          const fams = familyOrder(parent, [...new Set(its.map((i) => i.family))], its, cls.definitions);
          const max = Math.max(...its.map((i) => i.revenue), 1);
          return (
            <Panel key={parent} title={`${lbl(parent)}${status ? ` · ${LIFECYCLE_VI[status]}` : ""}`} sub={`${its.length} sản phẩm đã gom · Dải ASP được tính trong nhóm mẹ này.`}>
              <div className="matrix-scroll">
                <div className="matrix-table" style={{ gridTemplateColumns: `minmax(210px,1.35fr) repeat(${bands.length},minmax(170px,1fr))` }}>
                  <div className="matrix-th family-head">Danh mục đã khai báo</div>
                  {bands.map((b) => <div key={b.label} className="matrix-th">{b.label}</div>)}
                  {fams.map((fam) => {
                    const fi = its.filter((i) => i.family === fam);
                    return [
                      <div key={`${fam}-h`} className="matrix-family drillable-matrix-family" role="button" tabIndex={0} aria-label={`Mở phân tích nhóm: ${fam}`} onClick={() => setSel({ type: "category", name: fam })} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSel({ type: "category", name: fam }); } }}>
                        <strong>{lbl(fam)}</strong>
                        <span>{`${fi.length} sản phẩm · ${money.format(fi.reduce((a, i) => a + i.revenue, 0))}`}</span>
                      </div>,
                      ...bands.map((b) => (
                        <div key={`${fam}-${b.label}`} className="matrix-cell">
                          {fi.filter((d) => d.asp >= b.min && d.asp < b.max).map((d) => {
                            const bl = d.ordered ? d.backlog / d.ordered : 0;
                            const tone = d.lifecycleStatus === "death" ? "death" : d.qty <= 0 ? "inactive" : bl > 0.15 ? "watch" : d.revenue / max > 0.35 ? "leader" : "healthy";
                            return (
                              <article key={d.product} className={`matrix-product drillable-matrix-product ${tone}`} role="button" tabIndex={0} onClick={() => setSel({ type: "product", name: d.product })} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSel({ type: "product", name: d.product }); } }} aria-label={`${isEn() ? "Open product analysis" : "Mở phân tích sản phẩm"}: ${d.product}`} title={isEn() ? `${d.product}\nStatus: ${toEn(LIFECYCLE_VI[d.lifecycleStatus])}${d.lifecycleDeclared ? " (declared)" : " (automatic)"}\nASP ${money2.format(d.asp)}\nRevenue ${money2.format(d.revenue)}\nBacklog ${money2.format(d.backlog)}` : `${d.product}\nTrạng thái: ${LIFECYCLE_VI[d.lifecycleStatus]}${d.lifecycleDeclared ? " (đã khai báo)" : " (tự động)"}\nASP ${money2.format(d.asp)}\nDoanh thu ${money2.format(d.revenue)}\nTồn đơn ${money2.format(d.backlog)}`}>
                                <strong>{d.product}</strong>
                                <b className={`product-lifecycle ${d.lifecycleStatus}`}>{LIFECYCLE_VI[d.lifecycleStatus]}{!d.lifecycleDeclared && " · Tự động"}</b>
                                <span>{money2.format(d.asp)} · {num1.format(d.qty)} {d.uom}</span>
                                <small>{money.format(d.revenue)} · {d.orders} đơn hàng</small>
                              </article>
                            );
                          })}
                        </div>
                      )),
                    ];
                  })}
                </div>
              </div>
            </Panel>
          );
        })}
      </div>
      {sel && <Drilldown sel={sel} rows={rows} mappings={cls.mappings} definitions={cls.definitions} onClose={() => setSel(null)} />}
    </>
  );
}
