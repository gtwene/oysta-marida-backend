import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";

function numVal(cell: ExcelJS.Cell): number | null {
  const v = cell.value;
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  if (typeof v === "object" && "result" in v && typeof v.result === "number") return v.result;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function strVal(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v === null || v === undefined) return "";
  if (typeof v === "object" && "result" in v) return String(v.result ?? "").trim();
  return String(v).trim();
}

async function main() {
  const sourceFile = path.resolve(process.cwd(), "../docs/source/OYSTA Costing Engine.xlsx");
  const outDir = path.resolve(process.cwd(), "tests/fixtures/excel-oracle");
  fs.mkdirSync(outDir, { recursive: true });

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(sourceFile);

  const menuSheet = wb.getWorksheet("Menu Costing");
  const menuOracle: Array<{
    code: string;
    unit: string;
    item: string;
    sellingPrice: number;
    ingredientCost: number;
    packagingCost: number;
    totalCost: number;
    gpPerPortion: number;
    status: string;
  }> = [];

  menuSheet?.eachRow({ includeEmpty: false }, (row, rowNum) => {
    if (rowNum <= 4) return;
    const code = strVal(row.getCell(1));
    const unit = strVal(row.getCell(2));
    const item = strVal(row.getCell(3));
    const sellingPrice = numVal(row.getCell(5));
    const ingredientCost = numVal(row.getCell(6));
    const packagingCost = numVal(row.getCell(7)) ?? 0;
    const totalCost = numVal(row.getCell(8));
    const gpPerPortion = numVal(row.getCell(10));
    const status = strVal(row.getCell(14));

    if (!code || !item || sellingPrice === null || totalCost === null) return;
    menuOracle.push({
      code,
      unit,
      item,
      sellingPrice,
      ingredientCost: ingredientCost ?? 0,
      packagingCost,
      totalCost,
      gpPerPortion: gpPerPortion ?? sellingPrice - totalCost,
      status,
    });
  });

  fs.writeFileSync(
    path.join(outDir, "menu-costing.json"),
    JSON.stringify(menuOracle, null, 2),
  );
  console.log(`Extracted ${menuOracle.length} Menu Costing oracle rows to tests/fixtures/excel-oracle/menu-costing.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
