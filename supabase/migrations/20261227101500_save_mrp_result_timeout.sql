-- save_mrp_result writes every item-month, alert and supplier plan line of a run in one call.
-- With lead times on all 82 suppliers the payload outgrew the authenticated role's 8s
-- statement_timeout (run 2026-12-27 13:04 UTC failed). PostgREST applies a function's own
-- statement_timeout to RPC calls (Supabase docs: database/postgres/timeouts, "Function level").
alter function public.save_mrp_result(uuid, jsonb, text) set statement_timeout = '60s';
