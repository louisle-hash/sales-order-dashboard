// Part Master (Master Data) rows: latest complete import, edit one row. Ported from legacy rfe / Fde / Q_ / W_ / ag.
import { api, restAll } from "./supabase";
import { cachedLoad, dropCached } from "./dataCache";
import { modelFromName } from "../../../packages/mrp-engine/src/salesHistory.ts";

export interface PartRow {
  sourceRow: number; partNumber: string; isActive: boolean; partGroup: string; industry: string; consolidatedProductName: string; productModelName: string;
  parentGroup: string; declaredCategory: string; lifecycleStatus: string; forecastEnabled: boolean; leadTimeDays: number | null; payload: Record<string, unknown>;
  description: string; uom: string; partType: string;
}
export interface PartImport { id: string; file_name: string; row_count: number; active_row_count: number | null; imported_at: string; revision?: number }
export const LIFECYCLE_VI: Record<string, string> = { new: "Mới phát triển", growth: "Đang tăng trưởng", decline: "Đang suy giảm", stable: "Ổn định", death: "Khai tử" };

export const clean = (v: unknown) => { const t = String(v ?? "").replace(/\s+/g, " ").trim(); return !t || /^[-–—_]+$/.test(t) ? "" : t; };
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").replace(/_/g, "").replace(/[^a-z0-9]+/gi, " ").trim().toUpperCase();
export function modelFromPart(p: string) {
  return modelFromName(clean(p)); // one shared rule with forecast-run (U66)
}
export function normParent(v: string) {
  const t = fold(v);
  if (!t) return "";
  if (t.includes("TAPE EDGE") || t.includes("MAY VIN")) return "NỆM MAY VIỀN/ TAPE EDGE MATTRESS";
  if (t.includes("HYBRID")) return "NỆM HYBRID/ HYBRID MATTRESS";
  if (t.includes("MEMORY FOAM")) return "NỆM MEMORY FOAM/ MEMORY FOAM MATTRESS";
  if (t.includes("PH KIN") || t.includes("ACCESSOR")) return "PHỤ KIỆN/ ACCESSORIES";
  if (t === "FOAM") return "FOAM/ FOAM";
  if (t === "RECYCLED") return "RECYCLED";
  return clean(v);
}
export function normCategory(v: string) {
  const t = fold(v);
  if (!t) return "";
  const lvl = t.includes("CAO CAP") || t.includes("CAO CP") ? "CAO CẤP" : t.includes("TRUNG CAP") || t.includes("TRUNG CP") ? "TRUNG CẤP" : t.includes("THAP CAP") || t.includes("THP CP") ? "THẤP CẤP" : "";
  if (t.includes("MAY VIN")) return `MAY VIỀN ${lvl}`.trim();
  if (t.includes("HYBRID")) return `HYBRID ${lvl}`.trim();
  if (t.includes("PH KIN")) return "PHỤ KIỆN";
  if (["MEMORY FOAM", "RECYCLED MATTRESS", "RECYCLED FOAM", "FOAM"].includes(t)) return t;
  return clean(v);
}

const LIFECYCLES = new Set(["new", "growth", "decline", "stable", "death"]);
/** Latest complete Part Master import (legacy Kb + tfe). Revision = number of complete imports. */
/* Louis 2027-01-02 (speed): Part Master rows (~3 MB) are kept in the browser and re-read only when an import or a row edit changed them.
 * "part_master_rows" = Agent 2's stamp key for row edits; pmRev() = edits made from this browser (applied at once). */
export const PM_DEPS = ["part_master_imports", "part_master_rows"];
export const pmRev = () => { try { return localStorage.getItem("pm-rev") || "0"; } catch { return "0"; } };
function bumpPm() { try { localStorage.setItem("pm-rev", String(Date.now())); } catch { /* private mode */ } dropCached(`partMaster|${pmRev()}`); }
export function loadPartMaster(force = false): Promise<{ meta: PartImport | null; rows: PartRow[] }> {
  return cachedLoad(`partMaster|${pmRev()}`, PM_DEPS, () => loadPartMasterRaw(), { force });
}
async function loadPartMasterRaw(): Promise<{ meta: PartImport | null; rows: PartRow[] }> {
  const res = await api<PartImport[]>("/rest/v1/part_master_imports?select=id,file_name,row_count,active_row_count,imported_at&import_status=eq.complete&order=imported_at.desc&limit=25", { headers: { Prefer: "count=exact", Range: "0-24" } });
  const revision = Math.max(1, Number((res.headers.get("content-range") || "").split("/").pop()) || 0);
  const base = (res.data || []).find((m) => m.id && Number(m.row_count) > 0);
  const meta = base ? { ...base, revision } : null;
  if (!meta) return { meta: null, rows: [] };
  const raw = await restAll<any>(`part_master_rows?select=source_row,part_number,is_active,part_group,industry,consolidated_product_name,product_model_name,parent_group,declared_category,lifecycle_status,forecast_enabled,lead_time_days,payload&import_id=eq.${encodeURIComponent(meta.id)}&order=source_row.asc`, meta.row_count);
  return {
    meta,
    rows: raw.map((r) => {
      const p = (r.payload || {}) as Record<string, unknown>;
      return {
        sourceRow: r.source_row, partNumber: r.part_number || "", isActive: r.is_active !== false, partGroup: r.part_group || "",
        industry: r.industry === "Foam" || r.industry === "Mattress" ? r.industry : "",
        consolidatedProductName: r.consolidated_product_name || "", productModelName: r.product_model_name || clean(p["Product Model"]) || modelFromPart(r.part_number || ""),
        parentGroup: r.parent_group || "", declaredCategory: r.declared_category || "", lifecycleStatus: LIFECYCLES.has(r.lifecycle_status) ? r.lifecycle_status : "",
        forecastEnabled: r.lifecycle_status !== "death" && (!!r.forecast_enabled || String(p.Forecast || "").trim().toUpperCase() === "YES"), /* Khai tử = no forecast */
        leadTimeDays: r.lead_time_days == null ? null : Number(r.lead_time_days), payload: p,
        description: clean(p.PartDescription), uom: clean(p.UOM), partType: clean(p.PartType),
      };
    }),
  };
}
/** Excel column order of the Part Master export (legacy ef). */
export const PART_EXPORT_COLUMNS = ["PartNumber", "PartDescription", "PartDetails", "UOM", "UPC", "PartType", "Active", "ABCCode", "Weight", "WeightUOM", "Width", "Height", "Length", "SizeUOM", "ConsumptionRate", "PrimaryTracking", "AlertNote", "PictureUrl", "Revision", "POItemType", "DefaultOutsourcedReturnItem", "Tracks-Lot Number", "Next Value-Lot Number", "Tracks-Revision Level", "Next Value-Revision Level", "Tracks-Expiration Date", "Next Value-Expiration Date", "Tracks-Serial Number", "Next Value-Serial Number", "CF-Part Group", "Leadtime", "Ngành", "Collection", "Product Model", "Nhóm mẹ", "Danh mục đã khai báo", "Trạng thái sản phẩm", "Forecast"];

export async function savePart(importId: string, r: PartRow) {
  const n: PartRow = {
    ...r,
    description: clean(r.description), uom: clean(r.uom), partType: clean(r.partType), partGroup: clean(r.partGroup),
    leadTimeDays: r.leadTimeDays != null && Number.isInteger(r.leadTimeDays) && r.leadTimeDays >= 0 ? r.leadTimeDays : null,
    consolidatedProductName: clean(r.consolidatedProductName), productModelName: clean(r.productModelName) || modelFromPart(r.partNumber),
    parentGroup: normParent(r.parentGroup), declaredCategory: normCategory(r.declaredCategory),
  };
  if (n.lifecycleStatus === "death") n.forecastEnabled = false; // Louis 2026-12-27: Khai tử = no forecast
  n.payload = {
    ...r.payload, PartDescription: n.description, UOM: n.uom, PartType: n.partType, "CF-Part Group": n.partGroup, Leadtime: n.leadTimeDays == null ? "" : String(n.leadTimeDays),
    Ngành: n.industry, Collection: n.consolidatedProductName, "Product Model": n.productModelName, "Nhóm mẹ": n.parentGroup, "Danh mục đã khai báo": n.declaredCategory,
    "Trạng thái sản phẩm": n.lifecycleStatus ? LIFECYCLE_VI[n.lifecycleStatus] : "", Forecast: n.forecastEnabled ? "Yes" : "",
  };
  const { data } = await api<any[]>(`/rest/v1/part_master_rows?select=source_row&import_id=eq.${encodeURIComponent(importId)}&source_row=eq.${n.sourceRow}`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: {
      part_group: n.partGroup || null, industry: n.industry || null, consolidated_product_name: n.consolidatedProductName || null, product_model_name: n.productModelName || null,
      parent_group: n.parentGroup || null, declared_category: n.declaredCategory || null, lifecycle_status: n.lifecycleStatus || null, forecast_enabled: n.forecastEnabled,
      lead_time_days: n.leadTimeDays, payload: n.payload,
    },
  });
  if (!Array.isArray(data) || data.length !== 1) throw new Error("Supabase không xác nhận đã lưu dòng Part Master.");
  bumpPm();
  return n;
}
