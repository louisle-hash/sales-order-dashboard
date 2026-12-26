import type { IsoDate, Month } from "./types.ts";

const DAY_MS = 86_400_000;

export function parseDate(d: IsoDate): number {
  const [y, m, day] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, day);
}

export function formatDate(t: number): IsoDate {
  return new Date(t).toISOString().slice(0, 10);
}

export function addDays(d: IsoDate, days: number): IsoDate {
  return formatDate(parseDate(d) + days * DAY_MS);
}

export function diffDays(a: IsoDate, b: IsoDate): number {
  return Math.round((parseDate(a) - parseDate(b)) / DAY_MS);
}

export function monthOf(d: IsoDate): Month {
  return d.slice(0, 7);
}

export function addMonths(m: Month, n: number): Month {
  const [y, mm] = m.split("-").map(Number);
  const idx = y * 12 + (mm - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

export function monthRange(from: Month, to: Month): Month[] {
  const out: Month[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

export function daysInMonth(m: Month): number {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm, 0)).getUTCDate();
}

export function monthDate(m: Month, day: number): IsoDate {
  const d = Math.min(Math.max(1, day), daysInMonth(m));
  return `${m}-${String(d).padStart(2, "0")}`;
}

/** Calendar month number 1..12 */
export function calMonth(m: Month): number {
  return Number(m.slice(5, 7));
}
