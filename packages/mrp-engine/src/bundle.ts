// Bundle ordering (Louis 2026-12-27): some suppliers (Havas) are ordered per finished product —
// one line per mattress, qty in mattresses — although the BOM lists the supplier's parts one by one.
//
// Route = the selected BOM (Louis option A, 2026-12-27 15:04 UTC): the DB view lists as set components only the
// supplier's semi-finished goods (Havas: Mattress Cover incl. QPAD, Foam Box, Foundation Cover); every other part of
// that supplier (thread, labels, tape, foam block...) stays an ordinary part line.
//
// For a supplier with orderMode "bundle" the input is rewritten before planning:
//  - each finished product whose selected BOM holds parts of that supplier becomes one planned line
//    (item = the finished product, demand = its forecast / open orders), so netting happens in mattresses;
//  - the BOM-exploded demand of those parts is dropped (the bundle already carries it);
//  - part supply (part stock + open part POs, which Fishbowl keeps per part) is pooled per part and
//    given to the mattresses BY NEED (U90/U91): mattress stock is used first, then month by month,
//    earliest month first, the pool covers the remaining mattress demand; when parts are short in a
//    month they are shared in proportion to demand. A set is limited by its whole-unit parts
//    (qty per mattress ≥ 1). Covered sets become receipts of the mattress; only the rest is ordered.
//    Parts the demand never uses stay on the plan as part lines (opening = what is left over);
//    when the whole-unit parts cover a set but a fractional part (qty < 1, e.g. foam block) is short,
//    the missing part qty is planned as a part line (U94);
//  - the real part POs stay on the plan (Open POs sheet, overdue alerts) but are netted only through
//    the converted sets (U95);
//  - MOQ per set = declared per finished product, else the supplier's bundle default (Louis: 50);
//  - packing for the container estimate: sets per Cover/Qpad bale (declared), bale width by size;
//  - unit cost / CBM of a set = Σ part cost × qty per mattress, when every part has one.
// Other suppliers are untouched.

import { addMonths, daysInMonth, monthOf, monthRange } from "./dates.ts";
import type { BundleDef, MrpInput, OpenPurchaseLine, SupplierDefaults, SupplierItemPolicy } from "./types.ts";

const EPS = 1e-9;
export const BUNDLE_PART_SUPPLY = "Linh kiện tồn/đang về quy đổi ra bộ";

export function applyBundles(input: MrpInput): MrpInput {
  const bundleSup = new Set(input.suppliers.filter((s) => s.orderMode === "bundle").map((s) => s.supplierCode));
  const defs = (input.bundles ?? [])
    .filter((b) => bundleSup.has(b.supplierCode) && (b.components.length > 0 || b.withoutBom))
    .sort((a, b) => (a.rootCode < b.rootCode ? -1 : a.rootCode > b.rootCode ? 1 : 0));
  if (!defs.length) return input;

  const compSup = new Map<string, string>(); // part → its bundle supplier
  for (const d of defs) for (const c of d.components) compSup.set(c.itemCode, d.supplierCode);
  const rootSet = new Set(defs.map((d) => d.rootCode));
  const isPart = (itemCode: string, supplierCode?: string) =>
    compSup.has(itemCode) && (supplierCode === undefined || compSup.get(itemCode) === supplierCode);

  // ---- calendar and mattress demand (same rules as runMrp) ----
  const s = input.settings;
  const runMonth = monthOf(s.runDate);
  const months = monthRange(runMonth, addMonths(runMonth, (s.horizonMonths ?? 13) - 1));
  const dim = daysInMonth(runMonth);
  const firstFrac = (dim - Number(s.runDate.slice(8, 10)) + 1) / dim;
  const rule = s.demandRule ?? "max";
  const fcBy = new Map<string, number>();
  const soBy = new Map<string, number>();
  for (const f of input.makeForecast ?? []) if (rootSet.has(f.itemCode)) fcBy.set(`${f.itemCode}|${f.month}`, (fcBy.get(`${f.itemCode}|${f.month}`) ?? 0) + f.qty);
  for (const f of input.openSales ?? []) if (rootSet.has(f.itemCode)) soBy.set(`${f.itemCode}|${f.month}`, (soBy.get(`${f.itemCode}|${f.month}`) ?? 0) + f.qty);
  const stock = new Map<string, number>();
  for (const i of input.inventory) stock.set(i.itemCode, (stock.get(i.itemCode) ?? 0) + i.onHandQty - (i.allocatedQty ?? 0) - (i.qualityHoldQty ?? 0));

  // net demand per mattress per month after its own stock
  const need = new Map<string, number[]>();
  for (const d of defs) {
    let fg = Math.max(0, Math.floor((stock.get(d.rootCode) ?? 0) + EPS));
    need.set(d.rootCode, months.map((m) => {
      let f = fcBy.get(`${d.rootCode}|${m}`) ?? 0;
      if (m === runMonth) f = Math.ceil(f * firstFrac - EPS); // Louis 2026-12-28: whole units
      const o = soBy.get(`${d.rootCode}|${m}`) ?? 0;
      let g = rule === "max" ? Math.max(f, o) : f + o;
      const use = Math.min(fg, g);
      fg -= use;
      g -= use;
      return g;
    }));
  }

  // ---- part pool: stock now + PO arrivals by month ----
  const pool = new Map<string, number>();
  const arrivals = new Map<string, Map<number, number>>(); // part → month index → qty
  for (const [item, q] of stock) if (isPart(item) && q > 0) pool.set(item, q);
  const openPurchases: OpenPurchaseLine[] = [];
  for (const po of input.openPurchases) {
    if (bundleSup.has(po.supplierCode) && isPart(po.itemCode, po.supplierCode) && po.openQty > 0) {
      const mi = po.etaDate < s.runDate ? 0 : months.indexOf(monthOf(po.etaDate));
      if (mi < 0) {
        openPurchases.push({ ...po, displayOnly: true });
        continue; // beyond the horizon
      }
      const a = arrivals.get(po.itemCode) ?? new Map<number, number>();
      a.set(mi, (a.get(mi) ?? 0) + po.openQty);
      arrivals.set(po.itemCode, a);
      openPurchases.push({ ...po, displayOnly: true }); // U95: the real PO stays on the plan and keeps its overdue check
    } else openPurchases.push(po);
  }

  const covered = new Map<string, number[]>(defs.map((d) => [d.rootCode, months.map(() => 0)]));
  const keysOf = (d: BundleDef) => {
    const whole = d.components.filter((c) => c.qtyPer >= 1 - EPS);
    return whole.length ? whole : d.components;
  };
  // U94: a set covered by its whole-unit parts may still lack a fractional part (foam block, glue...):
  // the missing quantity is planned as a part line of the supplier, so it is never silently dropped.
  const partNeed = new Map<string, number[]>();
  const take = (d: BundleDef, kits: number, mi: number) => {
    const keys = new Set(keysOf(d).map((c) => c.itemCode));
    for (const c of d.components) {
      const want = kits * c.qtyPer;
      const have = pool.get(c.itemCode) ?? 0;
      if (have > 0) pool.set(c.itemCode, Math.max(0, have - want));
      if (!keys.has(c.itemCode) && want > have + EPS) {
        const arr = partNeed.get(c.itemCode) ?? months.map(() => 0);
        arr[mi] += want - Math.max(0, have);
        partNeed.set(c.itemCode, arr);
      }
    }
  };
  for (let mi = 0; mi < months.length; mi++) {
    for (const [item, a] of arrivals) if (a.has(mi)) pool.set(item, (pool.get(item) ?? 0) + a.get(mi)!);
    if (mi > 0 && s.backorders !== false) for (const d of defs) {
      const n = need.get(d.rootCode)!;
      n[mi] += n[mi - 1]; // unmet earlier demand is a backlog that later supply covers first
      n[mi - 1] = 0;
    }
    const wanting = defs.filter((d) => d.components.length > 0 && need.get(d.rootCode)![mi] > EPS && keysOf(d).every((c) => (pool.get(c.itemCode) ?? 0) > EPS));
    if (!wanting.length) continue;
    // proportional share: scale each part's demand down to what the pool holds
    const req = new Map<string, number>();
    for (const d of wanting) for (const c of keysOf(d)) req.set(c.itemCode, (req.get(c.itemCode) ?? 0) + Math.ceil(need.get(d.rootCode)![mi] - EPS) * c.qtyPer);
    const scale = new Map<string, number>();
    for (const [item, r] of req) scale.set(item, Math.min(1, (pool.get(item) ?? 0) / r));
    const give = (d: BundleDef, kits: number) => {
      if (kits <= 0) return;
      take(d, kits, mi);
      covered.get(d.rootCode)![mi] += kits;
      need.get(d.rootCode)![mi] = Math.max(0, need.get(d.rootCode)![mi] - kits);
    };
    for (const d of wanting) {
      const n = Math.ceil(need.get(d.rootCode)![mi] - EPS);
      const f = Math.min(...keysOf(d).map((c) => scale.get(c.itemCode) ?? 0));
      give(d, Math.min(n, Math.floor(n * f + EPS)));
    }
    // top-up with what rounding left, largest remaining need first
    for (const d of [...wanting].sort((a, b) => need.get(b.rootCode)![mi] - need.get(a.rootCode)![mi])) {
      const n = Math.ceil(need.get(d.rootCode)![mi] - EPS);
      if (n <= 0) continue;
      const fit = Math.floor(Math.min(...keysOf(d).map((c) => (pool.get(c.itemCode) ?? 0) / c.qtyPer)) + EPS);
      give(d, Math.min(n, fit));
    }
  }

  // covered sets → receipts of the mattress in that month
  for (const d of defs) {
    covered.get(d.rootCode)!.forEach((q, mi) => {
      if (q > 0) openPurchases.push({ itemCode: d.rootCode, supplierCode: d.supplierCode, poNumber: BUNDLE_PART_SUPPLY, openQty: q, etaDate: mi === 0 ? s.runDate : `${months[mi]}-01`, nettingOnly: true });
    });
  }

  // parts left in the pool stay visible as part lines (opening = leftover); part stock itself is replaced
  const leftover = new Map<string, number>();
  for (const [item, q] of pool) if (q > EPS) leftover.set(item, Math.round(q * 1e4) / 1e4);
  const inventory = input.inventory.filter((i) => !isPart(i.itemCode));
  for (const [item, q] of leftover) inventory.push({ itemCode: item, onHandQty: q });

  // ---- demand and policies ----
  const forecast = input.forecast.filter((f) => !compSup.has(f.itemCode) && !rootSet.has(f.itemCode));
  for (const f of input.makeForecast ?? []) if (rootSet.has(f.itemCode)) forecast.push(f);
  for (const [item, arr] of partNeed) arr.forEach((q, mi) => q > EPS && forecast.push({ itemCode: item, month: months[mi], qty: Math.round(q * 1e4) / 1e4, prorated: true }));
  const partPol = new Map<string, SupplierItemPolicy>();
  for (const p of input.policies) if (isPart(p.itemCode, p.supplierCode)) partPol.set(p.itemCode, p);
  const policies = input.policies.filter(
    (p) => !(isPart(p.itemCode, p.supplierCode) && !leftover.has(p.itemCode) && !partNeed.has(p.itemCode)) && !rootSet.has(p.itemCode),
  );
  const supBy = new Map(input.suppliers.map((x) => [x.supplierCode, x]));
  for (const d of defs) policies.push(bundlePolicy(d, partPol, supBy.get(d.supplierCode)!));

  return { ...input, forecast, openPurchases, policies, inventory };
}

/** Bale width along the container length by mattress size (Louis 2026-12-27); other sizes are not declared. */
export function baleWidthMm(rootCode: string): number | null {
  const t = rootCode.toUpperCase();
  const size = t.slice(t.lastIndexOf("-") + 1).trim(); // U96: only the size part counts (SPLIT HEAD models are normal sizes)
  if (/^(TWIN( XL)?|TXL)$/.test(size)) return 1000;
  if (/^(FULL( XL)?|FXL)$/.test(size)) return 1350;
  if (size === "QUEEN") return 1530;
  if (size === "KING") return 1930;
  return null;
}

export function balesPerContainer(widthMm: number | null, sup: SupplierDefaults): number | null {
  if (!widthMm) return null;
  const length = sup.containerLengthMm ?? 12000;
  const layers = sup.baleLayers ?? 2;
  const fill = (sup.containerFillPct ?? 90) / 100;
  return Math.floor(Math.floor(length / widthMm + EPS) * layers * fill + EPS) || null;
}

function bundlePolicy(d: BundleDef, partPol: Map<string, SupplierItemPolicy>, sup: SupplierDefaults): SupplierItemPolicy {
  const sum = (f: (p: SupplierItemPolicy) => number | null | undefined) => {
    if (!d.components.length) return null;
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
    moqQty: d.moqQty ?? sup.bundleDefaultMoq ?? null,
    orderMultiple: null,
    safetyStock: null,
    unitCost: sum((p) => p.unitCost),
    unitCbm: sum((p) => p.unitCbm),
    isPreferred: true,
    components: d.components,
    packing: {
      pcsPerBale: d.pcsPerBale ?? null,
      baleWidthMm: baleWidthMm(d.rootCode),
      balesPerContainer: balesPerContainer(baleWidthMm(d.rootCode), sup),
      moqDefaulted: d.moqQty == null,
    },
  };
}
