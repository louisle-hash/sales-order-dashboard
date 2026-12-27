// Styled Excel export of the Forecast screen (Louis 2026-12-27): same layout as the on-screen table —
// Product Model group rows with subtotals, then Part rows; columns Declared category, Collection, Part Number,
// months of 2026 + Total 2026, months of 2027 + Total 2027, Total 2 years. Each value is two stacked rows: Qty (bold) and $ (small).
// Totals are live formulas (U35): year/2-year totals = SUM of the row's months; Product Model and grand totals = SUMIFS over the
// Part rows, using a hidden marker column (PQ = Part Qty row, P$ = Part $ row). exceljs is loaded only when exporting.
export interface XCell { qty: number; revenue: number }
/** Inputs of the forecast formula (Louis 2026-12-27: the file keeps live formulas he can audit). */
export interface XInputs { level: number; part12: number; model12: number; mix: number; asp: number }
export interface XLine { category: string; collection: string; partNumber: string; cells: Record<string, XCell>; inputs?: XInputs }
export interface XGroup { title: string; subtitle: string; lines: XLine[] }
export interface ExportInput {
  groups: XGroup[]; months: string[]; factors: number[];
  /** parts with sales in the last 3 complete months but no forecast (Louis 2026-12-27) */
  missed?: { partNumber: string; description: string; model: string; status: string; qty: number[]; lastSale: string }[]; missedMonths?: string[];
  retire?: { collection: string; partNumber: string; description: string; model: string; lifecycle: string; lastSale: string; monthsSince: number | null; qtyBefore: number; fc12: number; note: string }[]; retireBeforeLabel?: string; /** planner's growth-vs-previous-month factors Jan..Dec */ plannerFactors: number[]; runningMonth: string; actualThrough: string; dataThrough: string; baseMonth: string;
  filter: string; en: boolean; monthLabel: (m: string) => string;
}
const NAVY = "FF102A43", NAVY2 = "FF2F5C8A", ACT_HEAD = "FF5F7F9B", AMBER = "FFB7791F", GREY = "FFF1F4F8", RUN = "FFFFF3DE", FC = "FFFFFBF2", GROUP = "FFE8EEF5", TOTAL = "FFDCE5EF", LINE = "FFD8E0E8";


const IDX = "Chi so mua vu";

export async function forecastWorkbook(x: ExportInput): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook(); wb.creator = "AS Supply Chain App"; wb.created = new Date();
  const ws = wb.addWorksheet("Forecast", { views: [{ state: "frozen", xSplit: 3, ySplit: 7, showGridLines: false }] });
  const years = [...new Set(x.months.map((m) => m.slice(0, 4)))];
  type Col = { kind: "text" | "input" | "actual" | "running" | "forecast" | "ytotal" | "grand"; month?: string; year?: string; input?: keyof XInputs; header: string; width: number };
  const cols: Col[] = [
    { kind: "text", header: x.en ? "DECLARED CATEGORY" : "DANH MỤC KHAI BÁO", width: 20 },
    { kind: "text", header: "COLLECTION", width: 22 },
    { kind: "text", header: "PART NUMBER", width: 40 },
    // formula inputs (filled for Part rows only)
    { kind: "input", input: "level", header: x.en ? "MODEL LEVEL (de-seasonalised)" : "MỨC NỀN MODEL (đã bỏ mùa vụ)", width: 12 },
    { kind: "input", input: "part12", header: x.en ? "PART QTY 12 M" : "SL PART 12 THÁNG", width: 11 },
    { kind: "input", input: "model12", header: x.en ? "MODEL QTY 12 M" : "SL MODEL 12 THÁNG", width: 11 },
    { kind: "input", input: "mix", header: x.en ? "PART MIX" : "TỶ TRỌNG PART", width: 10 },
    { kind: "input", input: "asp", header: "ASP $", width: 10 },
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
    ? `Exported ${stamp} · Actual through ${dmy(x.dataThrough)} · Base month ${x.baseMonth} · Forecast = model level × seasonal index of the month × Part mix (12 months), each month rounded up`
    : `Xuất lúc ${stamp} · Actual đến ${dmy(x.dataThrough)} · Tháng làm nền ${x.baseMonth} · Forecast = mức nền model × chỉ số mùa vụ của tháng × tỷ trọng Part 12 tháng, mỗi tháng làm tròn lên`) + (x.filter ? ` · ${x.en ? "Filter" : "Bộ lọc"}: ${x.filter}` : "");
  ws.getCell(2, 1).font = font({ color: { argb: "FF627D98" } });
  ws.mergeCells(3, 1, 3, last);
  ws.getCell(3, 1).value = { richText: [
    { text: x.en ? "Legend: " : "Chú thích: ", font: font({ bold: true }) },
    { text: x.en ? "grey = Actual   " : "nền xám = Thực tế   ", font: font({ color: { argb: "FF486581" } }) },
    { text: x.en ? "forecast cells are formulas: ROUNDUP(level × index × mix)   " : "ô forecast là công thức: ROUNDUP(mức nền × chỉ số mùa vụ × tỷ trọng)   ", font: font({ color: { argb: "FF7A4A00" } }) },
    { text: x.en ? "cream = Forecast   " : "nền kem = Forecast   ", font: font({ color: { argb: "FF8A5A00" } }) },
    { text: x.en ? "each value: Qty (bold) and $ below" : "mỗi ô: Qty (đậm) và $ ở dòng dưới", font: font({ italic: true, color: { argb: "FF627D98" } }) },
  ] };
  // header: year band (row 5) + month row (row 6)
  const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });
  const NI = cols.filter((c) => c.kind === "text" || c.kind === "input").length; // fixed columns before the months
  const colOf = (k: Col["input"]) => L(cols.findIndex((c) => c.input === k) + 1);
  const monthCol = new Map<string, number>(); cols.forEach((c, i) => { if (c.month) monthCol.set(c.month, i + 1); });
  for (let c = 1; c <= NI; c++) { ws.mergeCells(5, c, 6, c); }
  let ci = NI + 1;
  for (const y of years) { const n = x.months.filter((m) => m.startsWith(y)).length + 1; ws.mergeCells(5, ci, 5, ci + n - 1); ws.getCell(5, ci).value = y; ci += n; }
  ws.mergeCells(5, last, 6, last);
  cols.forEach((c, i) => { if (i < NI || c.kind === "grand") ws.getCell(5, i + 1).value = c.header; else ws.getCell(6, i + 1).value = c.header; });
  for (const r of [5, 6]) { ws.getRow(r).height = r === 5 ? 18 : 22; cols.forEach((c, i) => {
    const cell = ws.getCell(r, i + 1);
    cell.font = font({ bold: true, color: { argb: "FFFFFFFF" } });
    cell.fill = fill(c.kind === "input" ? "FF486581" : r === 5 || c.kind === "text" ? NAVY : c.kind === "actual" ? ACT_HEAD : c.kind === "running" ? AMBER : c.kind === "forecast" ? NAVY2 : "FF0B1F33");
    cell.alignment = { vertical: "middle", horizontal: c.kind === "text" ? "left" : "center", wrapText: true };
    cell.border = { right: { style: "thin", color: { argb: "FF35506B" } } };
  }); }

  // row 7: configured seasonality factor of each month (Louis 2026-12-27)
  ws.mergeCells(7, 1, 7, NI);
  ws.getCell(7, 1).value = x.en ? "Seasonal index (used)" : "Chỉ số mùa vụ (đang dùng)";
  ws.getRow(7).height = 16;
  cols.forEach((c, i) => {
    const cell = ws.getCell(7, i + 1);
    // live formula: the index of this calendar month on the "index" sheet, built from the planner's factors
    if (c.month) { const mi = Number(c.month.slice(5, 7)); cell.value = { formula: `'${IDX}'!D${mi + 1}`, result: Number(x.factors[mi - 1]) || 0 }; cell.numFmt = "0.0000"; }
    cell.font = font({ bold: true, size: 9, color: { argb: c.kind === "actual" ? "FF829AB1" : "FF8A5A00" }, italic: i < 3 });
    cell.fill = fill("FFFFF7E6");
    cell.alignment = { vertical: "middle", horizontal: i < 3 ? "left" : "center" };
    cell.border = { bottom: { style: "thin", color: { argb: "FFB9C7D4" } }, right: { style: "hair", color: { argb: LINE } } };
  });
  // sheet 2: planner's factors (growth vs previous month) -> seasonal index, same rule as the engine (momFactorsToIndex):
  // level Jan = 1, level m = level m-1 × f(m) × P^(-1/12) where P = product of the 12 factors; index = level ÷ average level
  const ix = wb.addWorksheet(IDX);
  ix.columns = [{ width: 10 }, { width: 22 }, { width: 14 }, { width: 14 }, { width: 4 }, { width: 30 }, { width: 14 }];
  ix.getRow(1).values = [x.en ? "Month" : "Tháng", x.en ? "Factor vs previous month (settings)" : "Hệ số so với tháng trước (cài đặt)", x.en ? "Level" : "Mức (chuỗi)", x.en ? "Seasonal index" : "Chỉ số mùa vụ"];
  ix.getRow(1).font = font({ bold: true, color: { argb: "FFFFFFFF" } }); ix.getRow(1).fill = fill(NAVY);
  const fv = Array.from({ length: 12 }, (_, i) => { const f = Number(x.plannerFactors[i]); return Number.isFinite(f) && f > 0 ? f : 1; });
  const prod = fv.reduce((a, b) => a * b, 1), step = prod > 0 ? Math.pow(prod, -1 / 12) : 1;
  const lv: number[] = []; fv.forEach((f, i) => lv.push(i === 0 ? 1 : lv[i - 1] * f * step));
  for (let m = 1; m <= 12; m++) {
    const r = m + 1, f = fv[m - 1];
    ix.getCell(r, 1).value = m;
    ix.getCell(r, 2).value = f;
    ix.getCell(r, 3).value = m === 1 ? 1 : { formula: `C${r - 1}*B${r}*$G$3`, result: lv[m - 1] };
    ix.getCell(r, 4).value = { formula: `C${r}/AVERAGE($C$2:$C$13)`, result: Number(x.factors[m - 1]) || 0 };
    ix.getCell(r, 2).numFmt = "0.00"; ix.getCell(r, 3).numFmt = "0.0000"; ix.getCell(r, 4).numFmt = "0.0000";
  }
  ix.getCell(2, 6).value = x.en ? "Product of 12 factors" : "Tích 12 hệ số"; ix.getCell(2, 7).value = { formula: "PRODUCT(B2:B13)", result: prod };
  ix.getCell(3, 6).value = x.en ? "Step correction P^(-1/12)" : "Hệ số khép vòng P^(-1/12)"; ix.getCell(3, 7).value = { formula: "IF(G2>0,G2^(-1/12),1)", result: step };
  ix.getCell(5, 6).value = x.en ? "The 12-month gap (product ≠ 1) is spread evenly so the chain returns to January; the index averages 1." : "Phần lệch 12 tháng (tích ≠ 1) được chia đều cho mỗi bước để chuỗi quay về tháng 1; chỉ số bình quân bằng 1.";
  /* U49: the level (column D of the Forecast sheet) is a fixed value from the app, already divided by the index in use when exported */
  ix.getCell(7, 6).value = x.en
    ? "Note: changing a factor here changes the index (Forecast row 7) and the forecast, but the model level (Forecast column D) is a fixed value from the app, de-seasonalised with the index at export time. To get the app's exact numbers for new factors, change them in Forecast settings and export again."
    : "Lưu ý: đổi hệ số ở đây sẽ đổi chỉ số (dòng 7 sheet Forecast) và số forecast, nhưng mức nền (cột D sheet Forecast) là số cố định app tính lúc xuất, đã chia theo chỉ số lúc đó. Muốn ra đúng số của app với hệ số mới, hãy đổi ở Cài đặt Forecast rồi xuất lại.";
  ix.getCell(7, 6).font = font({ color: { argb: "FFB45309" } });
  // sheet 3: parts with sales in the last 3 months but no forecast
  if (x.missed?.length) {
    const ms = wb.addWorksheet(x.en ? "Sold but no forecast" : "Co ban khong forecast");
    const mm = x.missedMonths || [];
    ms.columns = [{ width: 26 }, { width: 44 }, { width: 28 }, { width: 30 }, ...mm.map(() => ({ width: 12 })), { width: 12 }, { width: 14 }];
    ms.getCell(1, 1).value = x.en ? `${x.missed.length} parts sold in the last 3 months but get no forecast (Forecast off / inactive / not in Part Master; Discontinued not listed)` : `${x.missed.length} mã có bán trong 3 tháng gần nhất nhưng không được forecast (tắt Forecast / ngừng hoạt động / chưa có Part Master; mã Khai tử không liệt kê)`;
    ms.getCell(1, 1).font = font({ bold: true, color: { argb: "FFB45309" } });
    const hr = ms.getRow(3);
    hr.values = ["Part Number", x.en ? "Description" : "Mô tả", "Product Model", x.en ? "Status" : "Trạng thái", ...mm, x.en ? "Total 3M" : "Tổng 3T", x.en ? "Last sale" : "Bán gần nhất"];
    hr.font = font({ bold: true, color: { argb: "FFFFFFFF" } }); hr.fill = fill(NAVY);
    x.missed.forEach((m, i) => {
      const r = 4 + i, row = ms.getRow(r), tc = 5 + mm.length;
      row.values = [m.partNumber, m.description, m.model, m.status, ...m.qty];
      const a = ms.getCell(r, 5).address, b = ms.getCell(r, tc - 1).address;
      ms.getCell(r, tc).value = { formula: `SUM(${a}:${b})`, result: m.qty.reduce((s, v) => s + v, 0) };
      ms.getCell(r, tc + 1).value = m.lastSale;
      for (let c = 5; c <= tc; c++) ms.getCell(r, c).numFmt = "#,##0";
    });
    ms.views = [{ state: "frozen", ySplit: 3 }];
  }
  if (x.retire?.length) {
    const rs = wb.addWorksheet(x.en ? "Proposed discontinue" : "De xuat khai tu");
    rs.columns = [{ width: 28 }, { width: 26 }, { width: 44 }, { width: 28 }, { width: 16 }, { width: 14 }, { width: 12 }, { width: 16 }, { width: 14 }, { width: 50 }];
    rs.getCell(1, 1).value = x.en ? `Proposed to discontinue: ${x.retire.length} parts with no sales in the last 3 months (no sales can also mean a stockout)` : `Đề xuất khai tử: ${x.retire.length} mã không bán trong 3 tháng gần nhất (không bán cũng có thể do hết hàng)`;
    rs.getCell(1, 1).font = font({ bold: true, color: { argb: "FFB45309" } });
    const hr = rs.getRow(3);
    hr.values = ["Collection", "Part Number", x.en ? "Description" : "Mô tả", "Product Model", x.en ? "Lifecycle" : "Vòng đời", x.en ? "Last sale" : "Bán gần nhất", x.en ? "Months without sales" : "Số tháng không bán", `SL ${x.retireBeforeLabel || ""}`, x.en ? "Forecast next 12M" : "Forecast 12 tháng tới", x.en ? "Engine note" : "Ghi chú engine"];
    hr.font = font({ bold: true, color: { argb: "FFFFFFFF" } }); hr.fill = fill(NAVY);
    x.retire.forEach((r, i) => { const row = rs.getRow(4 + i); row.values = [r.collection, r.partNumber, r.description, r.model, r.lifecycle, r.lastSale, r.monthsSince ?? "", r.qtyBefore, r.fc12, r.note]; row.getCell(8).numFmt = "#,##0"; row.getCell(9).numFmt = "#,##0"; });
    rs.views = [{ state: "frozen", ySplit: 3 }];
  }
  const val = (cells: Record<string, XCell>, c: Col): XCell => {
    const ms = c.month ? [c.month] : c.year ? x.months.filter((m) => m.startsWith(c.year!)) : x.months;
    return ms.reduce((a, m) => ({ qty: a.qty + (cells[m]?.qty || 0), revenue: a.revenue + (cells[m]?.revenue || 0) }), { qty: 0, revenue: 0 });
  };
  const sumCells = (ls: XLine[]) => { const o: Record<string, XCell> = {}; for (const m of x.months) o[m] = { qty: ls.reduce((a, l) => a + (l.cells[m]?.qty || 0), 0), revenue: ls.reduce((a, l) => a + (l.cells[m]?.revenue || 0), 0) }; return o; };
  /** two rows: Qty and $. kind: part | group | total */
  // rows: [from, to] of the Part rows a group/total row adds up (null for a Part row: plain values)
  let curInputs: XInputs | undefined;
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
        if (mergeText && kind !== "part" && i === 0) { /* merged title */ }
        if (!(mergeText && i > 0)) {
          const t = texts[i] ?? "";
          q.value = typeof t === "string" ? t : { richText: t.rich };
          q.font = font({ bold: kind !== "part" || i === 2, size: kind === "part" ? 10 : 11 });
          q.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
        }
        return;
      }
      const v = val(cells, c), cl = L(i + 1);
      const inp = kind === "part" ? curInputs : undefined;
      if (c.kind === "input") {
        if (inp) {
          // mix = Part 12 months / model 12 months; when the model sold nothing, the engine's split (equal) is kept as a value
          if (c.input === "mix") { q.value = { formula: `IF(${colOf("model12")}${a}=0,${inp.mix},${colOf("part12")}${a}/${colOf("model12")}${a})`, result: inp.mix }; q.numFmt = "0.0%"; }
          else { q.value = inp[c.input!]; q.numFmt = c.input === "asp" ? "$#,##0.00" : Number.isInteger(inp[c.input!]) ? "#,##0" : "#,##0.0#"; /* U48 */ }
        }
        q.font = font({ size: 9, color: { argb: "FF334E68" } }); q.alignment = { horizontal: "center", vertical: "middle" };
        if (kind === "part") { q.fill = d.fill = fill("FFF7F9FB"); }
        return;
      }
      if (inp && c.kind === "forecast" && c.month) {
        // Louis 2026-12-27 standard method: each month on its own = ROUNDUP(model level × seasonal index of the month (row 7) × mix)
        const fq = `MAX(0,ROUNDUP(${colOf("level")}${a}*${cl}$7*${colOf("mix")}${a}-1E-9,0))`;
        q.value = { formula: fq, result: v.qty }; d.value = { formula: `${cl}${a}*${colOf("asp")}${a}`, result: v.revenue };
      } else if (c.kind === "ytotal" || c.kind === "grand") {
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
    if (mergeText) { ws.mergeCells(a, 1, b, 3); for (let i = 4; i <= NI; i++) ws.mergeCells(a, i, b, i); }
    else for (let i = 1; i <= NI; i++) ws.mergeCells(a, i, b, i);
  };
  const first = ws.rowCount + 1;
  for (const g of x.groups) {
    const top = ws.rowCount + 1, n = g.lines.length;
    put([{ rich: [{ text: g.title, font: font({ bold: true, size: 11 }) }, { text: `\n${g.subtitle}`, font: font({ size: 9, color: { argb: "FF627D98" } }) }] }], sumCells(g.lines), "group", true, [top + 2, top + 1 + 2 * Math.max(n, 1)]);
    for (const l of g.lines) { curInputs = l.inputs; put([l.category, l.collection, l.partNumber], l.cells, "part"); }
  }
  const all = x.groups.flatMap((g) => g.lines);
  put([x.en ? `TOTAL ALL PRODUCTS · ${all.length} Part` : `TỔNG TẤT CẢ SẢN PHẨM · ${all.length} Part`], sumCells(all), "total", true, [first, Math.max(first, ws.rowCount)]);
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, printTitlesRow: "5:7" };
  return wb.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}
