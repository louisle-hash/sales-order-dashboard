// Supabase Edge Function: mrp-run
// POST { "runDate"?: "YYYY-MM-DD", "forecastVersionId"?: uuid }
// Runs with the CALLER's JWT so RLS and role checks (admin / supply_admin / planner) apply.
// Flow: start_mrp_run → read v_mrp_* views → runMrp() → save_mrp_result (one transaction) | fail_mrp_run.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { runMrp } from "../../../packages/mrp-engine/src/index.ts";
import { openPurchasesWithoutEta, toMrpInput } from "../../../packages/mrp-engine/src/loader.ts";

const ENGINE_VERSION = "mrp-engine@0.12.2";
const PAGE = 1000; // PostgREST max rows per request

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

// U87: every paged read has a total order, otherwise rows can be skipped or repeated between pages.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function paged(label: string, order: string[], query: () => any): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let start = 0; ; start += PAGE) {
    let q = query();
    for (const col of order) q = q.order(col, { ascending: true, nullsFirst: true });
    const { data, error } = await q.range(start, start + PAGE - 1);
    if (error) throw new Error(`${label}: ${error.message}`);
    out.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < PAGE) return out;
  }
}

const fetchAll = (sb: SupabaseClient, from: string, order: string[], select = "*") =>
  paged(from, order, () => sb.from(from).select(select));

const rpcAll = (sb: SupabaseClient, fn: string, args: Record<string, unknown>, order: string[]) =>
  paged(fn, order, () => sb.rpc(fn, args));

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
  const runDate: string | undefined = body.runDate;
  if (runDate && !/^\d{4}-\d{2}-\d{2}$/.test(runDate)) return json({ error: "runDate phải dạng YYYY-MM-DD" }, 400);

  const { data: runId, error: startErr } = await sb.rpc("start_mrp_run", {
    p_run_date: runDate ?? new Date().toISOString().slice(0, 10),
    p_forecast_version_id: body.forecastVersionId ?? null,
  });
  if (startErr) return json({ error: startErr.message }, startErr.code === "42501" ? 403 : 400);

  try {
    // Route per collection / BOM picks reach bom_header only when the BOM choice is re-applied (Agent 2, 102100).
    const { error: bomErr } = await sb.rpc("apply_bom_choices");
    if (bomErr) throw new Error(`apply_bom_choices: ${bomErr.message}`);
    const { data: run, error: runErr } = await sb.from("mrp_run").select("parameters, forecast_version_id").eq("id", runId).single();
    if (runErr) throw new Error(runErr.message);

    const [supplierDefaults, supplierItemPolicy, forecastDemand, accuracy, inventory, openPurchases, previousPlan, openSales, bundleComponents, bundlePolicy, bomExplosion] = await Promise.all([
      fetchAll(sb, "v_mrp_supplier_defaults", ["supplier_id"]),
      fetchAll(sb, "v_mrp_supplier_item_policy", ["policy_id"]),
      rpcAll(sb, "mrp_forecast_demand", { p_forecast_version_id: run.forecast_version_id }, ["item_id", "month", "demand_type", "qty", "bom_status"]),
      paged("forecast_item_accuracy", ["item_id"], () =>
        sb
          .from("forecast_item_accuracy")
          .select("item_id, wmape, error_std_dev, bias, months_tested, item_master(item_code)")
          .eq("version_id", run.forecast_version_id),
      ).then((rows) => rows.map((r) => ({ ...r, item_code: (r.item_master as { item_code?: string } | null)?.item_code }))),
      fetchAll(sb, "v_mrp_inventory_position", ["item_id", "source", "on_hand_qty", "allocated_qty", "quality_hold_qty"]),
      fetchAll(sb, "v_mrp_open_purchases", ["po_number", "item_code", "supplier_code", "eta_date", "open_qty", "source"]),
      fetchAll(sb, "v_mrp_previous_plan", ["plan_id", "item_code", "month", "supplier_code", "zone", "qty"]),
      fetchAll(sb, "v_mrp_open_sales", ["item_code", "month", "qty"]),
      // bundle ordering (Havas): parts per finished product for suppliers with order_mode bundle
      fetchAll(sb, "v_mrp_bundle_components", ["supplier_code", "root_item_code", "component_item_code"]),
      // MOQ / sets per bale per finished product (bundle_item_policy)
      fetchAll(sb, "v_mrp_bundle_policy", ["supplier_code", "root_item_code"]),
      // U136: selected BOMs exploded per root, so components follow the MPS (FG forecast − FG stock)
      fetchAll(sb, "v_mrp_bom_explosion", ["root_item_code", "component_item_code"]),
      // Havas set Max stock (Louis variant B): actual sales of the last complete months
    ]);

    // actual sales feed only the Havas "Tồn tối đa" warning: read them alone, after the rest (QA U218, 8 s role limit),
    // and if the read fails the run goes on without Max instead of failing
    let salesMonthly: Record<string, unknown>[] = [];
    let salesHistoryError: string | null = null;
    try {
      salesMonthly = await fetchAll(sb, "v_mrp_sales_monthly", ["item_code", "month"]);
    } catch (e) {
      salesHistoryError = e instanceof Error ? e.message : String(e);
    }
    const input = toMrpInput({
      parameters: run.parameters as Record<string, unknown>,
      supplierDefaults,
      supplierItemPolicy,
      forecastDemand,
      forecastAccuracy: accuracy,
      inventory,
      openPurchases,
      previousPlan,
      openSales,
      bundleComponents,
      bundlePolicy,
      bomExplosion,
      salesMonthly,
    });
    const result = runMrp(input);

    const { data: saved, error: saveErr } = await sb.rpc("save_mrp_result", {
      p_run_id: runId,
      p_result: result,
      p_engine_version: ENGINE_VERSION,
    });
    if (saveErr) throw new Error(`save_mrp_result: ${saveErr.message}`);

    return json({
      runId,
      cycle: result.settings.cycle,
      items: result.items.length,
      alerts: result.alerts.length,
      highAlerts: result.alerts.filter((a) => a.severity === "high").length,
      supplierPlans: result.supplierPlans.length,
      openPosWithoutEta: openPurchasesWithoutEta(openPurchases).length,
      salesHistoryError,
      saved,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await sb.rpc("fail_mrp_run", { p_run_id: runId, p_error: msg });
    return json({ runId, error: msg }, 500);
  }
});
