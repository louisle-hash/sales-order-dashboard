// Purchase-order snapshot shared by Ongoing and Quản lý NCC (legacy Rm / tD / d2e cache, zpe status names, formatters).
import { api, restAll } from "./supabase";
import { isEn, loc } from "./i18n";

export interface PoRow {
  sourceRow: number; poNumber: string; statusId: number; vendorName: string; vendorContact: string; shipToName: string; locationGroup: string;
  createdDate: string | null; completedDate: string | null; confirmedDate: string | null; scheduledReceiptDate: string | null; issuedDate: string | null;
  buyer: string; shippingTerms: string; paymentTerms: string; fob: string; poNote: string; itemLine: number; poItemTypeId: number; partNumber: string; vendorPartNumber: string;
  description: string; orderedQuantity: number; fulfilledQuantity: number; pickedQuantity: number; remainingQuantity: number; uom: string; unitPrice: number; remainingValue: number;
  itemScheduledDate: string | null; lastFulfillmentDate: string | null; itemNote: string; itemClass: string;
}
export interface PoDataset { importId: string; fileName: string; rowCount: number; poCount: number; revision: number; updatedAt: string; dataThroughDate: string | null; rows: PoRow[] }

let cache: PoDataset | null = null;
export const cachedPo = () => cache;
export async function loadPurchasing(): Promise<PoDataset | null> {
  const r = await api<any[]>("/rest/v1/purchase_order_imports?select=id,file_name,row_count,po_count,imported_at,data_through_date&import_status=eq.complete&order=imported_at.desc&limit=25", { headers: { Prefer: "count=exact", Range: "0-24" } });
  const revision = Math.max(1, Number((r.headers.get("content-range") || "").split("/").pop()) || 0);
  for (const a of r.data || []) {
    const n = Number(a.row_count) || 0;
    if (!a.id || n <= 0) continue;
    if (cache && cache.importId === a.id && cache.rows.length === n) return cache;
    const raw = await restAll<{ source_row: number; payload: PoRow }>(`purchase_order_rows?select=source_row,payload&import_id=eq.${encodeURIComponent(a.id)}&order=source_row.asc`, n);
    const rows = raw.map((x) => ({ ...x.payload, sourceRow: x.source_row })).filter((x) => x.poNumber && Number.isFinite(x.statusId));
    if (rows.length !== n) continue;
    cache = { importId: a.id, fileName: a.file_name, rowCount: n, poCount: Number(a.po_count) || 0, revision, updatedAt: a.imported_at, dataThroughDate: a.data_through_date, rows };
    return cache;
  }
  return null;
}
export const PO_STATUS: Record<number, string> = { 10: "Yêu cầu báo giá", 20: "Đã phát hành", 40: "Đã nhận một phần", 60: "Đã hoàn tất", 70: "Đóng thiếu", 80: "Đã hủy" };
export const ONGOING = new Set([10, 20, 40]);
export const statusName = (id: number) => PO_STATUS[id] || `Trạng thái ${id}`;
export const sumOf = (a: number[]) => a.reduce((t, n) => t + n, 0);
export const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const num2 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
export const moneyK = (e: number) => { const t = Math.abs(e); return t >= 1e6 ? `$${(e / 1e6).toFixed(1)}M` : t >= 1e3 ? `$${(e / 1e3).toFixed(0)}K` : usd0.format(e); };
/** "lines" in English, as the old purchasing screens said (elsewhere "dòng" is "rows"). */
export const linesWord = () => (isEn() ? "lines" : "dòng");
export const dayVi = (e: string | null | undefined) => (e ? new Intl.DateTimeFormat(loc(), { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" }).format(new Date(`${e}T00:00:00Z`)) : "—");
export const isHavas = (vendor: string) => /havas/i.test(vendor || "");
