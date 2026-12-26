// Quản trị dữ liệu: status of every input source + sales file import (legacy U2e / Zpe, sales part).
import { useEffect, useRef, useState } from "react";
import { ExternalLink, Upload } from "lucide-react";
import { Panel } from "../components/ui";
import { dmy, num1 } from "../lib/format";
import { rest } from "../lib/supabase";
import { parseSalesFile, uploadSales } from "../lib/salesImport";

interface Src { key: string; name: string; table: string; select: string; note: (r: any) => string; where: string }
const SOURCES: Src[] = [
  { key: "sales", name: "Bán hàng (Sales Order Summary)", table: "dashboard_imports", select: "file_name,row_count,imported_at,data_through_date", note: (r) => `${num1.format(r.row_count)} dòng${r.data_through_date ? ` · đến ${dmy(r.data_through_date)}` : ""}`, where: "Nhập ngay tại đây" },
  { key: "part", name: "Part Master", table: "part_master_imports", select: "file_name,row_count,active_row_count,imported_at", note: (r) => `${num1.format(r.active_row_count ?? r.row_count)} Part Active`, where: "App cũ · Quản trị dữ liệu" },
  { key: "bom", name: "BOM", table: "bom_imports", select: "file_name,bom_count,imported_at", note: (r) => `${num1.format(r.bom_count)} BOM`, where: "App cũ · Quản trị dữ liệu" },
  { key: "po", name: "PO đang mở (Purchasing)", table: "purchase_order_imports", select: "file_name,row_count,po_count,imported_at,data_through_date", note: (r) => `${num1.format(r.po_count)} PO · ${num1.format(r.row_count)} dòng`, where: "App cũ · Quản trị dữ liệu" },
  { key: "inv", name: "Tồn kho", table: "inventory_imports", select: "*", note: (r) => `${num1.format(r.row_count ?? 0)} dòng`, where: "Hoạch định cung ứng · Nạp dữ liệu MRP (Excel)" },
];
const OLD_APP = "https://louisle-hash.github.io/sales-order-dashboard/";

export default function DataManagement({ canImport, onSalesImported }: { canImport: boolean; onSalesImported: () => void }) {
  const [status, setStatus] = useState<Record<string, any>>({});
  const [busy, setBusy] = useState(""), [msg, setMsg] = useState(""), [isErr, setIsErr] = useState(false);
  const file = useRef<HTMLInputElement>(null);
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
              {busy && <p className="note">{busy}</p>}
            </>
          ) : <p className="note">Tài khoản này không có quyền nhập dữ liệu.</p>}
        </Panel>
        <Panel title="Part Master, BOM, PO" sub="Đang chuyển sang app mới. Trong lúc chờ, nhập các file này trên app cũ; dữ liệu dùng chung nên app mới thấy ngay.">
          <a className="primary" href={OLD_APP} target="_blank" rel="noreferrer">Mở Quản trị dữ liệu ở app cũ <ExternalLink size={14} /></a>
          <p className="note">Tồn kho, lead time NCC và chính sách mua nhập bằng file mẫu ở màn Hoạch định cung ứng · Nạp dữ liệu MRP.</p>
        </Panel>
      </div>
    </>
  );
}
