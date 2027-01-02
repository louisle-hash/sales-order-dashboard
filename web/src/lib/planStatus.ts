// Louis 2027-01-02 ("làm sao cho đồng nhất"): the approved forecast version is the only forecast that counts.
// Every planning screen says which version and which MRP run it shows, and warns when either is out of date.
import { rest } from "./supabase";

export interface PlanStatus {
  forecast: { id: string; name: string; approvedAt: string; createdAt: string } | null;
  run: { id: string; startedAt: string; status: string; forecastVersionId: string } | null;
  /** new sales (or settings) since the approved version was made */
  forecastOutdated: boolean;
  /** the latest MRP run did not use the approved version, or ran before it */
  mrpOutdated: boolean;
  running: boolean;
  forecastReasons: string[]; mrpReasons: string[];
}

const pickBool = (x: any, k: string): boolean | undefined => { const o = Array.isArray(x) ? x[0] : x; return o && typeof o[k] === "boolean" ? o[k] : undefined; };

export async function loadPlanStatus(): Promise<PlanStatus> {
  const [fv, runs, sales, srv] = await Promise.all([
    rest<any[]>("forecast_version?select=id,version_name,approved_at,created_at&status=eq.approved&order=approved_at.desc.nullslast&limit=1").catch(() => []),
    rest<any[]>("mrp_run?select=id,status,started_at,created_at,forecast_version_id&status=in.(completed,approved,running)&order=created_at.desc&limit=2").catch(() => []),
    rest<any[]>("dashboard_imports?select=imported_at&import_status=eq.complete&order=imported_at.desc&limit=1").catch(() => []),
    // Agent 2's status function, when it is live; otherwise the same rule read from the tables
    rest<any[]>("v_planning_forecast_status?select=forecast_outdated,forecast_reasons,mrp_outdated,mrp_reasons&limit=1").then((r) => r[0] || null).catch(() => null),
  ]);
  const f = fv[0], running = !!runs.find((r) => r.status === "running" && Date.now() - Date.parse(r.started_at || r.created_at) < 4 * 60000);
  const r = runs.find((x) => x.status !== "running");
  const forecast = f ? { id: f.id, name: f.version_name || "", approvedAt: String(f.approved_at || f.created_at || ""), createdAt: String(f.created_at || "") } : null;
  const run = r ? { id: r.id, startedAt: String(r.started_at || r.created_at || ""), status: r.status, forecastVersionId: String(r.forecast_version_id || "") } : null;
  const salesAt = String(sales[0]?.imported_at || "");
  const forecastOutdated = pickBool(srv, "forecast_outdated") ?? (!!forecast && !!salesAt && Date.parse(salesAt) > Date.parse(forecast.createdAt));
  const mrpOutdated = pickBool(srv, "mrp_outdated") ?? (!!forecast && (!run || run.forecastVersionId !== forecast.id));
  return { forecast, run, forecastOutdated, mrpOutdated, running, forecastReasons: Array.isArray(srv?.forecast_reasons) ? srv.forecast_reasons : [], mrpReasons: Array.isArray(srv?.mrp_reasons) ? srv.mrp_reasons : [] };
}
