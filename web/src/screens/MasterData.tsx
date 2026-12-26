// Master Data (Part Master): ported from legacy obe.
import { useEffect, useMemo, useState } from "react";
import { Pencil, Search } from "lucide-react";
import { Panel } from "../components/ui";
import { dmy, num1 } from "../lib/format";
import { LIFECYCLE_VI, loadPartMaster, savePart, type PartImport, type PartRow } from "../lib/partMaster";

export default function MasterData({ canEdit }: { canEdit: boolean; onChanged?: () => void }) {
  const [meta, setMeta] = useState<PartImport | null>(null);
  const [rows, setRows] = useState<PartRow[] | null>(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState(""), [grp, setGrp] = useState(""), [ind, setInd] = useState("");
  const [edit, setEdit] = useState<PartRow | null>(null);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  useEffect(() => { loadPartMaster().then((r) => { setMeta(r.meta); setRows(r.rows); }).catch((e) => setErr(e instanceof Error ? e.message : String(e))); }, []);
  const all = rows || [];
  const groups = useMemo(() => [...new Set(all.map((r) => r.partGroup).filter(Boolean))].sort(), [all]);
  const opts = (k: keyof PartRow) => [...new Set(all.map((r) => String(r[k] || "")).filter(Boolean))].sort();
  const list = useMemo(() => all.filter((r) => (!grp || r.partGroup === grp) && (!ind || r.industry === ind) && (!q || `${r.partNumber} ${r.description} ${r.partGroup} ${r.consolidatedProductName} ${r.productModelName} ${r.parentGroup} ${r.declaredCategory}`.toLowerCase().includes(q.toLowerCase()))), [all, q, grp, ind]);
  const classified = all.filter((r) => r.industry && r.consolidatedProductName && r.productModelName && r.parentGroup && r.declaredCategory).length;
  const save = async () => {
    if (!edit || !meta) return;
    setBusy(true); setMsg("");
    try {
      const n = await savePart(meta.id, edit);
      setRows(all.map((r) => (r.sourceRow === n.sourceRow ? n : r)));
      setEdit(null); setMsg(`Đã lưu ${n.partNumber} lên Supabase.`);
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  if (err) return <div className="inline-error">Không tải được Part Master: {err}</div>;
  if (!rows) return <section className="panel"><h2>Đang tải Part Master từ Supabase…</h2></section>;
  if (!meta) return <section className="panel"><h2>Chưa có Part Master</h2><p>Nhập file Part ở màn Quản trị dữ liệu.</p></section>;
  const f = (k: keyof PartRow, label: string, list?: string[]) => (
    <label>{label}
      <input list={list ? `dl-${k}` : undefined} value={String(edit?.[k] ?? "")} onChange={(e) => edit && setEdit({ ...edit, [k]: e.target.value })} />
      {list && <datalist id={`dl-${k}`}>{list.map((v) => <option key={v} value={v} />)}</datalist>}
    </label>
  );
  return (
    <>
      <div className="section-lead">
        <div>
          <span>MASTER DATA · PART MASTER</span>
          <h2>Danh mục Part và phân loại sản phẩm</h2>
          <p>File {meta.file_name} · nhập ngày {dmy(meta.imported_at)}. Sửa phân loại, lead time và cờ Forecast cho từng Part; thay đổi lưu thẳng lên Supabase.</p>
        </div>
        <div className="lead-stat"><span>Part</span><strong>{num1.format(all.length)}</strong></div>
      </div>
      <div className="kpi-grid">
        <article className="kpi blue"><span>Part đang hoạt động</span><strong>{num1.format(all.filter((r) => r.isActive).length)}</strong><small>Trên {num1.format(all.length)} dòng</small></article>
        <article className="kpi"><span>Đã phân loại</span><strong>{num1.format(classified)}</strong><small>Đủ ngành, collection, model, nhóm mẹ, danh mục</small></article>
        <article className="kpi"><span>Có Lead time</span><strong>{num1.format(all.filter((r) => r.leadTimeDays != null).length)}</strong><small>Ngày</small></article>
        <article className="kpi amber"><span>Được Forecast</span><strong>{num1.format(all.filter((r) => r.forecastEnabled).length)}</strong><small>Cờ Forecast = Yes</small></article>
      </div>
      {msg && <div className="inline-error" style={{ background: "#eef6f1", borderColor: "#c1dfca", color: "#1f5a35" }}>{msg}</div>}
      {edit && (
        <Panel title={`Sửa Part: ${edit.partNumber}`} sub="Nhóm mẹ và danh mục được chuẩn hoá giống app cũ khi lưu">
          <div className="filter-grid">
            {f("description", "Mô tả")}{f("partType", "Loại Part")}{f("partGroup", "CF Part Group", groups)}
            <label>Ngành<select value={edit.industry} onChange={(e) => setEdit({ ...edit, industry: e.target.value })}><option value="">Chưa khai báo</option><option value="Foam">Foam</option><option value="Mattress">Nệm</option></select></label>
            {f("consolidatedProductName", "Collection", opts("consolidatedProductName"))}{f("productModelName", "Product Model", opts("productModelName"))}
            {f("parentGroup", "Nhóm mẹ", opts("parentGroup"))}{f("declaredCategory", "Danh mục khai báo", opts("declaredCategory"))}
            <label>Trạng thái sản phẩm<select value={edit.lifecycleStatus} onChange={(e) => setEdit({ ...edit, lifecycleStatus: e.target.value })}><option value="">Chưa khai báo</option>{Object.entries(LIFECYCLE_VI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Lead time (ngày)<input type="number" min={0} value={edit.leadTimeDays ?? ""} onChange={(e) => setEdit({ ...edit, leadTimeDays: e.target.value === "" ? null : Math.round(Number(e.target.value)) })} /></label>
            <label className="check"><input type="checkbox" checked={edit.forecastEnabled} onChange={(e) => setEdit({ ...edit, forecastEnabled: e.target.checked })} /><span>Được Forecast</span></label>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button className="primary" disabled={busy} onClick={() => void save()}>{busy ? "Đang lưu…" : "Lưu"}</button>
            <button className="secondary" onClick={() => setEdit(null)}>Hủy</button>
          </div>
        </Panel>
      )}
      <Panel title="Danh sách Part Master" sub={`${num1.format(list.length)} / ${num1.format(all.length)} dòng`}>
        <div className="filter-grid" style={{ marginBottom: 10 }}>
          <label className="search-label">Tìm kiếm<div className="search-box"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Part, mô tả, nhóm…" /></div></label>
          <label>CF Part Group<select value={grp} onChange={(e) => setGrp(e.target.value)}><option value="">Tất cả CF Part Group</option>{groups.map((g) => <option key={g} value={g}>{g}</option>)}</select></label>
          <label>Ngành<select value={ind} onChange={(e) => setInd(e.target.value)}><option value="">Tất cả ngành</option><option value="Foam">Foam</option><option value="Mattress">Nệm</option></select></label>
        </div>
        <div className="table-wrap" style={{ maxHeight: 620 }}>
          <table>
            <thead><tr><th>Part</th><th>Mô tả</th><th>Loại Part</th><th>CF Part Group</th><th>Ngành</th><th>Collection</th><th>Model</th><th>Nhóm mẹ</th><th>Danh mục khai báo</th><th>Trạng thái</th><th className="num">LT</th><th>Forecast</th>{canEdit && <th />}</tr></thead>
            <tbody>
              {list.slice(0, 500).map((r) => (
                <tr key={r.sourceRow}>
                  <td><strong>{r.partNumber}</strong>{!r.isActive && <small className="muted"> (ngừng)</small>}</td><td>{r.description}</td><td>{r.partType}</td><td>{r.partGroup}</td>
                  <td>{r.industry === "Mattress" ? "Nệm" : r.industry || "—"}</td><td>{r.consolidatedProductName}</td><td>{r.productModelName}</td><td>{r.parentGroup}</td><td>{r.declaredCategory}</td>
                  <td>{LIFECYCLE_VI[r.lifecycleStatus] || "—"}</td><td className="num">{r.leadTimeDays ?? "—"}</td><td>{r.forecastEnabled ? "Có" : ""}</td>
                  {canEdit && <td><button className="secondary" onClick={() => { setEdit({ ...r }); setMsg(""); scrollTo({ top: 0, behavior: "smooth" }); }}><Pencil size={14} />Sửa</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {list.length > 500 && <p className="note">Hiện 500 dòng đầu. Dùng ô tìm kiếm để lọc.</p>}
      </Panel>
    </>
  );
}
