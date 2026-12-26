// Supabase Edge Function: mrp-run
// POST { "runDate"?: "YYYY-MM-DD", "forecastVersionId"?: uuid }
// Runs with the CALLER's JWT so RLS and role checks (admin / supply_admin / planner) apply.
// Flow: start_mrp_run → read v_mrp_* views → runMrp() → save_mrp_result (one transaction) | fail_mrp_run.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { runMrp } from "../../../packages/mrp-engine/src/index.ts";
import { openPurchasesWithoutEta, toMrpInput } from "../../../packages/mrp-engine/src/loader.ts";

const ENGINE_VERSION = "mrp-engine@0.1.0";
const PAGE = 1000; // PostgREST max rows per request

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

async function fetchAll(sb: SupabaseClient, from: string, select = "*"): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await sb.from(from).select(select).range(start, start + PAGE - 1);
    if (error) throw new Error(`${from}: ${error.message}`);
    out.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if (!data || data.length < PAGE) return out;
  }
}

async function rpcAll(sb: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const out: Record<string, unknown>[] = [];
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await sb.rpc(fn, args).range(start, start + PAGE - 1);
    if (error) throw new Error(`${fn}: ${error.message}`);
    out.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < PAGE) return out;
  }
}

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
    const { data: run, error: runErr } = await sb.from("mrp_run").select("parameters, forecast_version_id").eq("id", runId).single();
    if (runErr) throw new Error(runErr.message);

    const [supplierDefaults, supplierItemPolicy, forecastDemand, accuracy, inventory, openPurchases, previousPlan, openSales] = await Promise.all([
      fetchAll(sb, "v_mrp_supplier_defaults"),
      fetchAll(sb, "v_mrp_supplier_item_policy"),
      rpcAll(sb, "mrp_forecast_demand", { p_forecast_version_id: run.forecast_version_id }),
      sb
        .from("forecast_item_accuracy")
        .select("wmape, error_std_dev, bias, months_tested, item_master(item_code)")
        .eq("version_id", run.forecast_version_id)
        .range(0, 9999)
        .then(({ data, error }) => {
          if (error) throw new Error(`forecast_item_accuracy: ${error.message}`);
          return (data ?? []).map((r: Record<string, unknown>) => ({ ...r, item_code: (r.item_master as { item_code?: string } | null)?.item_code }));
        }),
      fetchAll(sb, "v_mrp_inventory_position"),
      fetchAll(sb, "v_mrp_open_purchases"),
      fetchAll(sb, "v_mrp_previous_plan"),
      fetchAll(sb, "v_mrp_open_sales"),
    ]);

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
      saved,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await sb.rpc("fail_mrp_run", { p_run_id: runId, p_error: msg });
    return json({ runId, error: msg }, 500);
  }
});
