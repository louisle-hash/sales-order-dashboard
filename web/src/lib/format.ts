// Number and date formats, same as the legacy app.
export const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const money2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });
export const num1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
export const pct = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
export const shortMoney = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(0)}K` : `$${v}`);
export const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const dmy = (d: string | Date | null | undefined) => {
  if (!d) return "—";
  const s = typeof d === "string" ? d.slice(0, 10) : isoDay(d);
  const [y, m, dd] = s.split("-");
  return `${dd}/${m}/${y}`;
};
/** Relative change vs a previous value; null when the previous value is 0 (shown as "new"). */
export function change(cur: number | null | undefined, prev: number | null | undefined) {
  if (cur == null || prev == null) return undefined;
  return prev === 0 ? (cur === 0 ? 0 : null) : (cur - prev) / Math.abs(prev);
}
