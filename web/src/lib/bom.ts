// BOM snapshot, MRP BOM choices and level-one material demand, ported from legacy Mf / K4 / V4 / ife / og / aI / Vpe / Qm / q0e / FI.
import { api, readSession, restAll } from "./supabase";
import type { PartRow } from "./partMaster";
import type { ForecastLine } from "./forecastPlan";
import { normPn } from "./supplyCommon";
import { loc } from "./i18n";

export interface BomRow { sourceRow: number; bomNumber: string; bomDescription: string; revision: string; itemType: string; itemDescription: string; partNumber: string; quantity: number; uom: string; sortOrder: number }
export interface BomDef { key: string; bomNumber: string; bomDescription: string; revision: string; output: BomRow; components: BomRow[] }
export interface BomMeta { importId: string; fileName: string; storedRowCount: number; bomCount: number; outputCount: number; excludedBomCount: number; excludedBoms: { bomNumber: string; revision: string; finishedGoods: string[] }[]; revision: number; updatedAt: string }
export interface BomSelection { outputPartNumber: string; bomNumber: string; revision: string; updatedAt?: string }
export const bomKey = (b: string, r: string) => `${b}\u001f${r}`;

export async function loadBomMeta(): Promise<BomMeta | null> {
  const r = await api<any[]>("/rest/v1/bom_imports?select=id,file_name,stored_row_count,bom_count,output_count,excluded_bom_count,excluded_boms,imported_at&import_status=eq.complete&order=imported_at.desc&limit=25", { headers: { Prefer: "count=exact", Range: "0-24" } });
  const revision = Math.max(1, Number((r.headers.get("content-range") || "").split("/").pop()) || 0);
  const a = (r.data || []).find((x) => x.id && Number(x.stored_row_count) > 0);
  if (!a) return null;
  return { importId: a.id, fileName: a.file_name, storedRowCount: Number(a.stored_row_count) || 0, bomCount: Number(a.bom_count) || 0, outputCount: Number(a.output_count) || 0, excludedBomCount: Number(a.excluded_bom_count) || 0, excludedBoms: Array.isArray(a.excluded_boms) ? a.excluded_boms : [], revision, updatedAt: a.imported_at };
}
const bomRowsCache = new Map<string, Promise<BomRow[]>>();
/** BOM rows of one import never change, so they are kept in memory per import id (Speed, Louis 2026-12-27). */
export function loadBomRows(meta: BomMeta): Promise<BomRow[]> {
  const k = `${meta.importId}|${meta.storedRowCount}`;
  let p = bomRowsCache.get(k);
  if (!p) { p = fetchBomRows(meta); bomRowsCache.set(k, p); p.catch(() => bomRowsCache.delete(k)); }
  return p;
}
async function fetchBomRows(meta: BomMeta): Promise<BomRow[]> {
  const raw = await restAll<any>(`bom_import_rows?select=source_row,bom_number,bom_description,revision,item_type,item_description,part_number,quantity,uom,configuration_sort_order&import_id=eq.${encodeURIComponent(meta.importId)}&order=source_row.asc`, meta.storedRowCount);
  if (raw.length !== meta.storedRowCount) throw new Error("The latest BOM snapshot did not pass row-count verification.");
  return raw.map((u) => ({ sourceRow: u.source_row, bomNumber: u.bom_number, bomDescription: u.bom_description || "", revision: u.revision, itemType: u.item_type, itemDescription: u.item_description || "", partNumber: u.part_number, quantity: Number(u.quantity), uom: u.uom, sortOrder: Number(u.configuration_sort_order) || 0 }));
}
export async function loadSelections(): Promise<BomSelection[]> {
  const r = await api<any[]>("/rest/v1/bom_mrp_selections?select=output_part_number,bom_number,revision,updated_at&order=output_part_number.asc");
  return (r.data || []).map((x) => ({ outputPartNumber: x.output_part_number, bomNumber: x.bom_number, revision: x.revision, updatedAt: x.updated_at }));
}
export async function saveSelection(s: BomSelection) {
  const at = new Date().toISOString();
  await api("/rest/v1/bom_mrp_selections?on_conflict=output_part_number", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: { output_part_number: s.outputPartNumber, bom_number: s.bomNumber, revision: s.revision, selected_by: readSession()?.user.id, selected_at: at, updated_at: at },
  });
}
/** One definition per BOM number + revision with exactly one finished good (legacy og). */
export function buildDefinitions(rows: BomRow[]) {
  const g = new Map<string, BomRow[]>();
  rows.forEach((r) => { const k = bomKey(r.bomNumber, r.revision); const l = g.get(k) || []; l.push(r); g.set(k, l); });
  const definitions: BomDef[] = [], excluded: { bomNumber: string; revision: string; finishedGoods: string[] }[] = [];
  g.forEach((rs, key) => {
    const fg = rs.filter((r) => r.itemType === "Finished Good");
    if (fg.length !== 1) { excluded.push({ bomNumber: rs[0]?.bomNumber || "", revision: rs[0]?.revision || "", finishedGoods: fg.map((r) => r.partNumber) }); return; }
    definitions.push({ key, bomNumber: rs[0].bomNumber, bomDescription: rs[0].bomDescription, revision: rs[0].revision, output: fg[0], components: rs.filter((r) => r.itemType === "Raw Good").sort((a, b) => a.sortOrder - b.sortOrder || a.sourceRow - b.sourceRow) });
  });
  definitions.sort((a, b) => a.output.partNumber.localeCompare(b.output.partNumber, undefined, { numeric: true }) || a.bomNumber.localeCompare(b.bomNumber, undefined, { numeric: true }) || a.revision.localeCompare(b.revision, undefined, { numeric: true }));
  return { definitions, excluded };
}
export function byOutput(defs: BomDef[]) { const m = new Map<string, BomDef[]>(); defs.forEach((d) => { const l = m.get(d.output.partNumber) || []; l.push(d); m.set(d.output.partNumber, l); }); return m; }
/** Parts that are both a BOM output and a component of another BOM (legacy Vpe). */
export function multilevel(defs: BomDef[]) {
  const out = byOutput(defs), used = new Map<string, BomDef[]>();
  defs.forEach((d) => new Set(d.components.map((c) => c.partNumber)).forEach((p) => { const l = used.get(p) || []; l.push(d); used.set(p, l); }));
  return [...out.entries()].filter(([p]) => used.has(p)).map(([p, child]) => ({ partNumber: p, childBoms: child, parentBoms: used.get(p) || [] })).sort((a, b) => a.partNumber.localeCompare(b.partNumber, undefined, { numeric: true }));
}
/** Repeated component lines of one BOM summed per part + UOM (legacy Qm). */
export function mergedComponents(d: BomDef) {
  const m = new Map<string, BomRow & { lineCount: number }>();
  d.components.forEach((c) => { const k = `${c.partNumber}\u001f${c.uom}`, a = m.get(k); if (a) { a.quantity += c.quantity; a.lineCount += 1; } else m.set(k, { ...c, lineCount: 1 }); });
  return [...m.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.partNumber.localeCompare(b.partNumber));
}
const nfs: Record<string, Intl.NumberFormat> = {};
export const fmtUsage = (v: number) => (nfs[loc()] ||= new Intl.NumberFormat(loc(), { minimumFractionDigits: 0, maximumFractionDigits: 10, useGrouping: true })).format(v);

/** The BOM used for MRP: the only one, or the chosen one (legacy q0e). */
export function chosenBom(pn: string, defs: BomDef[], sel: Map<string, BomSelection>) {
  if (defs.length === 1) return defs[0];
  const s = sel.get(normPn(pn)); if (!s) return undefined;
  return defs.find((d) => d.key === bomKey(s.bomNumber, s.revision));
}
export interface MaterialSource { finishedGoodPartNumber: string; finishedGoodDescription: string; bomNumber: string; revision: string; usagePerFinishedUnit: number; finishedGoodQty: Record<string, number>; materialQty: Record<string, number> }
export interface MaterialLine { key: string; partGroup: string; partNumber: string; description: string; uom: string; cells: { month: string; qty: number; kind: "actual" | "forecast" }[]; sources: MaterialSource[] }
/** Level-one material demand from the forecast lines (legacy FI). */
export function materialDemand(plan: { cutoffMonth: string; runningMonth?: string; targetMonths: string[]; lines: ForecastLine[] }, defs: BomDef[], selections: BomSelection[], parts: PartRow[]) {
  const outs = new Map<string, BomDef[]>();
  defs.forEach((d) => { const k = normPn(d.output.partNumber); outs.set(k, [...(outs.get(k) || []), d]); });
  const sel = new Map(selections.map((s) => [normPn(s.outputPartNumber), s]));
  const pm = new Map(parts.map((p) => [normPn(p.partNumber), p]));
  const missing = new Set<string>(), needChoice = new Set<string>(), linked = new Set<string>(), mats = new Map<string, MaterialLine>();
  for (const g of plan.lines) {
    if (!g.cells.some((c) => c.qty > 0)) continue;
    const k = normPn(g.partNumber), list = outs.get(k) || [];
    if (!list.length) { missing.add(g.partNumber); continue; }
    const b = chosenBom(g.partNumber, list, sel);
    if (!b) { needChoice.add(g.partNumber); continue; }
    linked.add(k);
    const per = b.output.quantity || 1;
    for (const c of mergedComponents(b)) {
      const ck = normPn(c.partNumber), key = `${ck}\u001f${c.uom}`, p = pm.get(ck);
      let line = mats.get(key);
      if (!line) {
        line = { key, partGroup: p?.partGroup || "Chưa có CF-Part Group", partNumber: c.partNumber, description: p?.description || c.itemDescription || c.partNumber, uom: c.uom || p?.uom || "—", cells: plan.targetMonths.map((m) => ({ month: m, qty: 0, kind: m <= plan.cutoffMonth ? "actual" : "forecast" })), sources: [] };
        mats.set(key, line);
      }
      const usage = c.quantity / per;
      const src: MaterialSource = { finishedGoodPartNumber: g.partNumber, finishedGoodDescription: g.description, bomNumber: b.bomNumber, revision: b.revision, usagePerFinishedUnit: usage, finishedGoodQty: {}, materialQty: {} };
      for (const m of plan.targetMonths) {
        const fc = g.cells.find((x) => x.month === m), q = fc?.qty || 0, mq = q * usage;
        src.finishedGoodQty[m] = q; src.materialQty[m] = mq;
        const cell = line.cells.find((x) => x.month === m)!; cell.qty += mq; if (fc?.kind === "forecast") cell.kind = "forecast";
      }
      line.sources.push(src);
    }
  }
  const lines = [...mats.values()].filter((l) => l.cells.some((c) => c.qty > 0)).sort((a, b) => a.partGroup.localeCompare(b.partGroup, undefined, { numeric: true }) || a.partNumber.localeCompare(b.partNumber, undefined, { numeric: true }));
  const sortN = (s: Set<string>) => [...s].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return { cutoffMonth: plan.cutoffMonth, runningMonth: plan.runningMonth || "", targetMonths: plan.targetMonths, lines, linkedFinishedGoods: linked.size, missingBomPartNumbers: sortN(missing), selectionRequiredPartNumbers: sortN(needChoice) };
}
