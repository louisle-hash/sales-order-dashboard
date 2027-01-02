// Supabase Edge Function: forecast-run
// POST { "runDate"?: "YYYY-MM-DD", "horizonMonths"?: number, "dryRun"?: boolean, "approve"?: boolean }
// Builds a forecast version automatically from the sales history already in Supabase,
// for when the planner has not uploaded a forecast. Runs with the CALLER's JWT (RLS applies).
// Reads: latest complete dashboard_imports → sales_order_rows (payload fields only),
//        latest complete part_master_imports → part_master_rows,
//        dashboard_shared_config.forecast_settings.monthlyFactors (seasonality).
// Writes (unless dryRun): rpc save_forecast_version(p_payload) → forecast_version (+ lines, accuracy).

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { runForecastFromSales, type PartMasterRow, type SalesPayload } from "../../../packages/mrp-engine/src/index.ts";

const ENGINE_VERSION = "mrp-engine@0.12.3";
const PAGE = 1000;

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function pageAll<T>(q: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, label: string): Promise<T[]> {
  const out: T[] = [];
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await q(start, start + PAGE - 1);
    if (error) throw new Error(`${label}: ${error.message}`);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

async function latestComplete(sb: SupabaseClient, table: string) {
  const { data, error } = await sb.from(table).select("id, imported_at").eq("import_status", "complete")
    .order("imported_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data?.id as string | undefined;
}

const SALES_SELECT = [
  "product:payload->>product", "description:payload->>description", "shippedQty:payload->>shippedQty",
  "revenue:payload->>revenue", "itemFulfilled:payload->>itemFulfilled", "orderFulfilled:payload->>orderFulfilled",
  "orderIssued:payload->>orderIssued",
].join(",");
const PART_SELECT = "part_number, normalized_part_number, is_active, forecast_enabled, lifecycle_status, product_model_name, consolidated_product_name, description:payload->>PartDescription";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const auth = req.headers.get("Authorization");
  if (!auth) return json({ error: "Chưa đăng nhập" }, 401);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });

  const body = await req.json().catch(() => ({}));
  const runDate: string = body.runDate ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(runDate)) return json({ error: "runDate phải dạng YYYY-MM-DD" }, 400);
  const horizonMonths = Number(body.horizonMonths ?? 13);
  if (!Number.isInteger(horizonMonths) || horizonMonths < 1 || horizonMonths > 36) return json({ error: "horizonMonths 1–36" }, 400);

  try {
    // RLS limits sales_order_rows for users with a salesperson scope (non-admin): their forecast would be partial.
    const { data: userData, error: userErr } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
    if (userErr || !userData.user) return json({ error: "Phiên đăng nhập không hợp lệ" }, 401);
    const uid = userData.user.id;
    const [{ data: profile }, { data: scopes }] = await Promise.all([
      sb.from("user_profiles").select("role_key").eq("user_id", uid).maybeSingle(),
      sb.from("user_access_scopes").select("scope_key").eq("user_id", uid).eq("scope_type", "salesperson").limit(1),
    ]);
    if (profile?.role_key !== "admin" && (scopes?.length ?? 0) > 0)
      return json({ error: "Tài khoản này chỉ xem được doanh số của một nhân viên bán hàng, nên không tạo forecast toàn công ty được. Hãy dùng tài khoản admin hoặc planner không giới hạn." }, 403);

    const salesImport = await latestComplete(sb, "dashboard_imports");
    const partImport = await latestComplete(sb, "part_master_imports");
    if (!salesImport) return json({ error: "Chưa có file bán hàng nào nạp xong." }, 422);
    if (!partImport) return json({ error: "Chưa có Part Master nào nạp xong." }, 422);

    const [sales, parts, cfg] = await Promise.all([
      pageAll<SalesPayload>((a, b) => sb.from("sales_order_rows").select(SALES_SELECT).eq("import_id", salesImport).order("id").range(a, b), "sales_order_rows"),
      pageAll<PartMasterRow>((a, b) => sb.from("part_master_rows").select(PART_SELECT).eq("import_id", partImport).order("id").range(a, b), "part_master_rows"),
      sb.from("dashboard_shared_config").select("forecast_settings").not("forecast_settings", "is", null).limit(1).maybeSingle(),
    ]);
    const { data: imp } = await sb.from("dashboard_imports").select("row_count").eq("id", salesImport).maybeSingle();
    if (imp?.row_count && sales.length < Number(imp.row_count))
      return json({ error: `Chỉ đọc được ${sales.length}/${imp.row_count} dòng bán (bị giới hạn quyền). Không tạo forecast từ dữ liệu thiếu.` }, 403);
    const fs = (cfg.data?.forecast_settings ?? {}) as { monthlyFactors?: number[]; historyMappings?: Record<string, unknown>[] };
    const seasonality = fs.monthlyFactors;
    // seasonal_index: the index is built from monthlyFactors (growth vs previous month, Louis 2026-12-27)
    const baseMethod = ["seasonal_index", "chain_prev_month"].includes(body.baseMethod) ? body.baseMethod : undefined;
    // Same clean-up as the Forecast screen (loadForecastSettings): trim, skip target == source, last one wins per target.
    const tidy = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
    // QA U262: mode "add" (old model's demand added on top, times share) is kept apart from "replace".
    const maps = new Map<string, { targetProduct: string; sourceProduct: string; mode?: "replace" | "add"; share?: number }>();
    for (const m of Array.isArray(fs.historyMappings) ? fs.historyMappings : []) {
      const t = tidy(m?.targetProduct ?? m?.target_product), src = tidy(m?.sourceProduct ?? m?.source_product);
      const mode = m?.mode === "add" ? "add" : "replace";
      const sh = Number(m?.share);
      if (t && src && t.localeCompare(src, undefined, { sensitivity: "base" }) !== 0)
        maps.set(`${mode}|${t.toLocaleUpperCase()}`, { targetProduct: t, sourceProduct: src, mode, ...(mode === "add" && Number.isFinite(sh) && sh >= 0 ? { share: Math.min(1, sh) } : {}) });
    }
    let addSourceStock: Record<string, number> | undefined;
    if ([...maps.values()].some((m) => m.mode === "add")) {
      addSourceStock = {};
      // QA U264: page through the view (1,000 rows per request), fixed order
      const inv = await pageAll<{ item_code: string; on_hand_qty: number | null; allocated_qty: number | null; quality_hold_qty: number | null }>(
        (a, b) => sb.from("v_mrp_inventory_position").select("item_code, on_hand_qty, allocated_qty, quality_hold_qty").order("item_code").order("source").order("on_hand_qty").range(a, b),
        "v_mrp_inventory_position",
      );
      for (const r of inv) addSourceStock[r.item_code] = (addSourceStock[r.item_code] ?? 0) + Number(r.on_hand_qty ?? 0) - Number(r.allocated_qty ?? 0) - Number(r.quality_hold_qty ?? 0);
    }

    const version = runForecastFromSales(sales, parts, { runDate, horizonMonths, seasonality, baseMethod, historyMappings: [...maps.values()], addSourceStock });
    const payload = { ...version, source: { sales_import_id: salesImport, part_master_import_id: partImport }, engine_version: ENGINE_VERSION };
    const summary = {
      version_name: version.version_name,
      cutoff_month: version.cutoff_month,
      months: `${version.start_month}..${version.end_month}`,
      items: new Set(version.lines.map((l) => l.item_code)).size,
      lines: version.lines.length,
      sales_rows: sales.length,
      warnings: version.warnings,
    };
    if (body.dryRun) return json({ dryRun: true, ...summary, payload });

    const { data: versionId, error } = await sb.rpc("save_forecast_version", { p_payload: payload });
    if (error) throw new Error(`save_forecast_version: ${error.message}`);
    // Louis 2027-01-02 "một forecast duy nhất": {approve:true} saves and approves in one call, so the app's
    // "Cập nhật forecast + chạy MRP" button can then run mrp-run on this version.
    if (body.approve === true) {
      const { error: apErr } = await sb.rpc("approve_forecast_version", { p_version_id: versionId });
      if (apErr) return json({ forecastVersionId: versionId, ...summary, status: "draft", error: `approve_forecast_version: ${apErr.message}` }, apErr.code === "42501" ? 403 : 500);
    }
    const { data: saved } = await sb.from("forecast_version").select("version_name, status, algorithm_parameters").eq("id", versionId).maybeSingle();
    const skipped = ((saved?.algorithm_parameters as { skipped_item_codes?: string[] } | null)?.skipped_item_codes) ?? [];
    return json({ forecastVersionId: versionId, ...summary, version_name: saved?.version_name ?? summary.version_name, status: saved?.status ?? "draft", skipped_item_codes: skipped });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
