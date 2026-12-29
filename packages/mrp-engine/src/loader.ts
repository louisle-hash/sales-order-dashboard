// Maps rows from the Supabase views/RPCs (Agent 2 schema, supply-planning-db) to MrpInput.
// Pure: the Edge Function fetches the rows and passes them here.

import type {
  BomIssue,
  BundleDef,
  ForecastAccuracy,
  InventoryPosition,
  MrpInput,
  MrpSettings,
  OpenPurchaseLine,
  PreviousPlanLine,
  SafetyStockPolicy,
  SupplierDefaults,
  SupplierItemPolicy,
  Zone,
} from "./types.ts";

/** bom_status values that stop a line from being planned (only the BOM alert is raised). */
const BOM_BLOCKING = new Set(["missing", "needs_selection", "missing_route_bom"]);

type Row = Record<string, unknown>;
const num = (v: unknown, d = 0): number => (v === null || v === undefined || v === "" ? d : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
const str = (v: unknown): string => String(v ?? "");

export interface DbRows {
  parameters: Row; // mrp_run.parameters (camelCase MrpSettings)
  supplierDefaults: Row[]; // v_mrp_supplier_defaults
  supplierItemPolicy: Row[]; // v_mrp_supplier_item_policy
  forecastDemand: Row[]; // mrp_forecast_demand(version_id)
  forecastAccuracy?: Row[]; // forecast_item_accuracy joined with item_code
  inventory: Row[]; // v_mrp_inventory_position
  openPurchases: Row[]; // v_mrp_open_purchases
  previousPlan: Row[]; // v_mrp_previous_plan
  openSales?: Row[]; // v_mrp_open_sales (item_code, month, qty)
  bundlePolicy?: Row[]; // v_mrp_bundle_policy (supplier_code, root_item_code, moq_qty, pcs_per_bale)
  bundleComponents?: Row[]; // v_mrp_bundle_components (supplier_code, root_item_code, root_description, component_item_code, qty_per_root)
  /** v_mrp_bom_explosion (root_item_code, component_item_code, qty_per_root, component_is_make): selected BOMs, all levels.
   * When given, dependent demand is exploded here from the MPS (FG demand net of FG stock, U136) instead of
   * taking the dependent rows of mrp_forecast_demand (which explode the gross forecast). */
  bomExplosion?: Row[];
  /** v_mrp_sales_monthly: actual shipped qty per item and month (set Max stock) */
  salesMonthly?: Row[];
}

export function safetyStockFromRow(r: Row): SafetyStockPolicy | null {
  switch (r.safety_stock_method) {
    case "fixed":
      return { method: "fixed", qty: num(r.safety_stock_qty) };
    case "days_of_cover":
      return { method: "days_of_cover", days: num(r.safety_stock_days) };
    case "statistical":
      return {
        method: "statistical",
        serviceZ: num(r.service_z, 1.65),
        leadTimeSigmaDays: num(r.lead_time_sigma_days, 7),
        forecastErrorPct: numOrNull(r.forecast_error_pct),
      };
    default:
      return num(r.safety_stock_qty) > 0 ? { method: "fixed", qty: num(r.safety_stock_qty) } : null;
  }
}

export function toMrpInput(rows: DbRows): MrpInput {
  const p = rows.parameters;
  const settings: MrpSettings = {
    runDate: str(p.runDate).slice(0, 10),
    cycle: str(p.cycle),
    cycleDays: num(p.cycleDays, 30),
    horizonMonths: num(p.horizonMonths, 13),
    needDay: num(p.needDay, 1),
    demandRule: p.demandRule === "sum" ? "sum" : "max",
    backorders: p.backorders !== false,
    excessCoverMonths: num(p.excessCoverMonths, 3),
  };

  const suppliers: SupplierDefaults[] = rows.supplierDefaults.map((r) => ({
    supplierCode: str(r.supplier_code),
    supplierName: str(r.supplier_name),
    leadTimeDays: num(r.lead_time_days),
    bufferDays: num(r.buffer_days),
    containerCbm: numOrNull(r.container_cbm),
    orderMode: r.order_mode === "bundle" ? "bundle" : "component",
    bundleDefaultMoq: numOrNull(r.bundle_default_moq),
    containerLengthMm: numOrNull(r.container_length_mm),
    baleLayers: numOrNull(r.bale_layers),
    containerFillPct: numOrNull(r.container_fill_pct),
  }));

  const policies: SupplierItemPolicy[] = rows.supplierItemPolicy.map((r) => ({
    supplierCode: str(r.supplier_code),
    itemCode: str(r.item_code),
    supplierItemCode: (r.supplier_item_code as string) ?? null,
    description: (r.description as string) ?? null,
    uom: (r.uom as string) ?? null,
    leadTimeDays: numOrNull(r.lead_time_days_override),
    bufferDays: numOrNull(r.buffer_days),
    moqQty: numOrNull(r.moq_qty),
    orderMultiple: numOrNull(r.order_multiple),
    safetyStock: safetyStockFromRow(r),
    unitCbm: numOrNull(r.unit_cbm),
    unitCost: numOrNull(r.unit_cost),
    isPreferred: r.is_preferred === true,
  }));

  // Make items are produced in-house: their components come through the BOM explosion.
  // mrp_forecast_demand flags lines (independent or dependent) whose BOM is unusable (bom_status 'missing' | 'needs_selection'
  // | 'missing_route_bom' = the collection's production route (Louis 2026-12-27: AS make / Havas BTP) has no BOM of that route).
  const issues = new Map<string, BomIssue>();
  for (const r of rows.forecastDemand) {
    const st = r.bom_status;
    // independent and dependent (semi-finished) rows; the DB decides when 'missing' applies (U82: not tied to is_make)
    if (!BOM_BLOCKING.has(st as string)) continue;
    const code = str(r.item_code), month = str(r.month).slice(0, 7);
    const route = r.production_route === "havas_btp" || r.production_route === "as_make" ? r.production_route : undefined;
    const cur = issues.get(code) ?? { itemCode: code, status: st as BomIssue["status"], firstMonth: null, qty: 0, versions: numOrNull(r.bom_versions) ?? undefined, ...(route ? { route } : {}) };
    if (num(r.qty) > 0) {
      cur.qty += num(r.qty);
      if (!cur.firstMonth || month < cur.firstMonth) cur.firstMonth = month;
    }
    issues.set(code, cur);
  }
  // U130: route Havas BTP whose BTP BOM lacks a Cover or a Foam Box: still planned, but flagged (bom_note 'btp_incomplete').
  for (const r of rows.forecastDemand) {
    if (r.bom_note !== "btp_incomplete" || r.production_route !== "havas_btp" || r.demand_type === "dependent" || BOM_BLOCKING.has(r.bom_status as string)) continue;
    const code = str(r.item_code), month = str(r.month).slice(0, 7);
    const cur = issues.get(code) ?? { itemCode: code, status: "btp_incomplete" as const, route: "havas_btp" as const, firstMonth: null, qty: 0 };
    if (num(r.qty) > 0) {
      cur.qty += num(r.qty);
      if (!cur.firstMonth || month < cur.firstMonth) cur.firstMonth = month;
    }
    issues.set(code, cur);
  }
  const bomIssues = [...issues.values()].filter((b) => b.qty > 0);
  // U85: lines whose BOM is unusable raise only the BOM alert, they are not planned as purchases
  const useMps = (rows.bomExplosion?.length ?? 0) > 0;
  const forecast = rows.forecastDemand
    .filter((r) => r.is_make !== true && !BOM_BLOCKING.has(r.bom_status as string) && !(useMps && r.demand_type === "dependent"))
    .map((r) => ({ itemCode: str(r.item_code), month: str(r.month).slice(0, 7), qty: num(r.qty) }));

  const forecastAccuracy: ForecastAccuracy[] = (rows.forecastAccuracy ?? []).map((r) => ({
    itemCode: str(r.item_code),
    wmape: numOrNull(r.wmape),
    errorStdDev: num(r.error_std_dev),
    bias: num(r.bias),
    monthsTested: num(r.months_tested),
  }));

  const inventory: InventoryPosition[] = rows.inventory.map((r) => ({
    itemCode: str(r.item_code),
    onHandQty: num(r.on_hand_qty),
    allocatedQty: num(r.allocated_qty),
    qualityHoldQty: num(r.quality_hold_qty),
  }));

  const openPurchases: OpenPurchaseLine[] = rows.openPurchases
    .filter((r) => r.eta_date && num(r.open_qty) > 0)
    .map((r) => ({
      itemCode: str(r.item_code),
      supplierCode: str(r.supplier_code),
      poNumber: str(r.po_number),
      openQty: num(r.open_qty),
      etaDate: str(r.eta_date).slice(0, 10),
    }));

  const previousPlan: PreviousPlanLine[] = rows.previousPlan.map((r) => ({
    supplierCode: str(r.supplier_code),
    itemCode: str(r.item_code),
    month: str(r.month).slice(0, 7),
    zone: str(r.zone) as Zone,
    qty: num(r.qty),
    cycle: str(r.cycle),
  }));

  const openSales = (rows.openSales ?? []).map((r) => ({
    itemCode: str(r.item_code),
    month: str(r.month).slice(0, 7),
    qty: num(r.qty),
  }));

  // Finished products with a usable BOM: their own demand, for bundle-mode suppliers.
  const makeForecast = rows.forecastDemand
    .filter((r) => r.is_make === true && !BOM_BLOCKING.has(r.bom_status as string))
    .map((r) => ({ itemCode: str(r.item_code), month: str(r.month).slice(0, 7), qty: num(r.qty) }));
  const bundleMap = new Map<string, BundleDef>();
  for (const r of rows.bundleComponents ?? []) {
    const k = `${str(r.supplier_code)}|${str(r.root_item_code)}`;
    const b = bundleMap.get(k) ?? { supplierCode: str(r.supplier_code), rootCode: str(r.root_item_code), description: (r.root_description as string) ?? null, components: [] };
    const q = num(r.qty_per_root);
    const code = str(r.component_item_code);
    const same = b.components.find((c) => c.itemCode === code);
    if (q > 0) same ? (same.qtyPer += q) : b.components.push({ itemCode: code, qtyPer: q });
    bundleMap.set(k, b);
  }
  // Production route Havas BTP chosen for the collection but no BTP BOM yet (Louis 2026-12-27): the mattress is still
  // ordered from the bundle supplier per mattress (qty, MOQ), with no parts known; its AS materials are not planned
  // (bom_status blocks them) and the missing_bom alert asks for the BTP BOM.
  const bundleSupplier = suppliers.find((x) => x.orderMode === "bundle")?.supplierCode;
  if (bundleSupplier) {
    for (const r of rows.forecastDemand) {
      // U132: not tied to is_make (a mattress with no BOM at all in the file is not is_make)
      if (r.bom_status !== "missing_route_bom" || r.production_route !== "havas_btp" || r.demand_type === "dependent") continue;
      const code = str(r.item_code);
      const k = `${bundleSupplier}|${code}`;
      if (!bundleMap.has(k)) bundleMap.set(k, { supplierCode: bundleSupplier, rootCode: code, description: (r.description as string) ?? null, components: [], withoutBom: true });
      makeForecast.push({ itemCode: code, month: str(r.month).slice(0, 7), qty: num(r.qty) });
    }
  }
  for (const r of rows.bundlePolicy ?? []) {
    const b = bundleMap.get(`${str(r.supplier_code)}|${str(r.root_item_code)}`);
    if (!b) continue;
    b.moqQty = numOrNull(r.moq_qty);
    b.pcsPerBale = numOrNull(r.pcs_per_bale);
  }
  const bundles = [...bundleMap.values()];
  if (useMps) forecast.push(...explodeMps(rows, settings, inventory, openSales));

  const salesHistory = (rows.salesMonthly ?? []).map((r) => ({ itemCode: str(r.item_code), month: str(r.month).slice(0, 7), qty: num(r.qty) }));
  return { settings, suppliers, policies, forecast, makeForecast, bundles, forecastAccuracy, openSales, inventory, openPurchases, previousPlan, bomIssues, salesHistory };
}

/** Open POs without ETA are dropped by the loader; report them so the planner can fix the data. */
export function openPurchasesWithoutEta(rows: Row[]): Row[] {
  return rows.filter((r) => !r.eta_date && num(r.open_qty) > 0);
}

/**
 * U136 (Louis 2026-12-28: MPS = FG forecast − FG stock, then MPS × BOM). Per finished product made from a usable BOM:
 * monthly demand = rule(forecast, open sales) with the run month prorated like runMrp; FG stock is used for the
 * earliest months first; the remainder × qty per root becomes the components' demand (marked prorated, so runMrp
 * does not prorate the run month again). Prorated FG forecast is rounded up, FG stock rounded down (whole units).
 * Components that are themselves made (semi-finished) are skipped: the explosion already lists their parts.
 */
export function explodeMps(rows: DbRows, settings: MrpSettings, inventory: { itemCode: string; onHandQty: number; allocatedQty?: number; qualityHoldQty?: number }[], openSales: { itemCode: string; month: string; qty: number }[]) {
  const runMonth = settings.runDate.slice(0, 7);
  const dim = new Date(Date.UTC(Number(runMonth.slice(0, 4)), Number(runMonth.slice(5, 7)), 0)).getUTCDate();
  const frac = (dim - Number(settings.runDate.slice(8, 10)) + 1) / dim;
  const rule = settings.demandRule ?? "max";
  const fc = new Map<string, Map<string, number>>();
  for (const r of rows.forecastDemand) {
    if (r.is_make !== true || r.demand_type === "dependent" || BOM_BLOCKING.has(r.bom_status as string)) continue;
    const code = str(r.item_code), m = str(r.month).slice(0, 7);
    if (m < runMonth) continue;
    const mm = fc.get(code) ?? new Map<string, number>();
    mm.set(m, (mm.get(m) ?? 0) + num(r.qty));
    fc.set(code, mm);
  }
  const so = new Map<string, number>();
  for (const o of openSales) if (fc.has(o.itemCode)) so.set(`${o.itemCode}|${o.month}`, (so.get(`${o.itemCode}|${o.month}`) ?? 0) + o.qty);
  const stock = new Map<string, number>();
  for (const i of inventory) if (fc.has(i.itemCode)) stock.set(i.itemCode, (stock.get(i.itemCode) ?? 0) + i.onHandQty - (i.allocatedQty ?? 0) - (i.qualityHoldQty ?? 0));
  const comps = new Map<string, { itemCode: string; qtyPer: number }[]>();
  for (const r of rows.bomExplosion ?? []) {
    if (r.component_is_make === true) continue;
    const root = str(r.root_item_code);
    if (!fc.has(root)) continue;
    const list = comps.get(root) ?? [];
    const code = str(r.component_item_code);
    const same = list.find((c) => c.itemCode === code);
    if (same) same.qtyPer += num(r.qty_per_root);
    else list.push({ itemCode: code, qtyPer: num(r.qty_per_root) });
    comps.set(root, list);
  }
  const out: { itemCode: string; month: string; qty: number; prorated?: boolean }[] = [];
  for (const [root, mm] of fc) {
    const list = comps.get(root);
    if (!list?.length) continue;
    let left = Math.max(0, Math.floor((stock.get(root) ?? 0) + 1e-9));
    for (const m of [...mm.keys()].sort()) {
      const f = m === runMonth ? Math.ceil((mm.get(m) ?? 0) * frac - 1e-9) : mm.get(m) ?? 0; // whole units (Louis 2026-12-28)
      const o = so.get(`${root}|${m}`) ?? 0;
      let g = rule === "max" ? Math.max(f, o) : f + o;
      const use = Math.min(left, g);
      left -= use;
      g -= use;
      if (g <= 1e-9) continue;
      for (const c of list) out.push({ itemCode: c.itemCode, month: m, qty: Math.round(g * c.qtyPer * 1e6) / 1e6, prorated: true });
    }
  }
  return out;
}
