// PO tracking set by the planner on Ongoing (Louis 2027-01-01): goods status (in production / at sea)
// and the official confirmed ETA. Stored per PO number in po_tracking (Agent 2), so PO re-imports keep it.
// confirmed_eta null = the PO's own imported date applies.
import { api, rest } from "./supabase";

export type ShipStatus = "production" | "at_sea";
export interface PoTrack { status: ShipStatus | null; eta: string | null }
export const SHIP_LABEL: Record<ShipStatus, [string, string]> = { production: ["Đang sản xuất", "In production"], at_sea: ["Đang trên biển", "At sea"] };

export async function loadPoTracking(): Promise<Map<string, PoTrack>> {
  const rows = await rest<{ po_number: string; ship_status: ShipStatus | null; confirmed_eta: string | null }[]>("po_tracking?select=po_number,ship_status,confirmed_eta");
  return new Map(rows.map((r) => [r.po_number, { status: r.ship_status, eta: r.confirmed_eta }]));
}

/** Saves both fields of one PO; clearing both removes the row. */
export async function savePoTracking(po: string, t: PoTrack): Promise<void> {
  if (!t.status && !t.eta) {
    await api(`/rest/v1/po_tracking?po_number=eq.${encodeURIComponent(po)}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
    return;
  }
  await api("/rest/v1/po_tracking?on_conflict=po_number", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: [{ po_number: po, ship_status: t.status, confirmed_eta: t.eta, updated_at: new Date().toISOString() }],
  });
}
