import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { parsePackDescription } from "./pack-parser.js";

export interface StagedRowReport {
  file: string;
  sheet: string;
  rowNumber: number;
  status: "VALID" | "REVIEW_NEEDED" | "REJECTED";
  codes: string[];
  summary: string;
}

export function normalizeItemKey(name: string, category: string): string {
  return `${category.trim().toLowerCase()}::${name.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

function getCellText(cell: ExcelJS.Cell): string {
  const val = cell.value;
  if (val === null || val === undefined) return "";
  if (typeof val === "object" && "result" in val) {
    return val.result !== undefined && val.result !== null ? String(val.result).trim() : "";
  }
  if (typeof val === "object" && "text" in val) {
    return String(val.text).trim();
  }
  return String(val).trim();
}

export async function dryRunValidateWorkbooks(sourceDir: string): Promise<{
  totalRows: number;
  validRows: number;
  reviewRows: number;
  rejectedRows: number;
  report: StagedRowReport[];
}> {
  const report: StagedRowReport[] = [];
  let totalRows = 0;
  let validRows = 0;
  let reviewRows = 0;
  let rejectedRows = 0;

  const cashFile = path.join(sourceDir, "Cash Items Stock excel  (1).xlsx");
  if (fs.existsSync(cashFile)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(cashFile);
    const itemSheets = ["General Items", "Proteins", "Disposables", "Breakfast Items", "Detergents", "Drinks"];

    for (const sheetName of itemSheets) {
      const sheet = wb.getWorksheet(sheetName);
      if (!sheet) continue;
      sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber <= 4) return;
        const name = getCellText(row.getCell(1));
        const pack = getCellText(row.getCell(2));
        if (!name && !pack) return;
        totalRows++;

        if (!name) {
          rejectedRows++;
          report.push({ file: "Cash Items Stock", sheet: sheetName, rowNumber, status: "REJECTED", codes: ["MISSING_NAME"], summary: pack });
          return;
        }

        const parsed = parsePackDescription(pack);
        if (parsed.status === "REVIEW_NEEDED") {
          reviewRows++;
          report.push({ file: "Cash Items Stock", sheet: sheetName, rowNumber, status: "REVIEW_NEEDED", codes: [parsed.reason], summary: `${name} (${pack || "blank"})` });
        } else {
          validRows++;
        }
      });
    }
  }

  const stockFile = path.join(sourceDir, "OYSTA Stock and Purchasing Control.xlsx");
  if (fs.existsSync(stockFile)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(stockFile);
    const stockItems = wb.getWorksheet("Stock Items");
    if (stockItems) {
      stockItems.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber <= 5) return;
        const code = getCellText(row.getCell(1));
        const name = getCellText(row.getCell(2));
        const purchaseUnit = getCellText(row.getCell(5));
        if (!code && !name) return;
        totalRows++;

        if (!code || !name) {
          rejectedRows++;
          report.push({ file: "Stock Control", sheet: "Stock Items", rowNumber, status: "REJECTED", codes: ["MISSING_CODE_OR_NAME"], summary: `${code} ${name}` });
          return;
        }

        const parsed = parsePackDescription(purchaseUnit);
        if (parsed.status === "REVIEW_NEEDED") {
          reviewRows++;
          report.push({ file: "Stock Control", sheet: "Stock Items", rowNumber, status: "REVIEW_NEEDED", codes: [parsed.reason], summary: `${code} - ${name} (${purchaseUnit || "blank"})` });
        } else {
          validRows++;
        }
      });
    }
  }

  return { totalRows, validRows, reviewRows, rejectedRows, report };
}

export function computeFileSha256(filePath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}
