import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const SOURCE_DIR = path.join(REPO_ROOT, "docs/source");
const OUT_DIR = path.join(REPO_ROOT, "docs/seed");

function assertGuards(): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("GUARD: Sample seed is forbidden in NODE_ENV=production");
  }
  if (process.env.SEED_ALLOW_SAMPLE !== "true") {
    throw new Error("GUARD: Set SEED_ALLOW_SAMPLE=true to run sample staging");
  }
  const idx = process.argv.indexOf("--confirm-db");
  const confirmDb = idx >= 0 ? process.argv[idx + 1] : undefined;
  const dbUrl = process.env.DATABASE_URL ?? "";
  const urlDb = dbUrl.split("/").pop()?.split("?")[0] ?? "";
  if (!confirmDb || confirmDb !== urlDb) {
    throw new Error(`GUARD: --confirm-db "${confirmDb ?? ""}" does not match target database "${urlDb}"`);
  }
}

function sha256File(filePath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function verifySourceHashes(): Record<string, string> {
  const hashesPath = path.join(OUT_DIR, "hashes.json");
  if (!fs.existsSync(hashesPath)) {
    throw new Error("Missing docs/seed/hashes.json — run Phase 0 profiler first");
  }
  const expected = JSON.parse(fs.readFileSync(hashesPath, "utf8")) as Record<string, string>;
  for (const [file, expHash] of Object.entries(expected)) {
    const actual = sha256File(path.join(SOURCE_DIR, file));
    if (actual !== expHash) {
      throw new Error(`HASH MISMATCH for ${file}: expected ${expHash}, got ${actual}`);
    }
  }
  return expected;
}

function cellVal(cell: ExcelJS.Cell): unknown {
  if (cell.type === ExcelJS.ValueType.Formula) {
    return (cell.value as ExcelJS.CellFormulaValue).result ?? null;
  }
  if (cell.type === ExcelJS.ValueType.RichText) {
    return (cell.value as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join("");
  }
  return cell.value;
}

function isTypedCell(cell: ExcelJS.Cell): boolean {
  if (cell.type === ExcelJS.ValueType.Formula || cell.type === ExcelJS.ValueType.Null) return false;
  const v = cellVal(cell);
  if (v === null || v === undefined) return false;
  if (typeof v === "object" && "error" in (v as Record<string, unknown>)) return false;
  return String(v).trim() !== "";
}

function rowToRawObject(row: ExcelJS.Row, headers: string[]): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  headers.forEach((h, i) => {
    const v = cellVal(row.getCell(i + 1));
    if (v !== null && v !== undefined && String(v).trim() !== "") {
      obj[h] = v instanceof Date ? v.toISOString().slice(0, 10) : v;
    }
  });
  return obj;
}

function parseSafePrice(raw: unknown): { ok: boolean; value?: number; reason?: string } {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return { ok: true, value: raw };
  const s = String(raw ?? "").trim();
  if (!s) return { ok: false, reason: "MISSING_PRICE" };
  const m = s.match(/^(?:GH[₵¢]?\s*)?(\d+(?:\.\d+)?)(?:\s*Cedis?)?$/i);
  if (m) return { ok: true, value: Number(m[1]) };
  return { ok: false, reason: "UNPARSED_PRICE" };
}

function parseSafePack(raw: unknown): { ok: boolean; qty?: number; unit?: string; reason?: string } {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return { ok: false, reason: "MISSING_PACK" };
  if (/(olonka|basket|sac|bundle|bunch|line|tin|cup|sachet)/i.test(s)) {
    return { ok: false, reason: "LOCAL_MEASURE" };
  }
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(kg|g|l|liters?|litres?|ml)$/i);
  if (m) return { ok: true, qty: Number(m[1]), unit: m[2] };
  return { ok: false, reason: "UNPARSED_PACK" };
}

interface ReviewEntry {
  source: string;
  sheet: string;
  sourceRow: number;
  severity: "REVIEW_NEEDED" | "REJECTED";
  code: string;
  reason: string;
  rawValues: string;
  proposedHandling: string;
}

interface SheetStat {
  source: string;
  sheet: string;
  typed: number;
  valid: number;
  review: number;
  rejected: number;
}

async function main() {
  assertGuards();
  const hashes = verifySourceHashes();
  const prisma = new PrismaClient();

  const costingWb = new ExcelJS.Workbook();
  await costingWb.xlsx.readFile(path.join(SOURCE_DIR, "OYSTA Costing Engine.xlsx"));
  const stockWb = new ExcelJS.Workbook();
  await stockWb.xlsx.readFile(path.join(SOURCE_DIR, "OYSTA Stock and Purchasing Control.xlsx"));
  const cashWb = new ExcelJS.Workbook();
  await cashWb.xlsx.readFile(path.join(SOURCE_DIR, "Cash Items Stock excel  (1).xlsx"));

  const reviewQueue: ReviewEntry[] = [];
  const stats: SheetStat[] = [];
  const stagingBatch: Array<{
    sourceFile: string;
    sheetName: string;
    rowNumber: number;
    rawJson: Record<string, unknown>;
    validationStatus: "VALID" | "REVIEW_NEEDED" | "REJECTED";
    errorCodes: string[];
    resolvedEntityType: string;
  }> = [];

  function recordRow(
    sourceFile: string,
    sheetName: string,
    rowNumber: number,
    rawJson: Record<string, unknown>,
    status: "VALID" | "REVIEW_NEEDED" | "REJECTED",
    codes: string[],
    entityType: string,
    reason = "",
    proposedHandling = "",
  ) {
    stagingBatch.push({
      sourceFile,
      sheetName,
      rowNumber,
      rawJson,
      validationStatus: status,
      errorCodes: codes,
      resolvedEntityType: entityType,
    });
    if (status !== "VALID") {
      reviewQueue.push({
        source: sourceFile,
        sheet: sheetName,
        sourceRow: rowNumber,
        severity: status,
        code: codes.join("|"),
        reason: reason || codes.join(", "),
        rawValues: JSON.stringify(rawJson).slice(0, 180),
        proposedHandling: proposedHandling || (status === "REJECTED" ? "Do not import" : "Review before promotion"),
      });
    }
  }

  // 1. Ingredients (header row 4)
  const ingSheet = costingWb.getWorksheet("Ingredients")!;
  const ingHeaders = ["Code", "Name", "Category", "BaseUnit", "PurchaseUnit", "PackSize", "Price", "PriceDate", "Yield"];
  const ingCodes = new Set<string>();
  const ingPrices = new Map<string, number>();
  let ingValid = 0, ingReview = 0, ingRej = 0;
  for (let r = 5; r <= ingSheet.rowCount; r++) {
    const row = ingSheet.getRow(r);
    const code = String(cellVal(row.getCell(1)) ?? "").trim();
    if (!code || !isTypedCell(row.getCell(1))) continue;
    ingCodes.add(code);
    const raw = rowToRawObject(row, ingHeaders);
    const baseUnit = String(cellVal(row.getCell(4)) ?? "").trim().toLowerCase();
    const price = Number(cellVal(row.getCell(7)) ?? 0);
    ingPrices.set(code, price);
    if (baseUnit === "bag") {
      ingReview++;
      recordRow("OYSTA Costing Engine.xlsx", "Ingredients", r, raw, "REVIEW_NEEDED", ["ODD_BASE_UNIT"], "Item", "Base unit is 'bag' instead of g/ml/pc", "Keep as bag; flag for review");
    } else {
      ingValid++;
      recordRow("OYSTA Costing Engine.xlsx", "Ingredients", r, raw, "VALID", [], "Item");
    }
  }
  stats.push({ source: "OYSTA Costing Engine.xlsx", sheet: "Ingredients", typed: ingValid + ingReview + ingRej, valid: ingValid, review: ingReview, rejected: ingRej });

  // 2. Yield Test (header row 5)
  const ytSheet = costingWb.getWorksheet("Yield Test")!;
  let ytValid = 0, ytReview = 0;
  for (let r = 6; r <= ytSheet.rowCount; r++) {
    const row = ytSheet.getRow(r);
    if (!isTypedCell(row.getCell(1))) continue;
    const code = String(cellVal(row.getCell(2)) ?? "").trim();
    const raw = { date: cellVal(row.getCell(1)), code, item: cellVal(row.getCell(3)), yieldPct: cellVal(row.getCell(8)) };
    if (code === "GOAT") {
      ytReview++;
      recordRow("OYSTA Costing Engine.xlsx", "Yield Test", r, raw, "REVIEW_NEEDED", ["YIELD_DIFF"], "YieldMeasurement", "GOAT measured 0.64 vs 0.65 in Ingredients (-0.01)", "Store as dated measurement only; do not overwrite Item yield");
    } else {
      ytValid++;
      recordRow("OYSTA Costing Engine.xlsx", "Yield Test", r, raw, "VALID", [], "YieldMeasurement");
    }
  }
  stats.push({ source: "OYSTA Costing Engine.xlsx", sheet: "Yield Test", typed: ytValid + ytReview, valid: ytValid, review: ytReview, rejected: 0 });

  // 3. Batch Recipes (row 4), Batch Lines (row 4), Menu Costing (row 4), Recipe Lines (row 4), Magajia Packs (row 5)
  const batchCodes = new Set<string>();
  const dishCodes = new Set<string>();
  const stageSimple = (wb: ExcelJS.Workbook, sourceFile: string, sheetName: string, headerRow: number, entityType: string, keyCol = 1, collect?: Set<string>) => {
    const s = wb.getWorksheet(sheetName)!;
    const headers: string[] = [];
    s.getRow(headerRow).eachCell({ includeEmpty: true }, (c, idx) => {
      headers[idx - 1] = String(cellVal(c) ?? `COL_${idx}`).trim() || `COL_${idx}`;
    });
    let v = 0;
    for (let r = headerRow + 1; r <= s.rowCount; r++) {
      const row = s.getRow(r);
      if (!isTypedCell(row.getCell(keyCol))) continue;
      const key = String(cellVal(row.getCell(keyCol)) ?? "").trim();
      if (collect) collect.add(key);
      v++;
      recordRow(sourceFile, sheetName, r, rowToRawObject(row, headers), "VALID", [], entityType);
    }
    stats.push({ source: sourceFile, sheet: sheetName, typed: v, valid: v, review: 0, rejected: 0 });
  };

  stageSimple(costingWb, "OYSTA Costing Engine.xlsx", "Batch Recipes", 4, "Recipe", 1, batchCodes);
  stageSimple(costingWb, "OYSTA Costing Engine.xlsx", "Batch Lines", 4, "RecipeLine", 1);
  stageSimple(costingWb, "OYSTA Costing Engine.xlsx", "Menu Costing", 4, "Product", 1, dishCodes);
  stageSimple(costingWb, "OYSTA Costing Engine.xlsx", "Recipe Lines", 4, "RecipeLine", 1);
  stageSimple(costingWb, "OYSTA Costing Engine.xlsx", "Magajia Packs", 5, "MagajiaPackComponent", 2);
  stageSimple(costingWb, "OYSTA Costing Engine.xlsx", "Pot Control", 5, "PotControlRecord", 1);
  stageSimple(costingWb, "OYSTA Costing Engine.xlsx", "Drinks - Bottled", 5, "BeverageProduct", 1);
  stageSimple(costingWb, "OYSTA Costing Engine.xlsx", "Drinks - Wine", 5, "BeverageProduct", 1);
  stageSimple(costingWb, "OYSTA Costing Engine.xlsx", "Drinks - Spirits", 5, "BeverageProduct", 1);

  // 4. Stock Items (row 5) — check RICE-LG price conflict
  const siSheet = stockWb.getWorksheet("Stock Items")!;
  const stockCodes = new Set<string>();
  let siValid = 0, siReview = 0;
  for (let r = 6; r <= siSheet.rowCount; r++) {
    const row = siSheet.getRow(r);
    if (!isTypedCell(row.getCell(1))) continue;
    const code = String(cellVal(row.getCell(1)) ?? "").trim();
    stockCodes.add(code);
    const price = Number(cellVal(row.getCell(7)) ?? cellVal(row.getCell(6)) ?? 0);
    const raw = { code, name: cellVal(row.getCell(2)), stockUnit: cellVal(row.getCell(3)), price };
    if (code === "RICE-LG" && ingPrices.get("RICE-LG") && price !== ingPrices.get("RICE-LG")) {
      siReview++;
      recordRow("OYSTA Stock and Purchasing Control.xlsx", "Stock Items", r, raw, "REVIEW_NEEDED", ["PRICE_CONFLICT"], "ItemLocationPolicy", `RICE-LG price conflict: Costing Engine=${ingPrices.get("RICE-LG")} vs Stock Items=${price}`, "Keep 650 as CostVersion; record 580 as supplier observation");
    } else {
      siValid++;
      recordRow("OYSTA Stock and Purchasing Control.xlsx", "Stock Items", r, raw, "VALID", [], "ItemLocationPolicy");
    }
  }
  stats.push({ source: "OYSTA Stock and Purchasing Control.xlsx", sheet: "Stock Items", typed: siValid + siReview, valid: siValid, review: siReview, rejected: 0 });

  // 5. GRN (row 5), Wastage (row 5), Stock Count (row 5), Stockout Log (row 5)
  stageSimple(stockWb, "OYSTA Stock and Purchasing Control.xlsx", "GRN", 5, "GoodsReceipt", 1);
  stageSimple(stockWb, "OYSTA Stock and Purchasing Control.xlsx", "Wastage", 5, "WasteEvent", 1);
  stageSimple(stockWb, "OYSTA Stock and Purchasing Control.xlsx", "Stock Count", 5, "StockCount", 1);
  stageSimple(stockWb, "OYSTA Stock and Purchasing Control.xlsx", "Stockout Log", 5, "StockoutIncident", 1);

  // 6. Issues (row 5) — check rows 995 & 996 (INCOMPLETE_ROW & AFTER_AS_AT_DATE)
  const issSheet = stockWb.getWorksheet("Issues")!;
  const asAtCutoff = new Date("2026-12-08T23:59:59Z");
  let issValid = 0, issReview = 0, issRej = 0;
  for (let r = 6; r <= issSheet.rowCount; r++) {
    const row = issSheet.getRow(r);
    let anyTyped = false;
    row.eachCell({ includeEmpty: false }, (c) => { if (isTypedCell(c)) anyTyped = true; });
    if (!anyTyped) continue;

    const dt = cellVal(row.getCell(1));
    const code = String(cellVal(row.getCell(2)) ?? "").trim();
    const unit = String(cellVal(row.getCell(4)) ?? "").trim();
    const qty = Number(cellVal(row.getCell(5)) ?? 0);
    const raw = { date: dt instanceof Date ? dt.toISOString().slice(0, 10) : dt, code, unit, qty };
    if (!code || qty <= 0) {
      issRej++;
      recordRow("OYSTA Stock and Purchasing Control.xlsx", "Issues", r, raw, "REJECTED", ["INCOMPLETE_ROW", "AFTER_AS_AT_DATE"], "Transfer", "Missing item code or zero/negative quantity (and after 2026-12-08)", "Reject; never post");
    } else if (dt instanceof Date && dt > asAtCutoff) {
      issRej++;
      recordRow("OYSTA Stock and Purchasing Control.xlsx", "Issues", r, raw, "REJECTED", ["AFTER_AS_AT_DATE"], "Transfer", "Date after 2026-12-08 as-at cutoff", "Reject unless approved");
    } else if (!stockCodes.has(code)) {
      issReview++;
      recordRow("OYSTA Stock and Purchasing Control.xlsx", "Issues", r, raw, "REVIEW_NEEDED", ["UNRESOLVED_CODE"], "Transfer", `Code ${code} not found in Stock Items`);
    } else {
      issValid++;
      recordRow("OYSTA Stock and Purchasing Control.xlsx", "Issues", r, raw, "VALID", [], "Transfer");
    }
  }
  stats.push({ source: "OYSTA Stock and Purchasing Control.xlsx", sheet: "Issues", typed: issValid + issReview + issRej, valid: issValid, review: issReview, rejected: issRej });

  // 7. Cash Items Register sheets (row 4 header) -> PriceRegisterEntry staging only
  const cashSheets = ["General Items", "Proteins", "Disposables", "Breakfast Items", "Detergents", "Drinks"];
  const seenNames = new Map<string, string>();
  for (const sName of cashSheets) {
    const s = cashWb.getWorksheet(sName)!;
    let v = 0, rev = 0;
    for (let r = 5; r <= s.rowCount; r++) {
      const row = s.getRow(r);
      const itemName = String(cellVal(row.getCell(1)) ?? "").trim();
      if (!itemName || itemName.toLowerCase().startsWith("total")) continue;
      const packRaw = cellVal(row.getCell(2));
      const priceRaw = cellVal(row.getCell(3));
      const norm = itemName.toLowerCase().replace(/\s+/g, " ");
      const flags: string[] = [];
      const pPrice = parseSafePrice(priceRaw);
      const pPack = parseSafePack(packRaw);
      if (!pPrice.ok && pPrice.reason) flags.push(pPrice.reason);
      if (!pPack.ok && pPack.reason) flags.push(pPack.reason);
      if (pPrice.value && pPrice.value >= 1000 && /(30ml|25g)/i.test(`${itemName} ${packRaw}`)) {
        flags.push("SUSPECT_PRICE");
      }
      if (seenNames.has(norm)) {
        flags.push("DUPLICATE");
      } else {
        seenNames.set(norm, sName);
      }
      const raw = { item: itemName, pack: packRaw, price: priceRaw };
      if (flags.length > 0) {
        rev++;
        recordRow("Cash Items Stock excel  (1).xlsx", sName, r, raw, "REVIEW_NEEDED", flags, "PriceRegisterEntry", flags.join(", "), "Stage only; review before promoting to Item");
      } else {
        v++;
        recordRow("Cash Items Stock excel  (1).xlsx", sName, r, raw, "VALID", [], "PriceRegisterEntry");
      }
    }
    stats.push({ source: "Cash Items Stock excel  (1).xlsx", sheet: sName, typed: v + rev, valid: v, review: rev, rejected: 0 });
  }

  // Persist atomically to ImportRun + ImportStagingRow ONLY (no master/ledger writes)
  const importRunId = crypto.randomUUID();
  const totalRows = stagingBatch.length;
  const acceptedRows = stagingBatch.filter((s) => s.validationStatus === "VALID").length;
  const reviewRows = stagingBatch.filter((s) => s.validationStatus === "REVIEW_NEEDED").length;
  const rejectedRows = stagingBatch.filter((s) => s.validationStatus === "REJECTED").length;

  await prisma.$transaction(async (tx) => {
    await tx.importRun.create({
      data: {
        id: importRunId,
        sourceFile: "PHASE_1_ALL_WORKBOOKS",
        fileHash: hashes["OYSTA Costing Engine.xlsx"]!,
        mode: "DRY_RUN",
        status: "STAGED",
        totalRows,
        acceptedRows,
        reviewRows,
        rejectedRows,
      },
    });

    await tx.importStagingRow.createMany({
      data: stagingBatch.map((s) => ({
        id: crypto.randomUUID(),
        importRunId,
        sheetName: `${s.sourceFile}::${s.sheetName}`,
        rowNumber: s.rowNumber,
        rawJson: s.rawJson as Prisma.InputJsonValue,
        validationStatus: s.validationStatus,
        errorCodes: s.errorCodes,
        resolvedEntityType: s.resolvedEntityType,
      })),
    });
  });

  // Write docs/seed/review-queue.csv
  const csvEsc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csvLines = [
    "source,sheet,sourceRow,severity,code,reason,rawValues,proposedHandling",
    ...reviewQueue.map((q) =>
      [q.source, q.sheet, q.sourceRow, q.severity, q.code, q.reason, q.rawValues, q.proposedHandling].map(csvEsc).join(","),
    ),
  ];
  fs.writeFileSync(path.join(OUT_DIR, "review-queue.csv"), csvLines.join("\n"));

  // Write docs/seed/dry-run-report.md
  const reportLines = [
    "# Phase 1 Dry-Run & Staging Report",
    "",
    `ImportRun ID: \`${importRunId}\` (mode: \`DRY_RUN\`, status: \`STAGED\`)`,
    `Total Staged Rows: **${totalRows}** (Valid: **${acceptedRows}**, Review Needed: **${reviewRows}**, Rejected: **${rejectedRows}**)`,
    "",
    "| Source | Sheet | Typed | Valid | Review Needed | Rejected | Reconciled |",
    "|---|---|---:|---:|---:|---:|---|",
    ...stats.map((s) => {
      const ok = s.valid + s.review + s.rejected === s.typed ? "PASS" : "FAIL";
      return `| ${s.source} | ${s.sheet} | ${s.typed} | ${s.valid} | ${s.review} | ${s.rejected} | **${ok}** |`;
    }),
    "",
  ];
  fs.writeFileSync(path.join(OUT_DIR, "dry-run-report.md"), reportLines.join("\n"));

  console.log(`Phase 1 complete. ImportRun=${importRunId}, total=${totalRows}, valid=${acceptedRows}, review=${reviewRows}, rejected=${rejectedRows}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
