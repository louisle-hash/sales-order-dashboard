// Production route per collection (Louis 2026-12-27): AS makes it, or semi-finished (BTP) is bought from Havas.
// DB (Agent 2): production_route(collection pk, route), production_route_item(normalized_part_number pk, route),
// v_part_production_route (route in force per part), v_bom_route (route of each BOM), rpc apply_bom_choices.
import { api, rest, restAll } from "./supabase";

export type Route = "as_make" | "havas_btp";
export interface PartRoute { partNumber: string; normalized: string; collection: string | null; route: Route | null; source: "part" | "collection" | null }
export interface RouteData { byCollection: Map<string, Route>; byPart: Map<string, PartRoute> }
export const ROUTE_LABEL: Record<Route, [string, string]> = { as_make: ["Tự SX tại AS", "Made at AS"], havas_btp: ["Đặt BTP Havas", "Havas semi-finished"] };

export async function loadRoutes(): Promise<RouteData> {
  const [cols, parts] = await Promise.all([
    rest<{ collection: string; route: Route }[]>("production_route?select=collection,route&order=collection.asc"),
    restAll<any>("v_part_production_route?select=normalized_part_number,part_number,collection,route,route_source&order=normalized_part_number.asc"),
  ]);
  return {
    byCollection: new Map(cols.map((c) => [c.collection.toUpperCase(), c.route])),
    byPart: new Map(parts.map((p) => [String(p.part_number || "").toUpperCase(), { partNumber: p.part_number, normalized: p.normalized_part_number, collection: p.collection, route: p.route, source: p.route_source }])),
  };
}
/** U129: parts with no Collection get their route per part (production_route_item). Returns whether the BOM choices were re-applied. */
export async function savePartRoutes(normalized: string[], route: Route | null): Promise<boolean> {
  if (!normalized.length) return true;
  if (route) await api("/rest/v1/production_route_item?on_conflict=normalized_part_number", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: normalized.map((n) => ({ normalized_part_number: n, route })) });
  else await api(`/rest/v1/production_route_item?normalized_part_number=in.(${normalized.map((n) => `"${n.replace(/"/g, '\\"')}"`).map(encodeURIComponent).join(",")})`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
  return applyBomChoices();
}
/** Sets (or clears, route = null) the route of a collection, then re-applies the BOM choices. Returns whether that re-apply worked. */
export async function saveCollectionRoute(collection: string, route: Route | null): Promise<boolean> {
  if (route) await api("/rest/v1/production_route?on_conflict=collection", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: [{ collection, route }] });
  else await api(`/rest/v1/production_route?collection=eq.${encodeURIComponent(collection)}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
  return applyBomChoices();
}
/** U131: false when the re-apply failed (the next MRP run re-applies it anyway). */
export const applyBomChoices = (): Promise<boolean> => api("/rest/v1/rpc/apply_bom_choices", { method: "POST", body: {} }).then(() => true, () => false);
