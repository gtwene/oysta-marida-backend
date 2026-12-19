import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const SOURCE_DIR = path.join(REPO_ROOT, "docs/source");
const OUT_DIR = path.join(REPO_ROOT, "docs/seed");

const SOURCE_FILES = [
  "OYSTA Costing Engine.xlsx",
  "OYSTA Stock and Purchasing Control.xlsx",
  "Cash Items Stock excel  (1).xlsx",
  "Procurement list Comprehensives.xlsx",
  "Hooch_Bar_Recipe_Book_2027_Garnish_Edition.pdf",
];

function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function cellValue(cell: ExcelJS.Cell): unknown {
  if (cell.type === ExcelJS.ValueType.Formula) {
    const val = cell.value as ExcelJS.CellFormulaValue;
    return val.result ?? null;
  }
  if (cell.type === ExcelJS.ValueType.RichText) {
    const rt = cell.value as ExcelJS.CellRichTextValue;
    return rt.richText.map((t) => t.text).join("");
  }
  return cell.value;
}

function isNonEmpty(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === "object" && "error" in (v as Record<string, unknown>)) return false;
  return String(v).trim() !== "";
}

function isTypedCell(cell: ExcelJS.Cell): boolean {
  if (cell.type === ExcelJS.ValueType.Formula || cell.type === ExcelJS.ValueType.Null) return false;
  return isNonEmpty(cellValue(cell));
}

function detectHeaderRow(sheet: ExcelJS.Worksheet, knownHeaders: string[]): number {
  for (let r = 1; r <= Math.min(10, sheet.rowCount); r++) {
    const row = sheet.getRow(r);
    const texts: string[] = [];
    row.eachCell({ includeEmpty: false }, (cell) => {
      const val = String(cellValue(cell) ?? "").trim();
      if (val) texts.push(val.toLowerCase());
    });
    if (texts.length < 3) continue;
    if (knownHeaders.some((h) => texts.some((t) => t.includes(h.toLowerCase())))) {
      return r;
    }
  }
  return 1;
}

function countTypedRowsFromHeader(sheet: ExcelJS.Worksheet, headerRow: number, keyCol = 1): number {
  let count = 0;
  for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const keyCell = row.getCell(keyCol);
    let anyTyped = false;
    row.eachCell({ includeEmpty: false }, (c) => {
      if (isTypedCell(c)) anyTyped = true;
    });
    if (anyTyped && isNonEmpty(cellValue(keyCell))) {
      count++;
    }
  }
  return count;
}

function countAnyTypedRows(sheet: ExcelJS.Worksheet, headerRow: number): number {
  let count = 0;
  for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    let anyTyped = false;
    row.eachCell({ includeEmpty: false }, (c) => {
      if (isTypedCell(c)) anyTyped = true;
    });
    if (anyTyped) count++;
  }
  return count;
}

interface AssertionRow {
  check: string;
  expected: string;
  actual: string;
  status: "PASS" | "FAIL";
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const hashes: Record<string, string> = {};
  for (const file of SOURCE_FILES) {
    const full = path.join(SOURCE_DIR, file);
    if (!fs.existsSync(full)) {
      throw new Error(`Missing source file: ${full}`);
    }
    hashes[file] = sha256File(full);
  }
  fs.writeFileSync(path.join(OUT_DIR, "hashes.json"), JSON.stringify(hashes, null, 2));

  const costingWb = new ExcelJS.Workbook();
  await costingWb.xlsx.readFile(path.join(SOURCE_DIR, "OYSTA Costing Engine.xlsx"));

  const stockWb = new ExcelJS.Workbook();
  await stockWb.xlsx.readFile(path.join(SOURCE_DIR, "OYSTA Stock and Purchasing Control.xlsx"));

  const cashWb = new ExcelJS.Workbook();
  await cashWb.xlsx.readFile(path.join(SOURCE_DIR, "Cash Items Stock excel  (1).xlsx"));

  const procWb = new ExcelJS.Workbook();
  await procWb.xlsx.readFile(path.join(SOURCE_DIR, "Procurement list Comprehensives.xlsx"));

  const assertions: AssertionRow[] = [];
  const addCheck = (check: string, expected: number | string, actual: number | string) => {
    assertions.push({
      check,
      expected: String(expected),
      actual: String(actual),
      status: String(expected) === String(actual) ? "PASS" : "FAIL",
    });
  };

  // Sheet count assertions
  addCheck("OYSTA Costing Engine.xlsx sheet count", 18, costingWb.worksheets.length);
  addCheck("OYSTA Stock and Purchasing Control.xlsx sheet count", 13, stockWb.worksheets.length);
  addCheck("Cash Items Stock excel  (1).xlsx sheet count", 7, cashWb.worksheets.length);
  addCheck("Procurement list Comprehensives.xlsx sheet count", 1, procWb.worksheets.length);

  // Costing Engine sheets
  const ingSheet = costingWb.getWorksheet("Ingredients")!;
  const ingHeader = detectHeaderRow(ingSheet, ["Code", "Ingredient", "Base unit"]);
  const ingCodes: string[] = [];
  let riceLgCostingPrice = "";
  let bagUnitCount = 0;
  for (let r = ingHeader + 1; r <= ingSheet.rowCount; r++) {
    const row = ingSheet.getRow(r);
    const code = String(cellValue(row.getCell(1)) ?? "").trim();
    if (!code || !isTypedCell(row.getCell(1))) continue;
    ingCodes.push(code);
    if (code === "RICE-LG") {
      riceLgCostingPrice = String(cellValue(row.getCell(7)) ?? cellValue(row.getCell(6)) ?? "");
    }
    const baseUnit = String(cellValue(row.getCell(4)) ?? "").trim().toLowerCase();
    if (baseUnit === "bag") bagUnitCount++;
  }
  addCheck("Ingredients typed rows", 88, ingCodes.length);
  addCheck("Ingredients unique codes", 88, new Set(ingCodes).size);
  addCheck("Ingredients base unit 'bag' oddity count", 1, bagUnitCount);

  const ytSheet = costingWb.getWorksheet("Yield Test")!;
  const ytHeader = detectHeaderRow(ytSheet, ["Item Code", "Raw"]);
  addCheck("Yield Test typed rows", 6, countTypedRowsFromHeader(ytSheet, ytHeader, 1));

  const brSheet = costingWb.getWorksheet("Batch Recipes")!;
  const brHeader = detectHeaderRow(brSheet, ["Batch", "Code", "Yield"]);
  addCheck("Batch Recipes typed rows", 14, countTypedRowsFromHeader(brSheet, brHeader, 1));

  const blSheet = costingWb.getWorksheet("Batch Lines")!;
  const blHeader = detectHeaderRow(blSheet, ["Batch", "Ingredient", "Qty"]);
  addCheck("Batch Lines typed rows", 109, countTypedRowsFromHeader(blSheet, blHeader, 1));

  const rlSheet = costingWb.getWorksheet("Recipe Lines")!;
  const rlHeader = detectHeaderRow(rlSheet, ["Dish", "Code", "Qty"]);
  addCheck("Recipe Lines typed rows", 208, countTypedRowsFromHeader(rlSheet, rlHeader, 1));

  const mcSheet = costingWb.getWorksheet("Menu Costing")!;
  const mcHeader = detectHeaderRow(mcSheet, ["Code", "Dish", "Unit", "Selling"]);
  addCheck("Menu Costing typed rows", 51, countTypedRowsFromHeader(mcSheet, mcHeader, 1));

  const mpSheet = costingWb.getWorksheet("Magajia Packs")!;
  const mpHeader = detectHeaderRow(mpSheet, ["Pack name", "Component code"]);
  addCheck("Magajia Packs component lines", 18, countTypedRowsFromHeader(mpSheet, mpHeader, 2));

  const pcSheet = costingWb.getWorksheet("Pot Control")!;
  const pcHeader = detectHeaderRow(pcSheet, ["Date", "Unit", "Batch"]);
  addCheck("Pot Control typed rows", 9, countTypedRowsFromHeader(pcSheet, pcHeader, 1));

  const dbSheet = costingWb.getWorksheet("Drinks - Bottled")!;
  addCheck("Drinks - Bottled typed rows", 8, countTypedRowsFromHeader(dbSheet, detectHeaderRow(dbSheet, ["Unit", "Item", "Case"]), 1));
  const dwSheet = costingWb.getWorksheet("Drinks - Wine")!;
  addCheck("Drinks - Wine typed rows", 4, countTypedRowsFromHeader(dwSheet, detectHeaderRow(dwSheet, ["Item", "Bottle", "Glass"]), 1));
  const dsSheet = costingWb.getWorksheet("Drinks - Spirits")!;
  addCheck("Drinks - Spirits typed rows", 7, countTypedRowsFromHeader(dsSheet, detectHeaderRow(dsSheet, ["Item", "Bottle", "Shot"]), 1));

  const plSheet = costingWb.getWorksheet("Planner")!;
  addCheck("Planner typed rows", 51, countTypedRowsFromHeader(plSheet, detectHeaderRow(plSheet, ["Dish Code", "Unit"]), 1));

  // Stock workbook sheets
  const siSheet = stockWb.getWorksheet("Stock Items")!;
  const siHeader = detectHeaderRow(siSheet, ["Code", "Item", "Reorder"]);
  const siCodes: string[] = [];
  let riceLgStockPrice = "";
  for (let r = siHeader + 1; r <= siSheet.rowCount; r++) {
    const row = siSheet.getRow(r);
    const code = String(cellValue(row.getCell(1)) ?? "").trim();
    if (!code || !isTypedCell(row.getCell(1))) continue;
    siCodes.push(code);
    if (code === "RICE-LG") {
      riceLgStockPrice = String(cellValue(row.getCell(7)) ?? cellValue(row.getCell(6)) ?? "");
    }
  }
  addCheck("Stock Items typed rows", 96, siCodes.length);

  const grnSheet = stockWb.getWorksheet("GRN")!;
  const grnHeader = detectHeaderRow(grnSheet, ["GRN", "Date", "Item Code"]);
  addCheck("GRN typed rows", 71, countTypedRowsFromHeader(grnSheet, grnHeader, 1));

  const issSheet = stockWb.getWorksheet("Issues")!;
  const issHeader = detectHeaderRow(issSheet, ["Date", "Item Code"]);
  const issTotal = countAnyTypedRows(issSheet, issHeader);
  addCheck("Issues typed rows (incl 2 invalid)", 991, issTotal);

  const wasSheet = stockWb.getWorksheet("Wastage")!;
  const wasHeader = detectHeaderRow(wasSheet, ["Date", "Item Code"]);
  addCheck("Wastage typed rows", 6, countTypedRowsFromHeader(wasSheet, wasHeader, 1));

  const scSheet = stockWb.getWorksheet("Stock Count")!;
  const scHeader = detectHeaderRow(scSheet, ["Date", "Item Code"]);
  addCheck("Stock Count typed rows", 121, countTypedRowsFromHeader(scSheet, scHeader, 1));

  const soSheet = stockWb.getWorksheet("Stockout Log")!;
  const soHeader = detectHeaderRow(soSheet, ["Date", "Item Code", "Outlet"]);
  addCheck("Stockout Log typed rows", 22, countTypedRowsFromHeader(soSheet, soHeader, 1));

  // Cash Items register sheets (row 4 header per section 4.2.6)
  const cashChecks: Array<[string, number]> = [
    ["General Items", 75],
    ["Proteins", 21],
    ["Disposables", 23],
    ["Breakfast Items", 8],
    ["Detergents", 15],
    ["Drinks", 70],
  ];
  for (const [sheetName, exp] of cashChecks) {
    const s = cashWb.getWorksheet(sheetName)!;
    let count = 0;
    for (let r = 5; r <= s.rowCount; r++) {
      const row = s.getRow(r);
      const itemText = String(cellValue(row.getCell(1)) ?? "").trim();
      if (!itemText || itemText.toLowerCase().startsWith("total")) continue;
      count++;
    }
    addCheck(`Cash Items: ${sheetName}`, exp, count);
  }

  // Sheet profile summary across all workbooks
  const sheetProfiles: string[] = [];
  for (const [wbName, wb] of [
    ["OYSTA Costing Engine.xlsx", costingWb],
    ["OYSTA Stock and Purchasing Control.xlsx", stockWb],
    ["Cash Items Stock excel  (1).xlsx", cashWb],
    ["Procurement list Comprehensives.xlsx", procWb],
  ] as const) {
    sheetProfiles.push(`### ${wbName}`);
    sheetProfiles.push("| Sheet | Header Row | Columns (sample) | Non-empty Rows |");
    sheetProfiles.push("|---|---:|---|---:|");
    for (const s of wb.worksheets) {
      const h = detectHeaderRow(s, ["Code", "Item", "Unit", "Name", "Date", "Batch", "Dish"]);
      const cols: string[] = [];
      s.getRow(h).eachCell({ includeEmpty: false }, (c) => {
        const v = String(cellValue(c) ?? "").trim();
        if (v) cols.push(v);
      });
      const rows = countAnyTypedRows(s, h);
      sheetProfiles.push(`| ${s.name} | ${h} | ${cols.slice(0, 8).join(", ")}${cols.length > 8 ? ", ..." : ""} | ${rows} |`);
    }
    sheetProfiles.push("");
  }

  const reportLines = [
    "# Phase 0 Profile Report (Read-Only)",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    "## 1. Source File SHA-256 Hashes",
    "",
    "| File | SHA-256 |",
    "|---|---|",
    ...Object.entries(hashes).map(([f, h]) => `| \`${f}\` | \`${h}\` |`),
    "",
    "## 2. Section 3 & 4 Assertions",
    "",
    "| Check | Expected | Actual | Status |",
    "|---|---|---|---|",
    ...assertions.map((a) => `| ${a.check} | ${a.expected} | ${a.actual} | **${a.status}** |`),
    "",
    "## 3. Notable Findings",
    `- \`RICE-LG\` price check: Costing Engine value = \`${riceLgCostingPrice}\`, Stock Items value = \`${riceLgStockPrice}\``,
    `- \`Hooch_Bar_Recipe_Book_2027_Garnish_Edition.pdf\`: SHA-256 recorded (\`${hashes["Hooch_Bar_Recipe_Book_2027_Garnish_Edition.pdf"]?.slice(0, 12)}...\`). Ready for dual extraction in Phase 5.`,
    "",
    "## 4. Workbook Sheet Profiles",
    "",
    ...sheetProfiles,
  ];

  fs.writeFileSync(path.join(OUT_DIR, "profile-report.md"), reportLines.join("\n"));
  console.log("Phase 0 profile complete -> docs/seed/profile-report.md");
  for (const a of assertions) {
    console.log(`[${a.status}] ${a.check}: expected=${a.expected}, actual=${a.actual}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
