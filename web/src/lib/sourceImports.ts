// Fishbowl source files: Part Master, Inventory, Purchasing (PO) and BOM.
// Parsing and upload ported from the old app (legacy X_/zde, Rpe/f3, Fpe, Gpe/og/Kpe; nfe, efe, Jde, afe)
// so the files are read and stored exactly as before. After upload the planning master is re-synced for MRP.
import { isSpreadsheet, readSheet } from "./sheetFile";
import { normalizeCsvLocale } from "./csvLocale";
import { api, readSession, rest, restAll } from "./supabase";
import { clean, modelFromPart, normCategory, normParent } from "./partMaster";

type Cell = unknown;
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").replace(/_/g, "").replace(/[^a-z0-9]+/gi, " ").trim().toUpperCase();
export const normPart = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").replace(/\s*&\s*/g, "&").toUpperCase();

/** Separator from the header row: Excel with Vietnamese/European regional settings saves ";" instead of ",". */
export function sepOf(text: string) {
  const head = text.slice(0, text.search(/\r?\n/) < 0 ? undefined : text.search(/\r?\n/)).replace(/"[^"]*"/g, "");
  const n = (c: string) => head.split(c).length - 1;
  return n(";") > n(",") && n(";") >= n("\t") ? ";" : n("\t") > n(",") ? "\t" : ",";
}
function csv(text: string, skipBlank = true) {
  const rows: string[][] = [], sep = sepOf(text);
  let row: string[] = [], cell = "", q = false;
  const push = () => { row.push(cell); cell = ""; if (!skipBlank || row.some((c) => c !== "")) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; push(); }
    else cell += c;
  }
  if (cell || row.length) push();
  return normalizeCsvLocale(rows, sep);
}
const decodeUtf8 = (b: ArrayBuffer) => new TextDecoder("utf-8").decode(b).replace(/^\uFEFF/, "");
/** Part.csv: UTF-8 when valid (keeps Vietnamese text), otherwise Mac Roman like the old app. */
const decodeText = (b: ArrayBuffer) => { try { return new TextDecoder("utf-8", { fatal: true }).decode(b).replace(/^\uFEFF/, ""); } catch { return decodeMac(b); } };
const decodeMac = (b: ArrayBuffer) => { try { return new TextDecoder("macintosh").decode(b); } catch { return new TextDecoder("windows-1252").decode(b); } };
async function sha256(b: ArrayBuffer) { const h = await crypto.subtle.digest("SHA-256", b); return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
const sheet = (file: File, name?: string): Promise<Cell[][]> => readSheet(file, name || 1);

/** Fishbowl exports CSV; Excel copies of the same export are also accepted. Returns text cells like a CSV read. */
const cellText = (v: Cell) => v instanceof Date ? `${v.getUTCMonth() + 1}/${v.getUTCDate()}/${v.getUTCFullYear()}` : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : v == null ? "" : String(v);
async function table(file: File, sheetName?: string): Promise<string[][]> {
  if (await isSpreadsheet(file)) return (await sheet(file, sheetName)).map((r) => r.map(cellText));
  return csv(decodeUtf8(await file.arrayBuffer()));
}

// ---------- shared upload: header row "uploading" -> chunks -> count verify -> "complete" (or "failed") ----------
async function upload(head: string, rowsTable: string, header: Record<string, unknown>, rows: Record<string, unknown>[], chunk: number, onProgress?: (d: number, t: number) => void) {
  const s = readSession();
  if (!s) throw new Error("Hãy đăng nhập bằng tài khoản có quyền trước khi tải dữ liệu.");
  const created = await rest<{ id: string }[]>(`${head}?select=id`, { method: "POST", headers: { Prefer: "return=representation" }, body: { ...header, imported_by: s.user.id, import_status: "uploading" } });
  const id = created[0]?.id;
  if (!id) throw new Error("Supabase không trả về mã phiên nhập dữ liệu.");
  try {
    for (let i = 0; i < rows.length; i += chunk) {
      await api(`/rest/v1/${rowsTable}`, { method: "POST", body: rows.slice(i, i + chunk).map((r) => ({ import_id: id, ...r })) })
        .catch((e) => { throw new Error(`Tải lên dừng tại dòng ${i + 1}: ${e instanceof Error ? e.message : e}`); });
      onProgress?.(Math.min(i + chunk, rows.length), rows.length);
    }
    const { headers } = await api(`/rest/v1/${rowsTable}?select=id&import_id=eq.${encodeURIComponent(id)}&limit=1`, { headers: { Prefer: "count=exact", Range: "0-0" } });
    const stored = Number((headers.get("content-range") || "").split("/").pop());
    if (stored !== rows.length) throw new Error(`Kiểm tra sau tải lên thất bại: cần ${rows.length} dòng nhưng Supabase lưu ${stored}.`);
    await api(`/rest/v1/${head}?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: { import_status: "complete" } });
    return id;
  } catch (e) {
    await api(`/rest/v1/${head}?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: { import_status: "failed" } }).catch(() => {});
    throw e;
  }
}

/** Refresh item master / BOM / suppliers / open POs used by MRP from the latest imports. */
export async function syncPlanningMaster(): Promise<Record<string, number> | null> {
  return rest<Record<string, number>>("rpc/sync_planning_master_from_imports", { method: "POST", body: {} });
}

// ---------- Part Master ----------
const PART_COLS = ["PartNumber", "PartDescription", "PartDetails", "UOM", "UPC", "PartType", "Active", "ABCCode", "Weight", "WeightUOM", "Width", "Height", "Length", "SizeUOM", "ConsumptionRate", "PrimaryTracking", "AlertNote", "PictureUrl", "Revision", "POItemType", "DefaultOutsourcedReturnItem", "Tracks-Lot Number", "Next Value-Lot Number", "Tracks-Revision Level", "Next Value-Revision Level", "Tracks-Expiration Date", "Next Value-Expiration Date", "Tracks-Serial Number", "Next Value-Serial Number", "CF-Part Group", "Leadtime", "Ngành", "Collection", "Product Model", "Nhóm mẹ", "Danh mục đã khai báo", "Trạng thái sản phẩm", "Forecast"];
const industry = (v: string) => { const t = fold(v); return t === "FOAM" ? "Foam" : t === "NM" || t === "NEM" || t === "MATTRESS" ? "Mattress" : ""; };
const lifecycle = (v: string) => { const t = fold(v); if (!t) return ""; if (t === "KHAI T" || t.includes("KHAI TU") || t.includes("DISCONTINU")) return "death"; if (t.includes("MOI") || t.includes("NEW")) return "new"; if (t.includes("TANG") || t.includes("GROW")) return "growth"; if (t.includes("SUY") || t.includes("DECLIN")) return "decline"; if (t.includes("ON DINH") || t.includes("STABLE")) return "stable"; return ""; };

export interface PartParsed { sourceRow: number; partNumber: string; normalizedPartNumber: string; isActive: boolean; partGroup: string; leadTimeDays: number | null; industry: string; consolidatedProductName: string; productModelName: string; forecastEnabled: boolean; parentGroup: string; declaredCategory: string; lifecycleStatus: string; payload: Record<string, string> }
function parsePartRows(aoa: Cell[][]): PartParsed[] {
  if (aoa.length < 2) throw new Error("Part Master không có dòng dữ liệu.");
  const head = aoa[0].map((h) => clean(h));
  const idx = (names: string[], fb: number) => { const set = new Set(names.map(fold)); const i = head.findIndex((h) => set.has(fold(h))); return i >= 0 ? i : fb; };
  const c = {
    part: idx(["PartNumber"], 0), active: idx(["Active"], 6), group: idx(["CF-Part Group"], 29), lt: idx(["Leadtime"], 30), ind: idx(["Ngành", "Industry"], 31),
    coll: idx(["Collection", "Tên sản phẩm đã gom", "Consolidated Product Name"], 32), model: idx(["Product Model", "Sản phẩm", "Tên sản phẩm", "Mẫu sản phẩm"], -1),
    parent: idx(["Nhóm mẹ", "Parent Group"], 34), cat: idx(["Danh mục đã khai báo", "Declared Category"], 35), life: idx(["Trạng thái sản phẩm", "Lifecycle Status"], 36), fc: idx(["Forecast"], 37),
  };
  const colOf = (k: string) => (k === "Collection" ? c.coll : k === "Product Model" ? c.model : idx([k], PART_COLS.indexOf(k)));
  const out: PartParsed[] = [];
  aoa.slice(1).forEach((raw, i) => {
    const u = raw.map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "")));
    const pn = clean(u[c.part]);
    if (!pn) return;
    const lt = Number.parseInt(clean(u[c.lt]), 10);
    const payload: Record<string, string> = {};
    for (const k of PART_COLS) { const j = colOf(k); payload[k] = j >= 0 ? clean(u[j]) : ""; }
    const model = (c.model >= 0 ? clean(u[c.model]) : "") || modelFromPart(pn);
    payload["Product Model"] = model;
    out.push({
      sourceRow: i + 2, partNumber: pn, normalizedPartNumber: normPart(pn), isActive: fold(u[c.active] || "") === "TRUE",
      partGroup: clean(u[c.group]), leadTimeDays: Number.isFinite(lt) && lt >= 0 ? lt : null, industry: industry(u[c.ind] || ""),
      consolidatedProductName: clean(u[c.coll]), productModelName: model, forecastEnabled: fold(u[c.fc] || "") === "YES" && lifecycle(u[c.life] || "") !== "death", /* Khai tử = no forecast */
      parentGroup: normParent(u[c.parent] || ""), declaredCategory: normCategory(u[c.cat] || ""), lifecycleStatus: lifecycle(u[c.life] || ""), payload,
    });
  });
  return out;
}
export async function parsePartFile(file: File) {
  const buf = await file.arrayBuffer();
  const rows = (await isSpreadsheet(file)) ? parsePartRows(await sheet(file)) : parsePartRows(csv(decodeText(buf), false));
  return { rows, hash: await sha256(buf) };
}
export async function uploadPart(fileName: string, parsed: { rows: PartParsed[]; hash: string }, onProgress?: (d: number, t: number) => void) {
  const active = parsed.rows.filter((r) => r.isActive);
  if (!active.length) throw new Error("Part Master không có dòng nào Active=TRUE.");
  return upload("part_master_imports", "part_master_rows", { file_name: fileName, row_count: active.length, active_row_count: active.length, content_hash: parsed.hash || null },
    active.map((o) => ({
      source_row: o.sourceRow, part_number: o.partNumber, normalized_part_number: o.normalizedPartNumber, is_active: o.isActive, part_group: o.partGroup || null, industry: o.industry || null,
      consolidated_product_name: o.consolidatedProductName || null, product_model_name: o.productModelName || null, parent_group: o.parentGroup || null, declared_category: o.declaredCategory || null,
      lifecycle_status: o.lifecycleStatus || null, forecast_enabled: o.forecastEnabled, lead_time_days: o.leadTimeDays, payload: o.payload,
    })), 200, onProgress);
}

// ---------- Inventory (latest period, six approved locations) ----------
export const isCountedLoc = (l: string) => INVENTORY_LOCATIONS.some((x) => x.toLowerCase() === String(l || "").toLowerCase());
export const INVENTORY_LOCATIONS = ["WC-Stock", "WC-Receiving", "WC-Material", "MNX-Stock"]; // Louis 2026-12-29: only these 4 count as stock
const LOC = new Map(INVENTORY_LOCATIONS.map((l) => [l.toLowerCase(), l]));
const locRank = (l: string) => { const i = INVENTORY_LOCATIONS.findIndex((x) => x.toLowerCase() === l.toLowerCase()); return i < 0 ? 99 : i; };
const numOrNull = (v: Cell) => { const t = Number(typeof v === "string" ? v.replace(/[$,\s]/g, "") : v); return Number.isFinite(t) ? t : null; };
export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export async function parseInventoryFile(file: File) {
  const aoa = await table(file, "Inventory Data");
  if (aoa.length < 2) throw new Error("File tồn kho không có dòng dữ liệu.");
  const head = aoa[0].map((h) => String(h ?? "").trim());
  const col = new Map(head.map((h, i) => [h, i]));
  /* Louis 2026-12-27: Fishbowl InvQtys.csv has no Month/Year; the planner then picks the stock date before saving */
  const miss = ["PartNumber", "PartDescription", "Location", "Qty", "UOM", "Cost"].filter((h) => !col.has(h));
  if (miss.length) throw new Error(`File tồn kho thiếu cột: ${miss.join(", ")}.`);
  const hasPeriod = col.has("Month") && col.has("Year");
  const g = (r: Cell[], k: string) => r[col.get(k)!];
  const lines: { partNumber: string; description: string; location: string; quantity: number; uom: string; cost: number; year: number; month: number }[] = [];
  /* U267: rows that cannot be read are listed, never dropped silently; a bad Cost keeps the row at cost 0 */
  const skipped: { row: number; partNumber: string; reason: string }[] = [], costZero: { row: number; partNumber: string; location: string }[] = [];
  aoa.slice(1).forEach((r, i) => {
    const pn = String(g(r, "PartNumber") ?? "").trim();
    if (!pn || pn.toLowerCase() === "partnumber") return;
    const q = numOrNull(g(r, "Qty")), c0 = numOrNull(g(r, "Cost")), m = hasPeriod ? numOrNull(g(r, "Month")) : 0, y = hasPeriod ? numOrNull(g(r, "Year")) : 0;
    const loc = String(g(r, "Location") ?? "").trim();
    if (q === null) { skipped.push({ row: i + 2, partNumber: pn, reason: `Qty "${String(g(r, "Qty") ?? "")}" không phải số` }); return; }
    if (m === null || y === null || (hasPeriod && (m < 1 || m > 12))) { skipped.push({ row: i + 2, partNumber: pn, reason: "Month/Year không hợp lệ" }); return; }
    let cost = c0;
    if (cost === null) { cost = 0; costZero.push({ row: i + 2, partNumber: pn, location: loc }); }
    lines.push({ partNumber: pn, description: String(g(r, "PartDescription") ?? "").trim(), location: loc, quantity: q, uom: String(g(r, "UOM") ?? "").trim(), cost, year: Math.trunc(y), month: Math.trunc(m) });
  });
  if (!lines.length) throw new Error(hasPeriod ? "File tồn kho không có dòng Month/Year hợp lệ." : "File tồn kho không có dòng dữ liệu hợp lệ.");
  /* date hint from a Date column when it has values (most common one) */
  let dateHint = "";
  if (!hasPeriod && col.has("Date")) { const c = new Map<string, number>(); for (const r of aoa.slice(1)) { const d = usDate(r[col.get("Date")!]); if (d) c.set(d, (c.get(d) || 0) + 1); } dateHint = [...c].sort((a, b) => b[1] - a[1])[0]?.[0] || ""; }
  const latest = Math.max(...lines.map((l) => l.year * 100 + l.month)), year = Math.trunc(latest / 100), month = latest % 100;
  const period = lines.filter((l) => l.year === year && l.month === month);
  /* Louis 2026-12-29: keep EVERY location in the payload (planning_settings.inventory_locations decides what counts, case-insensitive);
     the item quantity/value only adds the counted ones (default INVENTORY_LOCATIONS). */
  const used = period.map((l) => ({ ...l, location: LOC.get(l.location.toLowerCase()) || l.location || "(Blank)" }));
  if (!used.some((l) => LOC.has(l.location.toLowerCase()))) throw new Error(hasPeriod ? `Kỳ tồn kho mới nhất ${year}-${String(month).padStart(2, "0")} không có dòng nào ở các location được duyệt.` : "File tồn kho không có dòng nào ở các location được duyệt.");
  const items = new Map<string, any>();
  for (const l of used) {
    const n = normPart(l.partNumber), k = `${n}\u0000${l.uom}`, v = l.quantity * l.cost;
    const it = items.get(k) || { partNumber: l.partNumber, normalizedPartNumber: n, description: l.description, uom: l.uom, quantity: 0, unitCost: 0, value: 0, cost: 0, locs: new Map() };
    if (LOC.has(l.location.toLowerCase())) { it.quantity += l.quantity; it.value += v; it.cost += v; }
    if (!it.description && l.description) it.description = l.description;
    const lc = it.locs.get(l.location) || { location: l.location, quantity: 0, value: 0 };
    lc.quantity += l.quantity; lc.value += v; it.locs.set(l.location, lc);
    items.set(k, it);
  }
  const list = [...items.values()].map(({ cost, locs, ...it }) => ({ ...it, unitCost: it.quantity ? cost / it.quantity : 0, locations: [...locs.values()].sort((a: any, b: any) => locRank(a.location) - locRank(b.location) || a.location.localeCompare(b.location)) }))
    .sort((a, b) => a.partNumber.localeCompare(b.partNumber, undefined, { numeric: true }));
  const locations = INVENTORY_LOCATIONS.map((loc) => {
    const rs = used.filter((l) => l.location === loc), q: Record<string, number> = {};
    rs.forEach((l) => { q[l.uom] = (q[l.uom] || 0) + l.quantity; });
    return { location: loc, rowCount: rs.length, partCount: new Set(rs.map((l) => normPart(l.partNumber))).size, value: rs.reduce((a, l) => a + l.quantity * l.cost, 0), quantitiesByUom: q };
  });
  const ex = new Map<string, { location: string; rowCount: number; value: number }>();
  period.forEach((l) => { if (LOC.has(l.location.toLowerCase())) return; const e = ex.get(l.location) || { location: l.location || "(Blank)", rowCount: 0, value: 0 }; e.rowCount++; e.value += l.quantity * l.cost; ex.set(l.location, e); });
  return {
    year, month, needsDate: !hasPeriod, dateHint, snapshotDate: hasPeriod ? [new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10), localToday()].sort()[0] : "", /* U107: month-end, never after today */ rawPeriodRowCount: period.length, includedRowCount: used.filter((l) => LOC.has(l.location.toLowerCase())).length, excludedRowCount: period.length - used.filter((l) => LOC.has(l.location.toLowerCase())).length,
    countedItems: list.filter((i: any) => i.locations.some((l: any) => LOC.has(String(l.location).toLowerCase()))).length, totalValue: list.reduce((a, i) => a + i.value, 0), items: list, locations,
    excludedLocations: [...ex.values()].sort((a, b) => b.rowCount - a.rowCount || a.location.localeCompare(b.location)),
    skipped, costZero,
  };
}
/** U267: parts that had stock in the counted locations in the previous import and are missing from (or zero in) the new file */
export async function inventoryGone(inv: Awaited<ReturnType<typeof parseInventoryFile>>) {
  const prev = (await rest<{ id: string; snapshot_date: string | null; file_name: string }[]>("v_latest_inventory_import?select=id,snapshot_date,file_name&limit=1"))[0];
  if (!prev) return { prev: null, gone: [] as { partNumber: string; uom: string; quantity: number }[] };
  const rows = await restAll<{ part_number: string; normalized_part_number: string; uom: string; quantity: number }>(`inventory_import_rows?select=part_number,normalized_part_number,uom,quantity&import_id=eq.${encodeURIComponent(prev.id)}&quantity=gt.0&order=source_row.asc`);
  const now = new Map<string, number>(); for (const it of inv.items) now.set(`${it.normalizedPartNumber}\u0000${it.uom}`, (now.get(`${it.normalizedPartNumber}\u0000${it.uom}`) || 0) + (Number(it.quantity) || 0));
  const gone = rows.filter((r) => !((now.get(`${r.normalized_part_number}\u0000${r.uom}`) || 0) > 0)).map((r) => ({ partNumber: r.part_number, uom: r.uom, quantity: Number(r.quantity) || 0 }));
  return { prev, gone };
}
export async function uploadInventory(fileName: string, inv: Awaited<ReturnType<typeof parseInventoryFile>>, onProgress?: (d: number, t: number) => void) {
  if (!inv.snapshotDate || !/^\d{4}-\d{2}-\d{2}$/.test(inv.snapshotDate)) throw new Error("Chưa chọn ngày tồn kho.");
  if (inv.snapshotDate > localToday()) throw new Error("Ngày tồn kho không được sau hôm nay."); /* U107 */
  const [sy, sm] = inv.snapshotDate.split("-").map(Number); inv = { ...inv, year: sy, month: sm };
  return upload("inventory_imports", "inventory_import_rows", {
    file_name: fileName, snapshot_year: inv.year, snapshot_month: inv.month, snapshot_date: inv.snapshotDate || null, raw_period_row_count: inv.rawPeriodRowCount, included_row_count: inv.includedRowCount,
    excluded_row_count: inv.excludedRowCount, item_count: inv.items.length, total_value: inv.totalValue, summary: { locations: inv.locations, excludedLocations: inv.excludedLocations },
  }, inv.items.map((x, i) => ({ source_row: i + 1, part_number: x.partNumber, normalized_part_number: x.normalizedPartNumber, uom: x.uom, quantity: x.quantity, inventory_value: x.value, payload: x })), 250, onProgress);
}

// ---------- Purchasing (Fishbowl PurchaseOrder.csv, two header rows) ----------
const PO_HEAD = ["Flag", "PONum", "Status", "VendorName", "VendorContact", "RemitToName", "RemitToAddress", "RemitToCity", "RemitToState", "RemitToZip", "RemitToCountry", "ShipToName", "DeliverToName", "ShipToAddress", "ShipToCity", "ShipToState", "ShipToZip", "ShipToCountry", "CarrierName", "CarrierService", "VendorSONum", "CustomerSONum", "CreatedDate", "CompletedDate", "ConfirmedDate", "FulfillmentDate", "IssuedDate", "Buyer", "ShippingTerms", "PaymentTerms", "FOB", "Note", "QuickBooksClassName", "LocationGroupName", "URL", "Phone", "Email"];
const money = (v: unknown) => { const t = Number(String(v || "").replace(/[$,\s]/g, "")); return Number.isFinite(t) ? t : 0; };
const usDate = (v: unknown) => {
  const t = String(v || "").trim(); if (!t) return null;
  const p = t.split(/[/-]/).map(Number); if (p.length !== 3 || p.some((x) => !Number.isFinite(x))) return null;
  const [m, d, y0] = p, y = y0 < 100 ? 2000 + y0 : y0, dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d ? null : `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};
/* Louis 2026-12-27: Fishbowl report "Purchase Order Summary" (Purchasing_Order.csv). Same payload as PurchaseOrder.csv so sync is unchanged.
   Rows: location group (col0 only) · PO head (col0 PO, col2 vendor, col9 "Status: …") · line (col0 part, col1 desc, col3 qty, col4 UOM,
   col5 unit cost, col6 line status, col7 due m/d/yy) · Sub Total / LG Total / Grand Total / print date rows are skipped. */
const PO_STATUS: Record<string, number> = { "bid request": 10, issued: 20, partial: 40, fulfilled: 60, "closed short": 70, void: 80 };
const signedMoney = (v: unknown) => { const t = String(v ?? "").trim(); const neg = /^\(.*\)$/.test(t); const n = money(t.replace(/[()]/g, "")); return neg ? -n : n; };
function parsePoSummary(n: string[][]) {
  const hi = n.findIndex((r) => (r[0] || "").trim() === "Part" && (r[1] || "").trim() === "Description" && (r[3] || "").trim() === "Ordered");
  if (hi < 0) throw new Error("Không thấy dòng tiêu đề Part, Description, Ordered của báo cáo Purchase Order Summary.");
  const rows: any[] = [], warnings: string[] = [], pos = new Set<string>();
  let po: any = null, line = 0, lg = "";
  n.slice(hi + 1).forEach((d, f) => {
    const src = hi + f + 2, s = (i: number) => String(d[i] ?? "").trim();
    const filled = d.map((x, i) => (String(x ?? "").trim() ? i : -1)).filter((i) => i >= 0);
    if (!filled.length) return;
    if (filled.length === 1 && filled[0] === 0) { lg = s(0); return; } /* location group (or the print-date row at the end) */
    const st = s(9).match(/^Status:\s*(.+)$/i);
    if (s(0) && !s(1) && s(2) && st) {
      const name = st[1].trim(), id = PO_STATUS[name.toLowerCase()];
      if (!id) warnings.push(`PO ${s(0)} (dòng ${src}) có trạng thái lạ "${name}".`);
      po = { poNumber: s(0), statusId: id || 0, poStatus: name, vendorName: s(2) || "(Missing supplier)", vendorContact: "", shipToName: "", locationGroup: lg, createdDate: null, completedDate: null, confirmedDate: null, scheduledReceiptDate: null, issuedDate: null, buyer: "", shippingTerms: "", paymentTerms: "", fob: "", poNote: "" };
      line = 0; pos.add(po.poNumber); return;
    }
    if (!s(0) || !s(6)) return; /* Sub Total / LG Total / Grand Total */
    if (!po) { warnings.push(`Dòng hàng ${src} không có PO cha nên bị bỏ qua.`); return; }
    line++;
    const ord = signedMoney(d[3]), price = signedMoney(d[5]), ls = s(6), lk = ls.toLowerCase(), due = usDate(d[7]);
    const ful = lk === "fulfilled" ? ord : 0, rem = lk === "entered" || lk === "partial" ? ord : 0;
    rows.push({ ...po, scheduledReceiptDate: due, sourceRow: src, itemLine: line, poItemTypeId: 10, partNumber: s(0), vendorPartNumber: "", description: s(1) || s(0), orderedQuantity: ord, fulfilledQuantity: ful, pickedQuantity: 0, remainingQuantity: rem, uom: s(4), unitPrice: price, remainingValue: rem * price, itemScheduledDate: due, lastFulfillmentDate: null, itemNote: "", itemClass: "", lineStatus: ls, ...(lk === "partial" ? { remainingQtyAssumed: true } : {}), sourceFormat: "Purchase Order Summary" });
  });
  if (!rows.length) throw new Error("Không tìm thấy dòng hàng PO nào trong báo cáo Purchase Order Summary.");
  const partial = rows.filter((r) => r.remainingQtyAssumed).length;
  if (partial) warnings.push(`${partial} dòng Partial: báo cáo không có số đã nhận nên tạm coi còn về đủ số đặt.`);
  return { rows, poCount: pos.size, warnings };
}
export async function parsePurchasingFile(file: File) {
  const n = await table(file);
  if (n.slice(0, 6).some((r) => (r[0] || "").trim() === "Purchase Order Summary")) return parsePoSummary(n);
  if (n.length < 3) throw new Error("PurchaseOrder.csv thiếu hai dòng tiêu đề bắt buộc.");
  if (!PO_HEAD.every((h, i) => n[0]?.[i] === h)) throw new Error("Dòng tiêu đề thứ nhất của PurchaseOrder.csv không đúng định dạng PO của Fishbowl.");
  if (n[1]?.[0] !== "Flag" || n[1]?.[1] !== "POItemTypeID" || n[1]?.[2] !== "PartNumber") throw new Error("Dòng tiêu đề thứ hai của PurchaseOrder.csv không đúng định dạng dòng hàng của Fishbowl.");
  const rows: any[] = [], warnings: string[] = [], pos = new Set<string>();
  let po: any = null, line = 0;
  n.slice(2).forEach((d, f) => {
    const src = f + 3, s = (i: number) => d[i]?.trim() || "";
    if (d[0] === "PO") {
      po = { poNumber: s(1), statusId: money(d[2]), vendorName: s(3) || "(Missing supplier)", vendorContact: s(4), shipToName: s(11), locationGroup: s(33), createdDate: usDate(d[22]), completedDate: usDate(d[23]), confirmedDate: usDate(d[24]), scheduledReceiptDate: usDate(d[25]), issuedDate: usDate(d[26]), buyer: s(27), shippingTerms: s(28), paymentTerms: s(29), fob: s(30), poNote: s(31) };
      line = 0; if (po.poNumber) pos.add(po.poNumber); return;
    }
    if (d[0] !== "Item") return;
    if (!po) { warnings.push(`Dòng hàng ${src} không có PO cha nên bị bỏ qua.`); return; }
    line++;
    const ord = money(d[4]), ful = money(d[5]), rem = Math.max(ord - ful, 0), price = money(d[8]);
    rows.push({ ...po, sourceRow: src, itemLine: line, poItemTypeId: money(d[1]), partNumber: s(2), vendorPartNumber: s(3), description: s(12) || s(2), orderedQuantity: ord, fulfilledQuantity: ful, pickedQuantity: money(d[6]), remainingQuantity: rem, uom: s(7), unitPrice: price, remainingValue: rem * price, itemScheduledDate: usDate(d[9]), lastFulfillmentDate: usDate(d[10]), itemNote: s(12), itemClass: s(13) });
  });
  if (!rows.length) throw new Error("Không tìm thấy dòng hàng PO nào của Fishbowl.");
  return { rows, poCount: pos.size, warnings };
}
export async function uploadPurchasing(fileName: string, p: Awaited<ReturnType<typeof parsePurchasingFile>>, onProgress?: (d: number, t: number) => void) {
  const dates = p.rows.flatMap((r) => [r.createdDate, r.scheduledReceiptDate, r.lastFulfillmentDate]).filter(Boolean).sort();
  return upload("purchase_order_imports", "purchase_order_rows", { file_name: fileName, row_count: p.rows.length, po_count: p.poCount, data_through_date: dates.at(-1) || null },
    p.rows.map((r) => ({ source_row: r.sourceRow, po_number: r.poNumber, source_status_id: r.statusId, scheduled_date: r.scheduledReceiptDate, payload: r })), 250, onProgress);
}

// ---------- BOM (BillOfMaterialsDetails.csv; Active BOMs whose finished good is Forecast-enabled) ----------
const BOM_HEAD = ["BOM NUMBER", "BOM DESCRIPTION", "BOM ACTIVE", "REVISION", "ITEM TYPE", "ITEM DESCRIPTION", "PART NUMBER", "QUANTITY", "UOM", "CONFIGURATION SORT ORDER"];
const bomKey = (b: string, r: string) => `${b}\u0000${r}`;
export async function parseBomFile(file: File, forecastParts: Set<string>) {
  const buf = await file.arrayBuffer(), n = await table(file);
  if (n.length < 2) throw new Error("File BOM không có dòng dữ liệu.");
  const col = new Map(n[0].map((h, i) => [h.trim(), i]));
  const miss = BOM_HEAD.filter((h) => !col.has(h));
  if (miss.length) throw new Error(`File BOM thiếu cột: ${miss.join(", ")}.`);
  const g = (r: string[], k: string) => String(r[col.get(k)!] ?? "").trim(), num = (v: string) => { const t = Number(v.replace(/,/g, "")); return Number.isFinite(t) ? t : 0; };
  const rows: any[] = [];
  let active = 0, notes = 0;
  n.slice(1).forEach((r, i) => {
    if (g(r, "BOM ACTIVE").toUpperCase() !== "TRUE") return;
    active++;
    const type = g(r, "ITEM TYPE");
    if (type === "Note") { notes++; return; }
    if (type !== "Finished Good" && type !== "Raw Good") return;
    const pn = g(r, "PART NUMBER"), q = num(g(r, "QUANTITY"));
    if (!pn || q <= 0) return;
    rows.push({ sourceRow: i + 2, bomNumber: g(r, "BOM NUMBER"), bomDescription: g(r, "BOM DESCRIPTION"), revision: g(r, "REVISION") || "0", itemType: type, itemDescription: g(r, "ITEM DESCRIPTION"), partNumber: pn, quantity: q, uom: g(r, "UOM"), sortOrder: num(g(r, "CONFIGURATION SORT ORDER")) });
  });
  const groups = new Map<string, any[]>();
  rows.forEach((r) => { const k = bomKey(r.bomNumber, r.revision); (groups.get(k) || groups.set(k, []).get(k)!).push(r); });
  const defs: { key: string; output: any; components: any[] }[] = [], excluded: any[] = [];
  groups.forEach((rs, key) => {
    const fg = rs.filter((r) => r.itemType === "Finished Good");
    if (fg.length !== 1) { excluded.push({ bomNumber: rs[0]?.bomNumber || "", revision: rs[0]?.revision || "", finishedGoods: fg.map((r) => r.partNumber), reason: fg.length > 1 ? "multiple_outputs" : "missing_output" }); return; }
    defs.push({ key, output: fg[0], components: rs.filter((r) => r.itemType === "Raw Good") });
  });
  const kept = defs.filter((d) => forecastParts.has(normPart(d.output.partNumber)));
  const keys = new Set(kept.map((d) => d.key));
  return {
    rows: rows.filter((r) => keys.has(bomKey(r.bomNumber, r.revision))), definitions: kept, excluded,
    sourceRowCount: n.length - 1, activeRowCount: active, noteRowCount: notes, allBomCount: defs.length, hash: await sha256(buf),
  };
}
export async function uploadBom(fileName: string, b: Awaited<ReturnType<typeof parseBomFile>>, onProgress?: (d: number, t: number) => void) {
  if (!b.rows.length || !b.definitions.length) throw new Error("Không có BOM Active nào khớp thành phẩm được bật Forecast trong Part Master.");
  return upload("bom_imports", "bom_import_rows", {
    file_name: fileName, source_row_count: b.sourceRowCount, active_row_count: b.activeRowCount, stored_row_count: b.rows.length, bom_count: b.definitions.length,
    output_count: new Set(b.definitions.map((d) => d.output.partNumber)).size, component_line_count: b.definitions.reduce((a, d) => a + d.components.length, 0),
    excluded_bom_count: b.excluded.length, excluded_boms: b.excluded, content_hash: b.hash || null,
  }, b.rows.map((o) => ({ source_row: o.sourceRow, bom_number: o.bomNumber, bom_description: o.bomDescription || null, revision: o.revision, item_type: o.itemType, item_description: o.itemDescription || null, part_number: o.partNumber, quantity: o.quantity, uom: o.uom, configuration_sort_order: o.sortOrder })), 250, onProgress);
}
