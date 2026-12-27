// Styled Excel export of the forecast table by Part Number (Louis 2026-12-27). Uses exceljs (loaded only on export).
export interface ExportRow { partNumber: string; description: string; category: string; collection: string; qty: Record<string, number> }
export interface ExportInput {
  rows: ExportRow[]; months: string[]; runningMonth: string; actualThrough: string; dataThrough: string; baseMonth: string;
  filter: string; en: boolean; monthLabel: (m: string) => string;
}
const NAVY = "FF102A43", NAVY2 = "FF334E68", AMBER = "FF8A5A00", GREY = "FFF1F4F8", RUN = "FFFFF3DE", TOTAL = "FFE3EAF2", LINE = "FFD8E0E8";

export async function forecastWorkbook(x: ExportInput): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "AS Supply Chain App"; wb.created = new Date();
  const ws = wb.addWorksheet(x.en ? "Forecast by Part" : "Forecast theo Part", { views: [{ state: "frozen", xSplit: 2, ySplit: 5, showGridLines: false }] });
  const years = [...new Set(x.months.map((m) => m.slice(0, 4)))];
  // column layout: Part, Description, Category, Collection, then per year: months + total
  type Col = { key: string; kind: "text" | "actual" | "running" | "forecast" | "total"; month?: string; year?: string; header: string; width: number };
  const cols: Col[] = [
    { key: "part", kind: "text", header: "Part Number", width: 22 },
    { key: "desc", kind: "text", header: x.en ? "Description" : "Mô tả", width: 34 },
    { key: "cat", kind: "text", header: x.en ? "Declared category" : "Danh mục khai báo", width: 22 },
    { key: "col", kind: "text", header: "Collection", width: 22 },
  ];
  for (const y of years) {
    for (const m of x.months.filter((v) => v.startsWith(y))) cols.push({ key: m, month: m, kind: m === x.runningMonth ? "running" : m <= x.actualThrough ? "actual" : "forecast", header: x.monthLabel(m) + (m === x.runningMonth ? "*" : ""), width: 9.5 });
    cols.push({ key: `t${y}`, year: y, kind: "total", header: x.en ? `Total ${y}` : `Tổng ${y}`, width: 12 });
  }
  ws.columns = cols.map((c) => ({ key: c.key, width: c.width }));
  const last = cols.length;
  const dmy = (iso: string) => iso ? iso.slice(0, 10).split("-").reverse().join("/") : "";
  const now = new Date(), stamp = `${String(now.getDate()).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  ws.mergeCells(1, 1, 1, last);
  const t = ws.getCell(1, 1); t.value = x.en ? "FORECAST BY PART NUMBER" : "BẢNG FORECAST THEO PART NUMBER";
  t.font = { name: "Calibri", size: 16, bold: true, color: { argb: NAVY } }; ws.getRow(1).height = 26;
  ws.mergeCells(2, 1, 2, last);
  ws.getCell(2, 1).value = (x.en
    ? `Exported ${stamp} · Actual to ${dmy(x.dataThrough)} · Base month ${x.baseMonth} · Forecast = (base month ÷ its seasonality factor) × Part mix × forecast month factor`
    : `Xuất lúc ${stamp} · Actual đến ${dmy(x.dataThrough)} · Tháng làm nền ${x.baseMonth} · Forecast = (tháng làm nền ÷ hệ số mùa vụ của tháng đó) × tỷ trọng Part × hệ số tháng dự báo`) + (x.filter ? ` · ${x.en ? "Filter" : "Bộ lọc"}: ${x.filter}` : "");
  ws.getCell(2, 1).font = { size: 10, color: { argb: "FF627D98" } };
  ws.mergeCells(3, 1, 3, last);
  const lg = ws.getCell(3, 1);
  lg.value = { richText: [
    { text: x.en ? "Legend: " : "Chú thích: ", font: { size: 10, bold: true, color: { argb: NAVY } } },
    { text: x.en ? "grey = Actual   " : "nền xám = Actual   ", font: { size: 10, color: { argb: "FF486581" } } },
    { text: x.en ? "amber * = month still running (actual to date)   " : "nền vàng * = tháng đang chạy (Actual tới nay)   ", font: { size: 10, color: { argb: "FF7A4A00" } } },
    { text: x.en ? "white bold = Forecast" : "nền trắng, chữ đậm = Forecast", font: { size: 10, bold: true, color: { argb: NAVY } } },
  ] };
  ws.getRow(4).height = 6;

  const head = ws.getRow(5); head.height = 22;
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1); cell.value = c.header;
    cell.font = { bold: true, size: 10, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: c.kind === "actual" ? NAVY2 : c.kind === "running" ? AMBER : c.kind === "total" ? "FF0B1F33" : NAVY } };
    cell.alignment = { vertical: "middle", horizontal: c.kind === "text" ? "left" : "center" };
  });
  const border = { bottom: { style: "thin" as const, color: { argb: LINE } } };
  const body = (r: ExportRow) => cols.map((c) => c.key === "part" ? r.partNumber : c.key === "desc" ? r.description : c.key === "cat" ? r.category || "" : c.key === "col" ? r.collection
    : c.month ? (r.qty[c.month] || null) : x.months.filter((m) => m.startsWith(c.year!)).reduce((a, m) => a + (r.qty[m] || 0), 0));
  const style = (row: import("exceljs").Row, total: boolean) => cols.forEach((c, i) => {
    const cell = row.getCell(i + 1); cell.border = border;
    if (c.kind !== "text") cell.numFmt = "#,##0;-#,##0;\"\"";
    const fill = total ? TOTAL : c.kind === "actual" ? GREY : c.kind === "running" ? RUN : c.kind === "total" ? TOTAL : null;
    if (fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
    cell.font = { size: 10, bold: total || c.kind === "total" || c.kind === "forecast" || c.key === "part", color: { argb: c.kind === "actual" ? "FF486581" : c.kind === "running" ? "FF7A4A00" : NAVY } };
    cell.alignment = { vertical: "middle", horizontal: c.kind === "text" ? "left" : "right" };
  });
  for (const r of x.rows) { const row = ws.addRow(body(r)); style(row, false); }
  const tot = ws.addRow(cols.map((c, i) => i === 0 ? (x.en ? "TOTAL" : "TỔNG") : c.kind === "text" ? "" : x.rows.reduce((a, r) => a + (Number(body(r)[i]) || 0), 0)));
  style(tot, true);
  tot.eachCell((cell) => { cell.border = { top: { style: "medium", color: { argb: NAVY } }, bottom: { style: "medium", color: { argb: NAVY } } }; });
  ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5 + x.rows.length, column: last } };
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, printTitlesRow: "5:5" };
  return wb.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}
