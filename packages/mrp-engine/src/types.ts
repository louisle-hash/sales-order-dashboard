// Contract of the Forecast & MRP engine.
// All dates are ISO strings "YYYY-MM-DD" (calendar dates, no time zone).
// All months are "YYYY-MM". Quantities are in the item's base UOM.
// The engine is pure: no I/O. A Supabase Edge Function (or any caller) loads
// these inputs from the database, calls the engine, and writes the outputs back.

export type Month = string; // "YYYY-MM"
export type IsoDate = string; // "YYYY-MM-DD"

// ---------------------------------------------------------------------------
// Forecast
// ---------------------------------------------------------------------------

/** One row of sales history, already aggregated per item and month. */
export interface SalesHistoryRow {
  itemCode: string;
  month: Month;
  qty: number; // shipped (or ordered) qty in base UOM, excluding estimates/cancelled
}

export interface ForecastItem {
  itemCode: string;
  /** Product model the item (size/part) belongs to. Items without a model are forecast on their own. */
  modelKey?: string | null;
  /** Borrow history from another model (new product replacing an old one). Matched on the folded model name. */
  historyModelKey?: string | null;
  forecastEnabled?: boolean;
  /** Mattress size rank (sizeOf); used to split borrowed history by size. */
  sizeRank?: number;
  /**
   * QA U262 (waits for Louis): ADD the forecast of another (usually Khai tử) model on top of this model's own,
   * e.g. old MIDNIGHT LUX demand moving to MIDNIGHT 2.0 LUX. Split by size rank like borrowed history.
   */
  addModelKey?: string | null;
  /** Share of the added model's forecast that moves here, 0..1 (default 1). */
  addShare?: number;
}

export interface ForecastSettings {
  /** Last month with complete actuals. Forecast starts the month after. */
  cutoffMonth: Month;
  horizonMonths: number; // e.g. 18
  /** Seasonality factor per calendar month 1..12 (index 0 = Jan). 1 = average month. */
  seasonality: number[];
  /**
   * Base run-rate method.
   *  - "cutoff_month": old app's rule — the cutoff month's actual; if it is 0, the
   *    average of up to 3 latest positive months.
   *  - "avg3": average of the last 3 months (zeros included), de-seasonalised.
   *  - "avg6": average of the last 6 months, de-seasonalised.
   */
  /**
   * chain_prev_month (Louis's Excel, 2026-12-27): first forecast month = model qty of the cutoff month
   * × the item's share of the model over the last 3 months × factor of that month; each later month =
   * previous forecast × its factor (factors = growth vs the previous month). The chain is unrounded;
   * each month's output is rounded up to a whole unit.
   * cutoff_month / avg3 / avg6: base × mix × factor relative to the average month, rounded up.
   */
  /**
   * seasonal_index (standard, Louis 2026-12-27, default): level × seasonal index × size mix, each month on
   * its own, rounded up per month. Level = model average of the last 3 complete months, each divided by its
   * own index (Croston/SBA when the model sold in fewer than 10 of the last 12 months; 0 when nothing sold
   * in the last 3 months). Index = month ÷ average month of its year from actual sales (computed by the
   * engine; seasonalOverrides win). Mix = item share of its model over the last 12 months.
   */
  /**
   * Louis 2026-12-31 ("áp theo số của tôi cài"): planner's factors, growth vs the previous month, applied CHAINED
   * month after month from the cutoff exactly as typed (no closing of the yearly gap). When set, seasonal_index uses
   * them instead of the 12-month index: level = avg last 3 months ÷ chained level, forecast = level × chain × mix.
   */
  chainFactors?: number[];
  baseMethod: "seasonal_index" | "chain_prev_month" | "cutoff_month" | "avg3" | "avg6";
  /** seasonal_index only: planner's index per calendar month (0 = Jan); null/undefined = computed from sales. */
  seasonalOverrides?: (number | null)[];
  /** Divide each history month by its own seasonal factor before computing the base (default true). false = old dashboard rule. */
  deseasonalise?: boolean;
  /** Months used by the backtest that measures forecast error (feeds safety stock). */
  backtestMonths?: number; // default 6
  /** U262 add mode: stock of the added (old) model's items; used up first, earliest months first, per size rank. */
  addSourceStock?: Record<string, number>;
}

export interface ForecastLine {
  itemCode: string;
  month: Month;
  statisticalQty: number; // rounded up to a whole unit
  baseRunRate: number; // model-level (or item-level) base before mix & season
  mix: number; // item share of its model, 0..1
  seasonFactor: number;
  /** seasonal_index only: how the level was found. */
  method?: "level3" | "croston" | "no_recent_sales";
  /** seasonal_index only: the model sells but this size sold nothing in the last 6 months. */
  sizeStopped?: boolean;
  /** U262 add mode: units of statisticalQty that come from the added (old) model, after its stock is netted. */
  addedQty?: number;
}

export interface ForecastAccuracy {
  itemCode: string;
  /** Weighted MAPE over the backtest window (sum|e| / sum actual), null when no actuals. */
  wmape: number | null;
  /** Standard deviation of monthly error in units. */
  errorStdDev: number;
  bias: number; // mean(forecast - actual)
  monthsTested: number;
}

// ---------------------------------------------------------------------------
// MRP inputs
// ---------------------------------------------------------------------------

export interface SupplierDefaults {
  supplierCode: string;
  supplierName: string;
  /** Lead time declared by the planner: days from placing the PO to goods in OUR warehouse. */
  leadTimeDays: number;
  /** Optional extra days (customs/inland) added on top of the lead time. Default 0. */
  bufferDays?: number | null;
  /** Optional container size (m3) to summarise shipping volume, e.g. 68 for 40HQ. */
  containerCbm?: number | null;
  /** "bundle": the supplier is ordered per finished product (one line per mattress, qty in mattresses),
   *  not per component. Default "component". */
  orderMode?: "component" | "bundle";
  /** Bundle mode: MOQ (sets) for a finished product with none declared (Louis: 50 for now). */
  bundleDefaultMoq?: number | null;
  /** Bundle mode container estimate (Louis 2026-12-27): 40HC usable length, bales stacked, fill %. */
  containerLengthMm?: number | null;
  baleLayers?: number | null;
  containerFillPct?: number | null;
}

/** One component of a bundle: qty of the component per 1 finished product. */
export interface BundleComponent {
  itemCode: string;
  qtyPer: number;
}

/** What a bundle-mode supplier delivers for one finished product (its parts in the selected BOM). */
export interface BundleDef {
  supplierCode: string;
  rootCode: string; // finished product (e.g. mattress) item code
  description?: string | null;
  components: BundleComponent[];
  moqQty?: number | null; // MOQ in sets, declared per finished product
  pcsPerBale?: number | null; // sets (Cover/Qpad pieces) per bale
  /** route Havas BTP chosen but no BTP BOM: ordered per mattress, parts unknown (cost/CBM unknown) */
  withoutBom?: boolean;
}

/** Packing of a bundle line, for the container estimate. */
export interface BundlePacking {
  pcsPerBale: number | null;
  baleWidthMm: number | null; // along the container length, by mattress size
  balesPerContainer: number | null; // floor(floor(length / width) × layers × fill)
  moqDefaulted: boolean; // MOQ came from the supplier default, not declared for this product
  /** pcsPerBale was not declared and the declared MOQ is used (Louis's Excel: 1 bale = MOQ) */
  pcsPerBaleFromMoq?: boolean;
  /** Set planning summary (Louis variant B, 2026-12-29), filled by runMrp */
  plan?: SetPlanSummary;
}

export type SetPlanLevel = "short_before_arrival" | "order_review" | "order" | "excess" | "below_ss_covered" | "ok";

/** Havas set planning (Louis variant B): safety stock, max (warning only), months of cover, status. */
export interface SetPlanSummary {
  safetyStock: number;
  /** sum of actual sales of the last 4 complete months (≥ safety stock); null when no sales data */
  maxStock: number | null;
  /** forecast error used (RMSE, units/month); null = unknown, safety stock = cap */
  sigma: number | null;
  /** months the opening stock + all open supply last against demand; null = more than the horizon */
  monthsOfCover: number | null;
  level: SetPlanLevel;
  message: string; // Vietnamese
  /** quantity to order this cycle and its arrival month */
  orderNow: number;
  orderNowArrival: Month | null;
  /** most negative closing stock before a new order can arrive (0 = none) */
  shortBeforeArrival: number;
}

/** Per supplier × item. Any null field falls back to the supplier default. */
export interface SupplierItemPolicy {
  supplierCode: string;
  itemCode: string;
  supplierItemCode?: string | null;
  description?: string | null;
  uom?: string | null;
  leadTimeDays?: number | null; // override of the supplier lead time for this item
  bufferDays?: number | null; // override of the supplier buffer
  moqQty?: number | null; // minimum per order line (per receipt month)
  orderMultiple?: number | null; // pack / carton / pallet multiple
  safetyStock?: SafetyStockPolicy | null;
  unitCbm?: number | null;
  unitCost?: number | null;
  isPreferred?: boolean;
  /** Set on bundle lines: the supplier's components per 1 finished product. */
  components?: BundleComponent[];
  packing?: BundlePacking;
}

export type SafetyStockPolicy =
  | { method: "fixed"; qty: number }
  | { method: "days_of_cover"; days: number }
  /** z × sqrt( (σ_forecast² × L/30) + (avg daily demand × σ_LT)² ), L = lead time */
  | { method: "statistical"; serviceZ: number; leadTimeSigmaDays: number; forecastErrorPct?: number | null };

export interface InventoryPosition {
  itemCode: string;
  onHandQty: number;
  allocatedQty?: number; // reserved for orders already counted in demand → subtract
  qualityHoldQty?: number;
}

export interface OpenPurchaseLine {
  itemCode: string;
  supplierCode: string;
  poNumber: string;
  openQty: number; // ordered - received
  /** Expected arrival at OUR warehouse. If only ETD/port date is known, the loader adds bufferDays. */
  etaDate: IsoDate;
  /** Bundle mode: part supply converted into sets — used for netting only, not shown, no overdue alert. */
  nettingOnly?: boolean;
  /** Bundle mode: the real part PO line — shown and checked for overdue, its qty is netted via the sets. */
  displayOnly?: boolean;
}

/** Confirmed customer orders not yet shipped, by requested ship month. */
export interface OpenSalesDemand {
  itemCode: string;
  month: Month;
  qty: number;
}

/** What we sent the supplier in earlier cycles (locked snapshot lines). */
export interface PreviousPlanLine {
  supplierCode: string;
  itemCode: string;
  month: Month; // receipt month at our warehouse
  zone: Zone;
  qty: number;
  cycle: Month; // the cycle in which it was sent
}

export interface MrpSettings {
  runDate: IsoDate; // planning date (cycle date)
  cycle: Month; // cycle label, e.g. "2026-12"
  /** Days until the next cycle; the PO covers receipt months whose order-by date falls before it. */
  cycleDays: number; // default 30
  horizonMonths: number; // reference forecast horizon, 6..12 (+ firm/committed months)
  /** Day of the month goods must be in OUR warehouse for that month's demand. 1 = start of month. */
  needDay: number;
  /** "max": demand = max(forecast, open SO) per month (forecast consumption). "sum": forecast + SO. */
  demandRule: "max" | "sum";
  /** Shortages carry forward as backorders (true) or are lost (false). */
  backorders: boolean;
  /** Excess warning when projected stock > safety stock + N months of average demand. */
  excessCoverMonths: number;
}

export interface MrpInput {
  settings: MrpSettings;
  suppliers: SupplierDefaults[];
  policies: SupplierItemPolicy[]; // the preferred supplier per item is planned
  /** approved forecast (after BOM explosion for materials). prorated = month-0 qty already covers only the rest of the
   * run month (exploded from the MPS), so runMrp does not prorate it again. */
  forecast: { itemCode: string; month: Month; qty: number; prorated?: boolean }[];
  forecastAccuracy?: ForecastAccuracy[];
  openSales?: OpenSalesDemand[];
  inventory: InventoryPosition[];
  openPurchases: OpenPurchaseLine[];
  previousPlan?: PreviousPlanLine[];
  /** Made-in-house items with demand whose BOM could not be used (no BOM, or several versions and none selected). */
  bomIssues?: BomIssue[];
  /** Demand of made-in-house finished products (independent forecast), used for bundle-mode suppliers. */
  makeForecast?: { itemCode: string; month: Month; qty: number }[];
  /** Bundles of bundle-mode suppliers (see SupplierDefaults.orderMode). */
  bundles?: BundleDef[];
  /** Actual sales per item and month (shipped), for the set Max stock. */
  salesHistory?: { itemCode: string; month: Month; qty: number }[];
}

export interface BomIssue {
  itemCode: string;
  status: "missing" | "needs_selection" | "missing_route_bom" | "btp_incomplete"; // btp_incomplete: planned, only flagged
  /** production route set for the item's collection, when the status is missing_route_bom */
  route?: "as_make" | "havas_btp";
  firstMonth: Month | null;
  qty: number; // total independent demand that could not be exploded
  versions?: number;
}

// ---------------------------------------------------------------------------
// MRP outputs
// ---------------------------------------------------------------------------

/**
 * locked   : too late to order (order-by date already passed). Only open POs; shortages → expedite.
 * firm     : the PO placed in this cycle (order-by date before the next cycle) = nearest order month.
 * reference: following months, sent to the supplier as forecast.
 */
export type Zone = "locked" | "firm" | "reference";

export interface ItemMonthPlan {
  month: Month;
  zone: Zone;
  needDate: IsoDate; // in our warehouse
  arrivalDate: IsoDate; // needDate - buffer: goods arrive (end of supplier lead time)
  orderByDate: IsoDate; // arrivalDate - lead time: PO must be placed by
  grossDemand: number;
  forecastQty: number;
  openSalesQty: number;
  scheduledReceipts: number; // open POs arriving this month
  projectedBeforePlan: number;
  netRequirement: number; // before lot sizing
  plannedReceipt: number; // after MOQ / multiple (0 in locked zone)
  projectedEnd: number;
  safetyStock: number;
  shortage: number; // projected end below zero (locked zone or capacity)
  previousQty: number | null; // what was sent last cycle for this month
  previousZone: Zone | null;
  changePct: number | null;
}

export type AlertType =
  | "expedite" // shortage in locked zone, or open PO overdue
  | "excess" // projected stock above max → defer open PO
  | "missing_policy" // item has demand but no supplier policy
  | "missing_lead_time" // supplier/item lead time not declared
  | "missing_bom" // made in-house with forecast demand but no BOM: components are not planned
  | "bom_needs_selection" // several BOM versions and none chosen for MRP: components are not planned
  | "supplier_needs_selection"; // several suppliers for an item and none preferred: planned with one, flagged

export interface MrpAlert {
  type: AlertType;
  severity: "high" | "medium" | "low";
  itemCode: string;
  supplierCode: string | null;
  month: Month | null;
  qty: number | null;
  message: string; // Vietnamese, ready to show
}

export interface ItemPlan {
  itemCode: string;
  supplierCode: string;
  description: string | null;
  uom: string | null;
  supplierItemCode: string | null;
  policy: ResolvedPolicy;
  openingAvailable: number;
  avgMonthlyDemand: number;
  months: ItemMonthPlan[];
  /** Bundle line: the supplier's components per 1 finished product. */
  bundleComponents?: BundleComponent[];
  packing?: BundlePacking;
}

export interface ResolvedPolicy {
  leadTimeDays: number;
  bufferDays: number;
  moqQty: number;
  orderMultiple: number;
  safetyStockQty: number;
  unitCbm: number | null;
  unitCost: number | null;
}

export interface MrpResult {
  settings: MrpSettings;
  nextCycleDate: IsoDate;
  months: Month[];
  items: ItemPlan[];
  alerts: MrpAlert[];
  supplierPlans: SupplierPlan[];
  /** Echo of open POs (needed by the supplier document). */
  openPurchases: OpenPurchaseLine[];
}

/** The ONE rolling document sent to a supplier per cycle. */
export interface SupplierPlan {
  supplierCode: string;
  supplierName: string;
  cycle: Month;
  issueDate: IsoDate;
  leadTimeDays: number;
  months: { month: Month; zone: Zone; needDate: IsoDate; arrivalDate: IsoDate; orderByDate: IsoDate }[];
  lines: SupplierPlanLine[];
  /** Open POs still to arrive (for ETA confirmation sheet). */
  openPurchases: OpenPurchaseLine[];
  totals: {
    month: Month;
    zone: Zone;
    qty: number;
    cbm: number | null;
    containers: number | null;
    value: number | null;
    /** Bundle suppliers: bales and the share of 40HC containers they fill; lines without packing data are counted apart. */
    bales?: number | null; // null = ordered lines exist but none has packing data
    linesWithoutPacking?: number;
  }[];
}

export interface SupplierPlanLine {
  itemCode: string;
  supplierItemCode: string | null;
  description: string | null;
  uom: string | null;
  moqQty: number;
  orderMultiple: number;
  unitCost?: number | null;
  unitCbm?: number | null;
  /** Bundle line: components per 1 finished product (component qty = cell qty × qtyPer). */
  components?: BundleComponent[];
  packing?: BundlePacking;
  cells: {
    month: Month;
    zone: Zone;
    qty: number; // proposed qty (planner may override in the app)
    previousQty: number | null;
    previousZone: Zone | null;
    changePct: number | null;
  }[];
}
