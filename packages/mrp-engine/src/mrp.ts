// MRP with one lead time per supplier (declared by the planner, overridable per item).
//
// For each receipt month m (goods needed in OUR warehouse on needDate):
//   arrivalDate = needDate − bufferDays (optional, default 0)
//   orderByDate = arrivalDate − leadTimeDays
// Zones, relative to runDate and nextCycle = runDate + cycleDays:
//   orderBy < runDate    → locked    (too late to order; only open POs; shortage → expedite)
//   orderBy < nextCycle  → firm      (PO placed this cycle = nearest order month)
//   otherwise            → reference (forecast sent to the supplier for the following months)
// Material buying is the supplier's own risk (contract term), so it is not modelled.

import { applyBundles } from "./bundle.ts";
import { addDays, addMonths, daysInMonth, monthDate, monthOf, monthRange } from "./dates.ts";
import type {
  ItemMonthPlan,
  ItemPlan,
  MrpAlert,
  MrpInput,
  MrpResult,
  MrpSettings,
  Month,
  PreviousPlanLine,
  ResolvedPolicy,
  SupplierDefaults,
  SupplierItemPolicy,
  Zone,
} from "./types.ts";
import { buildSupplierPlans } from "./supplierPlan.ts";

export const DEFAULT_SETTINGS: Omit<MrpSettings, "runDate" | "cycle"> = {
  cycleDays: 30,
  horizonMonths: 13,
  needDay: 1,
  demandRule: "max",
  backorders: true,
  excessCoverMonths: 3,
};

const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const pick = <T>(v: T | null | undefined, fallback: T): T => (v === null || v === undefined ? fallback : v);

export function resolvePolicy(
  sup: SupplierDefaults,
  pol: SupplierItemPolicy,
  avgMonthlyDemand: number,
  errorStdDev: number | null,
): ResolvedPolicy {
  const leadTimeDays = pick(pol.leadTimeDays, sup.leadTimeDays);
  const bufferDays = pick(pol.bufferDays, pick(sup.bufferDays, 0));
  return {
    leadTimeDays,
    bufferDays,
    moqQty: Math.max(0, pick(pol.moqQty, 0)),
    orderMultiple: Math.max(0, pick(pol.orderMultiple, 0)),
    safetyStockQty: safetyStockQty(pol, avgMonthlyDemand, errorStdDev, leadTimeDays + bufferDays),
    unitCbm: pick(pol.unitCbm, null),
    unitCost: pick(pol.unitCost, null),
  };
}

/** Safety stock; L = lead time + buffer. */
export function safetyStockQty(
  pol: SupplierItemPolicy,
  avgMonthlyDemand: number,
  errorStdDev: number | null,
  leadTimeDays: number,
): number {
  const ss = pol.safetyStock;
  if (!ss) return 0;
  if (ss.method === "fixed") return Math.max(0, ss.qty);
  if (ss.method === "days_of_cover") return Math.ceil((avgMonthlyDemand / 30) * ss.days);
  const sigmaMonth =
    errorStdDev ?? (ss.forecastErrorPct != null ? (ss.forecastErrorPct / 100) * avgMonthlyDemand : 0);
  const demandPart = sigmaMonth ** 2 * (leadTimeDays / 30);
  const ltPart = ((avgMonthlyDemand / 30) * ss.leadTimeSigmaDays) ** 2;
  return Math.ceil(ss.serviceZ * Math.sqrt(demandPart + ltPart));
}

export function lotSize(net: number, moq: number, multiple: number): number {
  if (net <= 1e-9) return 0;
  let q = Math.max(net, moq);
  if (multiple > 0) q = Math.ceil(q / multiple - 1e-9) * multiple;
  else q = Math.ceil(q - 1e-9);
  return q;
}

export interface ScheduleDates {
  needDate: string;
  arrivalDate: string;
  orderByDate: string;
  zone: Zone;
}

export function scheduleMonth(
  m: Month,
  p: { leadTimeDays: number; bufferDays?: number | null },
  s: Pick<MrpSettings, "runDate" | "cycleDays" | "needDay">,
): ScheduleDates {
  const needDate = monthDate(m, s.needDay);
  const arrivalDate = addDays(needDate, -(p.bufferDays ?? 0));
  const orderByDate = addDays(arrivalDate, -p.leadTimeDays);
  const nextCycle = addDays(s.runDate, s.cycleDays);
  const zone: Zone = orderByDate < s.runDate ? "locked" : orderByDate < nextCycle ? "firm" : "reference";
  return { needDate, arrivalDate, orderByDate, zone };
}

function key(...parts: string[]) {
  return parts.join("|");
}

export function runMrp(input: MrpInput): MrpResult {
  input = applyBundles(input);
  const s: MrpSettings = { ...DEFAULT_SETTINGS, ...input.settings };
  const runMonth = monthOf(s.runDate);
  const months = monthRange(runMonth, addMonths(runMonth, s.horizonMonths - 1));
  const nextCycleDate = addDays(s.runDate, s.cycleDays);
  const alerts: MrpAlert[] = [];
  // BOM rule (Louis 2026-12-27): one version → used; several → only the planner's selection; never guess.
  for (const b of input.bomIssues ?? []) {
    const qty = Math.ceil(b.qty - 1e-9);
    alerts.push({
      type: b.status === "needs_selection" ? "bom_needs_selection" : "missing_bom",
      severity: "high",
      itemCode: b.itemCode,
      supplierCode: null,
      month: b.firstMonth,
      qty,
      message: b.status === "btp_incomplete"
        ? `${b.itemCode}: collection chọn đặt BTP từ Havas nhưng BOM BTP thiếu Cover hoặc Foam Box; MRP vẫn đặt Havas theo BOM này (forecast ${qty}). Cần kiểm tra/bổ sung BOM đặt BTP từ HV.`
        : b.status === "missing_route_bom"
        ? b.route === "havas_btp"
          ? `${b.itemCode}: collection chọn đặt BTP từ Havas nhưng chưa có BOM đặt BTP từ HV, nên vật tư của mã này (forecast ${qty}) chưa được tính. Cần bổ sung BOM đặt BTP từ HV.`
          : `${b.itemCode}: collection chọn tự sản xuất tại AS nhưng chưa có BOM sản xuất tại AS, nên vật tư của mã này (forecast ${qty}) chưa được tính. Cần bổ sung BOM sản xuất tại AS.`
        : b.status === "missing"
        ? `${b.itemCode}: có forecast (${qty}) nhưng chưa có BOM, nên vật tư của mã này chưa được tính. Cần khai báo BOM.`
        : `${b.itemCode}: có ${b.versions ?? "nhiều"} phiên bản BOM nhưng chưa chọn bản dùng cho MRP, nên vật tư của mã này (forecast ${qty}) chưa được tính. Cần chọn BOM.`,
    });
  }

  const suppliers = new Map(input.suppliers.map((x) => [x.supplierCode, x]));

  // One plan per item: preferred policy, else the first one — and then say so (U112).
  const policyByItem = new Map<string, SupplierItemPolicy>();
  const supsByItem = new Map<string, { codes: string[]; preferred: number }>();
  for (const p of input.policies) {
    const cur = policyByItem.get(p.itemCode);
    if (!cur || (p.isPreferred && !cur.isPreferred)) policyByItem.set(p.itemCode, p);
    const g = supsByItem.get(p.itemCode) ?? { codes: [], preferred: 0 };
    if (!g.codes.includes(p.supplierCode)) g.codes.push(p.supplierCode);
    if (p.isPreferred) g.preferred++;
    supsByItem.set(p.itemCode, g);
  }

  const fc = new Map<string, number>();
  const fcPre = new Map<string, number>(); // lines already prorated for the run month
  for (const f of input.forecast) {
    const t = f.prorated && f.month === runMonth ? fcPre : fc;
    t.set(key(f.itemCode, f.month), (t.get(key(f.itemCode, f.month)) ?? 0) + f.qty);
  }
  const so = new Map<string, number>();
  for (const f of input.openSales ?? []) so.set(key(f.itemCode, f.month), (so.get(key(f.itemCode, f.month)) ?? 0) + f.qty);
  const acc = new Map((input.forecastAccuracy ?? []).map((a) => [a.itemCode, a]));
  const inv = new Map<string, number>();
  for (const i of input.inventory) {
    const avail = i.onHandQty - (i.allocatedQty ?? 0) - (i.qualityHoldQty ?? 0);
    inv.set(i.itemCode, (inv.get(i.itemCode) ?? 0) + avail);
  }
  const receipts = new Map<string, number>();
  for (const po of input.openPurchases) {
    if (po.openQty <= 0) continue;
    const m = po.etaDate < s.runDate ? runMonth : monthOf(po.etaDate); // overdue → expected now
    if (!po.displayOnly) receipts.set(key(po.itemCode, m), (receipts.get(key(po.itemCode, m)) ?? 0) + po.openQty);
    if (po.etaDate < s.runDate && !po.nettingOnly) {
      alerts.push({
        type: "expedite",
        severity: "medium",
        itemCode: po.itemCode,
        supplierCode: po.supplierCode,
        month: runMonth,
        qty: po.openQty,
        message: `PO ${po.poNumber} quá ngày về dự kiến (${po.etaDate}), còn ${po.openQty} chưa nhận. Cần NCC xác nhận ETA mới.`,
      });
    }
  }
  const prev = latestPrevious(input.previousPlan ?? []);

  const itemCodes = new Set<string>([
    ...input.forecast.map((f) => f.itemCode),
    ...(input.openSales ?? []).map((f) => f.itemCode),
    ...input.policies.map((p) => p.itemCode),
  ]);

  const firstMonthFraction = (() => {
    const dim = daysInMonth(runMonth);
    return (dim - Number(s.runDate.slice(8, 10)) + 1) / dim;
  })();

  const items: ItemPlan[] = [];
  for (const itemCode of [...itemCodes].sort()) {
    const demandOf = (m: Month) => {
      let f = fc.get(key(itemCode, m)) ?? 0;
      // only the rest of the current month, rounded UP to whole units (Louis 2026-12-28: no decimals)
      if (m === runMonth) f = Math.ceil(f * firstMonthFraction - 1e-9) + (fcPre.get(key(itemCode, m)) ?? 0);
      const o = so.get(key(itemCode, m)) ?? 0;
      return { f, o, gross: s.demandRule === "max" ? Math.max(f, o) : f + o };
    };
    const future = months.slice(1).map((m) => demandOf(m).gross);
    const avgMonthlyDemand = future.length ? future.reduce((a, b) => a + b, 0) / future.length : 0;

    const pol = policyByItem.get(itemCode);
    const sup = pol ? suppliers.get(pol.supplierCode) : undefined;
    if (!pol || !sup) {
      if (avgMonthlyDemand > 0)
        alerts.push({
          type: "missing_policy",
          severity: "high",
          itemCode,
          supplierCode: pol?.supplierCode ?? null,
          month: null,
          qty: null,
          message: `Mã ${itemCode} có nhu cầu nhưng chưa gán NCC (chính sách mua: MOQ, bội số...).`,
        });
      continue;
    }
    const sg = supsByItem.get(itemCode);
    if (sg && sg.codes.length > 1 && sg.preferred === 0 && avgMonthlyDemand > 0) {
      const names = sg.codes.map((c) => suppliers.get(c)?.supplierName ?? c);
      alerts.push({
        type: "supplier_needs_selection",
        severity: "high",
        itemCode,
        supplierCode: sup.supplierCode,
        month: null,
        qty: null,
        message: `${itemCode}: có ${sg.codes.length} NCC (${names.join(", ")}) nhưng chưa chọn NCC chính; đang tạm tính theo ${sup.supplierName}. Cần chọn NCC chính.`,
      });
    }
    const lt = pick(pol.leadTimeDays, sup.leadTimeDays);
    if (!(lt > 0)) {
      if (avgMonthlyDemand > 0)
        alerts.push({
          type: "missing_lead_time",
          severity: "high",
          itemCode,
          supplierCode: sup.supplierCode,
          month: null,
          qty: null,
          message: `Mã ${itemCode}: NCC ${sup.supplierName} chưa khai báo leadtime.`,
        });
      continue;
    }

    const policy = resolvePolicy(sup, pol, avgMonthlyDemand, acc.get(itemCode)?.errorStdDev ?? null);
    const opening = inv.get(itemCode) ?? 0;
    let proj = opening;
    const rows: ItemMonthPlan[] = [];

    for (const m of months) {
      const d = scheduleMonth(m, policy, s);
      const { f, o, gross } = demandOf(m);
      const sched = receipts.get(key(itemCode, m)) ?? 0;
      const before = proj + sched - gross;
      let net = 0;
      let planned = 0;
      if (d.zone !== "locked" && before < policy.safetyStockQty) {
        net = policy.safetyStockQty - before;
        planned = lotSize(net, policy.moqQty, policy.orderMultiple);
      }
      let end = before + planned;
      let shortage = 0;
      if (end < 0) {
        shortage = -end;
        if (!s.backorders) end = 0;
      }
      const pv = prev.get(key(sup.supplierCode, itemCode, m));
      const previousQty = pv ? pv.qty : null;
      const changePct =
        previousQty === null ? null : previousQty > 0 ? (planned - previousQty) / previousQty : planned > 0 ? 1 : 0;
      rows.push({
        month: m,
        zone: d.zone,
        needDate: d.needDate,
        arrivalDate: d.arrivalDate,
        orderByDate: d.orderByDate,
        grossDemand: round(gross),
        forecastQty: round(f),
        openSalesQty: round(o),
        scheduledReceipts: sched,
        projectedBeforePlan: round(before),
        netRequirement: round(net),
        plannedReceipt: planned,
        projectedEnd: round(end),
        safetyStock: policy.safetyStockQty,
        shortage: round(shortage),
        previousQty,
        previousZone: (pv?.zone as Zone | undefined) ?? null,
        changePct: changePct === null ? null : round(changePct),
      });
      proj = end;

      const maxStock = policy.safetyStockQty + s.excessCoverMonths * avgMonthlyDemand;
      if (sched > 0 && end > maxStock && avgMonthlyDemand > 0) {
        alerts.push({
          type: "excess",
          severity: "low",
          itemCode,
          supplierCode: sup.supplierCode,
          month: m,
          qty: round(end - maxStock),
          message: `${itemCode} tháng ${m}: tồn dự kiến ${Math.round(end)} vượt mức tối đa ${Math.round(maxStock)} (tồn an toàn + ${s.excessCoverMonths} tháng). Cân nhắc dời PO đang về.`,
        });
      }
    }

    // One locked-zone alert per item (first month at risk), not one per month.
    const lockedRows = rows.filter((r) => r.zone === "locked");
    const short = lockedRows.filter((r) => r.shortage > 0);
    const lowRows = lockedRows.filter((r) => r.projectedEnd < r.safetyStock);
    if (short.length) {
      const worst = Math.ceil(Math.max(...short.map((r) => r.shortage)) - 1e-9);
      alerts.push({
        type: "expedite",
        severity: "high",
        itemCode,
        supplierCode: sup.supplierCode,
        month: short[0].month,
        qty: worst,
        message: `${itemCode}: hết hàng từ tháng ${short[0].month} (thiếu tối đa ${worst}); đặt mới phải mất ${policy.leadTimeDays + policy.bufferDays} ngày. Cần expedite PO đang về hoặc điều chuyển hàng.`,
      });
    } else if (lowRows.length && policy.safetyStockQty > 0) {
      const minEnd = Math.min(...lowRows.map((r) => r.projectedEnd));
      alerts.push({
        type: "expedite",
        severity: "low",
        itemCode,
        supplierCode: sup.supplierCode,
        month: lowRows[0].month,
        qty: Math.ceil(policy.safetyStockQty - minEnd),
        message: `${itemCode}: tồn dự kiến xuống ${Math.round(minEnd)} (dưới tồn an toàn ${policy.safetyStockQty}) từ tháng ${lowRows[0].month}, ${lowRows.length} tháng chưa kịp đặt mới. Chưa hết hàng; theo dõi hoặc kéo sớm PO đang về.`,
      });
    }

    items.push({
      itemCode,
      supplierCode: sup.supplierCode,
      description: pol.description ?? null,
      uom: pol.uom ?? null,
      supplierItemCode: pol.supplierItemCode ?? null,
      policy,
      openingAvailable: opening,
      avgMonthlyDemand: round(avgMonthlyDemand, 2),
      months: rows,
      ...(pol.components ? { bundleComponents: pol.components } : {}),
      ...(pol.packing ? { packing: pol.packing } : {}),
    });
  }

  const result: MrpResult = { settings: s, nextCycleDate, months, items, alerts, supplierPlans: [], openPurchases: input.openPurchases.filter((p) => !p.nettingOnly) };
  result.supplierPlans = buildSupplierPlans(result, input.suppliers);
  return result;
}

/** Keep the most recent sent line per supplier × item × month. */
function latestPrevious(lines: PreviousPlanLine[]): Map<string, PreviousPlanLine> {
  const out = new Map<string, PreviousPlanLine>();
  for (const l of lines) {
    const k = key(l.supplierCode, l.itemCode, l.month);
    const cur = out.get(k);
    if (!cur || l.cycle > cur.cycle) out.set(k, l);
  }
  return out;
}
