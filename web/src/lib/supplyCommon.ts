// Helpers shared by the supply-planning screens, ported from the legacy bundle (dr, op, $u, Cu, Fl, Zm, zd, Ac, ag).
import type { SalesRow } from "./sales";
import { loadPartMaster, modelFromPart, type PartImport, type PartRow } from "./partMaster";
import { rest } from "./supabase";

export const sum = (a: number[]) => a.reduce((t, n) => t + n, 0);
/** Accent-free upper-case key (legacy op). */
export const fold = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Z0-9]+/gi, " ").trim().replace(/\s+/g, " ").toUpperCase();
/** Part number key (legacy xr). */
export const normPn = (s: string) => String(s || "").normalize("NFKC").trim().replace(/\s+/g, " ").replace(/\s*&\s*/g, "&").toUpperCase();
export const ymOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
export function addMonths(m: string, n: number) {
  const [y, mo] = m.split("-").map(Number), d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
export function monthRange(a: string, b: string) { const out: string[] = []; for (let m = a; m <= b; m = addMonths(m, 1)) out.push(m); return out; }
export const saleDate = (r: SalesRow) => r.itemFulfilled || r.orderFulfilled || r.orderIssued;
export const modelOf = (s: string) => modelFromPart(s);
/** Mattress size from a part number/description (legacy zd). */
import { sizeOf as sizeOfEng, modelFromName as modelFromNameEng } from "../../../packages/mrp-engine/src/salesHistory.ts"; // one shared rule with forecast-run (U66)
export const sizeOf = sizeOfEng;
/** Louis 2026-12-28: items that carry a size sort by model, then size ascending (Twin → TXL → Full → FXL → Queen → King → Cal King → Split), then code. Items without a size keep code order. */
const sizeKeys = new Map<string, { base: string; rank: number }>();
/** U167: the size and model come from the code when the code carries a size (descriptions are less regular), else from the name. Cached per item. */
export function sizeKey(code: string, name?: string) {
  const ck = `${code || ""}\u0001${name || ""}`, hit = sizeKeys.get(ck); if (hit) return hit;
  const c = String(code || ""), fromCode = sizeOfEng(c).rank;
  let out: { base: string; rank: number };
  if (fromCode < 90) out = { base: modelFromNameEng(c) || c.toUpperCase(), rank: fromCode };
  else { const r = sizeOfEng(name || "").rank; out = { base: r < 90 ? modelFromNameEng(name || "") || c.toUpperCase() : c.toUpperCase(), rank: r }; }
  if (sizeKeys.size > 20000) sizeKeys.clear();
  sizeKeys.set(ck, out);
  return out;
}
const cmpTxt = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
export function cmpBySize(a: { code: string; name?: string }, b: { code: string; name?: string }) {
  const x = sizeKey(a.code, a.name), y = sizeKey(b.code, b.name);
  return cmpTxt(x.base, y.base) || x.rank - y.rank || cmpTxt(a.code || "", b.code || "");
}
/** Part lookup by exact number, normalised number, then unique description (legacy Ac). */
export function partResolver(parts: PartRow[]) {
  const exact = new Map<string, PartRow>(), norm = new Map<string, PartRow | null>(), desc = new Map<string, PartRow | null>();
  for (const p of parts) {
    exact.set(p.partNumber, p);
    const n = normPn(p.partNumber); norm.set(n, norm.has(n) ? null : p);
    const d = normPn(p.description); if (d) desc.set(d, desc.has(d) ? null : p);
  }
  const get = (pn: string) => exact.get(pn) || norm.get(normPn(pn)) || null;
  return {
    get,
    resolve(pn: string, ...more: string[]) {
      const u = get(pn); if (u) return u;
      for (const x of [pn, ...more]) { const f = desc.get(normPn(x)); if (f) return f; }
      return null;
    },
  };
}

export interface ForecastSettingsData { monthlyFactors: number[]; historyMappings: { targetProduct: string; sourceProduct: string }[]; /** seasonal index override per month (null = computed from sales) */ seasonalOverrides?: (number | null)[] }
export const DEFAULT_FACTORS = [1, 1, 1.6, 0.81, 0.99, 1, 1.08, 1.06, 0.91, 0.85, 1.2, 1];
export async function loadForecastSettings(): Promise<ForecastSettingsData> {
  const r = await rest<{ forecast_settings: any }[]>("dashboard_shared_config?select=forecast_settings&id=eq.product-classification&limit=1"); // U31: a load error reaches the screen (Forecast shows it and blocks approval)
  const s = r[0]?.forecast_settings || {};
  const raw: unknown[] = Array.isArray(s.monthlyFactors) ? s.monthlyFactors : [];
  const tidy = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
  const maps = new Map<string, { targetProduct: string; sourceProduct: string }>();
  for (const m of Array.isArray(s.historyMappings) ? s.historyMappings : []) {
    const t = tidy(m?.targetProduct ?? m?.target_product), src = tidy(m?.sourceProduct ?? m?.source_product);
    if (t && src && t.localeCompare(src, undefined, { sensitivity: "base" }) !== 0) maps.set(t.toLocaleUpperCase(), { targetProduct: t, sourceProduct: src });
  }
  // same reading as forecast-run: 12 entries, blank / not a number / negative = computed from sales
  const so = Array.isArray(s.seasonalOverrides) && s.seasonalOverrides.length === 12
    ? s.seasonalOverrides.map((x: unknown) => (x === null || x === "" || x === undefined || !Number.isFinite(Number(x)) || Number(x) < 0 ? null : Number(x)))
    : undefined;
  return { monthlyFactors: DEFAULT_FACTORS.map((d, i) => { const v = Number(raw[i]); return Number.isFinite(v) && v >= 0 && v <= 5 ? v : d; }), historyMappings: [...maps.values()], seasonalOverrides: so };
}

let partsCache: Promise<{ meta: PartImport | null; rows: PartRow[] }> | null = null;
/** Part Master rows shared by the supply screens (loaded once per session, reset after a Part import). */
let partsDone: { meta: PartImport | null; rows: PartRow[] } | null = null;
export function supplyParts(reset = false) { if (reset || !partsCache) partsCache = loadPartMaster(reset).then((r) => { partsDone = r; return r; }).catch((e) => { partsCache = null; throw e; }); return partsCache; }
/** Part Master already loaded in this tab (no network): supply screens open without a loading step. */
export const peekParts = () => partsDone;

export const qtyFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
export const moneyShort = (e: number) => { const t = Math.abs(e); return t >= 1e6 ? `$${(e / 1e6).toFixed(1)}M` : t >= 1e3 ? `$${(e / 1e3).toFixed(1)}K` : `$${e.toFixed(0)}`; };
