// Master Data (Part Master): 1:1 port of legacy obe (hero, Excel export, 13-column list, right-side edit drawer).
import { friendlyError } from "../components/ui";
import { useEffect, useMemo, useState } from "react";
import { Download, Pencil, Save, Search, X } from "lucide-react";
import writeXlsxFile from "write-excel-file/browser";
import { num1 } from "../lib/format";
import { LIFECYCLE_VI, PART_EXPORT_COLUMNS, loadPartMaster, savePart, type PartImport, type PartRow } from "../lib/partMaster";
import { loc } from "../lib/i18n";

const LIFECYCLE_ORDER = ["new", "growth", "decline", "stable", "death"];
const CLASS_COLS = ["CF-Part Group", "Ngành", "Collection", "Product Model", "Nhóm mẹ", "Danh mục đã khai báo"];
const uniq = (rows: PartRow[], k: keyof PartRow) => [...new Set(rows.map((r) => String(r[k] || "")).filter(Boolean))].sort();
const p = (r: PartRow, k: string) => String(r.payload[k] ?? "");

export default function MasterData({ canEdit, onChanged }: { canEdit: boolean; onChanged?: () => void }) {
  const [meta, setMeta] = useState<PartImport | null>(null);
  const [rows, setRows] = useState<PartRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState(""), [grp, setGrp] = useState(""), [ind, setInd] = useState("");
  const [edit, setEdit] = useState<PartRow | null>(null);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  useEffect(() => {
    loadPartMaster()
      .then((r) => { setMeta(r.meta); setRows(r.rows); })
      .catch((e) => setMsg(friendlyError(e)))
      .finally(() => setLoading(false));
  }, []);
  const groups = useMemo(() => uniq(rows, "partGroup"), [rows]);
  const collections = useMemo(() => uniq(rows, "consolidatedProductName"), [rows]);
  const models = useMemo(() => uniq(rows, "productModelName"), [rows]);
  const parents = useMemo(() => uniq(rows, "parentGroup"), [rows]);
  const categories = useMemo(() => uniq(rows, "declaredCategory"), [rows]);
  const list = useMemo(() => rows.filter((r) => (grp && r.partGroup !== grp) || (ind && r.industry !== ind) ? false
    : q ? `${r.partNumber} ${r.description} ${r.partGroup} ${r.consolidatedProductName} ${r.productModelName} ${r.parentGroup} ${r.declaredCategory}`.toLowerCase().includes(q.toLowerCase()) : true), [rows, q, grp, ind]);
  const classified = useMemo(() => rows.filter((r) => r.industry && r.consolidatedProductName && r.productModelName && r.parentGroup && r.declaredCategory).length, [rows]);
  const withLt = useMemo(() => rows.filter((r) => r.leadTimeDays != null).length, [rows]);
  const forecast = useMemo(() => rows.filter((r) => r.forecastEnabled).length, [rows]);

  const save = async () => {
    if (!edit || !meta) return;
    setBusy(true); setMsg("");
    try {
      const n = await savePart(meta.id, edit);
      setRows(rows.map((r) => (r.sourceRow === n.sourceRow ? n : r)));
      setEdit(null);
      setMsg(`Đã lưu ${n.partNumber} lên Supabase.`);
      onChanged?.();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Không thể lưu thay đổi Master Data.");
    } finally { setBusy(false); }
  };

  const exportExcel = async () => {
    const head = PART_EXPORT_COLUMNS.map((c) => ({ value: c, fontWeight: "bold" as const, color: "#FFFFFF", backgroundColor: "#102F4A" }));
    const body = rows.map((r) => {
      const known: Record<string, string | number> = {
        PartNumber: r.partNumber, PartDescription: p(r, "PartDescription"), PartDetails: p(r, "PartDetails"), UOM: r.uom, UPC: p(r, "UPC"), PartType: r.partType,
        Active: r.isActive ? "TRUE" : "FALSE", ABCCode: p(r, "ABCCode"), Weight: p(r, "Weight"), WeightUOM: p(r, "WeightUOM"), Width: p(r, "Width"),
        Height: p(r, "Height"), Length: p(r, "Length"), SizeUOM: p(r, "SizeUOM"), ConsumptionRate: p(r, "ConsumptionRate"), "CF-Part Group": r.partGroup,
        Leadtime: r.leadTimeDays ?? "", Ngành: r.industry, Collection: r.consolidatedProductName, "Product Model": r.productModelName, "Nhóm mẹ": r.parentGroup,
        "Danh mục đã khai báo": r.declaredCategory, "Trạng thái sản phẩm": r.lifecycleStatus ? LIFECYCLE_VI[r.lifecycleStatus] || "" : "", Forecast: r.forecastEnabled ? "Yes" : "",
      };
      return PART_EXPORT_COLUMNS.map((c) => {
        const v = c in known ? known[c] : p(r, c);
        const missing = CLASS_COLS.includes(c) && !String(v).trim();
        return typeof v === "number"
          ? { value: v, type: Number, format: "#,##0" }
          : { value: v, ...(missing ? { backgroundColor: "#FFF1CC", color: "#9A5B00" } : {}) };
      });
    });
    await writeXlsxFile([head, ...body] as any, {
      sheet: "Part Master",
      columns: PART_EXPORT_COLUMNS.map((c) => ({ width: c === "PartDescription" || c === "PartDetails" ? 42 : ["Collection", "Product Model", "Nhóm mẹ", "Danh mục đã khai báo"].includes(c) ? 28 : c === "PartNumber" || c === "CF-Part Group" ? 24 : 15 })),
    } as any, { fontFamily: "Segoe UI", fontSize: 12 }).toFile(`American-Star-Part-Master${meta ? `-R${meta.revision}` : ""}.xlsx`);
    setMsg(`Đã xuất ${num1.format(rows.length)} Part ra Excel. Các ô phân loại còn thiếu được tô vàng.`);
  };

  const set = (patch: Partial<PartRow>) => setEdit((d) => d && { ...d, ...patch });
  return (
    <>
      <section className="master-data-hero">
        <div>
          <span>QUẢN TRỊ HỆ THỐNG · NGUỒN DỮ LIỆU CHUẨN</span>
          <h2>Master Data</h2>
          <p>Nguồn chuẩn từ Fishbowl Part. PartNumber là khóa nối xuyên suốt hệ thống; Collection dùng để gom nhóm, còn Product Model là cấp sản phẩm dùng cho Forecast và liên kết lịch sử sản phẩm thay thế. Chỉ Active = TRUE được sử dụng và chỉ Forecast = Yes mới được dự báo.</p>
        </div>
        <div className="master-data-summary">
          <div><small>Part đang hoạt động</small><strong>{num1.format(rows.length)}</strong></div>
          <div><small>Đã phân loại</small><strong>{num1.format(classified)}</strong></div>
          <div className="pending"><small>Có Lead time</small><strong>{num1.format(withLt)}</strong></div>
          <div><small>Được Forecast</small><strong>{num1.format(forecast)}</strong></div>
        </div>
      </section>
      <section className="panel part-master-panel">
        <div className="part-master-toolbar">
          <div>
            <strong>Danh sách Part Master</strong>
            <span>{loading ? "Đang tải từ Supabase…" : meta ? `${meta.file_name} · R${meta.revision} · ${new Date(meta.imported_at).toLocaleString(loc())}` : "Chưa có phiên Master Data trên Supabase"}</span>
          </div>
          <div className="part-master-actions">
            <button className="secondary" disabled={!rows.length} onClick={() => void exportExcel()}><Download />Xuất Excel</button>
          </div>
        </div>
        {msg && <div className="part-master-message">{msg}</div>}
        <div className="part-master-filters">
          <label className="search-box"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm Part Number, Product Model, mô tả, nhóm…" /></label>
          <select value={grp} onChange={(e) => setGrp(e.target.value)}><option value="">Tất cả CF Part Group</option>{groups.map((g) => <option key={g}>{g}</option>)}</select>
          <select value={ind} onChange={(e) => setInd(e.target.value)}><option value="">Tất cả ngành</option><option value="Foam">Foam</option><option value="Mattress">Mattress</option></select>
          <b>{num1.format(list.length)} dòng</b>
        </div>
        <div className="table-wrap part-master-table">
          <table>
            <thead>
              <tr>
                <th>Part Number</th><th>Mô tả</th><th>UOM</th><th>Loại Part</th><th>CF-Part Group</th><th>Lead time</th><th>Ngành</th><th>Collection</th>
                <th>Product Model</th><th>Nhóm mẹ</th><th>Danh mục khai báo</th><th>Trạng thái sản phẩm</th><th>Forecast</th>
              </tr>
            </thead>
            <tbody>
              {list.slice(0, 1000).map((r) => (
                <tr key={r.partNumber + r.sourceRow}>
                  <td>
                    <div className="part-master-key">
                      <strong>{r.partNumber}</strong>
                      {canEdit && (
                        <button type="button" className="part-master-edit-button" disabled={!meta || busy} onClick={() => { setEdit({ ...r, payload: { ...r.payload } }); setMsg(""); }} title={meta ? "Chỉnh sửa Part" : "Cần có Master Data trên Supabase"}>
                          <Pencil />
                        </button>
                      )}
                    </div>
                  </td>
                  <td>{r.description || "—"}</td><td>{r.uom || "—"}</td><td>{r.partType || "—"}</td><td>{r.partGroup || "—"}</td>
                  <td className="number">{r.leadTimeDays == null ? "—" : `${r.leadTimeDays} ngày`}</td>
                  <td>{r.industry || "—"}</td><td>{r.consolidatedProductName || "—"}</td><td>{r.productModelName || "—"}</td><td>{r.parentGroup || "—"}</td>
                  <td>{r.declaredCategory || "—"}</td><td>{r.lifecycleStatus ? LIFECYCLE_VI[r.lifecycleStatus] : "—"}</td>
                  <td><b className={`master-forecast-flag ${r.forecastEnabled ? "yes" : "no"}`}>{r.forecastEnabled ? "Yes" : "—"}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {list.length > 1000 && <p className="part-master-limit">Đang hiển thị 1.000/{num1.format(list.length)} dòng. Dùng bộ lọc để thu hẹp danh sách.</p>}
      </section>
      {edit && (
        <div className="master-edit-shell">{/* U74: hide the Hỏi AI launcher while the drawer is open (it covered Save) */}<style>{".ai-launcher{display:none!important}"}</style>
          <aside className="master-edit-drawer" aria-label="Chỉnh sửa Part Master">
            <header>
              <div>
                <span>CHỈNH SỬA MASTER DATA</span>
                <h3>{edit.partNumber}</h3>
                <p>Part Number là khóa liên kết nên không thể thay đổi.</p>
              </div>
              <button type="button" disabled={busy} onClick={() => setEdit(null)} aria-label="Đóng"><X /></button>
            </header>
            <div className="master-edit-form">
              <label className="wide"><span>Mô tả</span><textarea rows={3} value={edit.description} onChange={(e) => set({ description: e.target.value })} /></label>
              <label><span>UOM</span><input value={edit.uom} onChange={(e) => set({ uom: e.target.value })} /></label>
              <label><span>Loại Part</span><input value={edit.partType} onChange={(e) => set({ partType: e.target.value })} /></label>
              <label><span>CF-Part Group</span><input list="master-edit-part-groups" value={edit.partGroup} onChange={(e) => set({ partGroup: e.target.value })} /></label>
              <label><span>Lead time (ngày)</span><input type="number" min={0} step={1} value={edit.leadTimeDays ?? ""} onChange={(e) => set({ leadTimeDays: e.target.value === "" ? null : Number(e.target.value) })} /></label>
              <label><span>Ngành</span><select value={edit.industry} onChange={(e) => set({ industry: e.target.value })}><option value="">Chưa khai báo</option><option value="Mattress">Mattress</option><option value="Foam">Foam</option></select></label>
              <label className="wide"><span>Collection</span><input list="master-edit-collections" value={edit.consolidatedProductName} onChange={(e) => set({ consolidatedProductName: e.target.value })} /></label>
              <label className="wide"><span>Product Model</span><input list="master-edit-product-models" value={edit.productModelName} onChange={(e) => set({ productModelName: e.target.value })} /><small>Cấp sản phẩm dùng để tính forecast và liên kết sản phẩm thay thế.</small></label>
              <label className="wide"><span>Nhóm mẹ</span><input list="master-edit-parents" value={edit.parentGroup} onChange={(e) => set({ parentGroup: e.target.value })} /></label>
              <label className="wide"><span>Danh mục khai báo</span><input list="master-edit-categories" value={edit.declaredCategory} onChange={(e) => set({ declaredCategory: e.target.value })} /></label>
              <label><span>Trạng thái sản phẩm</span><select value={edit.lifecycleStatus} onChange={(e) => set(e.target.value === "death" ? { lifecycleStatus: "death", forecastEnabled: false } : { lifecycleStatus: e.target.value })}><option value="">Chưa khai báo</option>{LIFECYCLE_ORDER.map((k) => <option key={k} value={k}>{LIFECYCLE_VI[k]}</option>)}</select></label>
              <label className="master-edit-forecast"><input type="checkbox" checked={edit.forecastEnabled} onChange={(e) => { if (e.target.checked && edit.lifecycleStatus === "death") { if (window.confirm("Mã này đang Khai tử. Bật Forecast sẽ bỏ trạng thái Khai tử (về Chưa khai báo). Tiếp tục?")) set({ forecastEnabled: true, lifecycleStatus: "" }); return; } set({ forecastEnabled: e.target.checked }); }} /><span><b>Forecast = Yes</b><small>Cho phép mã này tham gia tính forecast</small></span></label>
              <datalist id="master-edit-part-groups">{groups.map((v) => <option key={v} value={v} />)}</datalist>
              <datalist id="master-edit-collections">{collections.map((v) => <option key={v} value={v} />)}</datalist>
              <datalist id="master-edit-product-models">{models.map((v) => <option key={v} value={v} />)}</datalist>
              <datalist id="master-edit-parents">{parents.map((v) => <option key={v} value={v} />)}</datalist>
              <datalist id="master-edit-categories">{categories.map((v) => <option key={v} value={v} />)}</datalist>
            </div>
            <footer>
              <button type="button" className="secondary" disabled={busy} onClick={() => setEdit(null)}>Hủy</button>
              <button type="button" className="primary" disabled={busy} onClick={() => void save()}><Save />{busy ? "Đang lưu…" : "Lưu lên Supabase"}</button>
            </footer>
          </aside>
        </div>
      )}
    </>
  );
}
