// Reads one sheet of an Excel file as rows of cells. .xlsx goes through read-excel-file (as before);
// legacy .xls (binary, not a zip) is read with the xlsx package, loaded only when needed.
import readXlsxFile from "read-excel-file";

export const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b;
export const isOle = (b: Uint8Array) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
/** True for files that should be read as a spreadsheet rather than as CSV text. */
export async function isSpreadsheet(file: File) {
  const b = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return isZip(b) || isOle(b) || (/\.xlsx?$/i.test(file.name) && !/\.csv$/i.test(file.name));
}
/** sheet: a name (falls back to the first sheet when missing) or 1-based index. */
export async function readSheet(file: File, sheet: string | number = 1): Promise<unknown[][]> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (!isOle(head)) {
    if (typeof sheet === "string") { try { return (await readXlsxFile(file, { sheet })) as unknown[][]; } catch { /* first sheet */ } }
    return (await readXlsxFile(file, { sheet: typeof sheet === "number" ? sheet : 1 })) as unknown[][];
  }
  const X = await import("xlsx");
  const wb = X.read(await file.arrayBuffer(), { type: "array", cellDates: true });
  const name = typeof sheet === "string" && wb.SheetNames.includes(sheet) ? sheet : wb.SheetNames[typeof sheet === "number" ? sheet - 1 : 0];
  if (!name) throw new Error("File Excel không có sheet dữ liệu.");
  const rows = X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false }) as unknown[][];
  // xlsx gives local-midnight dates; read-excel-file (and the parsers) use UTC dates, so shift the wall-clock time to UTC.
  const utc = (d: Date) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));
  return rows.map((r) => r.map((c) => (c instanceof Date ? utc(c) : c)));
}
