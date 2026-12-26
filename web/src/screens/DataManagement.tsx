// Quản trị dữ liệu: status of every input source + sales file import (legacy U2e / Zpe, sales part).
import { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import type { SalesRow } from "../lib/sales";
import { DATA_TABS, DictionaryTab, GuideTab, QualityTab, SyncTab } from "./DataTabs";
import { Panel } from "../components/ui";
import { dmy, num1 } from "../lib/format";
import { rest, restAll } from "../lib/supabase";
import { parseSalesFile, uploadSales } from "../lib/salesImport";
import { normPart, parseBomFile, parseInventoryFile, parsePartFile, parsePurchasingFile, syncPlanningMaster, uploadBom, uploadInventory, uploadPart, uploadPurchasing } from "../lib/sourceImports";

interface Src { key: string; name: string; table: string; select: string; note: (r: any) => string; where: string }
const SOURCES: Src[] = [
  { key: "sales", name: "Bán hàng (Sales Order Summary)", table: "dashboard_imports", select: "file_name,row_count,imported_at,data_through_date", note: (r) => `${num1.format(r.row_count)} dòng${r.data_through_date ? ` · đến ${dmy(r.data_through_date)}` : ""}`, where: "Nhập ngay tại đây" },
  { key: "part", name: "Part Master", table: "part_master_imports", select: "file_name,row_count,active_row_count,imported_at", note: (r) => `${num1.format(r.active_row_count ?? r.row_count)} Part Active`, where: "Nhập ngay tại đây" },
  { key: "bom", name: "BOM", table: "bom_imports", select: "file_name,bom_count,imported_at", note: (r) => `${num1.format(r.bom_count)} BOM`, where: "Nhập ngay tại đây" },
  { key: "po", name: "PO đang mở (Purchasing)", table: "purchase_order_imports", select: "file_name,row_count,po_count,imported_at,data_through_date", note: (r) => `${num1.format(r.po_count)} PO · ${num1.format(r.row_count)} dòng`, where: "Nhập ngay tại đây" },
  { key: "inv", name: "Tồn kho", table: "inventory_imports", select: "file_name,item_count,snapshot_year,snapshot_month,imported_at", note: (r) => `${String(r.snapshot_month).padStart(2, "0")}/${r.snapshot_year} · ${num1.format(r.item_count ?? 0)} mã`, where: "Nhập ngay tại đây (hoặc file mẫu MRP)" },
];
type Kind = "part" | "inv" | "po" | "bom";
const CARDS: { key: Kind; title: string; sub: string; accept: string; button: string }[] = [
  { key: "part", title: "Part Master", sub: "Nguồn chuẩn Part, UOM, CF-Part Group, ngành, Collection và Lead time (Part.csv hoặc .xlsx). Chỉ lưu Part Active=TRUE.", accept: ".csv,.xlsx,.xls", button: "Chọn file Part Master" },
  { key: "inv", title: "Tồn kho", sub: "Inventory.xlsx: tự chọn kỳ mới nhất và chỉ lấy sáu location được duyệt cho MRP.", accept: ".xlsx,.xls", button: "Chọn file tồn kho" },
  { key: "po", title: "Mua hàng (PO)", sub: "PurchaseOrder.csv của Fishbowl: dùng cho hàng đang về, giá NCC và NCC ưu tiên.", accept: ".csv", button: "Chọn file PO" },
  { key: "bom", title: "Cấu trúc BOM", sub: "BillOfMaterialsDetails.csv: chỉ lưu BOM Active có thành phẩm được bật Forecast trong Part Master.", accept: ".csv", button: "Chọn file BOM" },
];

function Sources({ canImport, onSalesImported, onPartsChanged }: { canImport: boolean; onSalesImported: () => void; onPartsChanged: () => void }) {
  const [status, setStatus] = useState<Record<string, any>>({});
  const [busy, setBusy] = useState(""), [msg, setMsg] = useState(""), [isErr, setIsErr] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const files = useRef<Record<string, HTMLInputElement | null>>({});
  const importSource = async (kind: Kind, f: File) => {
    setIsErr(false); setMsg("");
    const prog = (d: number, t: number) => setBusy(`Đang tải ${num1.format(d)} / ${num1.format(t)} dòng lên Supabase…`);
    try {
      setBusy(`Đang kiểm tra ${f.name}…`);
      let done = "";
      if (kind === "part") {
        const p = await parsePartFile(f);
        await uploadPart(f.name, p, prog);
        done = `${num1.format(p.rows.filter((r) => r.isActive).length)} Part Active`;
      } else if (kind === "inv") {
        const inv = await parseInventoryFile(f);
        await uploadInventory(f.name, inv, prog);
        done = `kỳ ${String(inv.month).padStart(2, "0")}/${inv.year}, ${num1.format(inv.items.length)} mã${inv.excludedRowCount ? `, bỏ ${num1.format(inv.excludedRowCount)} dòng ngoài location được duyệt` : ""}`;
      } else if (kind === "po") {
        const p = await parsePurchasingFile(f);
        await uploadPurchasing(f.name, p, prog);
        done = `${num1.format(p.poCount)} PO, ${num1.format(p.rows.length)} dòng hàng${p.warnings.length ? `, ${p.warnings.length} cảnh báo` : ""}`;
      } else {
        const meta = (await rest<{ id: string; row_count: number }[]>("part_master_imports?select=id,row_count&import_status=eq.complete&order=imported_at.desc&limit=1"))[0];
        if (!meta) throw new Error("Cần nhập Part Master trước để biết thành phẩm nào được bật Forecast.");
        const parts = (await restAll<{ part_number: string; forecast_enabled: boolean }>(`part_master_rows?select=part_number,forecast_enabled&import_id=eq.${meta.id}&order=source_row.asc`, meta.row_count)).filter((p) => p.forecast_enabled);
        const b = await parseBomFile(f, new Set(parts.map((p) => normPart(p.part_number))));
        await uploadBom(f.name, b, prog);
        done = `${num1.format(b.definitions.length)} BOM (bỏ ${num1.format(b.allBomCount - b.definitions.length)} BOM không thuộc thành phẩm Forecast${b.excluded.length ? `, ${b.excluded.length} BOM lỗi thành phẩm` : ""})`;
      }
      let sync = "";
      if (kind !== "inv") {
        setBusy("Đang cập nhật dữ liệu nền cho MRP…");
        try { await syncPlanningMaster(); sync = " Dữ liệu nền MRP đã được cập nhật."; }
        catch (e) { sync = ` Lưu ý: chưa cập nhật được dữ liệu nền MRP (${e instanceof Error ? e.message : e}).`; }
      }
      setMsg(`Đã cập nhật ${f.name} lên Supabase thành công: ${done}.${sync}`);
      await load();
      if (kind === "part") onPartsChanged();
    } catch (e) { setIsErr(true); setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); const el = files.current[kind]; if (el) el.value = ""; }
  };
  const load = async () => {
    const out: Record<string, any> = {};
    await Promise.all(SOURCES.map(async (s) => {
      try { out[s.key] = (await rest<any[]>(`${s.table}?select=${s.select}&import_status=eq.complete&order=imported_at.desc&limit=1`))[0] || null; }
      catch { out[s.key] = null; }
    }));
    setStatus(out);
  };
  useEffect(() => { void load(); }, []);
  const importSales = async (f: File) => {
    setIsErr(false); setMsg("");
    try {
      setBusy(`Đang kiểm tra ${f.name}…`);
      const rows = await parseSalesFile(f);
      if (!rows.length) throw new Error("File dữ liệu không có dòng dữ liệu nào.");
      await uploadSales(f.name, rows, (d, t) => setBusy(`Đang tải ${num1.format(d)} / ${num1.format(t)} dòng lên Supabase…`));
      setMsg(`Đã cập nhật ${f.name} lên Supabase thành công (${num1.format(rows.length)} dòng). Các màn bán hàng sẽ dùng file này.`);
      await load();
      onSalesImported();
    } catch (e) { setIsErr(true); setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); if (file.current) file.current.value = ""; }
  };
  return (
    <>
      <div className="section-lead">
        <div>
          <span>KHO DỮ LIỆU ĐẦU VÀO</span>
          <h2>Nguồn dữ liệu dùng chung</h2>
          <p>Mọi file vận hành được nhập rồi kiểm tra xong mới kích hoạt thành phiên mới trên Supabase. Mọi người mở app đều thấy cùng một bộ dữ liệu.</p>
        </div>
      </div>
      {msg && <div className="inline-error" style={isErr ? undefined : { background: "#eef6f1", borderColor: "#c1dfca", color: "#1f5a35" }}>{msg}</div>}
      {busy && <div className="inline-error" style={{ background: "#eef4fa", borderColor: "#c9d9ea", color: "#163e6c" }}>{busy}</div>}
      <Panel title="Trạng thái các nguồn" sub="Lần nhập hoàn tất gần nhất của từng loại file">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Nguồn</th><th>File</th><th>Nhập lúc</th><th>Nội dung</th><th>Nhập ở đâu</th></tr></thead>
            <tbody>
              {SOURCES.map((s) => { const r = status[s.key]; return (
                <tr key={s.key}><td><strong>{s.name}</strong></td><td>{r ? r.file_name || "—" : <span className="muted">Chưa có</span>}</td><td>{r ? dmy(r.imported_at) : "—"}</td><td>{r ? s.note(r) : "—"}</td><td>{s.where}</td></tr>
              ); })}
            </tbody>
          </table>
        </div>
      </Panel>
      <div className="grid-2">
        <Panel title="Nhập file bán hàng" sub="File Fishbowl Sales Order Summary (.xlsx hoặc .csv), cùng định dạng app cũ">
          {canImport ? (
            <>
              <input ref={file} type="file" accept=".csv,.xlsx,.xls" hidden onChange={(e) => e.target.files?.[0] && void importSales(e.target.files[0])} />
              <button className="primary" disabled={!!busy} onClick={() => file.current?.click()}><Upload />Chọn file bán hàng</button>
            </>
          ) : <p className="note">Tài khoản này không có quyền nhập dữ liệu.</p>}
        </Panel>
        {CARDS.map((c) => (
          <Panel key={c.key} title={c.title} sub={c.sub}>
            {canImport ? (
              <>
                <input ref={(el) => { files.current[c.key] = el; }} type="file" accept={c.accept} hidden onChange={(e) => e.target.files?.[0] && void importSource(c.key, e.target.files[0])} />
                <button className="primary" disabled={!!busy} onClick={() => files.current[c.key]?.click()}><Upload />{c.button}</button>
              </>
            ) : <p className="note">Tài khoản này không có quyền nhập dữ liệu.</p>}
          </Panel>
        ))}
      </div>
    </>
  );
}

export default function DataManagement({ rows, ...props }: { canImport: boolean; rows: SalesRow[]; onSalesImported: () => void; onPartsChanged: () => void }) {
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
        {tab === "sync" && <SyncTab />}
        {tab === "guide" && <GuideTab onImport={() => setTab("sources")} go={(p) => { if (p === "dataManagement") setTab("sources"); else location.hash = `#/${p}`; }} />}
      </div>
    </>
  );
}
