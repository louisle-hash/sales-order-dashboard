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
//  - Louis 2026-12-29: the SHELL stands for the set: all QPAD and Cover parts of the set count together (same shell,
//    15:04 UTC), mattress or foundation cover; a set without a cover falls back to its whole-unit parts. Stock of that
//    part counts as sets in the mattress's OPENING stock (with FG stock), given by need when shared; its open
//    POs become sets arriving in their month (backlog first). Other set parts (Foam Box...) neither limit
//    nor add sets and are not ordered separately; their own stock/POs stay visible as part lines.
//    (Replaces U90/U91 pooling over all whole-unit parts and the U94 fractional-part lines.)
//  - the real part POs stay on the plan (Open POs sheet, overdue alerts) but are netted only through
//    the converted sets (U95);
//  - MOQ per set = declared per finished product, else the supplier's bundle default (Louis: 50);
//  - packing for the container estimate: sets per Cover/Qpad bale (declared), bale width by size;
//  - unit cost / CBM of a set = Σ part cost × qty per mattress, when every part has one.
//  - Louis variant B (2026-12-29), applied in runMrp to set lines: safety stock = ROUNDUP(MIN(1.645 × forecast RMSE ×
//    √(LT months), 1 × average forecast of the next ceil(LT) months)); orders in whole MOQs (1 MOQ = 1 bale, used as
//    sets per bale when undeclared); PO receipt month = ETA + 5 days, from the 20th the next month; no order while not
//    short if stock + supply, seen from the order month, last > 3.5 months; Max = actual sales of the last 4 complete
//    months, warning only ("cần duyệt"); shortages carry as backlog; status level + months of cover in packing.plan.
// Other suppliers are untouched.

import { addMonths, daysInMonth, monthOf, monthRange } from "./dates.ts";
import type { BundleDef, MrpInput, OpenPurchaseLine, SupplierDefaults, SupplierItemPolicy } from "./types.ts";

const EPS = 1e-9;

/** Louis variant B (2026-12-29) for sets of bundle-mode suppliers. */
export const SET_RULES = {
  serviceZ: 1.645, // 95 %
  ssCapMonths: 1, // safety stock at most 1 month of forecast
  noOrderCoverMonths: 3.5, // stock + supply lasting longer than this → no order while not short
  maxHistoryMonths: 4, // Max = actual sales of the last 4 complete months (warning only)
  receiveDays: 5, // warehouse receipt = ETA + 5 days
  cutoffDay: 20, // received on/after the 20th → counted in the next month
};

/** Month a PO is counted in (Louis's Excel): ETA + 5 days, from the 20th on it moves to the next month; overdue = run month. */
export function receiptMonth(eta: string, runDate: string): string {
  if (eta < runDate) return monthOf(runDate);
  const d = new Date(Date.UTC(Number(eta.slice(0, 4)), Number(eta.slice(5, 7)) - 1, Number(eta.slice(8, 10)) + SET_RULES.receiveDays));
  const m = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  return d.getUTCDate() >= SET_RULES.cutoffDay ? addMonths(m, 1) : m;
}

/** Safety stock of a set: ROUNDUP(MIN(Z × σ × √(LT months), cap × avg forecast of the next ceil(LT) months)); σ unknown → cap. */
export function setSafetyStock(sigma: number | null, leadTimeDays: number, nextForecast: number[]): number {
  const L = leadTimeDays / 30;
  const n = Math.max(1, Math.ceil(L - EPS));
  const fc = nextForecast.slice(0, n);
  const cap = SET_RULES.ssCapMonths * (fc.length ? fc.reduce((a, b) => a + b, 0) / fc.length : 0);
  const stat = sigma == null ? Infinity : SET_RULES.serviceZ * sigma * Math.sqrt(L);
  return Math.max(0, Math.ceil(Math.min(stat, cap) - EPS));
}

/** Months a supply lasts against demand (fractional, Louis's Excel); null when it lasts past the list. */
export function coverMonths(supply: number, demand: number[]): number | null {
  let used = 0;
  for (let k = 0; k < demand.length; k++) {
    if (used + demand[k] > supply + EPS) return k + (demand[k] > 0 ? Math.max(0, supply - used) / demand[k] : 0);
    used += demand[k];
  }
  return null;
}
export const BUNDLE_PART_SUPPLY = "Linh kiện tồn/đang về quy đổi ra bộ";

export function applyBundles(input: MrpInput): MrpInput {
  const bundleSup = new Set(input.suppliers.filter((s) => s.orderMode === "bundle").map((s) => s.supplierCode));
  const defs = (input.bundles ?? [])
    .filter((b) => bundleSup.has(b.supplierCode) && (b.components.length > 0 || b.withoutBom))
    .sort((a, b) => (a.rootCode < b.rootCode ? -1 : a.rootCode > b.rootCode ? 1 : 0));
  if (!defs.length) return input;
  // QA U226: a Havas-route mattress without a BTP BOM still has a shell: Cover-/QPAD-<mattress name> found by name
  // in stock or on an open PO of the bundle supplier counts for it (e.g. "MIDNIGHT 2.0 FIRM 14\" m Mattress-KING"
  // → "Cover-MIDNIGHT 2.0 FIRM 14\"-KING"). Also when a BTP BOM exists but has no shell part (e.g. PRESIDENTIAL 2.0
  // LUX 14" BOMs with a Foam Box only): the shell found by name is added to the set (the btp_incomplete alert stays).
  {
    const known = new Map<string, string>();
    for (const i of input.inventory) known.set(i.itemCode.toUpperCase(), i.itemCode);
    for (const po of input.openPurchases) if (bundleSup.has(po.supplierCode)) known.set(po.itemCode.toUpperCase(), po.itemCode);
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      if (shellParts(d.components).length) continue;
      const name = shellNameOf(d.rootCode);
      const found = ["COVER-", "QPAD-", "Q-PAD-"].map((p) => known.get(p + name.toUpperCase())).filter((x): x is string => !!x);
      if (found.length) defs[i] = { ...d, components: [...d.components, ...[...new Set(found)].map((itemCode) => ({ itemCode, qtyPer: 1 }))] };
    }
  }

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

  const totalNeed = new Map<string, number>([...need].map(([r, n]) => [r, n.reduce((a, b) => a + b, 0)]));
  const grossFc = (d: BundleDef) => months.reduce((a, m) => a + (fcBy.get(`${d.rootCode}|${m}`) ?? 0), 0);
  const needOrig = new Map<string, number[]>([...need].map(([r, n]) => [r, [...n]]));

  // ---- representative part per set (Louis 2026-12-29) ----
  // The shell stands for the whole set: QPAD and Cover are the same shell (Louis 15:04 UTC: the sewing changed and the
  // BOM was not updated), so ALL QPAD/Cover parts of a set count together as one pool (Foundation Cover for foundations).
  // Shell parts that appear together in any set are merged into one group. A set without any shell (e.g. a BTP BOM
  // holding only a Foam Box) falls back to its whole-unit parts.
  const ufParent = new Map<string, string>();
  const find = (x: string): string => { const p = ufParent.get(x) ?? x; if (p === x) return x; const r = find(p); ufParent.set(x, r); return r; };
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) ufParent.set(ra < rb ? rb : ra, ra < rb ? ra : rb); };
  const shellsOf = new Map<string, BundleDef["components"]>();
  for (const d of defs) {
    const sh = shellParts(d.components);
    shellsOf.set(d.rootCode, sh);
    for (const c of sh) { if (!ufParent.has(c.itemCode)) ufParent.set(c.itemCode, c.itemCode); union(sh[0].itemCode, c.itemCode); }
  }
  const physToKey = new Map<string, string>(); // physical part → pool key
  const members = new Map<string, string[]>(); // pool key → physical parts
  const repOf = new Map<string, BundleDef["components"]>();
  for (const d of defs) {
    const sh = shellsOf.get(d.rootCode)!;
    if (sh.length) {
      const k = `SHELL:${find(sh[0].itemCode)}`;
      for (const c of sh) physToKey.set(c.itemCode, k);
      repOf.set(d.rootCode, [{ itemCode: k, qtyPer: Math.max(...sh.map((c) => c.qtyPer)) }]);
    } else {
      const rp = representativeParts(d.components);
      for (const c of rp) if (!physToKey.has(c.itemCode)) physToKey.set(c.itemCode, c.itemCode);
      repOf.set(d.rootCode, rp);
    }
  }
  // QPAD-X and Cover-X are the same shell even when the BOM lists only one of them (QA U209): the twin found by name
  // in stock or on an open PO of the bundle supplier joins the same pool.
  const twinOf = (code: string) => (/^Q-?PAD-/i.test(code) ? code.replace(/^Q-?PAD-/i, "Cover-") : /^COVER-/i.test(code) ? code.replace(/^COVER-/i, "QPAD-") : null);
  const seen = new Map<string, string>(); // upper-case code → real code, for stock and bundle-supplier POs
  for (const i of input.inventory) seen.set(i.itemCode.toUpperCase(), i.itemCode);
  for (const po of input.openPurchases) if (bundleSup.has(po.supplierCode)) seen.set(po.itemCode.toUpperCase(), po.itemCode);
  for (const [item, k] of [...physToKey]) {
    if (!k.startsWith("SHELL:")) continue;
    const t = twinOf(item);
    const real = t ? seen.get(t.toUpperCase()) : undefined;
    if (!real || physToKey.has(real)) continue;
    physToKey.set(real, k);
    if (!compSup.has(real)) compSup.set(real, compSup.get(item)!);
  }
  for (const [item, k] of physToKey) members.set(k, [...(members.get(k) ?? []), item].sort());
  const repItems = new Set<string>(physToKey.keys()); // physical parts that count as sets
  const keysOf = (d: BundleDef) => repOf.get(d.rootCode)!;

  // ---- representative-part pool: stock now + PO arrivals by month ----
  // Other set parts (Foam Box...) neither limit nor add sets: their stock and POs stay on the plan as part lines.
  const stockPool = new Map<string, number>();
  const pool = new Map<string, number>();
  const arrivals = new Map<string, Map<number, number>>(); // pool key → month index → qty
  const supplied = new Map<string, number>(); // physical part → stock + POs counted (to give leftovers back)
  for (const [item, q] of stock) if (repItems.has(item) && q > 0) {
    const k = physToKey.get(item)!;
    stockPool.set(k, (stockPool.get(k) ?? 0) + q);
    supplied.set(item, (supplied.get(item) ?? 0) + q);
  }
  const openPurchases: OpenPurchaseLine[] = [];
  for (const po of input.openPurchases) {
    if (bundleSup.has(po.supplierCode) && repItems.has(po.itemCode) && isPart(po.itemCode, po.supplierCode) && po.openQty > 0) {
      const mi = months.indexOf(receiptMonth(po.etaDate, s.runDate)); // ETA + 5 days, day-20 rule
      if (mi < 0) {
        openPurchases.push({ ...po, displayOnly: true });
        continue; // beyond the horizon
      }
      const k = physToKey.get(po.itemCode)!;
      const a = arrivals.get(k) ?? new Map<number, number>();
      a.set(mi, (a.get(mi) ?? 0) + po.openQty);
      arrivals.set(k, a);
      supplied.set(po.itemCode, (supplied.get(po.itemCode) ?? 0) + po.openQty);
      openPurchases.push({ ...po, displayOnly: true }); // U95: the real PO stays on the plan and keeps its overdue check
    } else openPurchases.push(po);
  }

  // allocate one month: sets wanting supply share the pool by need (proportional, then top-up)
  const allocate = (mi: number, from: Map<string, number>, record: (d: BundleDef, kits: number) => void) => {
    const wanting = defs.filter((d) => d.components.length > 0 && need.get(d.rootCode)![mi] > EPS && keysOf(d).every((c) => (from.get(c.itemCode) ?? 0) > EPS));
    if (!wanting.length) return;
    const req = new Map<string, number>();
    for (const d of wanting) for (const c of keysOf(d)) req.set(c.itemCode, (req.get(c.itemCode) ?? 0) + Math.ceil(need.get(d.rootCode)![mi] - EPS) * c.qtyPer);
    const scale = new Map<string, number>();
    for (const [item, r] of req) scale.set(item, Math.min(1, (from.get(item) ?? 0) / r));
    const give = (d: BundleDef, kits: number) => {
      if (kits <= 0) return;
      for (const c of keysOf(d)) from.set(c.itemCode, Math.max(0, (from.get(c.itemCode) ?? 0) - kits * c.qtyPer));
      record(d, kits);
      need.get(d.rootCode)![mi] = Math.max(0, need.get(d.rootCode)![mi] - kits);
    };
    for (const d of wanting) {
      const n = Math.ceil(need.get(d.rootCode)![mi] - EPS);
      const f = Math.min(...keysOf(d).map((c) => scale.get(c.itemCode) ?? 0));
      give(d, Math.min(n, Math.floor(n * f + EPS)));
    }
    for (const d of [...wanting].sort((x, y) => need.get(y.rootCode)![mi] - need.get(x.rootCode)![mi])) {
      const n = Math.ceil(need.get(d.rootCode)![mi] - EPS);
      if (n <= 0) continue;
      const fit = Math.floor(Math.min(...keysOf(d).map((c) => (from.get(c.itemCode) ?? 0) / c.qtyPer)) + EPS);
      give(d, Math.min(n, fit));
    }
  };

  // 1) representative-part STOCK = sets in the mattress's opening stock, given by need, earliest month first
  const openingSets = new Map<string, number>();
  const addOpening = (d: BundleDef, kits: number) => openingSets.set(d.rootCode, (openingSets.get(d.rootCode) ?? 0) + kits);
  for (let mi = 0; mi < months.length; mi++) allocate(mi, stockPool, addOpening);
  // a representative part used by one set only: the rest of its stock is that set's stock too
  const users = new Map<string, BundleDef[]>();
  for (const d of defs) for (const c of keysOf(d)) users.set(c.itemCode, [...(users.get(c.itemCode) ?? []), d]);
  for (const d of defs) {
    const ks = keysOf(d);
    if (!ks.length || !ks.every((c) => users.get(c.itemCode)!.length === 1)) continue;
    const extra = Math.floor(Math.min(...ks.map((c) => (stockPool.get(c.itemCode) ?? 0) / c.qtyPer)) + EPS);
    if (extra <= 0) continue;
    for (const c of ks) stockPool.set(c.itemCode, (stockPool.get(c.itemCode) ?? 0) - extra * c.qtyPer);
    addOpening(d, extra);
  }
  // a shell shared by several sets: whole kits split among them in proportion to forecast (helper below)
  const splitShared = (from: Map<string, number>, weightOf: (d: BundleDef) => number, record: (d: BundleDef, kits: number) => void) => {
    for (const [k, q] of from) {
      const us = (users.get(k) ?? []).filter((d) => keysOf(d).length === 1 && d.components.length > 0);
      if (us.length < 2 || q < EPS) continue;
      const per = keysOf(us[0])[0].qtyPer;
      const kits = Math.floor(q / per + EPS);
      let w = us.map(weightOf);
      let tw = w.reduce((x, y) => x + y, 0);
      if (tw <= 0) { w = us.map(grossFc); tw = w.reduce((x, y) => x + y, 0); } // QA U217: all covered by own stock → by forecast
      if (kits <= 0 || tw <= 0) continue;
      const give = us.map((_, i) => Math.floor((kits * w[i]) / tw + EPS));
      let rest = kits - give.reduce((x, y) => x + y, 0);
      for (const i of w.map((_, i2) => i2).sort((x, y) => w[y] - w[x])) { if (rest <= 0) break; if (w[i] > 0) { give[i]++; rest--; } }
      us.forEach((d, i) => {
        if (give[i] <= 0) return;
        from.set(k, (from.get(k) ?? 0) - give[i] * keysOf(d)[0].qtyPer);
        record(d, give[i]);
      });
    }
  };
  splitShared(stockPool, (d) => totalNeed.get(d.rootCode) ?? 0, addOpening);
  for (const [item, q] of stockPool) if (q > EPS) pool.set(item, q); // left: shells no set forecasts

  // 2) representative-part POs → sets arriving in their month (backlog first)
  const covered = new Map<string, number[]>(defs.map((d) => [d.rootCode, months.map(() => 0)]));
  for (let mi = 0; mi < months.length; mi++) {
    for (const [item, a] of arrivals) if (a.has(mi)) pool.set(item, (pool.get(item) ?? 0) + a.get(mi)!);
    if (mi > 0 && s.backorders !== false) for (const d of defs) {
      const n = need.get(d.rootCode)!;
      n[mi] += n[mi - 1]; // unmet earlier demand is a backlog that later supply covers first
      n[mi - 1] = 0;
    }
    allocate(mi, pool, (d, kits) => { covered.get(d.rootCode)![mi] += kits; });
    // QA U205: a pool used by one set only belongs to that set in full, even beyond this month's need
    for (const d of defs) {
      const ks = keysOf(d);
      if (!ks.length || !d.components.length || !ks.every((c) => users.get(c.itemCode)!.length === 1)) continue;
      const fit = Math.floor(Math.min(...ks.map((c) => (pool.get(c.itemCode) ?? 0) / c.qtyPer)) + EPS);
      if (fit <= 0) continue;
      for (const c of ks) pool.set(c.itemCode, (pool.get(c.itemCode) ?? 0) - fit * c.qtyPer);
      covered.get(d.rootCode)![mi] += fit;
    }
    // QA U213: a shared shell arriving this month is split among its sets at once, by forecast from this month on
    splitShared(pool, (d) => needOrig.get(d.rootCode)!.slice(mi).reduce((a, b) => a + b, 0), (d, kits) => { covered.get(d.rootCode)![mi] += kits; });
  }
  for (const d of defs) {
    covered.get(d.rootCode)!.forEach((q, mi) => {
      if (q > 0) openPurchases.push({ itemCode: d.rootCode, supplierCode: d.supplierCode, poNumber: BUNDLE_PART_SUPPLY, openQty: q, etaDate: mi === 0 ? s.runDate : `${months[mi]}-01`, nettingOnly: true });
    });
  }

  // representative parts left over stay visible as part lines; other set parts keep their own stock and POs
  // a pool left over goes back to its physical parts in proportion to what each supplied
  const leftover = new Map<string, number>();
  for (const [k, q] of pool) {
    if (q <= EPS) continue;
    const ms = members.get(k) ?? [k];
    const tot = ms.reduce((a, m) => a + (supplied.get(m) ?? 0), 0);
    for (const m of ms) {
      const share = tot > 0 ? (q * (supplied.get(m) ?? 0)) / tot : q / ms.length;
      if (share > EPS) leftover.set(m, Math.round(share * 1e4) / 1e4);
    }
  }
  const inventory = input.inventory.filter((i) => !repItems.has(i.itemCode));
  for (const [item, q] of leftover) inventory.push({ itemCode: item, onHandQty: q });
  for (const [root, q] of openingSets) if (q > 0) inventory.push({ itemCode: root, onHandQty: q });
  const visible = new Set<string>(leftover.keys());
  for (const i of inventory) if (isPart(i.itemCode) && !repItems.has(i.itemCode) && i.onHandQty > EPS) visible.add(i.itemCode);
  for (const po of openPurchases) if (!po.displayOnly && !po.nettingOnly && isPart(po.itemCode, po.supplierCode)) visible.add(po.itemCode);

  // ---- demand and policies ----
  const forecast = input.forecast.filter((f) => !compSup.has(f.itemCode) && !rootSet.has(f.itemCode));
  for (const f of input.makeForecast ?? []) if (rootSet.has(f.itemCode)) forecast.push(f);
  const partPol = new Map<string, SupplierItemPolicy>();
  for (const p of input.policies) if (isPart(p.itemCode, p.supplierCode)) partPol.set(p.itemCode, p);
  const policies = input.policies.filter(
    (p) => !(isPart(p.itemCode, p.supplierCode) && !visible.has(p.itemCode)) && !rootSet.has(p.itemCode),
  );
  const supBy = new Map(input.suppliers.map((x) => [x.supplierCode, x]));
  for (const d of defs) policies.push(bundlePolicy(d, partPol, supBy.get(d.supplierCode)!));

  return { ...input, forecast, openPurchases, policies, inventory };
}

/** Shell parts of a set (Louis 2026-12-29 15:04 UTC): every QPAD and every Cover (mattress or foundation) — the same shell. */
/** Mattress code → shell name: drop "Mattress" (and the "m" before it), e.g. 'X 14" m Mattress-KING' → 'X 14"-KING'. */
export function shellNameOf(rootCode: string): string {
  return rootCode.replace(/\s+(?:m\s+)?Mattress\s*(?=-)/i, "").replace(/\s+/g, " ").trim();
}

export function shellParts(components: BundleDef["components"]): BundleDef["components"] {
  return components.filter((c) => /Q-?PAD|COVER/i.test(c.itemCode));
}

/** Representative part of a set (Louis 2026-12-29): QPAD if present, else the (mattress or foundation) Cover;
 *  a set without a cover falls back to its whole-unit parts (qty per set ≥ 1), else all parts. */
export function representativeParts(components: BundleDef["components"]): BundleDef["components"] {
  if (!components.length) return [];
  const pickOne = (re: RegExp) => components.filter((c) => re.test(c.itemCode)).sort((a, b) => b.qtyPer - a.qtyPer || (a.itemCode < b.itemCode ? -1 : 1))[0];
  const rep = pickOne(/Q-?PAD/i) ?? pickOne(/^COVER\b/i) ?? pickOne(/COVER/i);
  if (rep) return [rep];
  const whole = components.filter((c) => c.qtyPer >= 1 - EPS);
  return whole.length ? whole : components;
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
    orderMultiple: d.moqQty ?? sup.bundleDefaultMoq ?? null, // Louis variant B: whole MOQs (1 MOQ = 1 bale)
    safetyStock: null,
    unitCost: sum((p) => p.unitCost),
    unitCbm: sum((p) => p.unitCbm),
    isPreferred: true,
    components: d.components,
    packing: {
      pcsPerBale: d.pcsPerBale ?? d.moqQty ?? null,
      pcsPerBaleFromMoq: d.pcsPerBale == null && d.moqQty != null,
      baleWidthMm: baleWidthMm(d.rootCode),
      balesPerContainer: balesPerContainer(baleWidthMm(d.rootCode), sup),
      moqDefaulted: d.moqQty == null,
    },
  };
}
