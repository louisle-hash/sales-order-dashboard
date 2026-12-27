import { normalizeCsvLocale } from "./csvLocale";
import { sepOf } from "./sourceImports";
// Sales file import (Fishbowl "Sales Order Summary"): parse CSV/XLSX and upload to dashboard_imports + sales_order_rows.
// Ported from legacy B_ / vde / Zde so files are read and stored exactly like the old app.
import { isSpreadsheet, readSheet } from "./sheetFile";
import { api, readSession, rest } from "./supabase";
import type { SalesRow } from "./sales";

const REQUIRED = ["SO #", "Customer", "Sales Person", "State / Province", "Location Group", "Order Status", "Order Date Issued", "Product Number", "Description", "Ordered Qty", "UOM", "Ordered Price", "Shipped Qty", "Shipped Price", "Remaining Qty", "Remaining Price", "Item Status", "Item Type", "Item Date Scheduled", "Item Date Fulfilled"];
const num = (v: unknown) => { const t = typeof v === "string" ? v.replace(/[$,\s]/g, "") : v; return Number.isFinite(Number(t)) ? Number(t) : 0; };
const str = (v: unknown) => (v == null ? "" : String(v).trim());
const date = (v: unknown): Date | null => {
  if (v == null || v === "") return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v;
  const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) { const d = new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2])); return Number.isNaN(d.getTime()) ? null : d; }
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};
function parseCsv(text: string) {
  const rows: string[][] = [], sep = sepOf(text.replace(/^\uFEFF/, ""));
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, "")); rows.push(row); }
  if (rows[0]?.[0]) rows[0][0] = rows[0][0].replace(/^\uFEFF/, "");
  return normalizeCsvLocale(rows, sep);
}
export async function parseSalesFile(file: File): Promise<SalesRow[]> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const csv = !(await isSpreadsheet(file));
  let aoa: unknown[][];
  if (csv) aoa = parseCsv(new TextDecoder().decode(buf));
  else {
    aoa = await readSheet(file, "Sales Order Summary 2026");
  }
  if (!aoa.length) throw new Error("File dữ liệu không có dòng dữ liệu nào.");
  const head = aoa[0].map(str);
  const missing = REQUIRED.filter((h) => !head.includes(h));
  if (missing.length) throw new Error(`Thiếu các cột bắt buộc: ${missing.join(", ")}`);
  return aoa.slice(1).filter((r) => r.some((v) => v != null && v !== "")).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? null]))).map((p: any, i) => ({
    so: str(p["SO #"]), customer: str(p.Customer), customerPO: str(p["Customer PO"]), salesPerson: str(p["Sales Person"]), state: str(p["State / Province"]) || "(Missing)",
    className: str(p.Class), location: str(p["Location Group"]), orderStatus: str(p["Order Status"]), orderIssued: date(p["Order Date Issued"]), orderScheduled: date(p["Order Date Scheduled"]),
    orderFulfilled: date(p["Order Date Fulfilled"]), product: str(p["Product Number"]) || "(Missing SKU)", description: str(p.Description), orderedQty: num(p["Ordered Qty"]), uom: str(p.UOM),
    orderedPrice: num(p["Ordered Price"]), shippedQty: num(p["Shipped Qty"]), shippedPrice: num(p["Shipped Price"]), remainingQty: num(p["Remaining Qty"]), remainingPrice: num(p["Remaining Price"]),
    itemStatus: str(p["Item Status"]), itemType: str(p["Item Type"]), itemScheduled: date(p["Item Date Scheduled"]), itemFulfilled: date(p["Item Date Fulfilled"]),
    revenue: head.includes("Revenue") ? num(p.Revenue) : num(p["Shipped Price"]), sourceRow: i + 2,
  }));
}
const toPayload = (r: SalesRow) => ({ ...r, orderIssued: r.orderIssued?.toISOString() || null, orderScheduled: r.orderScheduled?.toISOString() || null, orderFulfilled: r.orderFulfilled?.toISOString() || null, itemScheduled: r.itemScheduled?.toISOString() || null, itemFulfilled: r.itemFulfilled?.toISOString() || null });

/** Upload as a new import; it becomes the latest only after every row is verified (import_status=complete). */
export async function uploadSales(fileName: string, rows: SalesRow[], onProgress?: (done: number, total: number) => void) {
  const s = readSession();
  if (!s) throw new Error("Hãy đăng nhập trước khi tải dữ liệu.");
  const created = await rest<{ id: string }[]>("dashboard_imports?select=id", { method: "POST", headers: { Prefer: "return=representation" }, body: { file_name: fileName, row_count: rows.length, imported_by: s.user.id, import_status: "uploading" } });
  const id = created[0]?.id;
  if (!id) throw new Error("Supabase không trả về mã phiên nhập dữ liệu.");
  for (let i = 0; i < rows.length; i += 250) {
    await api("/rest/v1/sales_order_rows", { method: "POST", body: rows.slice(i, i + 250).map((r) => ({ import_id: id, source_row: r.sourceRow, payload: toPayload(r) })) })
      .catch((e) => { throw new Error(`Quá trình tải lên dừng tại dòng ${i + 1}: ${e instanceof Error ? e.message : e}`); });
    onProgress?.(Math.min(i + 250, rows.length), rows.length);
  }
  const { headers } = await api(`/rest/v1/sales_order_rows?select=id&import_id=eq.${encodeURIComponent(id)}&limit=1`, { headers: { Prefer: "count=exact", Range: "0-0" } });
  const stored = Number((headers.get("content-range") || "").split("/").pop());
  if (stored !== rows.length) throw new Error(`Kiểm tra dữ liệu sau tải lên thất bại: cần ${rows.length} dòng nhưng Supabase lưu ${stored}.`);
  await api(`/rest/v1/dashboard_imports?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: { import_status: "complete" } });
  // Completing an import makes the DB copy in earlier months the file doesn't cover (Louis rule 2026-12-27), so row_count can grow.
  const after = await rest<{ row_count: number }[]>(`dashboard_imports?select=row_count&id=eq.${encodeURIComponent(id)}`).catch(() => []);
  return { id, total: Number(after[0]?.row_count) || rows.length, kept: Math.max(0, (Number(after[0]?.row_count) || rows.length) - rows.length) };
}
