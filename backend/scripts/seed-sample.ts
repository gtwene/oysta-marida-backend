import crypto from "node:crypto";
import path from "node:path";
import type { BaseUnit } from "@prisma/client";
import ExcelJS from "exceljs";
import { prisma } from "../src/lib/prisma.js";
import { computeFileSha256, dryRunValidateWorkbooks } from "../src/modules/imports/import.service.js";
import { parsePackDescription } from "../src/modules/imports/pack-parser.js";

function cellStr(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v === null || valIsNull(v)) return "";
  if (typeof v === "object" && "result" in v) return String(v.result ?? "").trim();
  return String(v).trim();
}

function valIsNull(v: unknown): boolean {
  return v === null || v === undefined;
}

function cellNum(cell: ExcelJS.Cell): number | null {
  const v = cell.value;
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  if (typeof v === "object" && "result" in v && typeof v.result === "number") return v.result;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function mapBaseUnit(raw: string): BaseUnit {
  const u = raw.trim().toLowerCase();
  if (u === "g" || u === "kg" || u === "gram" || u === "grams") return "G";
  if (u === "ml" || u === "l" || u === "litre" || u === "liter") return "ML";
  return "PIECE";
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Sample seed cannot run in production!");
  }

  const dryRun = process.argv.includes("--dry-run");
  const sourceDir = path.resolve(process.cwd(), "../docs/source");
  const validation = await dryRunValidateWorkbooks(sourceDir);

  console.log("=== OYSTA Workbook Import Staging Summary ===");
  console.log(`Mode: ${dryRun ? "DRY-RUN" : "SAMPLE_SEED"}`);
  console.log(
    `Total rows: ${validation.totalRows} | Valid: ${validation.validRows} | Review Needed: ${validation.reviewRows} | Rejected: ${validation.rejectedRows}`,
  );

  if (dryRun) {
    console.log("\nFirst 15 Review/Rejected items:");
    for (const row of validation.report.slice(0, 15)) {
      console.log(`- [${row.status}] ${row.file} / ${row.sheet} #${row.rowNumber}: ${row.codes.join(",")} -> ${row.summary}`);
    }
    return;
  }

  const costingFile = path.join(sourceDir, "OYSTA Costing Engine.xlsx");
  const runId = crypto.randomUUID();
  await prisma.importRun.create({
    data: {
      id: runId,
      sourceFile: "OYSTA Costing Engine.xlsx",
      fileHash: computeFileSha256(costingFile),
      mode: "SAMPLE_SEED",
      status: "STAGED",
      totalRows: validation.totalRows,
      acceptedRows: validation.validRows,
      reviewRows: validation.reviewRows,
      rejectedRows: validation.rejectedRows,
    },
  });

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(costingFile);
  const ingSheet = wb.getWorksheet("Ingredients");

  let seededItems = 0;
  const rows: Array<{
    code: string;
    name: string;
    category: string;
    purchaseUnit: string;
    packSize: number;
    baseUnit: BaseUnit;
    price: number | null;
    costPerBase: number | null;
  }> = [];

  ingSheet?.eachRow({ includeEmpty: false }, (row, rowNum) => {
    if (rowNum <= 4) return;
    const code = cellStr(row.getCell(1));
    const name = cellStr(row.getCell(2));
    const category = cellStr(row.getCell(3)) || "General";
    const purchaseUnit = cellStr(row.getCell(4));
    const packSize = cellNum(row.getCell(5)) ?? 1;
    const baseUnitRaw = cellStr(row.getCell(6));
    const price = cellNum(row.getCell(7));
    const costPerBase = cellNum(row.getCell(10));
    if (!code || !name) return;
    rows.push({
      code: code.toUpperCase(),
      name,
      category,
      purchaseUnit,
      packSize: packSize > 0 ? packSize : 1,
      baseUnit: mapBaseUnit(baseUnitRaw),
      price,
      costPerBase,
    });
  });

  for (const r of rows) {
    const item = await prisma.item.upsert({
      where: { code: r.code },
      update: { name: r.name, category: r.category, baseUnit: r.baseUnit, isSample: true, importRunId: runId },
      create: {
        id: crypto.randomUUID(),
        code: r.code,
        name: r.name,
        category: r.category,
        baseUnit: r.baseUnit,
        isSample: true,
        importRunId: runId,
      },
    });

    const packName = r.purchaseUnit || `Pack (${r.packSize})`;
    const parsed = parsePackDescription(packName);
    const factor = parsed.status === "VALID" ? parsed.baseUnitsPerPack : r.packSize.toFixed(6);

    await prisma.packConversion.upsert({
      where: { itemId_packName: { itemId: item.id, packName } },
      update: { baseUnitsPerPack: factor, isSample: true, importRunId: runId },
      create: {
        id: crypto.randomUUID(),
        itemId: item.id,
        packName,
        baseUnitsPerPack: factor,
        isDefaultPurchase: true,
        isSample: true,
        importRunId: runId,
      },
    });

    if (r.costPerBase !== null && r.costPerBase >= 0) {
      await prisma.costVersion.create({
        data: {
          id: crypto.randomUUID(),
          itemId: item.id,
          unitCostPerBase: r.costPerBase.toFixed(8),
          effectiveFrom: new Date("2026-12-01"),
          source: "SAMPLE_WORKBOOK",
          status: "UNVERIFIED",
          isSample: true,
          importRunId: runId,
        },
      });
    }
    seededItems++;
  }

  await prisma.importRun.update({
    where: { id: runId },
    data: { status: "COMPLETED", completedAt: new Date() },
  });

  console.log(`Seeded ${seededItems} sample items + pack conversions + UNVERIFIED cost versions (importRunId=${runId}).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
