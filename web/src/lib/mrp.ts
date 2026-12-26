// Live MRP calculation (1:1 port of the old app: uC/D2 UOM match, W0e preferred supplier, Z0e line builder, t2e period engine, r2e monthly buckets).
import { api, readSession } from "./supabase";
import { normPn } from "./supplyCommon";
import type { PartRow } from "./partMaster";
import type { MaterialLine } from "./bom";
import type { PoRow } from "./purchasing";
import { ONGOING } from "./purchasing";
import type { InvSnap } from "../screens/supply/Inventory";

const UOM_ALIAS: Record<string, string> = { EACH: "EA", UNIT: "EA", UNITS: "EA", PCS: "EA", PC: "EA", LBS: "LB", POUND: "LB", POUNDS: "LB", YDS: "YD", YARD: "YD", YARDS: "YD", METRE: "M", METER: "M", METRES: "M", METERS: "M" };
const uomKey = (e: string) => { const t = String(e || "").trim().toUpperCase().replace(/\s+/g, " "); return UOM_ALIAS[t] || t; };
const sameUom = (a: string, b: string) => { const n = uomKey(a), r = uomKey(b); return !n || !r || n === r; };
const defaultLead = (s: string) => { const t = String(s || "").trim().toUpperCase(); return t.includes("HAVAS") || t.includes("ZEB") ? 90 : 30; };
const poDate = (e: PoRow) => e.issuedDate || e.scheduledReceiptDate || e.confirmedDate || e.createdDate || "";

export interface MrpPolicy { partNumber: string; normalizedPartNumber: string; leadTimeDays: number | null; moqQty: number | null; updatedAt?: string }
export async function loadPolicies(): Promise<MrpPolicy[]> {
  const r = await api<any[]>("/rest/v1/mrp_item_policies?select=part_number,normalized_part_number,lead_time_days,moq_qty,updated_at&order=normalized_part_number.asc");
  const num = (a: unknown) => { if (a == null || a === "") return null; const i = Number(a); return Number.isFinite(i) ? i : null; };
  return (r.data || []).map((a) => ({ partNumber: a.part_number, normalizedPartNumber: a.normalized_part_number, leadTimeDays: num(a.lead_time_days), moqQty: num(a.moq_qty), updatedAt: a.updated_at }));
}
export async function savePolicy(t: MrpPolicy): Promise<MrpPolicy> {
  const s = readSession();
  if (!s) throw new Error("Sign in with an authorized account before saving MRP parameters.");
  if (!t.normalizedPartNumber || !t.partNumber) throw new Error("The MRP Part Number is invalid.");
  if (t.leadTimeDays != null && (!Number.isInteger(t.leadTimeDays) || t.leadTimeDays < 0)) throw new Error("Lead time must be a non-negative whole number.");
  if (t.moqQty != null && (!Number.isFinite(t.moqQty) || t.moqQty < 0)) throw new Error("MOQ must be a non-negative number.");
  const r = await api<any[]>("/rest/v1/mrp_item_policies?on_conflict=normalized_part_number", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: { normalized_part_number: t.normalizedPartNumber, part_number: t.partNumber, lead_time_days: t.leadTimeDays, moq_qty: t.moqQty, updated_by: s.user.id, updated_at: new Date().toISOString() },
  });
  return { ...t, updatedAt: r.data?.[0]?.updated_at || new Date().toISOString() };
}

export interface MrpPeriod { key: string; demand: number; scheduledReceipt: number }
export interface MrpInput { itemCode: string; description: string; leadTimeDays: number; minimumOrderQuantity: number; openingOnHand: number; periods: MrpPeriod[] }
export interface MrpLine {
  key: string; partGroup: string; partNumber: string; description: string; uom: string; preferredSupplier: string; latestPurchaseDate: string | null;
  policy: MrpPolicy; policyComplete: boolean; openingOnHand: number; scheduledReceiptTotal: number; overduePoLines: number;
  demandUomMismatch: boolean; inventoryUomMismatch: boolean; purchaseOrderUomMismatch: boolean; unconvertedDemandQty: number; input: MrpInput;
}

function preferredSuppliers(rows: PoRow[]) {
  const t = new Map<string, { supplier: string; date: string | null; poNumber: string; sourceRow: number }>();
  rows.forEach((n) => {
    const r = normPn(n.partNumber);
    if (!r || !n.vendorName.trim()) return;
    const a = poDate(n), i = t.get(r);
    if (!i || a > (i.date || "") || (a === (i.date || "") && n.sourceRow > i.sourceRow)) t.set(r, { supplier: n.vendorName, date: a || null, poNumber: n.poNumber, sourceRow: n.sourceRow });
  });
  return t;
}

export function buildMrpLines({ demand, inventory, purchaseOrders, parts, policies, runMonth }: { demand: { targetMonths: string[]; lines: MaterialLine[] }; inventory: InvSnap | null; purchaseOrders: PoRow[]; parts: PartRow[]; policies: MrpPolicy[]; runMonth: string }): MrpLine[] {
  const months = demand.targetMonths.filter((s) => s >= runMonth), inRange = new Set(months), lastMonth = months.at(-1) || runMonth;
  const pm = new Map(parts.map((s) => [normPn(s.partNumber), s])), pol = new Map(policies.map((s) => [s.normalizedPartNumber, s])), pref = preferredSuppliers(purchaseOrders);
  const inv = new Map<string, InvSnap["items"]>();
  inventory?.items.forEach((s) => inv.set(s.normalizedPartNumber, [...(inv.get(s.normalizedPartNumber) || []), s]));
  const pos = new Map<string, PoRow[]>();
  purchaseOrders.forEach((s) => { const w = normPn(s.partNumber); pos.set(w, [...(pos.get(w) || []), s]); });
  const acc = new Map<string, { demandByMonth: Map<string, number>; line: MrpLine }>();
  demand.lines.forEach((S) => {
    const w = normPn(S.partNumber), O = pm.get(w), uom = O?.uom || S.uom || "—", C = pol.get(w), k = pref.get(w);
    const policy: MrpPolicy = { ...(C || { partNumber: O?.partNumber || S.partNumber, normalizedPartNumber: w, moqQty: null }), leadTimeDays: C?.leadTimeDays ?? defaultLead(k?.supplier || "") } as MrpPolicy;
    let N = acc.get(w);
    if (!N) {
      N = { demandByMonth: new Map(months.map((m) => [m, 0])), line: {
        key: w, partGroup: O?.partGroup || S.partGroup || "Chưa có CF-Part Group", partNumber: O?.partNumber || S.partNumber, description: O?.description || S.description || S.partNumber, uom,
        preferredSupplier: k?.supplier || "", latestPurchaseDate: k?.date || null, policy, policyComplete: policy.leadTimeDays != null && policy.moqQty != null,
        openingOnHand: 0, scheduledReceiptTotal: 0, overduePoLines: 0, demandUomMismatch: false, inventoryUomMismatch: false, purchaseOrderUomMismatch: false, unconvertedDemandQty: 0,
        input: { itemCode: O?.partNumber || S.partNumber, description: O?.description || S.description, leadTimeDays: policy.leadTimeDays ?? 0, minimumOrderQuantity: policy.moqQty ?? 0, openingOnHand: 0, periods: months.map((m) => ({ key: m, demand: 0, scheduledReceipt: 0 })) },
      } };
      acc.set(w, N);
    }
    const ok = sameUom(S.uom, N.line.uom);
    if (!ok) N.line.demandUomMismatch = true;
    S.cells.forEach((c) => { if (!inRange.has(c.month)) return; if (ok) N!.demandByMonth.set(c.month, (N!.demandByMonth.get(c.month) || 0) + c.qty); else N!.line.unconvertedDemandQty += c.qty; });
  });
  acc.forEach((S, w) => {
    const O = S.line, E = inv.get(w) || [], C = E.filter((T) => sameUom(T.uom, O.uom));
    O.openingOnHand = C.reduce((t, n) => t + n.quantity, 0);
    O.inventoryUomMismatch = E.length > C.length;
    const k = new Map(months.map((m) => [m, 0]));
    (pos.get(w) || []).filter((T) => ONGOING.has(T.statusId) && T.remainingQuantity > 0).forEach((T) => {
      if (!sameUom(T.uom, O.uom)) { O.purchaseOrderUomMismatch = true; return; }
      const N = T.scheduledReceiptDate?.slice(0, 7) || "";
      if (!N) return;
      const P = N < runMonth ? runMonth : N;
      if (N < runMonth) O.overduePoLines += 1;
      if (!(P > lastMonth || !inRange.has(P))) k.set(P, (k.get(P) || 0) + T.remainingQuantity);
    });
    O.input = { ...O.input, leadTimeDays: O.policy.leadTimeDays ?? 0, minimumOrderQuantity: O.policy.moqQty ?? 0, openingOnHand: O.openingOnHand, periods: months.map((m) => ({ key: m, demand: S.demandByMonth.get(m) || 0, scheduledReceipt: k.get(m) || 0 })) };
    O.scheduledReceiptTotal = O.input.periods.reduce((t, n) => t + (n.scheduledReceipt || 0), 0);
  });
  return [...acc.values()].map((x) => x.line).filter((s) => s.input.periods.some((p) => (p.demand || 0) > 0))
    .sort((a, b) => a.partGroup.localeCompare(b.partGroup, undefined, { numeric: true, sensitivity: "base" }) || a.partNumber.localeCompare(b.partNumber, undefined, { numeric: true, sensitivity: "base" }));
}

export interface MrpConfig { reviewPeriodDays: number; startPeriodIndex: number; missingForecastPolicy: "zero"; serviceFactorZ: number; forecastErrorPct: number; leadTimeSigmaDays: number }
export interface Projection { periodIndex: number; periodKey: string; startDay: number; endDay: number; days: number; canReceiveNewOrder: boolean; demand: number; demandWasInferred: boolean; scheduledReceipt: number; projectedBeforePlannedReceipt: number; rawPlannedReceipt: number; finalPlannedReceipt: number; emergencyShortage: number; endingOnHand: number }
export interface MrpResult {
  itemCode: string; protectionPeriodDays: number; planningHorizonPeriods: number; grossRequirement: number; averageMonthlyDemand: number; demandDuringLeadTime: number; forecastUncertainty: number; leadTimeUncertainty: number;
  safetyStock: number; openingOnHand: number; scheduledReceiptTotal: number; rawNetRequirement: number; plannedOrderQuantity: number; plannedReceipts: { periodIndex: number; periodKey: string; startDay: number; quantity: number }[];
  projections: Projection[]; emergencyShortage: number; hasInferredForecast: boolean; wasRoundedByLotRules: boolean;
}
const nz = (e: number) => (Number.isFinite(e) ? Math.max(0, e) : 0);
function periodDemand(e: MrpInput, t: number) {
  const r = e.periods[t]?.demand;
  if (r != null && Number.isFinite(r)) return { value: nz(r), inferred: false };
  return { value: 0, inferred: true };
}
function demandOver(e: MrpInput, t: MrpConfig, days: number) {
  const r = Math.floor(days / 30), a = days - r * 30;
  let total = 0, inferred = false;
  for (let u = 0; u < r; u += 1) { const d = periodDemand(e, t.startPeriodIndex + u); total += d.value; inferred ||= d.inferred; }
  if (a > 0) { const u = periodDemand(e, t.startPeriodIndex + r); total += u.value * (a / 30); inferred ||= u.inferred; }
  return { total, inferred };
}
function segments(e: MrpInput, t: MrpConfig, n: number) {
  const r = new Set([0, n]);
  for (let i = 30; i < n; i += 30) r.add(i);
  if (e.leadTimeDays > 0 && e.leadTimeDays < n) r.add(e.leadTimeDays);
  const a = [...r].sort((i, l) => i - l);
  return a.slice(0, -1).map((i, l) => {
    const u = a[l + 1], d = i % 30, f = t.startPeriodIndex + Math.floor(i / 30);
    return { periodIndex: f, periodKey: e.periods[f]?.key ?? `P${f + 1}`, startDay: d + 1, endDay: d + (u - i), days: u - i, canReceiveNewOrder: i >= e.leadTimeDays };
  });
}
export function runMrp(e: MrpInput, t: MrpConfig): MrpResult {
  if (e.leadTimeDays < 0) throw new Error("Lead time cannot be negative.");
  const n = t.reviewPeriodDays + e.leadTimeDays, r = Math.ceil(n / 30), a = demandOver(e, t, n), i = demandOver(e, t, e.leadTimeDays), l = n / 30;
  const u = l > 0 ? a.total / l : 0, d = l > 0 ? ((t.forecastErrorPct / 100) * a.total) / Math.sqrt(l) : 0, f = (u / 30) * t.leadTimeSigmaDays, p = t.serviceFactorZ * Math.sqrt(d ** 2 + f ** 2);
  const seen = new Set<number>();
  let g = nz(e.openingOnHand);
  const y: Projection[] = segments(e, t, n).map((C) => {
    const k = periodDemand(e, C.periodIndex), T = seen.has(C.periodIndex) ? 0 : nz(e.periods[C.periodIndex]?.scheduledReceipt ?? 0);
    seen.add(C.periodIndex);
    const N = k.value * (C.days / 30);
    g += T - N;
    const P = g;
    let _ = 0;
    if (C.canReceiveNewOrder && g < p) { _ = p - g; g += _; }
    let z = 0;
    if (g < 0) { z = -g; g = 0; }
    return { ...C, demand: N, demandWasInferred: k.inferred, scheduledReceipt: T, projectedBeforePlannedReceipt: P, rawPlannedReceipt: _, finalPlannedReceipt: 0, emergencyShortage: z, endingOnHand: g };
  });
  const x = y.reduce((C, k) => C + k.rawPlannedReceipt, 0), S = y.filter((C) => C.rawPlannedReceipt > 0);
  if (S.length) {
    S.forEach((T) => { T.finalPlannedReceipt = T.rawPlannedReceipt; });
    const C = Math.max(x, nz(e.minimumOrderQuantity)), k = S.reduce((T, N) => T + N.finalPlannedReceipt, 0);
    if (k < C) S[0].finalPlannedReceipt += C - k;
  }
  let w = 0;
  y.forEach((C) => { w += C.finalPlannedReceipt - C.rawPlannedReceipt; C.endingOnHand += w; });
  const O = S.map((C) => ({ periodIndex: C.periodIndex, periodKey: C.periodKey, startDay: C.startDay, quantity: C.finalPlannedReceipt })), E = O.reduce((C, k) => C + k.quantity, 0);
  return {
    itemCode: e.itemCode, protectionPeriodDays: n, planningHorizonPeriods: r, grossRequirement: a.total, averageMonthlyDemand: u, demandDuringLeadTime: i.total, forecastUncertainty: d, leadTimeUncertainty: f, safetyStock: p,
    openingOnHand: nz(e.openingOnHand), scheduledReceiptTotal: y.reduce((C, k) => C + k.scheduledReceipt, 0), rawNetRequirement: x, plannedOrderQuantity: E, plannedReceipts: O, projections: y,
    emergencyShortage: y.reduce((C, k) => C + k.emergencyShortage, 0), hasInferredForecast: a.inferred || i.inferred || y.some((C) => C.demandWasInferred), wasRoundedByLotRules: E > x + 1e-6 && x > 0,
  };
}
const addMonth = (e: string, t: number) => { const [n, r] = e.split("-").map(Number); const a = new Date(Date.UTC(n, r - 1 + t, 1)); return `${a.getUTCFullYear()}-${String(a.getUTCMonth() + 1).padStart(2, "0")}`; };
export function monthlyBuckets(e: MrpResult, t: MrpInput) {
  const n = t.periods[0]?.key || e.projections[0]?.periodKey;
  if (!n) return [];
  let r = e.openingOnHand;
  return Array.from({ length: 12 }, (_, i) => addMonth(n, i)).map((a) => {
    const i = e.projections.filter((m) => m.periodKey === a), l = t.periods.find((m) => m.key === a);
    if (i.length) {
      const m = i[0], g = i.at(-1)!;
      const y = { periodKey: a, opening: m.projectedBeforePlannedReceipt + m.demand - m.scheduledReceipt, scheduledReceipt: i.reduce((x, S) => x + S.scheduledReceipt, 0), demand: i.reduce((x, S) => x + S.demand, 0), plannedReceipt: i.reduce((x, S) => x + S.finalPlannedReceipt, 0), emergencyShortage: i.reduce((x, S) => x + S.emergencyShortage, 0), ending: g.endingOnHand };
      r = y.ending; return y;
    }
    const u = Math.max(0, l?.scheduledReceipt || 0), d = Math.max(0, l?.demand || 0), f = r + u - d;
    const p = { periodKey: a, opening: r, scheduledReceipt: u, demand: d, plannedReceipt: 0, emergencyShortage: Math.max(0, -f), ending: Math.max(0, f) };
    r = p.ending; return p;
  });
}
