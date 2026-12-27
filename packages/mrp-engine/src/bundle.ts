// Bundle ordering (Louis 2026-12-27): some suppliers (Havas) are ordered per finished product —
// one line per mattress, qty in mattresses — although the BOM lists the supplier's parts one by one.
//
// For a supplier with orderMode "bundle" the input is rewritten before planning:
//  - each finished product whose selected BOM holds parts of that supplier becomes one planned line
//    (item = the finished product, demand = its forecast), so netting happens in mattresses;
//  - the BOM-exploded demand of those parts is dropped (the bundle already carries it);
//  - open POs, which Fishbowl keeps per part, are turned into mattresses: on each PO a product gets
//    as many bundles as all its whole-unit parts (qty per mattress ≥ 1) can cover, products taken in
//    code order; what cannot be matched stays on the PO as a part line and is shown as such;
//  - unit cost / CBM of a bundle = Σ part cost × qty per mattress, when every part has one.
// Other suppliers are untouched.

import type { BundleDef, MrpInput, OpenPurchaseLine, SupplierItemPolicy } from "./types.ts";

const EPS = 1e-9;

export function applyBundles(input: MrpInput): MrpInput {
  const bundleSup = new Set(input.suppliers.filter((s) => s.orderMode === "bundle").map((s) => s.supplierCode));
  const defs = (input.bundles ?? []).filter((b) => bundleSup.has(b.supplierCode) && b.components.length > 0);
  if (!defs.length) return input;

  const compSup = new Map<string, string>(); // part → its bundle supplier
  for (const d of defs) for (const c of d.components) compSup.set(c.itemCode, d.supplierCode);
  const rootSet = new Set(defs.map((d) => d.rootCode));

  // Demand: drop exploded part demand, add finished-product demand of bundle roots.
  const forecast = input.forecast.filter((f) => !compSup.has(f.itemCode) && !rootSet.has(f.itemCode));
  for (const f of input.makeForecast ?? []) if (rootSet.has(f.itemCode)) forecast.push(f);

  // Open POs of bundle suppliers → bundles per PO.
  const openPurchases: OpenPurchaseLine[] = [];
  const byPo = new Map<string, OpenPurchaseLine[]>();
  for (const po of input.openPurchases) {
    if (bundleSup.has(po.supplierCode) && compSup.get(po.itemCode) === po.supplierCode && po.openQty > 0) {
      const k = `${po.supplierCode}|${po.poNumber}`;
      byPo.set(k, [...(byPo.get(k) ?? []), po]);
    } else openPurchases.push(po);
  }
  const leftoverParts = new Set<string>();
  const sortedDefs = [...defs].sort((a, b) => (a.rootCode < b.rootCode ? -1 : a.rootCode > b.rootCode ? 1 : 0));
  for (const lines of byPo.values()) {
    const sup = lines[0].supplierCode;
    const remaining = new Map<string, number>();
    const eta = new Map<string, string>();
    for (const l of lines) {
      remaining.set(l.itemCode, (remaining.get(l.itemCode) ?? 0) + l.openQty);
      const e = eta.get(l.itemCode);
      if (!e || l.etaDate > e) eta.set(l.itemCode, l.etaDate);
    }
    for (const d of sortedDefs) {
      if (d.supplierCode !== sup) continue;
      const whole = d.components.filter((c) => c.qtyPer >= 1 - EPS);
      const keys = whole.length ? whole : d.components;
      if (!keys.some((c) => remaining.has(c.itemCode))) continue;
      const kits = Math.floor(Math.min(...keys.map((c) => (remaining.get(c.itemCode) ?? 0) / c.qtyPer)) + EPS);
      if (kits <= 0) continue;
      for (const c of d.components) {
        if (remaining.has(c.itemCode)) remaining.set(c.itemCode, Math.max(0, remaining.get(c.itemCode)! - kits * c.qtyPer));
      }
      openPurchases.push({
        itemCode: d.rootCode,
        supplierCode: sup,
        poNumber: lines[0].poNumber,
        openQty: kits,
        etaDate: keys.map((c) => eta.get(c.itemCode) ?? "").reduce((a, b) => (b > a ? b : a), ""),
      });
    }
    for (const [item, q] of remaining) {
      if (q > EPS) {
        leftoverParts.add(item);
        openPurchases.push({ itemCode: item, supplierCode: sup, poNumber: lines[0].poNumber, openQty: Math.round(q * 1e4) / 1e4, etaDate: eta.get(item)! });
      }
    }
  }

  // Policies: bundle lines replace part lines (a part keeps its line only for unmatched PO qty).
  const partPol = new Map<string, SupplierItemPolicy>();
  for (const p of input.policies) if (compSup.get(p.itemCode) === p.supplierCode) partPol.set(p.itemCode, p);
  const policies = input.policies.filter(
    (p) => !(compSup.get(p.itemCode) === p.supplierCode && !leftoverParts.has(p.itemCode)) && !rootSet.has(p.itemCode),
  );
  for (const d of defs) policies.push(bundlePolicy(d, partPol));

  return { ...input, forecast, openPurchases, policies };
}

function bundlePolicy(d: BundleDef, partPol: Map<string, SupplierItemPolicy>): SupplierItemPolicy {
  const sum = (f: (p: SupplierItemPolicy) => number | null | undefined) => {
    let t = 0;
    for (const c of d.components) {
      const v = partPol.get(c.itemCode);
      const x = v ? f(v) : null;
      if (x === null || x === undefined) return null;
      t += x * c.qtyPer;
    }
    return Math.round(t * 1e4) / 1e4;
  };
  return {
    supplierCode: d.supplierCode,
    itemCode: d.rootCode,
    supplierItemCode: null,
    description: d.description ?? d.rootCode,
    uom: "bộ",
    moqQty: null,
    orderMultiple: null,
    safetyStock: null,
    unitCost: sum((p) => p.unitCost),
    unitCbm: sum((p) => p.unitCbm),
    isPreferred: true,
    components: d.components,
  };
}
