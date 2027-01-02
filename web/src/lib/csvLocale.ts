// CSV saved by Excel with Vietnamese/European regional settings uses ";" with decimal commas (7.384,8) and d/m/yyyy dates.
// The parsers expect US text (7384.8, m/d/yyyy), so such files are rewritten once per file, or refused when the
// date order cannot be told. Decided per file from all cells, never per cell.
const EU_NUM = /^(-?\$?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/; // 7.384,8 · 1,00 · 12.000
const COMMA_DEC = /^-?\$?\d{1,3}(?:\.\d{3})+,\d+$|^-?\$?\d+,(?:\d{1,2}|\d{4,})$|^-?\$?0,\d+$/; // 7.384,8 · 1,00 · 0,125 (not 1,234)
const AMB_COMMA = /^-?\$?\d{1,3},\d{3}$/; // 1,234: thousands (US) or 3 decimals (VN)
const AMB_DOT = /^-?\$?\d{1,3}(?:\.\d{3})+$/; // 1.250: 3 decimals (US) or thousands (VN)
const US_DEC = /^-?\$?\d{1,3}(?:,\d{3})+\.\d+$|^-?\$?\d+\.(?:\d{1,2}|\d{4,})$/; // 7,384.8 · 2.5 (not 12.000)
const DATE = /^(\d{1,2})(\/)(\d{1,2})\/(\d{2,4})(.*)$/; // only "/" dates, so codes like 10-12-24 are never touched

export function normalizeCsvLocale(rows: string[][], sep: string): string[][] {
  if (sep === ",") return rows; // comma-separated files are US format, as before
  // Numbers are rewritten in every column except code columns (named in a header row; PO files have two header rows),
  // so part/PO codes such as 12.000 stay as they are.
  const CODE = new Set(["partnumber", "productnumber", "bomnumber", "ponum", "ponumber", "so", "sonumber", "sonum", "customerpo", "vendorpartnumber", "sku", "upc"]);
  const key = (h: string) => h.toLowerCase().replace(/[^a-z]/g, "");
  const width = Math.max(0, ...rows.map((r) => r.length));
  const numCol = Array.from({ length: width }, (_, k) => !rows.slice(0, 2).some((r) => CODE.has(key(r[k] ?? ""))));
  let commaDec = 0, usDec = 0, amb = 0, firstBig = 0, secondBig = 0, dates = 0;
  for (const r of rows) r.forEach((raw, k) => {
    const c = raw.trim(); if (!c) return;
    if (COMMA_DEC.test(c)) commaDec++; else if (US_DEC.test(c)) usDec++; else if (numCol[k] && (AMB_COMMA.test(c) || AMB_DOT.test(c))) amb++;
    const d = DATE.exec(c);
    if (d) { dates++; if (+d[1] > 12) firstBig++; if (+d[3] > 12) secondBig++; }
  });
  if (commaDec && usDec) throw new Error("File CSV có cả số kiểu 1.234,5 và 1,234.5. Hãy lưu lại file với một định dạng số thống nhất.");
  if (firstBig && secondBig) throw new Error("File CSV có ngày vừa kiểu ngày/tháng vừa kiểu tháng/ngày. Hãy lưu lại file với một định dạng ngày thống nhất.");
  const euDates = firstBig > 0 || (!secondBig && commaDec > 0);
  if (dates && !firstBig && !secondBig && !commaDec && !usDec)
    throw new Error("Không xác định được file CSV dùng ngày kiểu ngày/tháng hay tháng/ngày. Hãy xuất lại từ Fishbowl (dấu phẩy, định dạng Mỹ) hoặc lưu bằng Excel định dạng .xlsx.");
  if (secondBig && commaDec) throw new Error("File CSV dùng số kiểu Việt Nam (1.234,5) nhưng ngày kiểu tháng/ngày. Hãy lưu lại file với một định dạng thống nhất.");
  if (amb && !commaDec && !usDec && !firstBig && !secondBig)
    throw new Error("Không xác định được số dạng 1,234 hoặc 1.250 trong file CSV là hàng nghìn hay số thập phân. Hãy xuất lại từ Fishbowl (dấu phẩy, định dạng Mỹ) hoặc lưu bằng Excel định dạng .xlsx.");
  const euNums = commaDec > 0 || firstBig > 0;
  if (!euNums && !euDates) return rows;
  return rows.map((r) => r.map((raw, k) => {
    const c = raw.trim();
    if (euDates) { const d = DATE.exec(c); if (d) return `${+d[3]}/${+d[1]}/${d[4]}${d[5]}`; }
    if (euNums && numCol[k]) { const n = EU_NUM.exec(c); if (n) return `${n[1]}${n[2].replace(/\./g, "")}${n[3] !== undefined ? "." + n[3] : ""}`; }
    return raw;
  }));
}
