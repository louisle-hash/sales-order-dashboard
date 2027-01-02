import { isEn } from "../../lib/i18n";
import PlanStatusBar from "../../components/PlanStatusBar";
import { LoadError } from "../../components/ui";
// Supply-planning screens (legacy A2e): loads Part Master and Forecast settings once, then routes to each screen.
import { useEffect, useState } from "react";
import type { SalesRow } from "../../lib/sales";
import type { PartRow } from "../../lib/partMaster";
import type { Access } from "../../lib/supabase";
import { DEFAULT_FACTORS, loadForecastSettings, peekParts, supplyParts, type ForecastSettingsData } from "../../lib/supplyCommon";
import Forecasting from "./Forecasting";
import Bom from "./Bom";
import Demand from "./Demand";
import Inventory from "./Inventory";
import Purchasing from "./Purchasing";
import Mrp from "./Mrp";
import SupplyOverview from "./SupplyOverview";

import { SUPPLY_MANAGE_ROLES } from "./roles";
export { SUPPLY_MANAGE_ROLES, SUPPLY_READY } from "./roles";

export default function SupplyArea({ page, access, salesRows, onPartsChanged }: { page: string; access: Access; salesRows: SalesRow[] | null; onPartsChanged?: () => void }) {
  const overview = page === "supplyOverview";
  const [parts, setParts] = useState<PartRow[] | null>(() => peekParts()?.rows ?? null);
  const [partsImport, setPartsImport] = useState(() => peekParts()?.meta?.id || "");
  const [settings, setSettings] = useState<ForecastSettingsData>({ monthlyFactors: [...DEFAULT_FACTORS], historyMappings: [] });
  const [err, setErr] = useState(""), [settingsErr, setSettingsErr] = useState("");
  useEffect(() => {
    supplyParts().then((r) => { setParts(r.rows); setPartsImport(r.meta?.id || ""); }).catch((e) => setErr(e instanceof Error ? e.message : String(e)));
    loadForecastSettings().then(setSettings).catch((e) => setSettingsErr(e instanceof Error ? e.message : String(e)));
  }, []);
  if (overview) return <SupplyOverview />;
  if (err) return <LoadError what="Không tải được Part Master" error={err} onRetry={() => { setErr(""); supplyParts(true).then((r) => { setParts(r.rows); setPartsImport(r.meta?.id || ""); }).catch((e) => setErr(e instanceof Error ? e.message : String(e))); }} />;
  if (parts && (page === "ongoing" || page === "supplierPricing")) return <>{page === "ongoing" ? <PlanStatusBar /> : null}<Purchasing page={page} parts={parts} canEdit={SUPPLY_MANAGE_ROLES.has(access.profile.role_key)} /></>;
  const needSales = page === "forecasting" || page === "forecastAlerts" || page === "demand" || page === "mrp";
  if (!parts || (needSales && !salesRows)) return <section className="panel load-wait" aria-busy="true"><span className="psp-spin" /><h2>{!parts ? "Đang tải Part Master…" : "Đang tải dữ liệu bán hàng để tính forecast…"}</h2></section>;
  if (page === "inventory") return <Inventory parts={parts} />;
  if (page === "bom") return <Bom parts={parts} canManage={SUPPLY_MANAGE_ROLES.has(access.profile.role_key)} />;
  if (!salesRows) return null;
  if (page === "forecasting" || page === "forecastAlerts") return <Forecasting view={page === "forecastAlerts" ? "alerts" : "table"} salesRows={salesRows} parts={parts} settings={settings} settingsError={settingsErr}
    canApprove={["admin", "supply_admin"].includes(access.profile.role_key)} partsImport={SUPPLY_MANAGE_ROLES.has(access.profile.role_key) ? partsImport : ""}
    onPartSaved={(n) => { setParts((ps) => (ps || []).map((p) => (p.sourceRow === n.sourceRow ? n : p))); void supplyParts(true); onPartsChanged?.(); }} />;
  const canManage = SUPPLY_MANAGE_ROLES.has(access.profile.role_key);
  // U42: screens that use the seasonality factors say so when the settings failed to load
  const settingsNote = settingsErr ? <div className="forecast-msg error">{isEn() ? `Forecast settings did not load (${settingsErr}). This screen uses the default seasonality factors. Reload the page.` : `Không tải được Cài đặt Forecast (${settingsErr}). Màn hình đang dùng hệ số mùa vụ mặc định. Hãy tải lại trang.`}</div> : null;
  if (page === "demand") return <>{settingsNote}<Demand salesRows={salesRows} parts={parts} settings={settings} /></>;
  if (page === "inventory") return <Inventory parts={parts} />;
  if (page === "mrp") return <>{settingsNote}<Mrp salesRows={salesRows} parts={parts} settings={settings} canManage={canManage} /></>;
  if (page === "bom") return <Bom parts={parts} canManage={canManage} />;
  return null;
}
