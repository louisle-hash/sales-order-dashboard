// Builds the ONE rolling document per supplier per cycle:
// firm PO for the nearest order month + forecast for the following months.

import { scheduleMonth } from "./mrp.ts";
import type { MrpResult, SupplierDefaults, SupplierPlan, Zone } from "./types.ts";

export function buildSupplierPlans(result: MrpResult, suppliers: SupplierDefaults[]): SupplierPlan[] {
  const s = result.settings;
  const plans: SupplierPlan[] = [];
  for (const sup of suppliers) {
    const items = result.items.filter((i) => i.supplierCode === sup.supplierCode);
    if (!items.length) continue;
    // Header months use the supplier default lead times; each cell keeps its own item zone.
    const headerMonths = result.months
      .map((m) => {
        const d = scheduleMonth(m, { leadTimeDays: sup.leadTimeDays, bufferDays: sup.bufferDays }, s);
        return { month: m, zone: d.zone, needDate: d.needDate, arrivalDate: d.arrivalDate, orderByDate: d.orderByDate };
      })
      .filter((h) => h.zone !== "locked");
    const months = new Set(headerMonths.map((h) => h.month));

    const lines = items.map((it) => ({
      itemCode: it.itemCode,
      supplierItemCode: it.supplierItemCode,
      description: it.description,
      uom: it.uom,
      moqQty: it.policy.moqQty,
      ...(it.bundleComponents ? { components: it.bundleComponents } : {}),
      ...(it.packing ? { packing: it.packing } : {}),
      orderMultiple: it.policy.orderMultiple,
      unitCost: it.policy.unitCost,
      unitCbm: it.policy.unitCbm,
      cells: it.months
        .filter((r) => months.has(r.month))
        .map((r) => ({
          month: r.month,
          zone: r.zone as Zone,
          qty: r.plannedReceipt,
          previousQty: r.previousQty,
          previousZone: r.previousZone,
          changePct: r.changePct,
        })),
    }));

    const totals = headerMonths.map((h) => {
      let qty = 0;
      let cbm = 0;
      let value = 0;
      let hasCbm = false;
      let hasValue = false;
      for (const it of items) {
        const r = it.months.find((x) => x.month === h.month);
        if (!r) continue;
        qty += r.plannedReceipt;
        if (it.policy.unitCbm != null) {
          cbm += r.plannedReceipt * it.policy.unitCbm;
          hasCbm = true;
        }
        if (it.policy.unitCost != null) {
          value += r.plannedReceipt * it.policy.unitCost;
          hasValue = true;
        }
      }
      const base = {
        month: h.month,
        zone: h.zone,
        qty,
        cbm: hasCbm ? Math.round(cbm * 100) / 100 : null,
        containers: hasCbm && sup.containerCbm ? Math.round((cbm / sup.containerCbm) * 100) / 100 : null,
        value: hasValue ? Math.round(value * 100) / 100 : null,
      };
      if (sup.orderMode !== "bundle") return base;
      // Bundle supplier (Louis): containers from Cover/Qpad bales — bales = ceil(sets ÷ sets per bale),
      // each bale takes 1 / balesPerContainer of a 40HC (per size); lines without packing data are counted apart.
      let bales = 0;
      let share = 0;
      let missing = 0;
      for (const it of items) {
        if (!it.packing) continue;
        const q = it.months.find((x) => x.month === h.month)?.plannedReceipt ?? 0;
        if (q <= 0) continue;
        const { pcsPerBale, balesPerContainer } = it.packing;
        if (!pcsPerBale || !balesPerContainer) {
          missing++;
          continue;
        }
        const b = Math.ceil(q / pcsPerBale - 1e-9);
        bales += b;
        share += b / balesPerContainer;
      }
      // U97: no ordered line with packing data → unknown (null), never "0 containers"
      const known = bales > 0;
      return { ...base, containers: known ? Math.round(share * 100) / 100 : null, bales: known ? bales : missing ? null : 0, linesWithoutPacking: missing };
    });

    plans.push({
      supplierCode: sup.supplierCode,
      supplierName: sup.supplierName,
      cycle: s.cycle,
      issueDate: s.runDate,
      leadTimeDays: sup.leadTimeDays,
      months: headerMonths,
      lines,
      openPurchases: result.openPurchases.filter((p) => p.supplierCode === sup.supplierCode && p.openQty > 0),
      totals,
    });
  }
  return plans;
}
