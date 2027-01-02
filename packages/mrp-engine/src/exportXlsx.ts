// Excel export of the supplier rolling document (English, sent to the supplier).
// Uses exceljs (works in Node, Deno via npm:exceljs, and the browser).

import ExcelJS from "exceljs";
import type { SupplierPlan, Zone } from "./types.ts";

const FONT = "Arial";
const ZONE_LABEL: Record<Zone, string> = {
  locked: "LOCKED",
  firm: "PURCHASE ORDER",
  reference: "FORECAST",
};
const ZONE_FILL: Record<Zone, string> = {
  locked: "FF8DA4B8",
  firm: "FF163E6C",
  reference: "FFD97706",
};
const ZONE_TEXT: Record<Zone, string> = {
  locked: "FFFFFFFF",
  firm: "FFFFFFFF",
  reference: "FFFFFFFF",
};
const LIGHT_FILL: Record<Zone, string> = {
  locked: "FFF1F4F7",
  firm: "FFE8EEF5",
  reference: "FFFDF1E3",
};

export interface ExportOptions {
  companyName?: string;
  poNumbers?: Record<string, string>; // month -> PO number for firm months
}

function monthLabel(m: string): string {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm - 1, 1)).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

function colLetter(n: number): string {
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function fill(argb: string): ExcelJS.Fill {
  return { type: "pattern", pattern: "solid", fgColor: { argb } };
}

const thin: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFD8E0E8" } },
  bottom: { style: "thin", color: { argb: "FFD8E0E8" } },
  left: { style: "thin", color: { argb: "FFD8E0E8" } },
  right: { style: "thin", color: { argb: "FFD8E0E8" } },
};

export async function supplierPlanWorkbook(plan: SupplierPlan, opts: ExportOptions = {}): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.creator = opts.companyName ?? "Supply Planning";
  wb.created = new Date(`${plan.issueDate}T00:00:00Z`);

  // ------------------------------------------------------------------ Order Plan
  const ws = wb.addWorksheet("Order Plan", { views: [{ state: "frozen", xSplit: 6, ySplit: 12 }] });
  ws.properties.defaultRowHeight = 18;
  const fixedCols = ["Item code", "Supplier item code", "Description", "UOM", "MOQ", "Order multiple"];
  const nFixed = fixedCols.length;
  const nMonths = plan.months.length;
  const lastCol = nFixed + nMonths + 1; // + Total
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  ws.columns = [
    { width: 36 },
    { width: 26 },
    { width: 40 },
    { width: 7 },
    { width: 9 },
    { width: 10 },
    ...plan.months.map(() => ({ width: 13 })),
    { width: 12 },
  ];

  const title = ws.getCell("A1");
  title.value = `${opts.companyName ? opts.companyName + " · " : ""}Rolling Order Plan — ${plan.supplierName}`;
  title.font = { name: FONT, size: 15, bold: true, color: { argb: "FF102A43" } };
  const meta: [string, string][] = [
    ["Supplier", `${plan.supplierName} (${plan.supplierCode})`],
    ["Planning cycle", plan.cycle],
    ["Issue date", plan.issueDate],
    ["PO number(s)", Object.values(opts.poNumbers ?? {}).join(", ") || "to be issued"],
    ["Lead time (days)", String(plan.leadTimeDays)],
  ];
  meta.forEach(([k, v], i) => {
    const r = ws.getRow(2 + i);
    r.getCell(1).value = k;
    r.getCell(1).font = { name: FONT, bold: true, color: { argb: "FF627D98" } };
    r.getCell(2).value = v;
    r.getCell(2).font = { name: FONT };
  });
  const terms = [
    `PURCHASE ORDER: binding order. Goods must arrive by the date shown for the month.`,
    `FORECAST: our expected orders for the following months, provided so the supplier can plan capacity and materials. Material purchased ahead of a purchase order is at the supplier's own risk.`,
  ];
  terms.forEach((t, i) => {
    const c = ws.getCell(7 + i, 1);
    c.value = t;
    c.font = { name: FONT, size: 9, italic: true, color: { argb: "FF334E68" } };
  });

  // Zone header row (10), month row (11), column header row (12)
  const zoneRow = ws.getRow(10);
  const monthRow = ws.getRow(11);
  const headRow = ws.getRow(12);
  fixedCols.forEach((h, i) => {
    const c = headRow.getCell(i + 1);
    c.value = h;
  });
  plan.months.forEach((m, j) => {
    const col = nFixed + 1 + j;
    const z = zoneRow.getCell(col);
    z.value = ZONE_LABEL[m.zone];
    z.fill = fill(ZONE_FILL[m.zone]);
    z.font = { name: FONT, size: 8, bold: true, color: { argb: ZONE_TEXT[m.zone] } };
    z.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    const mc = monthRow.getCell(col);
    mc.value = monthLabel(m.month);
    mc.font = { name: FONT, bold: true, color: { argb: "FF102A43" } };
    mc.alignment = { horizontal: "center" };
    const hc = headRow.getCell(col);
    hc.value = `Arrive by ${m.needDate}`;
  });
  headRow.getCell(lastCol).value = "Total";
  zoneRow.height = 24;
  for (let c = 1; c <= lastCol; c++) {
    const cell = headRow.getCell(c);
    cell.font = { name: FONT, size: 9, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = fill("FF102A43");
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = thin;
  }
  headRow.height = 30;

  const firstData = 13;
  plan.lines.forEach((l, i) => {
    const r = ws.getRow(firstData + i);
    const vals = [l.itemCode, l.supplierItemCode ?? "", l.description ?? "", l.uom ?? "", l.moqQty || null, l.orderMultiple || null];
    vals.forEach((v, k) => {
      const c = r.getCell(k + 1);
      c.value = v as ExcelJS.CellValue;
      c.font = { name: FONT, size: 10 };
      c.border = thin;
    });
    l.cells.forEach((cell, j) => {
      const c = r.getCell(nFixed + 1 + j);
      c.value = cell.qty;
      c.numFmt = "#,##0;-#,##0;\"-\"";
      c.font = { name: FONT, size: 10, bold: cell.zone === "firm", color: { argb: "FF102A43" } };
      c.fill = fill(LIGHT_FILL[cell.zone]);
      c.alignment = { horizontal: "right" };
      c.border = thin;
      if (cell.previousQty !== null && cell.previousQty !== cell.qty) {
        c.note = `Last sent: ${cell.previousQty}${cell.changePct !== null ? ` (${cell.changePct > 0 ? "+" : ""}${Math.round(cell.changePct * 100)}%)` : ""}`;
      }
    });
    const tc = r.getCell(lastCol);
    tc.value = { formula: `SUM(${colLetter(nFixed + 1)}${firstData + i}:${colLetter(nFixed + nMonths)}${firstData + i})` };
    tc.numFmt = "#,##0";
    tc.font = { name: FONT, size: 10, bold: true };
    tc.border = thin;
  });
  const lastData = firstData + plan.lines.length - 1;

  // Totals block
  const totalRow = ws.getRow(lastData + 1);
  totalRow.getCell(1).value = "TOTAL QTY";
  for (let c = nFixed + 1; c <= lastCol; c++) {
    const L = colLetter(c);
    totalRow.getCell(c).value = { formula: `SUM(${L}${firstData}:${L}${lastData})` };
    totalRow.getCell(c).numFmt = "#,##0";
  }
  for (let c = 1; c <= lastCol; c++) {
    const cell = totalRow.getCell(c);
    cell.font = { name: FONT, bold: true };
    cell.fill = fill("FFEEF3F7");
    cell.border = thin;
  }
  let extra = lastData + 2;
  if (plan.totals.some((t) => t.cbm !== null)) {
    const r = ws.getRow(extra++);
    r.getCell(1).value = "Volume (m³)";
    plan.totals.forEach((t, j) => {
      r.getCell(nFixed + 1 + j).value = t.cbm;
      r.getCell(nFixed + 1 + j).numFmt = "#,##0.0";
    });
    r.font = { name: FONT, size: 9, color: { argb: "FF627D98" } };
    if (plan.totals.some((t) => t.containers !== null)) {
      const r2 = ws.getRow(extra++);
      r2.getCell(1).value = "Containers (est.)";
      plan.totals.forEach((t, j) => {
        r2.getCell(nFixed + 1 + j).value = t.containers;
        r2.getCell(nFixed + 1 + j).numFmt = "0.00";
      });
      r2.font = { name: FONT, size: 9, color: { argb: "FF627D98" } };
    }
  }

  // ------------------------------------------------------------------ Key Dates
  const kd = wb.addWorksheet("Key Dates");
  kd.columns = [
    { header: "Arrival month", width: 14 },
    { header: "Type", width: 22 },
    { header: "PO to be placed by", width: 22 },
    { header: "Goods arrive by", width: 22 },
  ];
  plan.months.forEach((m) => {
    const r = kd.addRow([monthLabel(m.month), ZONE_LABEL[m.zone], m.orderByDate, m.arrivalDate]);
    r.getCell(2).fill = fill(ZONE_FILL[m.zone]);
    r.getCell(2).font = { name: FONT, bold: true, color: { argb: ZONE_TEXT[m.zone] } };
  });
  styleTable(kd);

  // ------------------------------------------------------------------ Changes
  const ch = wb.addWorksheet("Changes vs last cycle");
  ch.columns = [
    { header: "Item code", width: 24 },
    { header: "Arrival month", width: 14 },
    { header: "Type", width: 22 },
    { header: "Last sent", width: 12 },
    { header: "This cycle", width: 12 },
    { header: "Change", width: 12 },
    { header: "Change %", width: 11 },
    { header: "Note", width: 24 },
  ];
  for (const l of plan.lines) {
    for (const c of l.cells) {
      if (c.previousQty === null || c.previousQty === c.qty) continue;
      const status = c.zone === "firm" ? (c.previousZone ? "PO vs last forecast" : "New PO") : "Forecast update";
      const row = ch.addRow([l.itemCode, monthLabel(c.month), ZONE_LABEL[c.zone], c.previousQty, c.qty, null, null, status]);
      const n = row.number;
      row.getCell(6).value = { formula: `E${n}-D${n}` };
      row.getCell(7).value = { formula: `IF(D${n}=0,"",(E${n}-D${n})/D${n})` };
      row.getCell(7).numFmt = "0%";
    }
  }
  if (ch.rowCount === 1) ch.addRow(["No changes vs last cycle (or first cycle)."]);
  styleTable(ch);

  // ------------------------------------------------------------------ Open POs
  const op = wb.addWorksheet("Open POs - confirm ETA");
  op.columns = [
    { header: "PO number", width: 16 },
    { header: "Item code", width: 24 },
    { header: "Open qty", width: 12 },
    { header: "Our expected arrival", width: 20 },
    { header: "Supplier confirmed ETD", width: 22 },
    { header: "Supplier comment", width: 40 },
  ];
  for (const p of plan.openPurchases) op.addRow([p.poNumber, p.itemCode, p.openQty, p.etaDate, "", ""]);
  if (op.rowCount === 1) op.addRow(["No open POs."]);
  styleTable(op);
  op.getColumn(5).eachCell((c, i) => {
    if (i > 1) c.fill = fill("FFFFF8E1");
  });
  op.getColumn(6).eachCell((c, i) => {
    if (i > 1) c.fill = fill("FFFFF8E1");
  });

  return wb;
}

function styleTable(ws: ExcelJS.Worksheet) {
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.eachRow((row, i) => {
    row.eachCell({ includeEmpty: false }, (c) => {
      const keepColor = c.font?.color;
      c.font = { name: FONT, size: 10, bold: i === 1 || c.font?.bold, color: i === 1 ? { argb: "FFFFFFFF" } : keepColor };
      c.border = thin;
      if (i === 1) {
        c.fill = fill("FF102A43");
        c.alignment = { vertical: "middle", wrapText: true };
      }
    });
  });
  ws.getRow(1).height = 30;
}

export async function supplierPlanXlsxBuffer(plan: SupplierPlan, opts: ExportOptions = {}): Promise<ArrayBuffer> {
  const wb = await supplierPlanWorkbook(plan, opts);
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
