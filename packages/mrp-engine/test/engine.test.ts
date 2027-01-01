import { test } from "node:test";
import assert from "node:assert/strict";
import { backtestForecast, buildForecast, lotSize, runMrp, scheduleMonth } from "../src/index.ts";
import { representativeParts } from "../src/bundle.ts";
import type { MrpInput, SupplierDefaults } from "../src/index.ts";

const HAVAS: SupplierDefaults = { supplierCode: "HAVAS", supplierName: "Havas", leadTimeDays: 100, containerCbm: 68 };
const RUN = { runDate: "2026-12-20", cycleDays: 30, needDay: 1 };

test("zones: PO for the nearest order month, forecast after", () => {
  const z = (m: string) => scheduleMonth(m, HAVAS, RUN).zone;
  assert.equal(z("2027-03"), "locked");
  assert.equal(z("2027-04"), "firm");
  assert.equal(z("2027-05"), "reference");
  assert.equal(z("2027-12"), "reference");
});

test("backward dates with optional buffer", () => {
  const d = scheduleMonth("2027-04", HAVAS, RUN);
  assert.equal(d.needDate, "2027-04-01");
  assert.equal(d.arrivalDate, "2027-04-01");
  assert.equal(d.orderByDate, "2026-12-22");
  const b = scheduleMonth("2027-04", { leadTimeDays: 90, bufferDays: 10 }, RUN);
  assert.equal(b.arrivalDate, "2027-03-22");
  assert.equal(b.orderByDate, "2026-12-22");
});

test("next cycle rolls the window by one month", () => {
  const z = (m: string) => scheduleMonth(m, HAVAS, { ...RUN, runDate: "2027-01-20" }).zone;
  assert.equal(z("2027-04"), "locked");
  assert.equal(z("2027-05"), "firm");
  assert.equal(z("2027-06"), "reference");
});

test("item lead time override changes the PO month", () => {
  const z = (m: string) => scheduleMonth(m, { leadTimeDays: 40 }, RUN).zone;
  assert.equal(z("2027-01"), "locked");
  assert.equal(z("2027-02"), "firm");
});

test("lot sizing: MOQ then multiple", () => {
  assert.equal(lotSize(0, 100, 10), 0);
  assert.equal(lotSize(37, 100, 24), 120);
  assert.equal(lotSize(130, 100, 24), 144);
  assert.equal(lotSize(12.2, 0, 0), 13);
});

test("forecast reproduces old rule: cutoff actual × YTD mix × factor, rounded up", () => {
  const season = Array(12).fill(1);
  season[0] = 0.81;
  const h = [
    { itemCode: "EF10-TWIN", month: "2027-01", qty: 20 },
    { itemCode: "EF10-QUEEN", month: "2027-01", qty: 68 },
    { itemCode: "EF10-QUEEN", month: "2027-02", qty: 21 },
  ];
  const lines = buildForecast(
    h,
    [
      { itemCode: "EF10-TWIN", modelKey: "EF10" },
      { itemCode: "EF10-QUEEN", modelKey: "EF10" },
    ],
    { cutoffMonth: "2027-02", horizonMonths: 12, seasonality: season, baseMethod: "cutoff_month" },
  );
  const jan = lines.find((l) => l.itemCode === "EF10-TWIN" && l.month === "2028-01")!;
  assert.equal(jan.baseRunRate, 21);
  assert.ok(Math.abs(jan.mix - 20 / 109) < 1e-9);
  assert.equal(jan.statisticalQty, Math.ceil(21 * (20 / 109) * 0.81));
});

test("forecast fallback: zero cutoff month uses avg of positive months in last 3", () => {
  const cfg = { cutoffMonth: "2026-11", horizonMonths: 1, seasonality: Array(12).fill(1), baseMethod: "cutoff_month" as const };
  const a = buildForecast(
    [
      { itemCode: "A", month: "2026-09", qty: 30 },
      { itemCode: "A", month: "2026-11", qty: 10 },
    ],
    [{ itemCode: "A" }],
    cfg,
  );
  assert.equal(a[0].statisticalQty, 10);
  const b = buildForecast(
    [
      { itemCode: "A", month: "2026-09", qty: 30 },
      { itemCode: "A", month: "2026-10", qty: 10 },
    ],
    [{ itemCode: "A" }],
    cfg,
  );
  assert.equal(b[0].statisticalQty, 20);
});

test("backtest returns error stats", () => {
  const hist = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].map((m, i) => ({
    itemCode: "A",
    month: m,
    qty: i % 2 ? 100 : 80,
  }));
  const acc = backtestForecast(hist, [{ itemCode: "A" }], {
    cutoffMonth: "2026-11",
    horizonMonths: 1,
    seasonality: Array(12).fill(1),
    baseMethod: "cutoff_month",
    backtestMonths: 6,
  });
  assert.equal(acc[0].monthsTested, 6);
  assert.equal(acc[0].errorStdDev, 20);
});

function baseInput(): MrpInput {
  const months = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07"];
  return {
    settings: { runDate: "2026-12-20", cycle: "2026-12", cycleDays: 30, horizonMonths: 8, needDay: 1, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [HAVAS],
    policies: [{ supplierCode: "HAVAS", itemCode: "M1", moqQty: 50, orderMultiple: 10, safetyStock: { method: "fixed", qty: 20 } }],
    forecast: months.map((m) => ({ itemCode: "M1", month: m, qty: 100 })),
    inventory: [{ itemCode: "M1", onHandQty: 150 }],
    openPurchases: [{ itemCode: "M1", supplierCode: "HAVAS", poNumber: "PO1", openQty: 200, etaDate: "2027-02-05" }],
  };
}

test("MRP netting: no orders in locked zone, PO month covers backlog, forecast after", () => {
  const r = runMrp(baseInput());
  const by = Object.fromEntries(r.items[0].months.map((m) => [m.month, m]));
  assert.equal(by["2026-12"].zone, "locked");
  assert.equal(by["2026-12"].plannedReceipt, 0);
  assert.equal(by["2027-03"].projectedEnd, 11); // run-month forecast rounded up to whole units (Louis 2026-12-28)
  assert.ok(r.alerts.some((a) => a.type === "expedite" && a.month === "2027-01" && a.severity === "low"));
  assert.equal(by["2027-04"].zone, "firm");
  assert.equal(by["2027-04"].plannedReceipt, 110);
  assert.equal(by["2027-05"].zone, "reference");
  assert.equal(by["2027-05"].plannedReceipt, 100);
  assert.deepEqual(
    r.supplierPlans[0].months.map((m) => m.zone),
    ["firm", "reference", "reference", "reference"],
  );
});

test("shortage in locked zone raises one high expedite alert", () => {
  const inp = baseInput();
  inp.inventory[0].onHandQty = 10;
  const r = runMrp(inp);
  const hi = r.alerts.filter((a) => a.type === "expedite" && a.severity === "high");
  assert.equal(hi.length, 1);
  assert.equal(hi[0].month, "2026-12");
});

test("change vs last cycle is reported per cell", () => {
  const inp = baseInput();
  inp.previousPlan = [{ supplierCode: "HAVAS", itemCode: "M1", month: "2027-04", zone: "reference", qty: 80, cycle: "2026-11" }];
  const r = runMrp(inp);
  const cell = r.supplierPlans[0].lines[0].cells.find((c) => c.month === "2027-04")!;
  assert.equal(cell.previousQty, 80);
  assert.equal(cell.changePct, 0.375);
});

test("missing policy and missing lead time alerts", () => {
  const inp = baseInput();
  inp.forecast.push({ itemCode: "X9", month: "2027-05", qty: 5 });
  inp.suppliers.push({ supplierCode: "NEW", supplierName: "New supplier", leadTimeDays: 0 });
  inp.policies.push({ supplierCode: "NEW", itemCode: "Y1" });
  inp.forecast.push({ itemCode: "Y1", month: "2027-05", qty: 5 });
  const r = runMrp(inp);
  assert.ok(r.alerts.some((a) => a.type === "missing_policy" && a.itemCode === "X9"));
  assert.ok(r.alerts.some((a) => a.type === "missing_lead_time" && a.itemCode === "Y1"));
});

test("statistical safety stock uses the declared lead time", () => {
  const inp = baseInput();
  inp.policies[0].safetyStock = { method: "statistical", serviceZ: 1.65, leadTimeSigmaDays: 7, forecastErrorPct: 15 };
  const r = runMrp(inp);
  // sqrt(15^2*100/30 + (100/30*7)^2) = 35.98 × 1.65 = 59.4 → 60
  assert.equal(r.items[0].policy.safetyStockQty, 60);
});

test("loader maps Agent 2 view rows to MrpInput", async () => {
  const { toMrpInput } = await import("../src/loader.ts");
  const inp = toMrpInput({
    parameters: { runDate: "2026-12-20", cycle: "2026-12", cycleDays: 30, horizonMonths: 13, needDay: 1, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    supplierDefaults: [{ supplier_code: "HAVAS", supplier_name: "Havas", lead_time_days: 100, buffer_days: "0", container_cbm: null }],
    supplierItemPolicy: [{ supplier_code: "HAVAS", item_code: "M1", moq_qty: "20", order_multiple: 10, safety_stock_method: "statistical", service_z: 1.65, lead_time_sigma_days: 7, forecast_error_pct: null, lead_time_days_override: null, buffer_days: null, is_preferred: true }],
    forecastDemand: [{ item_code: "M1", month: "2027-04", qty: "100", is_make: false }, { item_code: "FG1", month: "2027-04", qty: 5, is_make: true }],
    inventory: [{ item_code: "M1", on_hand_qty: 50, allocated_qty: 0, quality_hold_qty: 0 }],
    openPurchases: [{ item_code: "M1", supplier_code: "HAVAS", po_number: "P1", open_qty: 10, eta_date: "2027-01-05" }, { item_code: "M1", supplier_code: "HAVAS", po_number: "P2", open_qty: 5, eta_date: null }],
    previousPlan: [{ supplier_code: "HAVAS", item_code: "M1", month: "2027-04", zone: "reference", qty: 90, cycle: "2026-11" }],
    openSales: [{ item_code: "M1", month: "2027-04", qty: "130" }],
  });
  assert.deepEqual(inp.openSales, [{ itemCode: "M1", month: "2027-04", qty: 130 }]);
  assert.equal(inp.suppliers[0].leadTimeDays, 100);
  assert.equal(inp.policies[0].leadTimeDays, null);
  assert.equal(inp.policies[0].moqQty, 20);
  assert.deepEqual(inp.forecast, [{ itemCode: "M1", month: "2027-04", qty: 100 }]);
  assert.equal(inp.openPurchases.length, 1);
  const r = runMrp(inp);
  assert.equal(r.items[0].policy.leadTimeDays, 100);
});

test("BOM rule: a forecast make item without a usable BOM raises a high alert instead of guessing", async () => {
  const { toMrpInput } = await import("../src/loader.ts");
  const { runMrp } = await import("../src/mrp.ts");
  const input = toMrpInput({
    parameters: { runDate: "2027-01-05" },
    supplierDefaults: [], supplierItemPolicy: [], inventory: [], openPurchases: [], previousPlan: [],
    forecastDemand: [
      { item_code: "FG-A", month: "2027-02", qty: 10, demand_type: "independent", is_make: true, bom_status: "missing" },
      { item_code: "FG-A", month: "2027-03", qty: 5, demand_type: "independent", is_make: true, bom_status: "missing" },
      { item_code: "FG-B", month: "2027-02", qty: 7, demand_type: "independent", is_make: true, bom_status: "needs_selection", bom_versions: 2 },
      { item_code: "FG-C", month: "2027-02", qty: 7, demand_type: "independent", is_make: true, bom_status: "ok" },
      { item_code: "SEMI-D", month: "2027-01", qty: 4, demand_type: "dependent", is_make: true, bom_status: "missing" },
      { item_code: "RM-E", month: "2027-02", qty: 9, demand_type: "dependent", is_make: false, bom_status: null },
      { item_code: "FG-F", month: "2027-04", qty: 3, demand_type: "independent", is_make: false, bom_status: "missing" },
    ],
  });
  const r = runMrp(input);
  const a = r.alerts.filter((x) => x.type === "missing_bom" || x.type === "bom_needs_selection");
  assert.deepEqual(a.map((x) => [x.type, x.itemCode, x.month, x.qty]), [["missing_bom", "FG-A", "2027-02", 15], ["bom_needs_selection", "FG-B", "2027-02", 7], ["missing_bom", "SEMI-D", "2027-01", 4], ["missing_bom", "FG-F", "2027-04", 3]]);
  assert.ok(!r.alerts.some((x) => x.itemCode === "FG-F" && x.type === "missing_policy")); // U85: only the BOM alert
});

test("bundle supplier: planned per mattress, part demand dropped, part POs turned into mattresses", () => {
  const months = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"];
  const input: MrpInput = {
    settings: { runDate: "2026-12-20", cycle: "2026-12", cycleDays: 30, horizonMonths: 6, needDay: 1, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, orderMode: "bundle" }, { supplierCode: "ALDA", supplierName: "Alda", leadTimeDays: 30 }],
    policies: [
      { supplierCode: "HAVAS", itemCode: "COVER-Q", unitCost: 20 },
      { supplierCode: "HAVAS", itemCode: "FOAM-Q", unitCost: 30 },
      { supplierCode: "HAVAS", itemCode: "GLUE", unitCost: 10 },
      { supplierCode: "HAVAS", itemCode: "COVER-K", unitCost: 25 },
      { supplierCode: "ALDA", itemCode: "TICK" },
    ],
    // exploded part demand from the DB (would be dropped for Havas parts)
    forecast: months.flatMap((m) => [
      { itemCode: "COVER-Q", month: m, qty: 10 },
      { itemCode: "GLUE", month: m, qty: 0.5 },
      { itemCode: "TICK", month: m, qty: 10 },
    ]),
    makeForecast: months.map((m) => ({ itemCode: "MAT-Q", month: m, qty: 10 })),
    bundles: [
      { supplierCode: "HAVAS", rootCode: "MAT-Q", description: "Mattress Queen", components: [
        { itemCode: "COVER-Q", qtyPer: 1 }, { itemCode: "FOAM-Q", qtyPer: 2 }, { itemCode: "GLUE", qtyPer: 0.05 }] },
      { supplierCode: "HAVAS", rootCode: "MAT-K", components: [{ itemCode: "COVER-K", qtyPer: 1 }] },
    ],
    inventory: [],
    openPurchases: [
      { itemCode: "COVER-Q", supplierCode: "HAVAS", poNumber: "P9", openQty: 15, etaDate: "2027-03-02" },
      { itemCode: "FOAM-Q", supplierCode: "HAVAS", poNumber: "P9", openQty: 24, etaDate: "2027-03-05" },
    ],
  };
  const r = runMrp(input);
  const codes = r.items.map((i) => i.itemCode);
  assert.ok(codes.includes("MAT-Q") && codes.includes("MAT-K") && codes.includes("TICK"));
  assert.ok(!codes.includes("COVER-K") && !codes.includes("GLUE"));
  // Louis 2026-12-29: the Cover stands for the set. P9 (Mar): 15 covers → 15 sets in March (backlog Dec–Feb first);
  // the 24 foams of P9 neither limit nor add sets and stay on the plan as their own PO, with no demand → nothing ordered
  const mq = r.items.find((i) => i.itemCode === "MAT-Q")!;
  assert.equal(mq.months.find((m) => m.month === "2027-03")!.scheduledReceipts, 15);
  assert.equal(mq.months.find((m) => m.month === "2027-04")!.scheduledReceipts, 0);
  assert.equal(mq.policy.unitCost, 20 + 60 + 0.5);
  const foam = r.items.find((i) => i.itemCode === "FOAM-Q")!;
  assert.equal(foam.months.find((m) => m.month === "2027-03")!.scheduledReceipts, 24);
  assert.equal(foam.months.reduce((a, m) => a + m.plannedReceipt, 0), 0);
  const plan = r.supplierPlans.find((p) => p.supplierCode === "HAVAS")!;
  const line = plan.lines.find((l) => l.itemCode === "MAT-Q")!;
  assert.equal(line.uom, "bộ");
  assert.deepEqual(line.components!.map((c) => c.itemCode), ["COVER-Q", "FOAM-Q", "GLUE"]);
  assert.equal(line.unitCost, 80.5);
  // other supplier untouched
  assert.equal(r.items.find((i) => i.itemCode === "TICK")!.months[2].forecastQty, 10);
  // without bundle mode nothing changes
  const off = runMrp({ ...input, suppliers: [HAVAS, input.suppliers[1]] });
  assert.ok(off.items.some((i) => i.itemCode === "FOAM-Q") && !off.items.some((i) => i.itemCode === "MAT-Q"));
});

test("bundle: part stock and shared part POs go to mattresses by need (U90/U91)", () => {
  const months = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"];
  const mk = (inventory: MrpInput["inventory"], openPurchases: MrpInput["openPurchases"]): MrpInput => ({
    settings: { runDate: "2026-12-01", cycle: "2026-12", cycleDays: 30, horizonMonths: 6, needDay: 1, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, leadTimeDays: 30, orderMode: "bundle" }],
    policies: [{ supplierCode: "HAVAS", itemCode: "COVER" }, { supplierCode: "HAVAS", itemCode: "FOAM" }],
    forecast: [],
    makeForecast: months.flatMap((m) => [{ itemCode: "A", month: m, qty: 10 }, { itemCode: "B", month: m, qty: 20 }, { itemCode: "Z", month: m, qty: 0 }]),
    bundles: ["A", "B", "Z"].map((r) => ({ supplierCode: "HAVAS", rootCode: r, components: [{ itemCode: "COVER", qtyPer: 1 }, { itemCode: "FOAM", qtyPer: 1 }] })),
    inventory, openPurchases,
  });
  const ordered = (r: ReturnType<typeof runMrp>) => r.items.filter((i) => ["A", "B", "Z"].includes(i.itemCode)).reduce((t, i) => t + i.months.reduce((a, m) => a + m.plannedReceipt, 0), 0);
  // U90: 500 covers + 500 foams in stock cover the 180 sets of demand → nothing ordered, 320 parts left
  const r1 = runMrp(mk([{ itemCode: "COVER", onHandQty: 500 }, { itemCode: "FOAM", onHandQty: 500 }], []));
  assert.equal(ordered(r1), 0);
  // QA U205: the 320 shells left over belong to the sets (split by forecast: A 60 → +106, B 120 → +214), not to a part line
  assert.equal(r1.items.find((i) => i.itemCode === "COVER"), undefined);
  assert.equal(r1.items.find((i) => i.itemCode === "A")!.openingAvailable, 60 + 106);
  assert.equal(r1.items.find((i) => i.itemCode === "B")!.openingAvailable, 120 + 214);
  // U91: PO of 180 shared sets in Dec → A gets 60, B 120 (by need), Z (no demand) nothing
  const r2 = runMrp(mk([], [{ itemCode: "COVER", supplierCode: "HAVAS", poNumber: "P", openQty: 180, etaDate: "2026-12-05" }, { itemCode: "FOAM", supplierCode: "HAVAS", poNumber: "P", openQty: 180, etaDate: "2026-12-05" }]));
  const rec = (c: string) => r2.items.find((i) => i.itemCode === c)!.months.reduce((a, m) => a + m.scheduledReceipts, 0);
  assert.equal(rec("A"), 60);
  assert.equal(rec("B"), 120);
  assert.equal(rec("Z"), 0);
  // the PO meets demand just in time, stock stays 0: variant B (Louis 2026-12-29) tops up to safety stock
  // (no forecast error known → 1 month of forecast: A 10, B 20), in whole MOQs (none declared → exact)
  assert.equal(ordered(r2), 30);
  // short stock is shared in proportion: 30 covers for a 30-set month → A 10, B 20, in the opening stock (Louis 2026-12-29)
  const r3 = runMrp(mk([{ itemCode: "COVER", onHandQty: 30 }], []));
  assert.equal(r3.items.find((i) => i.itemCode === "A")!.openingAvailable, 10);
  assert.equal(r3.items.find((i) => i.itemCode === "B")!.openingAvailable, 20);
});

test("bundle: real part POs stay on the plan, MOQ default and container estimate (U95, Louis MOQ/bales)", () => {
  const months = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"];
  const r = runMrp({
    settings: { runDate: "2026-12-10", cycle: "2026-12", cycleDays: 30, horizonMonths: 6, needDay: 1, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, leadTimeDays: 30, orderMode: "bundle", bundleDefaultMoq: 50, containerLengthMm: 12000, baleLayers: 2, containerFillPct: 90 }],
    policies: [{ supplierCode: "HAVAS", itemCode: "COVER-Q" }, { supplierCode: "HAVAS", itemCode: "COVER-K" }],
    forecast: [],
    makeForecast: months.flatMap((m) => [{ itemCode: "X Mattress-QUEEN", month: m, qty: 100 }, { itemCode: "X Mattress-KING", month: m, qty: 20 }]),
    bundles: [
      { supplierCode: "HAVAS", rootCode: "X Mattress-QUEEN", components: [{ itemCode: "COVER-Q", qtyPer: 1 }], pcsPerBale: 90, moqQty: 120 },
      { supplierCode: "HAVAS", rootCode: "X Mattress-KING", components: [{ itemCode: "COVER-K", qtyPer: 1 }], pcsPerBale: null },
    ],
    inventory: [],
    openPurchases: [{ itemCode: "COVER-Q", supplierCode: "HAVAS", poNumber: "ASHT-1", openQty: 30, etaDate: "2026-11-30" }],
  });
  // U95: the real PO line is listed and flagged overdue; the converted sets are not listed
  const plan = r.supplierPlans[0];
  assert.deepEqual(plan.openPurchases.map((p) => p.poNumber), ["ASHT-1"]);
  assert.ok(r.alerts.some((a) => a.type === "expedite" && a.itemCode === "COVER-Q" && a.message.includes("ASHT-1")));
  assert.equal(r.items.find((i) => i.itemCode === "X Mattress-QUEEN")!.months[0].scheduledReceipts, 30);
  // MOQ: declared 120 for Queen, supplier default 50 for King
  const q = r.items.find((i) => i.itemCode === "X Mattress-QUEEN")!;
  const k = r.items.find((i) => i.itemCode === "X Mattress-KING")!;
  assert.equal(q.policy.moqQty, 120);
  assert.equal(k.policy.moqQty, 50);
  assert.equal(k.packing!.moqDefaulted, true);
  // containers: Queen bale 1530 mm → floor(floor(12000/1530)=7 × 2 × 0.9) = 12 bales per 40HC
  assert.equal(q.packing!.balesPerContainer, 12);
  assert.equal(k.packing!.balesPerContainer, 10);
  const t = plan.totals.find((x) => x.month === "2027-02")!;
  const qq = q.months.find((m) => m.month === "2027-02")!.plannedReceipt;
  assert.equal(t.bales, Math.ceil(qq / 90));
  assert.equal(t.containers, Math.round((Math.ceil(qq / 90) / 12) * 100) / 100);
  assert.equal(t.linesWithoutPacking, k.months.find((m) => m.month === "2027-02")!.plannedReceipt > 0 ? 1 : 0);
});

test("bundle containers: unknown when no ordered line has packing (U97); SPLIT HEAD sizes count (U96)", async () => {
  const { baleWidthMm } = await import("../src/bundle.ts");
  assert.equal(baleWidthMm('PRESIDENTIAL 2.0 SPLIT HEAD LUX 14" m Mattress-KING'), 1930);
  assert.equal(baleWidthMm('X Mattress-CKING'), null);
  const months = ["2026-12", "2027-01", "2027-02", "2027-03"];
  const r = runMrp({
    settings: { runDate: "2026-12-10", cycle: "2026-12", cycleDays: 30, horizonMonths: 4, needDay: 1, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, leadTimeDays: 30, orderMode: "bundle", bundleDefaultMoq: 50 }],
    policies: [{ supplierCode: "HAVAS", itemCode: "C" }],
    forecast: [],
    makeForecast: months.map((m) => ({ itemCode: "Y Mattress-QUEEN", month: m, qty: 100 })),
    bundles: [{ supplierCode: "HAVAS", rootCode: "Y Mattress-QUEEN", components: [{ itemCode: "C", qtyPer: 1 }] }],
    inventory: [], openPurchases: [],
  });
  const t = r.supplierPlans[0].totals.find((x) => x.month === "2027-02")!;
  assert.equal(t.containers, null);
  assert.equal(t.bales, null);
  assert.equal(t.linesWithoutPacking, 1);
});

test("several suppliers and none preferred raises a high alert (U112)", () => {
  const input = baseInput();
  input.suppliers = [HAVAS, { supplierCode: "ALDA", supplierName: "Alda", leadTimeDays: 30 }];
  input.policies = [{ supplierCode: "HAVAS", itemCode: "M1" }, { supplierCode: "ALDA", itemCode: "M1" }];
  const r = runMrp(input);
  const a = r.alerts.find((x) => x.type === "supplier_needs_selection");
  assert.ok(a && a.itemCode === "M1" && a.severity === "high" && a.message.includes("Alda"));
  input.policies[1].isPreferred = true;
  assert.ok(!runMrp(input).alerts.some((x) => x.type === "supplier_needs_selection"));
});

test("route = selected BOM: only Havas BTP parts form the set, other Havas parts stay part lines (Louis option A)", () => {
  const months = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"];
  const input: MrpInput = {
    settings: { runDate: "2026-12-20", cycle: "2026-12", cycleDays: 30, horizonMonths: 6, needDay: 1, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, orderMode: "bundle" }],
    policies: [
      { supplierCode: "HAVAS", itemCode: "COVER-Q", unitCost: 20 },
      { supplierCode: "HAVAS", itemCode: "FOAMBOX-Q", unitCost: 30 },
      { supplierCode: "HAVAS", itemCode: "THREAD", unitCost: 1 },
    ],
    // BTP mattress (PT5 BOM): Cover + Foam Box in the set. Make-at-AS mattress: Havas thread only, exploded per part.
    forecast: months.map((m) => ({ itemCode: "THREAD", month: m, qty: 40 })),
    makeForecast: months.flatMap((m) => [{ itemCode: "MAT-PT5", month: m, qty: 10 }, { itemCode: "MAT-AS", month: m, qty: 20 }]),
    bundles: [{ supplierCode: "HAVAS", rootCode: "MAT-PT5", components: [{ itemCode: "COVER-Q", qtyPer: 1 }, { itemCode: "FOAMBOX-Q", qtyPer: 1 }] }],
    inventory: [],
    openPurchases: [],
  };
  const r = runMrp(input);
  const plan = r.supplierPlans.find((p) => p.supplierCode === "HAVAS")!;
  const codes = new Set(plan.lines.map((l) => l.itemCode));
  assert.ok(codes.has("MAT-PT5") && codes.has("THREAD"));
  assert.ok(!codes.has("MAT-AS") && !codes.has("COVER-Q") && !codes.has("FOAMBOX-Q"));
  assert.equal(plan.lines.find((l) => l.itemCode === "MAT-PT5")!.uom, "bộ");
  assert.notEqual(plan.lines.find((l) => l.itemCode === "THREAD")!.uom, "bộ");
  assert.equal(r.items.find((i) => i.itemCode === "THREAD")!.months[3].forecastQty, 40);
});

test("production route per collection: Havas BTP chosen but no BTP BOM → high alert, not planned as AS make", async () => {
  const { toMrpInput } = await import("../src/loader.ts");
  const { runMrp } = await import("../src/mrp.ts");
  const input = toMrpInput({
    parameters: { runDate: "2027-01-05" },
    supplierDefaults: [{ supplier_code: "ALDA", supplier_name: "Alda", lead_time_days: 30 }],
    supplierItemPolicy: [{ supplier_code: "ALDA", item_code: "SPRING", is_preferred: true }],
    inventory: [], openPurchases: [], previousPlan: [],
    forecastDemand: [
      { item_code: "MIDNIGHT-Q", month: "2027-02", qty: 12, demand_type: "independent", is_make: true, bom_status: "missing_route_bom", production_route: "havas_btp" },
      { item_code: "SPRING", month: "2027-02", qty: 12, demand_type: "dependent", is_make: false, bom_status: "missing_route_bom", production_route: "havas_btp" },
      { item_code: "ROSE-Q", month: "2027-02", qty: 3, demand_type: "independent", is_make: true, bom_status: "missing_route_bom", production_route: "as_make" },
    ],
  });
  const r = runMrp(input);
  const a = r.alerts.filter((x) => x.type === "missing_bom");
  assert.deepEqual(a.map((x) => [x.itemCode, x.qty]), [["MIDNIGHT-Q", 12], ["SPRING", 12], ["ROSE-Q", 3]]);
  assert.match(a[0].message, /BOM đặt BTP từ HV/);
  assert.match(a[2].message, /BOM sản xuất tại AS/);
  assert.equal(a[0].severity, "high");
  assert.ok(!r.items.some((i) => i.itemCode === "SPRING" && i.months.some((m) => m.grossDemand > 0)));
});

test("route Havas BTP without BTP BOM: still ordered from Havas per mattress (MOQ), AS materials not bought, alert raised", async () => {
  const { toMrpInput } = await import("../src/loader.ts");
  const { runMrp } = await import("../src/mrp.ts");
  const input = toMrpInput({
    parameters: { runDate: "2027-01-05", horizonMonths: 8 },
    supplierDefaults: [
      { supplier_code: "HAVAS", supplier_name: "Havas", lead_time_days: 90, order_mode: "bundle", bundle_default_moq: 50 },
      { supplier_code: "ALDA", supplier_name: "Alda", lead_time_days: 30 },
    ],
    supplierItemPolicy: [{ supplier_code: "ALDA", item_code: "SPRING", is_preferred: true }],
    inventory: [], openPurchases: [], previousPlan: [],
    forecastDemand: ["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08"].flatMap((m) => [
      { item_code: "MIDNIGHT-Q", description: "Midnight Queen", month: m, qty: 10, demand_type: "independent", is_make: true, bom_status: "missing_route_bom", production_route: "havas_btp" },
      { item_code: "SPRING", month: m, qty: 10, demand_type: "dependent", is_make: false, bom_status: "missing_route_bom", production_route: "havas_btp" },
    ]),
    bundlePolicy: [{ supplier_code: "HAVAS", root_item_code: "MIDNIGHT-Q", moq_qty: 30 }],
  });
  const r = runMrp(input);
  const plan = r.supplierPlans.find((p) => p.supplierCode === "HAVAS")!;
  const line = plan.lines.find((l) => l.itemCode === "MIDNIGHT-Q")!;
  assert.equal(line.uom, "bộ");
  assert.equal(line.moqQty, 30);
  assert.equal(line.unitCost, null);
  assert.ok(line.cells.some((c) => c.qty >= 30));
  assert.ok(!r.items.some((i) => i.itemCode === "SPRING" && i.months.some((m) => m.grossDemand > 0)));
  assert.ok(r.alerts.some((a) => a.type === "missing_bom" && a.itemCode === "MIDNIGHT-Q" && /BTP từ HV/.test(a.message)));
});

test("route Havas BTP: incomplete BTP BOM flagged but planned (U130); no BOM at all still gets the Havas line (U132)", async () => {
  const { toMrpInput } = await import("../src/loader.ts");
  const { runMrp } = await import("../src/mrp.ts");
  const months = ["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"];
  const input = toMrpInput({
    parameters: { runDate: "2027-01-05", horizonMonths: 6 },
    supplierDefaults: [{ supplier_code: "HAVAS", supplier_name: "Havas", lead_time_days: 90, order_mode: "bundle", bundle_default_moq: 50 }],
    supplierItemPolicy: [{ supplier_code: "HAVAS", item_code: "FOAMBOX-P", is_preferred: true }],
    inventory: [], openPurchases: [], previousPlan: [],
    forecastDemand: months.flatMap((m) => [
      { item_code: "PRES-Q", month: m, qty: 10, demand_type: "independent", is_make: true, bom_status: "ok", production_route: "havas_btp", bom_note: "btp_incomplete" },
      { item_code: "CAP-CK", month: m, qty: 5, demand_type: "independent", is_make: false, bom_status: "missing_route_bom", production_route: "havas_btp" },
    ]),
    bundleComponents: [{ supplier_code: "HAVAS", root_item_code: "PRES-Q", component_item_code: "FOAMBOX-P", qty_per_root: 1 }],
  });
  const r = runMrp(input);
  const plan = r.supplierPlans.find((p) => p.supplierCode === "HAVAS")!;
  assert.ok(plan.lines.some((l) => l.itemCode === "PRES-Q" && l.uom === "bộ"));
  assert.ok(plan.lines.some((l) => l.itemCode === "CAP-CK" && l.uom === "bộ"));
  const a = r.alerts.find((x) => x.itemCode === "PRES-Q")!;
  assert.equal(a.severity, "high");
  assert.match(a.message, /thiếu Cover hoặc Foam Box/);
  assert.ok(r.alerts.some((x) => x.itemCode === "CAP-CK" && /BOM đặt BTP từ HV/.test(x.message)));
});

test("U136: components exploded from MPS = FG demand net of FG stock (earliest months first), run month prorated once", async () => {
  const { toMrpInput } = await import("../src/loader.ts");
  const { runMrp } = await import("../src/mrp.ts");
  const months = ["2027-01", "2027-02", "2027-03"];
  const input = toMrpInput({
    parameters: { runDate: "2027-01-16", horizonMonths: 3 }, // Jan: 16 of 31 days left
    supplierDefaults: [{ supplier_code: "ALDA", supplier_name: "Alda", lead_time_days: 30 }],
    supplierItemPolicy: [{ supplier_code: "ALDA", item_code: "SPRING", is_preferred: true }, { supplier_code: "ALDA", item_code: "GLUE", is_preferred: true }],
    inventory: [{ item_code: "MAT-Q", on_hand_qty: 40 }],
    openPurchases: [], previousPlan: [],
    forecastDemand: months.flatMap((m) => [
      { item_code: "MAT-Q", month: m, qty: 31, demand_type: "independent", is_make: true, bom_status: "ok" },
      // gross dependent rows from the DB: must be ignored when the explosion is given
      { item_code: "SPRING", month: m, qty: 31, demand_type: "dependent", is_make: false, bom_status: "ok" },
      { item_code: "GLUE", month: m, qty: 62, demand_type: "dependent", is_make: false, bom_status: "ok" },
    ]),
    bomExplosion: [
      { root_item_code: "MAT-Q", component_item_code: "SPRING", qty_per_root: 1, component_is_make: false },
      { root_item_code: "MAT-Q", component_item_code: "GLUE", qty_per_root: 2, component_is_make: false },
      { root_item_code: "MAT-Q", component_item_code: "SEMI", qty_per_root: 1, component_is_make: true },
    ],
  });
  const r = runMrp(input);
  const g = (code: string) => r.items.find((i) => i.itemCode === code)!.months.map((m) => m.grossDemand);
  // Jan: 31 × 16/31 = 16 ≤ stock 40 → 0; Feb: 31 − 24 left = 7; Mar: 31
  assert.deepEqual(g("SPRING"), [0, 7, 31]);
  assert.deepEqual(g("GLUE"), [0, 14, 62]);
  assert.ok(!r.items.some((i) => i.itemCode === "SEMI"));
  // stock smaller than the prorated run month: Jan remainder prorated only once
  const r2 = runMrp(toMrpInput({ ...{ parameters: { runDate: "2027-01-16", horizonMonths: 3 } }, supplierDefaults: [{ supplier_code: "ALDA", supplier_name: "Alda", lead_time_days: 30 }], supplierItemPolicy: [{ supplier_code: "ALDA", item_code: "SPRING", is_preferred: true }], inventory: [{ item_code: "MAT-Q", on_hand_qty: 6 }], openPurchases: [], previousPlan: [], forecastDemand: months.map((m) => ({ item_code: "MAT-Q", month: m, qty: 31, demand_type: "independent", is_make: true, bom_status: "ok" })), bomExplosion: [{ root_item_code: "MAT-Q", component_item_code: "SPRING", qty_per_root: 1 }] }));
  assert.deepEqual(r2.items.find((i) => i.itemCode === "SPRING")!.months.map((m) => m.grossDemand), [10, 31, 31]);
});

test("whole units (Louis 2026-12-28): prorated run-month FG forecast rounded up, FG stock down, components not re-prorated", async () => {
  const { toMrpInput } = await import("../src/loader.ts");
  const { runMrp } = await import("../src/mrp.ts");
  const r = runMrp(toMrpInput({
    parameters: { runDate: "2027-01-28", horizonMonths: 2 }, // 4 of 31 days left: 10 × 4/31 = 1.29 → 2
    supplierDefaults: [{ supplier_code: "ALDA", supplier_name: "Alda", lead_time_days: 30 }],
    supplierItemPolicy: [{ supplier_code: "ALDA", item_code: "GLUE", is_preferred: true }],
    inventory: [{ item_code: "MAT-Q", on_hand_qty: 0.6 }], openPurchases: [], previousPlan: [],
    forecastDemand: ["2027-01", "2027-02"].map((m) => ({ item_code: "MAT-Q", month: m, qty: 10, demand_type: "independent", is_make: true, bom_status: "ok" })),
    bomExplosion: [{ root_item_code: "MAT-Q", component_item_code: "GLUE", qty_per_root: 2.5 }],
  }));
  assert.deepEqual(r.items.find((i) => i.itemCode === "GLUE")!.months.map((m) => m.grossDemand), [5, 25]);
});

test("Havas set representative (Louis 2026-12-29): QPAD else Cover; its stock adds to FG opening stock; other parts do not limit", () => {
  const mk = (inventory: MrpInput["inventory"], comps: { itemCode: string; qtyPer: number }[]): MrpInput => ({
    settings: { runDate: "2026-12-01", cycle: "2026-12", cycleDays: 30, horizonMonths: 6, needDay: 7, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, leadTimeDays: 90, orderMode: "bundle" }],
    policies: comps.map((c) => ({ supplierCode: "HAVAS", itemCode: c.itemCode })),
    forecast: [],
    makeForecast: ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"].map((m) => ({ itemCode: "ECO-T", month: m, qty: 30 })),
    bundles: [{ supplierCode: "HAVAS", rootCode: "ECO-T", components: comps }],
    inventory, openPurchases: [],
  });
  assert.deepEqual(representativeParts([{ itemCode: "FOAM BOX X", qtyPer: 1 }, { itemCode: "Cover-X", qtyPer: 1 }, { itemCode: "QPAD-X", qtyPer: 1 }]).map((c) => c.itemCode), ["QPAD-X"]);
  assert.deepEqual(representativeParts([{ itemCode: "FOAM BOX X", qtyPer: 1 }, { itemCode: "Cover-X", qtyPer: 1 }]).map((c) => c.itemCode), ["Cover-X"]);
  assert.deepEqual(representativeParts([{ itemCode: "Foundation Cover (Black)-Group B-FULL", qtyPer: 1 }]).map((c) => c.itemCode), ["Foundation Cover (Black)-Group B-FULL"]);
  assert.deepEqual(representativeParts([{ itemCode: "FOAM BOX D43", qtyPer: 1 }]).map((c) => c.itemCode), ["FOAM BOX D43"]);
  const comps = [{ itemCode: "Cover-ECO-T", qtyPer: 1 }, { itemCode: "FOAM BOX ECO-T", qtyPer: 1 }];
  // 20 FG + 70 covers (no foam box) → opening 90 sets, like Louis's Excel CS; the whole cover stock counts (used by this set only)
  const r = runMrp(mk([{ itemCode: "ECO-T", onHandQty: 20 }, { itemCode: "Cover-ECO-T", onHandQty: 70 }], comps));
  const eco = r.items.find((i) => i.itemCode === "ECO-T")!;
  assert.equal(eco.openingAvailable, 90);
  assert.equal(eco.months[0].projectedEnd, 60);
  assert.ok(!r.items.some((i) => i.itemCode === "Cover-ECO-T"));
  // Louis 15:04 UTC: QPAD and Cover are the same shell → both count together (one set needs one shell)
  const q = runMrp(mk([{ itemCode: "Cover-ECO-T", onHandQty: 70 }, { itemCode: "QPAD-ECO-T", onHandQty: 5 }], [...comps, { itemCode: "QPAD-ECO-T", qtyPer: 1 }]));
  assert.equal(q.items.find((i) => i.itemCode === "ECO-T")!.openingAvailable, 75);
  // ARIA PLUSH 12" KING case, real BOM shape (QA U209): BOM has only QPAD + Foam Box; the twin Cover (same name) has
  // 42 on hand + 42 on a PO → found by name, 42 opening sets + 42 arriving
  const k = runMrp({ ...mk([{ itemCode: "Cover-AP-K", onHandQty: 42 }], [{ itemCode: "QPAD-AP-K", qtyPer: 1 }, { itemCode: "FOAM BOX AP-K", qtyPer: 1 }]),
    makeForecast: ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"].map((m) => ({ itemCode: "ECO-T", month: m, qty: 30 })),
    openPurchases: [{ itemCode: "Cover-AP-K", supplierCode: "HAVAS", poNumber: "ASHT-896", openQty: 42, etaDate: "2027-02-06" }] });
  const ak = k.items.find((i) => i.itemCode === "ECO-T")!;
  assert.equal(ak.openingAvailable, 42);
  assert.equal(ak.months.reduce((a, m) => a + m.scheduledReceipts, 0), 42);
  assert.ok(!k.items.some((i) => i.itemCode === "Cover-AP-K"));
});

test("QA U205: shell POs beyond a month's need still reach the set (aria.mjs: 30 stock, 120 overdue, 10 a month)", () => {
  const months = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11", "2027-12"];
  const r = runMrp({
    settings: { runDate: "2026-12-01", cycle: "2026-12", cycleDays: 30, horizonMonths: 13, needDay: 7, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, leadTimeDays: 90, orderMode: "bundle" }],
    policies: [{ supplierCode: "HAVAS", itemCode: "Cover-AR" }],
    forecast: [],
    makeForecast: months.map((m) => ({ itemCode: "AR", month: m, qty: 10 })),
    bundles: [{ supplierCode: "HAVAS", rootCode: "AR", components: [{ itemCode: "Cover-AR", qtyPer: 1 }], moqQty: 50 }],
    salesHistory: ["2026-08", "2026-09", "2026-10", "2026-11"].map((m) => ({ itemCode: "AR", month: m, qty: 10 })),
    inventory: [{ itemCode: "Cover-AR", onHandQty: 30 }],
    openPurchases: [{ itemCode: "Cover-AR", supplierCode: "HAVAS", poNumber: "P", openQty: 120, etaDate: "2026-11-01" }],
  });
  const it = r.items.find((i) => i.itemCode === "AR")!;
  assert.equal(it.months[0].scheduledReceipts, 120); // the whole overdue PO in the run month
  assert.equal(it.months.find((m) => m.month === "2027-03")!.projectedEnd, 150 - 40); // stock no longer drops to 0
  assert.equal(it.packing!.plan!.level, "excess");
});

test("QA U213: a shell shared with a set that sells nothing behaves like an unshared one (shared87.mjs)", () => {
  const months = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11", "2027-12"];
  const mk = (shared: boolean): MrpInput => ({
    settings: { runDate: "2026-12-01", cycle: "2026-12", cycleDays: 30, horizonMonths: 13, needDay: 7, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, leadTimeDays: 90, orderMode: "bundle" }],
    policies: [{ supplierCode: "HAVAS", itemCode: "Cover-S" }],
    forecast: [],
    makeForecast: months.flatMap((m) => [{ itemCode: "S1", month: m, qty: 20 }, ...(shared ? [{ itemCode: "S2", month: m, qty: 0 }] : [])]),
    bundles: (shared ? ["S1", "S2"] : ["S1"]).map((r) => ({ supplierCode: "HAVAS", rootCode: r, components: [{ itemCode: "Cover-S", qtyPer: 1 }] })),
    inventory: [{ itemCode: "Cover-S", onHandQty: 60 }],
    openPurchases: [{ itemCode: "Cover-S", supplierCode: "HAVAS", poNumber: "P", openQty: 120, etaDate: "2026-11-01" }],
  });
  const orders = (r: ReturnType<typeof runMrp>) => Object.fromEntries(r.items.find((i) => i.itemCode === "S1")!.months.filter((m) => m.plannedReceipt > 0).map((m) => [m.month, m.plannedReceipt]));
  const alone = orders(runMrp(mk(false)));
  assert.deepEqual(orders(runMrp(mk(true))), alone);
  assert.equal(Object.keys(alone)[0], "2027-08");
});

test("QA U217: shared shell stock still goes to the sets when their own FG stock covers the whole horizon", () => {
  const months = ["2026-12", "2027-01", "2027-02"];
  const r = runMrp({
    settings: { runDate: "2026-12-01", cycle: "2026-12", cycleDays: 30, horizonMonths: 3, needDay: 7, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, leadTimeDays: 90, orderMode: "bundle" }],
    policies: [{ supplierCode: "HAVAS", itemCode: "Cover-S" }],
    forecast: [],
    makeForecast: months.flatMap((m) => [{ itemCode: "S1", month: m, qty: 10 }, { itemCode: "S2", month: m, qty: 30 }]),
    bundles: ["S1", "S2"].map((r) => ({ supplierCode: "HAVAS", rootCode: r, components: [{ itemCode: "Cover-S", qtyPer: 1 }] })),
    inventory: [{ itemCode: "S1", onHandQty: 100 }, { itemCode: "S2", onHandQty: 100 }, { itemCode: "Cover-S", onHandQty: 40 }],
    openPurchases: [],
  });
  assert.equal(r.items.find((i) => i.itemCode === "Cover-S"), undefined);
  assert.equal(r.items.find((i) => i.itemCode === "S1")!.openingAvailable, 110);
  assert.equal(r.items.find((i) => i.itemCode === "S2")!.openingAvailable, 130);
});

test("Havas set variant B (Louis 2026-12-29): SS Z95% capped 1 month, MOQ multiples, ETA+5/day-20, 3.5-month rule, Max warns only", () => {
  const months = ["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11", "2027-12"];
  const fc = [11, 12, 16, 13, 15, 13, 14, 15, 17, 14, 14, 12]; // ECOFLEX 11" Twin dry run shown to Louis
  const input: MrpInput = {
    settings: { runDate: "2027-01-01", cycle: "2027-01", cycleDays: 30, horizonMonths: 12, needDay: 1, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, leadTimeDays: 90, orderMode: "bundle" }],
    policies: [{ supplierCode: "HAVAS", itemCode: "Cover-ECO11-T" }],
    forecast: [],
    makeForecast: months.map((m, i) => ({ itemCode: "ECO11-T", month: m, qty: fc[i] })),
    bundles: [{ supplierCode: "HAVAS", rootCode: "ECO11-T", moqQty: 90, components: [{ itemCode: "Cover-ECO11-T", qtyPer: 1 }] }],
    inventory: [{ itemCode: "ECO11-T", onHandQty: 9 }, { itemCode: "Cover-ECO11-T", onHandQty: 22 }],
    openPurchases: [],
    forecastAccuracy: [{ itemCode: "ECO11-T", wmape: 0.5, errorStdDev: 9.3274, bias: 0, monthsTested: 6 }],
    salesHistory: [{ itemCode: "ECO11-T", month: "2026-09", qty: 19 }, { itemCode: "ECO11-T", month: "2026-10", qty: 19 }, { itemCode: "ECO11-T", month: "2026-11", qty: 8 }, { itemCode: "ECO11-T", month: "2026-12", qty: 2 }],
  };
  const r = runMrp(input);
  const it = r.items.find((i) => i.itemCode === "ECO11-T")!;
  assert.equal(it.policy.safetyStockQty, 14); // min(1.645 × 9.33 × √3 = 26.6, 1 × avg forecast of the next 3 full months Feb–Apr = 13.7)
  const planned = Object.fromEntries(it.months.filter((m) => m.plannedReceipt > 0).map((m) => [m.month, m.plannedReceipt]));
  // dry run had 09; since QA U206 safety stock triggers the order (stock would drop below 14 in 08)
  assert.deepEqual(planned, { "2027-04": 90, "2027-08": 90 });
  assert.equal(it.months.find((m) => m.month === "2027-03")!.projectedEnd, -8); // short before any order can arrive, carried
  const plan = it.packing!.plan!;
  assert.equal(plan.maxStock, 48);
  assert.equal(plan.level, "short_before_arrival");
  assert.equal(plan.shortBeforeArrival, 8);
  assert.equal(plan.orderNow, 90);
  assert.match(plan.message, /THIẾU 8 bộ.*ĐẶT 90 bộ \(về 04\/2027\) - MOQ làm vượt tồn tối đa, cần duyệt/);
  assert.equal(it.packing!.pcsPerBale, 90); // 1 bale = MOQ when not declared
  // ETA + 5 days, from the 20th on → next month
  const r2 = runMrp({ ...input, openPurchases: [{ itemCode: "Cover-ECO11-T", supplierCode: "HAVAS", poNumber: "P", openQty: 30, etaDate: "2027-02-16" }] });
  const m2 = r2.items.find((i) => i.itemCode === "ECO11-T")!.months;
  // ETA 16/02 + 5 = 21/02 → counted in March; the whole PO arrives in March (only this set uses the cover, QA U205)
  assert.equal(m2.find((m) => m.month === "2027-02")!.scheduledReceipts, 0);
  assert.equal(m2.find((m) => m.month === "2027-03")!.scheduledReceipts, 30);
  assert.equal(m2.reduce((a, m) => a + m.scheduledReceipts, 0), 30);
});

test("forecast chained by planner factors (Louis 2026-12-31: áp theo số của tôi cài)", async () => {
  const { buildForecast } = await import("../src/forecast.ts");
  const f = [1, 1.1, 1.35, 0.8, 1.15, 0.9, 1.05, 1.1, 1.2, 0.8, 1.05, 0.8];
  // flat 100 a month for Sep–Nov 2026, de-seasonalised by the same chain → level 100 at Nov
  const lv = { "2026-09": 1 / (1.05 * 0.8), "2026-10": 1 / 1.05, "2026-11": 1 };
  const history = Object.entries(lv).map(([month, x]) => ({ itemCode: "A", month, qty: 100 * x }));
  const lines = buildForecast(history, [{ itemCode: "A", modelKey: "M" }], {
    cutoffMonth: "2026-11", horizonMonths: 13, seasonality: Array(12).fill(1), baseMethod: "seasonal_index",
    seasonalOverrides: Array(12).fill(1), chainFactors: f, backtestMonths: 1,
  });
  const q = Object.fromEntries(lines.map((l) => [l.month, l.statisticalQty]));
  assert.equal(q["2026-12"], 80); // 100 × 0.8
  assert.equal(q["2027-01"], 80); // × 1
  assert.equal(q["2027-03"], Math.ceil(100 * 0.8 * 1 * 1.1 * 1.35 - 1e-9)); // 119
  assert.equal(q["2027-11"], Math.ceil(100 * f.reduce((a, b) => a * b, 1) - 1e-9)); // 115: the yearly growth is kept
  assert.equal(lines.find((l) => l.month === "2027-03")!.seasonFactor, 1.35); // the factor shown = the one typed
});

test("QA U226: Havas-route mattress without BTP BOM counts its Cover found by name (stock + POs)", async () => {
  const { shellNameOf } = await import("../src/bundle.ts");
  assert.equal(shellNameOf('MIDNIGHT 2.0 FIRM 14" m Mattress-KING'), 'MIDNIGHT 2.0 FIRM 14"-KING');
  const months = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"];
  const root = 'MIDNIGHT 2.0 FIRM 14" m Mattress-KING';
  const r = runMrp({
    settings: { runDate: "2026-12-01", cycle: "2026-12", cycleDays: 30, horizonMonths: 6, needDay: 7, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, leadTimeDays: 90, orderMode: "bundle" }],
    policies: [],
    forecast: [],
    makeForecast: months.map((m) => ({ itemCode: root, month: m, qty: 10 })),
    bundles: [{ supplierCode: "HAVAS", rootCode: root, components: [], withoutBom: true }],
    inventory: [{ itemCode: 'Cover-MIDNIGHT 2.0 FIRM 14"-KING', onHandQty: 15 }],
    openPurchases: [{ itemCode: 'Cover-MIDNIGHT 2.0 FIRM 14"-KING', supplierCode: "HAVAS", poNumber: "P", openQty: 40, etaDate: "2027-01-05" }],
  });
  const it = r.items.find((i) => i.itemCode === root)!;
  assert.equal(it.openingAvailable, 15);
  assert.equal(it.months.reduce((a, m) => a + m.scheduledReceipts, 0), 40);
});

test("QA U226b: BTP BOM with Foam Box but no Cover also counts the Cover found by name", () => {
  const months = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"];
  const root = 'PRESIDENTIAL 2.0 LUX 14" Mattress-KING';
  const r = runMrp({
    settings: { runDate: "2026-12-01", cycle: "2026-12", cycleDays: 30, horizonMonths: 6, needDay: 7, demandRule: "max", backorders: true, excessCoverMonths: 3 },
    suppliers: [{ ...HAVAS, leadTimeDays: 90, orderMode: "bundle" }],
    policies: [],
    forecast: [],
    makeForecast: months.map((m) => ({ itemCode: root, month: m, qty: 10 })),
    bundles: [{ supplierCode: "HAVAS", rootCode: root, components: [{ itemCode: "FOAM BOX-PRES LUX-KING", qtyPer: 1 }] }],
    inventory: [],
    openPurchases: [{ itemCode: 'Cover-PRESIDENTIAL 2.0 LUX 14"-KING', supplierCode: "HAVAS", poNumber: "P", openQty: 44, etaDate: "2027-01-05" }],
  });
  const it = r.items.find((i) => i.itemCode === root)!;
  assert.equal(it.months.reduce((a, m) => a + m.scheduledReceipts, 0), 44);
  assert.deepEqual(it.bundleComponents!.map((c) => c.itemCode), ["FOAM BOX-PRES LUX-KING", 'Cover-PRESIDENTIAL 2.0 LUX 14"-KING']);
});

test("QA U262: add mode adds the old model's forecast by size, old stock used up first, share applied", async () => {
  const { buildForecast } = await import("../src/forecast.ts");
  const hist = [];
  for (const m of ["2026-09", "2026-10", "2026-11"]) {
    hist.push({ itemCode: "NEW-Q", month: m, qty: 10 }, { itemCode: "OLD-Q", month: m, qty: 20 }, { itemCode: "OLD-K", month: m, qty: 4 });
  }
  const items = [
    { itemCode: "NEW-Q", modelKey: "M 2.0", forecastEnabled: true, sizeRank: 50, addModelKey: "M", addShare: 1 },
    { itemCode: "OLD-Q", modelKey: "M", forecastEnabled: false, sizeRank: 50 },
    { itemCode: "OLD-K", modelKey: "M", forecastEnabled: false, sizeRank: 60 },
  ];
  const base = { cutoffMonth: "2026-11", horizonMonths: 3, seasonality: Array(12).fill(1), baseMethod: "seasonal_index" as const, chainFactors: Array(12).fill(1) };
  const off = buildForecast(hist, items.map((i) => ({ ...i, addModelKey: null })), base);
  assert.deepEqual(off.map((l) => l.statisticalQty), [10, 10, 10]);
  // old model level 24/month; the 2.0 model has only a Queen here, so (like borrowed history) it takes all 24.
  // Old Queen stock 30 is used first: 24 → 0, 6 of the next 24, then full. Old King stock has no 2.0 size here.
  const on = buildForecast(hist, items, { ...base, addSourceStock: { "OLD-Q": 30, "OLD-K": 99 } });
  assert.deepEqual(on.map((l) => l.statisticalQty), [10, 10 + 18, 10 + 24]);
  assert.deepEqual(on.map((l) => l.addedQty ?? 0), [0, 18, 24]);
  const half = buildForecast(hist, items.map((i) => (i.addModelKey ? { ...i, addShare: 0.5 } : i)), base);
  assert.deepEqual(half.map((l) => l.statisticalQty), [22, 22, 22]);
});
