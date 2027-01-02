// Kept apart from SupplyArea so the app shell can read them without loading the supply screens (code splitting).
export const SUPPLY_READY = new Set(["forecasting", "bom", "demand", "inventory", "ongoing", "supplierPricing", "mrp", "supplyOverview"]);
export const SUPPLY_MANAGE_ROLES = new Set(["admin", "supply_admin", "planner"]);
