// Quản trị dữ liệu: status of every input source + sales file import (legacy U2e / Zpe, sales part).
import { useEffect, useRef, useState } from "react";
import { Boxes, CircleCheck, CloudUpload, Database, FileSpreadsheet, PackageSearch, RefreshCw, ShoppingCart, Upload } from "lucide-react";
import type { SalesRow } from "../lib/sales";
import { DATA_TABS, DictionaryTab, GuideTab, QualityTab, SyncTab } from "./DataTabs";
import { api, rest, restAll } from "../lib/supabase";
import { parseSalesFile, uploadSales } from "../lib/salesImport";
import { inventoryGone, normPart, parseBomFile, parseInventoryFile, parsePartFile, parsePurchasingFile, syncPlanningMaster, uploadBom, uploadInventory, uploadPart, uploadPurchasing } from "../lib/sourceImports";
import { isEn, loc } from "../lib/i18n";

type Kind = "part" | "inventory" | "purchasing" | "sales" | "bom";
type Status = Record<string, any> & { revision: number };
// Same order, names, icons and texts as legacy Qpe.
const SOURCES: { id: Kind; icon: typeof Boxes; name: string; desc: string; accept: string; sample: string; q: string }[] = [
  { id: "part", icon: PackageSearch, name: "Part Master", desc: "Nguồn chuẩn Part, UOM, CF-Part Group, ngành, Collection và Lead time.", accept: ".csv,.xlsx,.xls", sample: "Part.csv / American-Star-Part-Master.xlsx", q: "part_master_imports?select=id,file_name,row_count,active_row_count,imported_at" },
  { id: "inventory", icon: Boxes, name: "Tồn kho", desc: "Tự chọn kỳ mới nhất; giữ mọi location trong file, MRP chỉ cộng các kho được duyệt (WC-Stock, WC-Receiving, WC-Material, MNX-Stock).", accept: ".csv,.xlsx,.xls", sample: "Inventory.csv / Inventory.xlsx", q: "inventory_imports?select=id,file_name,snapshot_year,snapshot_month,snapshot_date,included_row_count,item_count,imported_at" },
  { id: "purchasing", icon: ShoppingCart, name: "Mua hàng", desc: "PO Fishbowl dùng cho Ongoing, giá NCC, NCC ưu tiên và hàng đang về.", accept: ".csv,.xlsx,.xls", sample: "PurchaseOrder.csv", q: "purchase_order_imports?select=id,file_name,row_count,po_count,imported_at" },
  { id: "sales", icon: FileSpreadsheet, name: "Bán hàng", desc: "Nguồn Sales Order cho toàn bộ phân tích bán hàng, Forecast và Demand.", accept: ".csv,.xlsx,.xls", sample: "Sales Order Summary.csv", q: "dashboard_imports?select=id,file_name,row_count,imported_at" },
  { id: "bom", icon: Database, name: "Cấu trúc BOM", desc: "Chỉ lưu BOM Active, giữ đủ dòng vật tư lặp để tính Demand và MRP cấp 1.", accept: ".csv,.xlsx,.xls", sample: "BillOfMaterialsDetails.csv", q: "bom_imports?select=id,file_name,stored_row_count,bom_count,output_count,imported_at" },
];
const n0 = (v: unknown) => (Number(v) || 0).toLocaleString("en-US");
/** Legacy Xpe: the scope line of a source card. */
function scope(id: Kind, s: Status | null) {
  if (!s) return "Chưa có snapshot trên Supabase";
  if (id === "inventory") return `${s.snapshot_date ? `Tồn kho ngày ${String(s.snapshot_date).slice(0, 10).split("-").reverse().join("/")}` : `${String(s.snapshot_month).padStart(2, "0")}/${s.snapshot_year}`} · ${n0(s.included_row_count)} ${isEn() ? "rows counted" : "dòng được tính"}`;
  if (id === "purchasing") return `${n0(s.po_count)} PO · ${n0(s.row_count)} ${isEn() ? "item lines" : "dòng vật tư"}`;
  if (id === "part") return `${n0(s.active_row_count ?? s.row_count)} Part Active`;
  if (id === "bom") return `${n0(s.bom_count)} BOM · ${n0(s.output_count)} thành phẩm`;
  return `${n0(s.row_count ?? s.stored_row_count)} dòng dữ liệu`;
}

function Sources({ canImport, onSalesImported, onPartsChanged }: { canImport: boolean; onSalesImported: () => void; onPartsChanged: () => void }) {
  const [status, setStatus] = useState<Record<string, Status | null>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<Kind | "">(""), [progress, setProgress] = useState(""), [msg, setMsg] = useState(""), [isErr, setIsErr] = useState(false);
  const [syncErr, setSyncErr] = useState("");
  const retrySync = async () => {
    setBusy("part"); setMsg("Đang đồng bộ dữ liệu hoạch định…"); setIsErr(false);
    try { await syncPlanningMaster(); setSyncErr(""); window.dispatchEvent(new Event("planning-data-changed")); setMsg("Đã đồng bộ dữ liệu hoạch định. Lần chạy MRP tới sẽ dùng dữ liệu mới."); }
    catch (e) { setSyncErr(e instanceof Error ? e.message : String(e)); setMsg(""); }
    finally { setBusy(""); }
  };
  const files = useRef<Record<string, HTMLInputElement | null>>({});
  /* stock file without Month/Year: wait for the planner to pick the stock date */
  const [invPending, setInvPending] = useState<{ file: File; inv: Awaited<ReturnType<typeof parseInventoryFile>>; date: string; gone: { partNumber: string; uom: string; quantity: number }[] | null; prevName: string } | null>(null);
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const load = async () => {
    setLoading(true);
    const out: Record<string, Status | null> = {};
    await Promise.all(SOURCES.map(async (s) => {
      try {
        const r = await api<any[]>(`/rest/v1/${s.q}&import_status=eq.complete&order=${s.id === "inventory" ? "snapshot_date.desc.nullslast," : ""}imported_at.desc&limit=1`, { headers: { Prefer: "count=exact" } });
        const rev = Math.max(1, Number((r.headers.get("content-range") || "").split("/").pop()) || 0);
        out[s.id] = r.data?.[0] ? { ...r.data[0], revision: rev } : null;
      } catch { out[s.id] = null; }
    }));
    setStatus(out); setLoading(false);
  };
  useEffect(() => { void load(); }, []);
  const run = async (kind: Kind, f: File) => {
    let warn: string[] = [];
    setBusy(kind); setIsErr(false); setProgress(""); setMsg(`Đang kiểm tra ${f.name}…`);
    const prog = (d: number, t: number) => setProgress(`${d.toLocaleString("en-US")} / ${t.toLocaleString("en-US")}`);
    try {
      if (kind === "sales") {
        const rows = await parseSalesFile(f);
        if (!rows.length) throw new Error("File dữ liệu không có dòng dữ liệu nào.");
        await uploadSales(f.name, rows, prog);
      } else if (kind === "part") {
        await uploadPart(f.name, await parsePartFile(f), prog);
      } else if (kind === "inventory") {
        setInvPending(null); /* U108: a new file always replaces the pending one */
        const inv = await parseInventoryFile(f);
        /* U267: every stock file is previewed before saving: unreadable rows, cost fallbacks and parts that had stock before but are gone */
        const chk = await inventoryGone(inv).catch(() => null);
        const date = inv.needsDate ? (inv.dateHint && inv.dateHint <= today() ? inv.dateHint : today()) : inv.snapshotDate;
        setInvPending({ file: f, inv, date, gone: chk?.gone ?? null, prevName: chk?.prev ? `${chk.prev.file_name}${chk.prev.snapshot_date ? ` (${chk.prev.snapshot_date.split("-").reverse().join("/")})` : ""}` : "" });
        setIsErr(false);
        setMsg(isEn() ? `${f.name}: ${inv.countedItems.toLocaleString("en-US")} parts, ${inv.includedRowCount.toLocaleString("en-US")} rows in the 4 counted locations. Check the list below${inv.needsDate ? " and pick the stock date" : ""}, then press Save stock.` : `${f.name}: ${inv.countedItems.toLocaleString("en-US")} mã, ${inv.includedRowCount.toLocaleString("en-US")} dòng ở 4 kho được tính. Kiểm tra danh sách bên dưới${inv.needsDate ? ", chọn ngày tồn kho" : ""} rồi bấm Ghi tồn kho.`);
        return;
      } else if (kind === "purchasing") {
        const pp = await parsePurchasingFile(f);
        warn = pp.warnings || [];
        await uploadPurchasing(f.name, pp, prog);
      } else {
        const meta = (await rest<{ id: string; row_count: number }[]>("part_master_imports?select=id,row_count&import_status=eq.complete&order=imported_at.desc&limit=1"))[0];
        const parts = meta ? (await restAll<{ part_number: string; forecast_enabled: boolean }>(`part_master_rows?select=part_number,forecast_enabled&import_id=eq.${meta.id}&order=source_row.asc`, meta.row_count)).filter((p) => p.forecast_enabled) : [];
        const b = await parseBomFile(f, new Set(parts.map((p) => normPart(p.part_number))));
        if (!b.definitions.length) throw new Error("Không có BOM Active nào khớp thành phẩm được bật Forecast trong Part Master.");
        await uploadBom(f.name, b, prog);
      }
      // Keeps the supply-planning master tables (items, BOM, suppliers, open POs) in step with the new file.
      // U287: a failed sync leaves MRP on the old master / POs, so say so and offer a retry
      let syncFailed = "";
      if (kind === "part" || kind === "purchasing" || kind === "bom") await syncPlanningMaster().catch((e) => { syncFailed = e instanceof Error ? e.message : String(e); });
      setSyncErr(syncFailed);
      window.dispatchEvent(new Event("planning-data-changed")); // plan screens read fresh data next time
      await load();
      setMsg(`Đã cập nhật ${f.name} lên Supabase thành công.`);
      if (warn.length) { /* U111: parser warnings (unknown PO status drops the PO from supply) */
        const bad = warn.some((w) => /trạng thái lạ|không có PO cha/.test(w));
        setIsErr(bad);
        setMsg(`${isEn() ? `Saved ${f.name}, with ${warn.length} warning(s)` : `Đã cập nhật ${f.name}, có ${warn.length} cảnh báo`}${bad ? (isEn() ? " (some lines are NOT counted as supply)" : " (có dòng KHÔNG được tính vào nguồn cung)") : ""}:\n• ${warn.slice(0, 20).join("\n• ")}${warn.length > 20 ? `\n… +${warn.length - 20}` : ""}`);
      }
      if (kind === "sales") onSalesImported();
      if (kind === "part") onPartsChanged();
    } catch (e) {
      setIsErr(true); setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(""); setProgress("");
      const el = files.current[kind]; if (el) el.value = "";
    }
  };
  const saveInv = async () => {
    if (!invPending) return;
    const { file, inv, date } = invPending;
    setBusy("inventory"); setIsErr(false); setProgress(""); setMsg(`Đang ghi tồn kho ngày ${date.split("-").reverse().join("/")}…`);
    try {
      await uploadInventory(file.name, { ...inv, snapshotDate: date }, (d, t) => setProgress(`${d.toLocaleString("en-US")} / ${t.toLocaleString("en-US")}`));
      setInvPending(null);
      window.dispatchEvent(new Event("planning-data-changed"));
      await load();
      setMsg(`Đã cập nhật ${file.name} (tồn kho ngày ${date.split("-").reverse().join("/")}) lên Supabase thành công.`);
    } catch (e) { setIsErr(true); setMsg(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); setProgress(""); }
  };
  return (
    <section className="data-source-admin">
      <div className="data-source-toolbar">
        <div>
          <span>KHO DỮ LIỆU ĐẦU VÀO</span>
          <h3>Nguồn dữ liệu dùng chung</h3>
          <p>Mọi file vận hành được nhập tại đây, kiểm tra xong mới kích hoạt thành phiên mới trên Supabase.</p>
        </div>
        <button type="button" className="secondary" onClick={() => void load()} disabled={loading || !!busy}><RefreshCw />Làm mới trạng thái</button>
      </div>
      {syncErr ? <div className="data-source-message error" role="alert"><Database /><span>{`File đã lưu, nhưng chưa đồng bộ được sang dữ liệu hoạch định (${syncErr}). MRP vẫn đang dùng dữ liệu cũ cho tới khi đồng bộ xong.`}</span><button type="button" className="primary" disabled={!!busy} onClick={() => void retrySync()}>Thử đồng bộ lại</button></div> : null}
      {msg ? <div className={`data-source-message ${isErr ? "error" : "success"}`}>{isErr ? <Database /> : <CircleCheck />}<span style={{ whiteSpace: "pre-line" }}>{msg}</span></div> : null}
      <div className="data-source-grid">
        {SOURCES.map((s) => {
          const st = status[s.id] || null, active = busy === s.id, Icon = s.icon;
          return (
            <article className="data-source-card" key={s.id}>
              <header>
                <div className="data-source-icon"><Icon /></div>
                <div><strong>{s.name}</strong><span>{s.sample}</span></div>
                <b className={st ? "ready" : "missing"}>{st ? `R${st.revision}` : "CHƯA CÓ"}</b>
              </header>
              <p>{s.desc}</p>
              <dl>
                <div><dt>FILE HIỆN TẠI</dt><dd>{st?.file_name || "—"}</dd></div>
                <div><dt>CẬP NHẬT LÚC</dt><dd>{st ? new Date(st.imported_at).toLocaleString(loc()) : "—"}</dd></div>
                <div><dt>PHẠM VI</dt><dd>{loading ? "Đang kiểm tra…" : scope(s.id, st)}</dd></div>
              </dl>
              {s.id === "inventory" && invPending ? (
                <div className="inv-date-pick">
                  <label><span>{isEn() ? "Stock date" : "Ngày tồn kho"}</span><input type="date" value={invPending.date} max={today()} onChange={(e) => setInvPending({ ...invPending, date: e.target.value })} /></label>
                  <small>{invPending.file.name} · {invPending.inv.items.length.toLocaleString("en-US")} {isEn() ? "parts · value" : "mã · giá trị"} {invPending.inv.totalValue.toLocaleString("en-US", { maximumFractionDigits: 2 })}</small>
                  <InvChecks p={invPending} />
                  <div><button type="button" className="secondary" disabled={!!busy} onClick={() => { setInvPending(null); setMsg(""); }}>{isEn() ? "Cancel" : "Hủy"}</button><button type="button" className="primary" disabled={!!busy || !/^\d{4}-\d{2}-\d{2}$/.test(invPending.date) || invPending.date > today()} onClick={() => void saveInv()}>{isEn() ? "Save stock" : "Ghi tồn kho"}</button></div>
                </div>
              ) : null}
              <footer>
                <span>{active && progress ? progress : "Chỉ phiên hoàn tất mới được dùng"}</span>
                <button type="button" disabled={!canImport || !!busy} onClick={() => files.current[s.id]?.click()}>
                  {active ? <RefreshCw className="spin" /> : <CloudUpload />}{active ? "Đang tải…" : "Tải file mới"}
                </button>
                <input ref={(el) => { files.current[s.id] = el; }} hidden type="file" accept={s.accept} onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(s.id, f); }} />
              </footer>
            </article>
          );
        })}
      </div>
      <aside className="data-source-note">
        <Upload />
        <div><strong>Quy tắc quản trị</strong><span>Cài đặt Forecast, lựa chọn BOM cho MRP, Lead time/MOQ và quyền tài khoản là cấu hình hệ thống — không phải file dữ liệu đầu vào.</span></div>
      </aside>
    </section>
  );
}

export default function DataManagement({ rows, fileName, ...props }: { canImport: boolean; rows: SalesRow[]; fileName: string; onSalesImported: () => void; onPartsChanged: () => void }) {
  const [tab, setTab] = useState("sources");
  return (
    <>
      <section className="data-management-head"><div><span>QUẢN TRỊ DỮ LIỆU</span><h2>Quản trị dữ liệu</h2><p>Kiểm tra chất lượng, tra cứu KPI, đồng bộ Supabase và hướng dẫn sử dụng tại một nơi.</p></div></section>
      <div className="data-management-tabs" role="tablist" aria-label="Chọn chức năng dữ liệu">
        {DATA_TABS.map((t) => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? "active" : ""} onClick={() => setTab(t.id)}><t.icon /><span>{t.label}</span></button>)}
      </div>
      <div className="data-management-content" role="tabpanel">
        {tab === "sources" && <Sources {...props} />}
        {tab === "quality" && <QualityTab rows={rows} />}
        {tab === "dictionary" && <DictionaryTab />}
        {tab === "sync" && <SyncTab rows={rows} fileName={fileName} onSynced={props.onSalesImported} />}
        {tab === "guide" && <GuideTab onImport={() => setTab("sources")} go={(p) => { if (p === "dataManagement") setTab("sources"); else location.hash = `#/${p}`; }} />}
      </div>
    </>
  );
}

/** U267: what the planner should check before saving a stock file */
function InvChecks({ p }: { p: { inv: Awaited<ReturnType<typeof parseInventoryFile>>; gone: { partNumber: string; uom: string; quantity: number }[] | null; prevName: string } }) {
  const { skipped, costZero } = p.inv, gone = p.gone, en = isEn();
  const list = (xs: string[]) => <ul className="inv-check-list">{xs.slice(0, 40).map((x, i) => <li key={i}>{x}</li>)}{xs.length > 40 ? <li>… +{xs.length - 40}</li> : null}</ul>;
  return (
    <div className="inv-checks">
      {gone != null && !p.prevName ? <p className="warn">{en ? "No previous stock file to compare with." : "Chưa có file tồn trước để so."}</p> : gone == null ? <p className="warn">{en ? "Could not compare with the previous stock file." : "Chưa so được với file tồn kho trước."}</p>
        : gone.length ? <details open={gone.length <= 20} className="warn"><summary>{en ? `${gone.length} part(s) had stock in ${p.prevName} but are missing or 0 in this file` : `${gone.length} mã có tồn ở file trước (${p.prevName}) nhưng không có hoặc bằng 0 trong file này`}</summary>{list(gone.map((g) => `${g.partNumber} · ${g.quantity.toLocaleString("en-US")} ${g.uom}`))}<small>{en ? "Check in Fishbowl that they really sold out before saving." : "Hãy kiểm tra trên Fishbowl là đã hết hàng thật rồi mới ghi."}</small></details>
        : <p className="ok">{en ? `Every part with stock in ${p.prevName} is still in this file.` : `Mọi mã có tồn ở file trước (${p.prevName}) vẫn có trong file này.`}</p>}
      {skipped.length ? <details open className="bad"><summary>{en ? `${skipped.length} row(s) could not be read and are NOT saved` : `${skipped.length} dòng không đọc được, sẽ KHÔNG được ghi`}</summary>{list(skipped.map((x) => `${en ? "Row" : "Dòng"} ${x.row}: ${x.partNumber} · ${x.reason}`))}</details> : null}
      {costZero.length ? <details className="warn"><summary>{en ? `${costZero.length} row(s) with an unreadable Cost were kept at cost 0` : `${costZero.length} dòng có Cost không đọc được, vẫn ghi số lượng với giá 0`}</summary>{list(costZero.map((x) => `${en ? "Row" : "Dòng"} ${x.row}: ${x.partNumber} · ${x.location}`))}</details> : null}
    </div>
  );
}
