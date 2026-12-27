// Styled Excel export of the Forecast screen (Louis 2026-12-27): same layout as the on-screen table —
// Product Model group rows with subtotals, then Part rows; columns Declared category, Collection, Part Number,
// months of 2026 + Total 2026, months of 2027 + Total 2027, Total 2 years. Each value is two stacked rows: Qty (bold) and $ (small).
// Totals are live formulas (U35): year/2-year totals = SUM of the row's months; Product Model and grand totals = SUMIFS over the
// Part rows, using a hidden marker column (PQ = Part Qty row, P$ = Part $ row). exceljs is loaded only when exporting.
export interface XCell { qty: number; revenue: number }
export interface XLine { category: string; collection: string; partNumber: string; cells: Record<string, XCell> }
export interface XGroup { title: string; subtitle: string; lines: XLine[] }
export interface ExportInput {
  groups: XGroup[]; months: string[]; factors: number[]; runningMonth: string; actualThrough: string; dataThrough: string; baseMonth: string;
  filter: string; en: boolean; monthLabel: (m: string) => string;
}
const NAVY = "FF102A43", NAVY2 = "FF2F5C8A", ACT_HEAD = "FF5F7F9B", AMBER = "FFB7791F", GREY = "FFF1F4F8", RUN = "FFFFF3DE", FC = "FFFFFBF2", GROUP = "FFE8EEF5", TOTAL = "FFDCE5EF", LINE = "FFD8E0E8";

export async function forecastWorkbook(x: ExportInput): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook(); wb.creator = "AS Supply Chain App"; wb.created = new Date();
  const ws = wb.addWorksheet("Forecast", { views: [{ state: "frozen", xSplit: 3, ySplit: 7, showGridLines: false }] });
  const years = [...new Set(x.months.map((m) => m.slice(0, 4)))];
  type Col = { kind: "text" | "actual" | "running" | "forecast" | "ytotal" | "grand"; month?: string; year?: string; header: string; width: number };
  const cols: Col[] = [
    { kind: "text", header: x.en ? "DECLARED CATEGORY" : "DANH MỤC KHAI BÁO", width: 20 },
    { kind: "text", header: "COLLECTION", width: 22 },
    { kind: "text", header: "PART NUMBER", width: 40 },
  ];
  for (const y of years) {
    for (const m of x.months.filter((v) => v.startsWith(y))) cols.push({ month: m, kind: m === x.runningMonth ? "running" : m <= x.actualThrough ? "actual" : "forecast", header: x.monthLabel(m) + (m === x.runningMonth ? "*" : "") /* monthLabel has no "*" (U37) */, width: 9 });
    cols.push({ year: y, kind: "ytotal", header: `TOTAL ${y}`, width: 11 });
  }
  const span = `${years[0]}–${years[years.length - 1]}`;
  cols.push({ kind: "grand", header: years.length === 2 ? (x.en ? "TOTAL 2 YEARS" : "TỔNG 2 NĂM") : (x.en ? `TOTAL ${years.length} YEARS` : `TỔNG ${years.length} NĂM`), width: 12 });
  ws.columns = [...cols.map((c) => ({ width: c.width })), { width: 4, hidden: true }];
  const last = cols.length, MK = last + 1;
  const L = (i: number) => ws.getColumn(i).letter;
  const dmy = (iso: string) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
  const now = new Date(), p2 = (n: number) => String(n).padStart(2, "0"), stamp = `${p2(now.getDate())}/${p2(now.getMonth() + 1)}/${now.getFullYear()} ${p2(now.getHours())}:${p2(now.getMinutes())}`;
  const font = (o: Partial<import("exceljs").Font> = {}) => ({ name: "Calibri", size: 10, color: { argb: NAVY }, ...o });

  ws.mergeCells(1, 1, 1, last);
  Object.assign(ws.getCell(1, 1), { value: x.en ? `SALES FORECAST ${span} · PART NUMBER FORECAST TABLE` : `FORECAST SALE ${span} · BẢNG FORECAST THEO PART NUMBER` });
  ws.getCell(1, 1).font = font({ size: 16, bold: true }); ws.getRow(1).height = 26;
  ws.mergeCells(2, 1, 2, last);
  ws.getCell(2, 1).value = (x.en
    ? `Exported ${stamp} · Actual through ${dmy(x.dataThrough)} · Base month ${x.baseMonth} · Forecast = (base month ÷ its seasonality factor) × Part mix × forecast month factor`
    : `Xuất lúc ${stamp} · Actual đến ${dmy(x.dataThrough)} · Tháng làm nền ${x.baseMonth} · Forecast = (tháng làm nền ÷ hệ số mùa vụ của tháng đó) × tỷ trọng Part × hệ số tháng dự báo`) + (x.filter ? ` · ${x.en ? "Filter" : "Bộ lọc"}: ${x.filter}` : "");
  ws.getCell(2, 1).font = font({ color: { argb: "FF627D98" } });
  ws.mergeCells(3, 1, 3, last);
  ws.getCell(3, 1).value = { richText: [
    { text: x.en ? "Legend: " : "Chú thích: ", font: font({ bold: true }) },
    { text: x.en ? "grey = Actual   " : "nền xám = Thực tế   ", font: font({ color: { argb: "FF486581" } }) },
    { text: x.en ? "amber * = month still running (actual to date)   " : "nền vàng * = tháng đang chạy (Actual tới nay)   ", font: font({ color: { argb: "FF7A4A00" } }) },
    { text: x.en ? "cream = Forecast   " : "nền kem = Forecast   ", font: font({ color: { argb: "FF8A5A00" } }) },
    { text: x.en ? "each value: Qty (bold) and $ below" : "mỗi ô: Qty (đậm) và $ ở dòng dưới", font: font({ italic: true, color: { argb: "FF627D98" } }) },
  ] };
  // header: year band (row 5) + month row (row 6)
  const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });
  for (let c = 1; c <= 3; c++) { ws.mergeCells(5, c, 6, c); }
  let ci = 4;
  for (const y of years) { const n = x.months.filter((m) => m.startsWith(y)).length + 1; ws.mergeCells(5, ci, 5, ci + n - 1); ws.getCell(5, ci).value = y; ci += n; }
  ws.mergeCells(5, last, 6, last);
  cols.forEach((c, i) => { if (i < 3 || c.kind === "grand") ws.getCell(5, i + 1).value = c.header; else ws.getCell(6, i + 1).value = c.header; });
  for (const r of [5, 6]) { ws.getRow(r).height = r === 5 ? 18 : 22; cols.forEach((c, i) => {
    const cell = ws.getCell(r, i + 1);
    cell.font = font({ bold: true, color: { argb: "FFFFFFFF" } });
    cell.fill = fill(r === 5 || c.kind === "text" ? NAVY : c.kind === "actual" ? ACT_HEAD : c.kind === "running" ? AMBER : c.kind === "forecast" ? NAVY2 : "FF0B1F33");
    cell.alignment = { vertical: "middle", horizontal: c.kind === "text" ? "left" : "center", wrapText: true };
    cell.border = { right: { style: "thin", color: { argb: "FF35506B" } } };
  }); }

  // row 7: configured seasonality factor of each month (Louis 2026-12-27)
  ws.mergeCells(7, 1, 7, 3);
  ws.getCell(7, 1).value = x.en ? "Seasonality factor (configured)" : "Hệ số mùa vụ (đang cài đặt)";
  ws.getRow(7).height = 16;
  cols.forEach((c, i) => {
    const cell = ws.getCell(7, i + 1);
    if (c.month) { const f = Number(x.factors[Number(c.month.slice(5, 7)) - 1]); cell.value = Number.isFinite(f) ? f : 1; cell.numFmt = "0.00"; }
    cell.font = font({ bold: true, size: 9, color: { argb: c.kind === "actual" ? "FF829AB1" : "FF8A5A00" }, italic: i < 3 });
    cell.fill = fill("FFFFF7E6");
    cell.alignment = { vertical: "middle", horizontal: i < 3 ? "left" : "center" };
    cell.border = { bottom: { style: "thin", color: { argb: "FFB9C7D4" } }, right: { style: "hair", color: { argb: LINE } } };
  });
  const val = (cells: Record<string, XCell>, c: Col): XCell => {
    const ms = c.month ? [c.month] : c.year ? x.months.filter((m) => m.startsWith(c.year!)) : x.months;
    return ms.reduce((a, m) => ({ qty: a.qty + (cells[m]?.qty || 0), revenue: a.revenue + (cells[m]?.revenue || 0) }), { qty: 0, revenue: 0 });
  };
  const sumCells = (ls: XLine[]) => { const o: Record<string, XCell> = {}; for (const m of x.months) o[m] = { qty: ls.reduce((a, l) => a + (l.cells[m]?.qty || 0), 0), revenue: ls.reduce((a, l) => a + (l.cells[m]?.revenue || 0), 0) }; return o; };
  /** two rows: Qty and $. kind: part | group | total */
  // rows: [from, to] of the Part rows a group/total row adds up (null for a Part row: plain values)
  const put = (texts: (string | { rich: import("exceljs").RichText[] })[], cells: Record<string, XCell>, kind: "part" | "group" | "total", mergeText = false, rows: [number, number] | null = null) => {
    const r1 = ws.addRow([]), r2 = ws.addRow([]), a = r1.number, b = r2.number;
    if (kind === "part") { ws.getCell(a, MK).value = "PQ"; ws.getCell(b, MK).value = "P$"; }
    r1.height = 16; r2.height = 12;
    cols.forEach((c, i) => {
      const q = ws.getCell(a, i + 1), d = ws.getCell(b, i + 1);
      const bg = kind === "total" ? TOTAL : kind === "group" ? GROUP : c.kind === "actual" ? GREY : c.kind === "running" ? RUN : c.kind === "forecast" ? FC : c.kind === "text" ? null : GROUP;
      for (const cell of [q, d]) { if (bg) cell.fill = fill(bg); cell.border = { right: { style: "hair", color: { argb: LINE } } }; }
      d.border = { right: { style: "hair", color: { argb: LINE } }, bottom: { style: kind === "part" ? "thin" : "medium", color: { argb: kind === "part" ? LINE : "FFB9C7D4" } } };
      if (c.kind === "text") {
        if (!(mergeText && i > 0)) {
          const t = texts[i] ?? "";
          q.value = typeof t === "string" ? t : { richText: t.rich };
          q.font = font({ bold: kind !== "part" || i === 2, size: kind === "part" ? 10 : 11 });
          q.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
        }
        return;
      }
      const v = val(cells, c), cl = L(i + 1);
      if (c.kind === "ytotal" || c.kind === "grand") {
        // year total = SUM of its months; grand total = the year-total cells added (U36: never a range that includes them)
        const f = c.kind === "grand"
          ? (r: number) => cols.map((k, j) => (k.kind === "ytotal" ? `${L(j + 1)}${r}` : "")).filter(Boolean).join("+")
          : (r: number) => { const idx = cols.map((k, j) => ({ k, j })).filter(({ k }) => k.month?.startsWith(c.year!)).map(({ j }) => j + 1); return `SUM(${L(idx[0])}${r}:${L(idx[idx.length - 1])}${r})`; };
        q.value = { formula: f(a), result: v.qty }; d.value = { formula: f(b), result: v.revenue };
      } else if (rows) {
        const f = (tag: string) => `SUMIFS(${cl}${rows[0]}:${cl}${rows[1]},$${L(MK)}$${rows[0]}:$${L(MK)}$${rows[1]},"${tag}")`;
        q.value = { formula: f("PQ"), result: v.qty }; d.value = { formula: f("P$"), result: v.revenue };
      } else { q.value = v.qty || null; d.value = v.revenue || null; }
      q.numFmt = "#,##0;-#,##0;\"\""; d.numFmt = "$#,##0;-$#,##0;\"\"";
      const col = c.kind === "actual" ? "FF486581" : c.kind === "running" ? "FF7A4A00" : NAVY;
      q.font = font({ bold: true, color: { argb: col }, size: kind === "part" ? 10 : 11 });
      d.font = font({ size: 8, color: { argb: "FF829AB1" } });
      q.alignment = d.alignment = { horizontal: "center", vertical: "middle" };
    });
    if (mergeText) ws.mergeCells(a, 1, b, 3);
    else for (let i = 1; i <= 3; i++) ws.mergeCells(a, i, b, i);
  };
  const first = ws.rowCount + 1;
  for (const g of x.groups) {
    const top = ws.rowCount + 1, n = g.lines.length;
    put([{ rich: [{ text: g.title, font: font({ bold: true, size: 11 }) }, { text: `\n${g.subtitle}`, font: font({ size: 9, color: { argb: "FF627D98" } }) }] }], sumCells(g.lines), "group", true, [top + 2, top + 1 + 2 * Math.max(n, 1)]);
    for (const l of g.lines) put([l.category, l.collection, l.partNumber], l.cells, "part");
  }
  const all = x.groups.flatMap((g) => g.lines);
  put([x.en ? `TOTAL ALL PRODUCTS · ${all.length} Part` : `TỔNG TẤT CẢ SẢN PHẨM · ${all.length} Part`], sumCells(all), "total", true, [first, Math.max(first, ws.rowCount)]);
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, printTitlesRow: "5:7" };
  return wb.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}
