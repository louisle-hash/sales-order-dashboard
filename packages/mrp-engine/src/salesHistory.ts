// Turns raw sales order rows (dashboard import payloads) + part master rows into the
// monthly history and item list the forecast needs. Mirrors the old dashboard:
//   - qty = shippedQty, month = itemFulfilled || orderFulfilled || orderIssued
//   - rows with shippedQty = 0 and revenue = 0 are ignored
//   - a sale is matched to a part by part number, then normalised part number, then description
//   - only active, forecast-enabled parts whose lifecycle is not "death" are forecast
//   - product model = product_model_name, else the part number with size words removed

import { addMonths, daysInMonth } from "./dates.ts";
import { foldModel } from "./forecast.ts";
import type { ForecastItem, Month, SalesHistoryRow } from "./types.ts";

export interface SalesPayload {
  product?: string | null;
  description?: string | null;
  shippedQty?: number | string | null;
  revenue?: number | string | null;
  itemFulfilled?: string | null;
  orderFulfilled?: string | null;
  orderIssued?: string | null;
}

export interface PartMasterRow {
  part_number: string;
  normalized_part_number?: string | null;
  is_active?: boolean | null;
  forecast_enabled?: boolean | null;
  lifecycle_status?: string | null;
  product_model_name?: string | null;
  consolidated_product_name?: string | null;
  description?: string | null;
}

/** Same as the old app's xr(): NFKC, trim, collapse spaces, tighten "&", upper case. */
export function normalizeKey(s: string | null | undefined): string {
  return String(s ?? "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*&\s*/g, "&")
    .toUpperCase();
}

/** Old app's ag(): model name from a part number / description (size words removed). */
/** Model name from a part number/description: sizes and "Mattress" removed. Shared with the web (partMaster.modelFromPart). */
export function modelFromName(s: string | null | undefined): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  if (!t || /^[-\u2013\u2014_]+$/.test(t)) return "";
  return t
    .normalize("NFKC")
    .replace(/\b(SPLIT\s*(?:QUEEN|KING)|CAL(?:IFORNIA)?\s*KING|CKING|TWIN\s*XL|TXL|TWIN|FULL\s*XL|FXL|FULL|QUEEN|KING)\b/gi, " ")
    .replace(/\s*[-\u2013\u2014]\s*SPLIT\s*$/i, " ") // U64: CKING, Split Queen/King, trailing -SPLIT are sizes
    .replace(/\bMATTRESS\b/gi, " ")
    .replace(/\s*[-\u2013\u2014/]\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

const toNum = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/**
 * Calendar day of a stored timestamp. Imports store a local midnight converted to UTC
 * (e.g. 17 Aug in Vietnam = "2026-08-16T17:00:00Z"), so round to the nearest UTC day.
 */
export function isoDay(v: string | null | undefined): string | null {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : new Date(t + 12 * 3_600_000).toISOString().slice(0, 10);
}

export interface PreparedHistory {
  history: SalesHistoryRow[];
  items: ForecastItem[];
  /** Latest sale date found (YYYY-MM-DD). */
  dataThroughDate: string | null;
  /** Last COMPLETE month: the month of dataThroughDate if it is the month's last day, else the month before. */
  lastCompleteMonth: Month | null;
  unmatchedProducts: { product: string; qty: number }[];
}

/** mode "replace" (default): the target uses the source's history. "add" (QA U262): the source's forecast is
 *  added on top of the target's own, times share (0..1, default 1). */
export interface HistoryMapping { targetProduct: string; sourceProduct: string; mode?: "replace" | "add"; share?: number }

/** Mattress size from a part number/description (legacy zd, same as the screen). */
/** Size and its sort rank. Shared with the web (supplyCommon.sizeOf). */
export function sizeOf(text: string): { rank: number; label: string } {
  const t = text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[_/]+/g, " ").replace(/[^A-Z0-9]+/gi, " ").trim().toUpperCase();
  if (/\b(TWIN\s*XL|TXL)\b/.test(t)) return { rank: 20, label: "Twin XL / TXL" };
  if (/\bTWIN\b/.test(t)) return { rank: 10, label: "Twin" };
  if (/\b(FULL\s*XL|FXL)\b/.test(t)) return { rank: 40, label: "Full XL / FXL" };
  if (/\bFULL\b/.test(t)) return { rank: 30, label: "Full" };
  if (/\b(CKING|CAL\s*KING|CALIFORNIA\s*KING)\b/.test(t)) return { rank: 70, label: "Cal King" };
  if (/\bSPLIT\s*KING\b/.test(t)) return { rank: 76, label: "Split King" };
  if (/\bSPLIT\s*QUEEN\b/.test(t)) return { rank: 75, label: "Split Queen" };
  if (/\bQUEEN\b/.test(t)) return { rank: 50, label: "Queen" };
  if (/\bKING\b/.test(t)) return { rank: 60, label: "King" };
  return { rank: 90, label: "Khác" };
}

export function prepareSalesHistory(sales: SalesPayload[], parts: PartMasterRow[], historyMappings?: HistoryMapping[]): PreparedHistory {
  const byPart = new Map<string, PartMasterRow>();
  const byNorm = new Map<string, PartMasterRow | null>();
  const byDesc = new Map<string, PartMasterRow | null>();
  for (const p of parts) {
    byPart.set(p.part_number, p);
    const n = p.normalized_part_number || normalizeKey(p.part_number);
    byNorm.set(n, byNorm.has(n) ? null : p); // ambiguous → null
    const d = normalizeKey(p.description);
    if (d) byDesc.set(d, byDesc.has(d) ? null : p);
  }
  const resolve = (product?: string | null, description?: string | null): PartMasterRow | null => {
    if (product && byPart.has(product)) return byPart.get(product)!;
    const n = byNorm.get(normalizeKey(product));
    if (n) return n;
    for (const k of [product, description]) {
      const d = byDesc.get(normalizeKey(k));
      if (d) return d;
    }
    return null;
  };

  const qty = new Map<string, number>(); // part|month
  const unmatched = new Map<string, number>();
  let maxDay: string | null = null;
  for (const r of sales) {
    const shipped = toNum(r.shippedQty);
    if (shipped === 0 && toNum(r.revenue) === 0) continue;
    const day = isoDay(r.itemFulfilled) ?? isoDay(r.orderFulfilled) ?? isoDay(r.orderIssued);
    if (!day) continue;
    if (!maxDay || day > maxDay) maxDay = day;
    const part = resolve(r.product, r.description);
    if (!part) {
      const k = String(r.product ?? r.description ?? "");
      unmatched.set(k, (unmatched.get(k) ?? 0) + shipped);
      continue;
    }
    const k = `${part.part_number}|${day.slice(0, 7)}`;
    qty.set(k, (qty.get(k) ?? 0) + shipped);
  }

  const history: SalesHistoryRow[] = [...qty.entries()].map(([k, q]) => {
    const i = k.lastIndexOf("|");
    return { itemCode: k.slice(0, i), month: k.slice(i + 1), qty: q };
  });

  // Every part goes in (non-forecast parts with forecastEnabled false) so a new model can borrow the
  // history of any source model, as the Forecast screen does.
  const maps = new Map((historyMappings ?? []).filter((m) => m.mode !== "add").map((m) => [foldModel(m.targetProduct), m.sourceProduct]));
  const adds = new Map((historyMappings ?? []).filter((m) => m.mode === "add").map((m) => [foldModel(m.targetProduct), m]));
  const items: ForecastItem[] = parts.map((p) => {
    const modelKey = p.product_model_name || modelFromName(p.part_number) || modelFromName(p.description) || p.consolidated_product_name || p.part_number;
    const eligible = p.is_active !== false && p.forecast_enabled === true && (p.lifecycle_status ?? "").toLowerCase() !== "death";
    return {
      itemCode: p.part_number,
      modelKey,
      historyModelKey: eligible ? maps.get(foldModel(modelKey)) ?? null : null,
      ...(eligible && adds.has(foldModel(modelKey)) ? { addModelKey: adds.get(foldModel(modelKey))!.sourceProduct, addShare: adds.get(foldModel(modelKey))!.share ?? 1 } : {}),
      forecastEnabled: eligible,
      sizeRank: sizeOf(`${p.part_number} ${p.description ?? ""}`).rank,
    };
  });

  let lastCompleteMonth: Month | null = null;
  if (maxDay) {
    const m = maxDay.slice(0, 7);
    lastCompleteMonth = Number(maxDay.slice(8, 10)) === daysInMonth(m) ? m : addMonths(m, -1);
  }

  return {
    history,
    items,
    dataThroughDate: maxDay,
    lastCompleteMonth,
    unmatchedProducts: [...unmatched.entries()]
      .map(([product, q]) => ({ product, qty: q }))
      .sort((a, b) => b.qty - a.qty),
  };
}
