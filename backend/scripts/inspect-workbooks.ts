import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";

const SOURCE_DIR = path.resolve(process.cwd(), "../docs/source");

async function inspectWorkbooks() {
  const files = fs
    .readdirSync(SOURCE_DIR)
    .filter((f) => f.toLowerCase().endsWith(".xlsx"))
    .sort();

  for (const file of files) {
    const filePath = path.join(SOURCE_DIR, file);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);

    console.log(`\n============================================================`);
    console.log(`WORKBOOK: ${file} (${workbook.worksheets.length} sheets)`);
    console.log(`============================================================`);

    for (const sheet of workbook.worksheets) {
      const merges = sheet.model.merges ?? [];
      let headerRowNum = 1;
      let headerCols: string[] = [];
      let nonEmptyDataRows = 0;
      const formulaCols = new Set<string>();
      const legendRows: number[] = [];

      sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        const values = row.values as unknown[];
        const nonEmptyCells = values.slice(1).filter((v) => v !== null && v !== undefined && String(v).trim() !== "");
        if (nonEmptyCells.length === 0) return;

        const firstCellText = String(nonEmptyCells[0] ?? "").toLowerCase();
        if (
          rowNumber <= 5 &&
          (firstCellText.includes("legend") ||
            firstCellText.includes("blue") ||
            firstCellText.includes("input") ||
            nonEmptyCells.length <= 2)
        ) {
          legendRows.push(rowNumber);
          return;
        }

        if (headerCols.length === 0 && nonEmptyCells.length >= 2) {
          headerRowNum = rowNumber;
          headerCols = values
            .slice(1)
            .map((v, idx) => (v !== null && v !== undefined ? String(v).trim() : `COL_${idx + 1}`))
            .filter((s) => s.length > 0);
          return;
        }

        if (rowNumber > headerRowNum) {
          nonEmptyDataRows++;
          row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
            if (cell.type === ExcelJS.ValueType.Formula) {
              const colName = headerCols[colNumber - 1] ?? `COL_${colNumber}`;
              formulaCols.add(colName);
            }
          });
        }
      });

      console.log(`- Sheet: "${sheet.name}"`);
      console.log(`  Legend/title rows: ${legendRows.length > 0 ? legendRows.join(", ") : "none"} | Merges: ${merges.length}`);
      console.log(`  Header row: ${headerRowNum} | Columns (${headerCols.length}): ${headerCols.slice(0, 12).join(", ")}${headerCols.length > 12 ? "..." : ""}`);
      console.log(`  Non-empty data rows: ${nonEmptyDataRows}`);
      console.log(`  Formula columns: ${formulaCols.size > 0 ? Array.from(formulaCols).join(", ") : "none"}`);
    }
  }
}

inspectWorkbooks().catch((err) => {
  console.error(err);
  process.exit(1);
});
