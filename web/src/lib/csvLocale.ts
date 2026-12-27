// CSV saved by Excel with Vietnamese/European regional settings uses ";" with decimal commas (7.384,8) and d/m/yyyy dates.
// The parsers expect US text (7384.8, m/d/yyyy), so such files are rewritten once per file, or refused when the
// date order cannot be told. Decided per file from all cells, never per cell.
const EU_NUM = /^(-?\$?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/; // 7.384,8 · 1,00 · 12.000
const COMMA_DEC = /^-?\$?\d{1,3}(?:\.\d{3})+,\d+$|^-?\$?\d+,(?:\d{1,2}|\d{4,})$/; // 7.384,8 · 1,00 (not 1,234)
const US_DEC = /^-?\$?\d{1,3}(?:,\d{3})+\.\d+$|^-?\$?\d+\.(?:\d{1,2}|\d{4,})$/; // 7,384.8 · 2.5 (not 12.000)
const DATE = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{2,4})(.*)$/;

export function normalizeCsvLocale(rows: string[][], sep: string): string[][] {
  if (sep === ",") return rows; // comma-separated files are US format, as before
  let commaDec = 0, usDec = 0, firstBig = 0, secondBig = 0, dates = 0;
  for (const r of rows) for (const raw of r) {
    const c = raw.trim(); if (!c) continue;
    if (COMMA_DEC.test(c)) commaDec++; else if (US_DEC.test(c)) usDec++;
    const d = DATE.exec(c);
    if (d) { dates++; if (+d[1] > 12) firstBig++; if (+d[3] > 12) secondBig++; }
  }
  if (commaDec && usDec) throw new Error("File CSV có cả số kiểu 1.234,5 và 1,234.5. Hãy lưu lại file với một định dạng số thống nhất.");
  if (firstBig && secondBig) throw new Error("File CSV có ngày vừa kiểu ngày/tháng vừa kiểu tháng/ngày. Hãy lưu lại file với một định dạng ngày thống nhất.");
  const euDates = firstBig > 0 || (!secondBig && commaDec > 0);
  if (dates && !firstBig && !secondBig && !commaDec && !usDec)
    throw new Error("Không xác định được file CSV dùng ngày kiểu ngày/tháng hay tháng/ngày. Hãy xuất lại từ Fishbowl (dấu phẩy, định dạng Mỹ) hoặc lưu bằng Excel định dạng .xlsx.");
  if (secondBig && commaDec) throw new Error("File CSV dùng số kiểu Việt Nam (1.234,5) nhưng ngày kiểu tháng/ngày. Hãy lưu lại file với một định dạng thống nhất.");
  const euNums = commaDec > 0;
  if (!euNums && !euDates) return rows;
  return rows.map((r) => r.map((raw) => {
    const c = raw.trim();
    if (euDates) { const d = DATE.exec(c); if (d) return `${+d[3]}/${+d[1]}/${d[4]}${d[5]}`; }
    if (euNums) { const n = EU_NUM.exec(c); if (n) return `${n[1]}${n[2].replace(/\./g, "")}${n[3] !== undefined ? "." + n[3] : ""}`; }
    return raw;
  }));
}
