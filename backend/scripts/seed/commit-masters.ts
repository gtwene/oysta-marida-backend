import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import "dotenv/config";
import { BaseUnit, Prisma, PrismaClient, StorageType } from "@prisma/client";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const SOURCE_DIR = path.join(REPO_ROOT, "docs/source");
const OUT_DIR = path.join(REPO_ROOT, "docs/seed");

function assertGuards(): string {
  if (process.env.NODE_ENV === "production") {
    throw new Error("GUARD: Sample seed is forbidden in NODE_ENV=production");
  }
  if (process.env.SEED_ALLOW_SAMPLE !== "true") {
    throw new Error("GUARD: Set SEED_ALLOW_SAMPLE=true to run sample seed");
  }
  const idx = process.argv.indexOf("--confirm-db");
  const confirmDb = idx >= 0 ? process.argv[idx + 1] : undefined;
  const dbUrl = process.env.DATABASE_URL ?? "";
  const urlDb = dbUrl.split("/").pop()?.split("?")[0] ?? "";
  if (!confirmDb || confirmDb !== urlDb) {
    throw new Error(`GUARD: --confirm-db "${confirmDb ?? ""}" does not match target database "${urlDb}"`);
  }
  return urlDb;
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

function cellStr(cell: ExcelJS.Cell): string {
  const v = cellVal(cell);
  if (v === null || v === undefined) return "";
  if (typeof v === "object" && "error" in (v as Record<string, unknown>)) return "";
  return String(v).trim();
}

function cellNumStr(cell: ExcelJS.Cell): string | null {
  const v = cellVal(cell);
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? s : null;
}

function cellDateOnly(cell: ExcelJS.Cell, fallbackYmd = "2026-12-01"): Date {
  const v = cellVal(cell);
  if (v instanceof Date) {
    const y = v.getUTCFullYear();
    const m = String(v.getUTCMonth() + 1).padStart(2, "0");
    const d = String(v.getUTCDate()).padStart(2, "0");
    return new Date(`${y}-${m}-${d}T00:00:00.000Z`);
  }
  const s = String(v ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return new Date(`${s.slice(0, 10)}T00:00:00.000Z`);
  }
  return new Date(`${fallbackYmd}T00:00:00.000Z`);
}

function mapBaseUnit(raw: string): { baseUnit: BaseUnit; oddNote: string | null } {
  const u = raw.trim().toLowerCase();
  if (u === "g" || u === "kg" || u === "gram" || u === "grams") return { baseUnit: "G", oddNote: null };
  if (u === "ml" || u === "l" || u === "litre" || u === "liter") return { baseUnit: "ML", oddNote: null };
  if (u === "pc" || u === "pcs" || u === "piece" || u === "pieces" || u === "bottle") {
    return { baseUnit: "PIECE", oddNote: null };
  }
  if (u === "bag") {
    return { baseUnit: "PIECE", oddNote: "Source base unit: bag (ODD_BASE_UNIT - not converted)" };
  }
  return { baseUnit: "PIECE", oddNote: `Source base unit: ${raw} (ODD_BASE_UNIT)` };
}

function inferStorage(category: string): { storageType: StorageType; isPerishable: boolean } {
  const c = category.toLowerCase();
  if (c.includes("frozen")) return { storageType: "FROZEN", isPerishable: true };
  if (
    c.includes("meat") ||
    c.includes("poultry") ||
    c.includes("fish") ||
    c.includes("seafood") ||
    c.includes("protein") ||
    c.includes("dairy") ||
    c.includes("produce") ||
    c.includes("veg") ||
    c.includes("fruit")
  ) {
    return { storageType: "CHILLED", isPerishable: true };
  }
  return { storageType: "DRY", isPerishable: false };
}

function slugSupplierCode(name: string): string {
  const slug = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  return `SUP-${slug}`;
}

interface Counter {
  created: number;
  updated: number;
  unchanged: number;
}

function bump(c: Counter, action: "created" | "updated" | "unchanged") {
  c[action] += 1;
}

async function main() {
  const dbName = assertGuards();
  const hashes = verifySourceHashes();
  const prisma = new PrismaClient();

  try {
    const costingFile = path.join(SOURCE_DIR, "OYSTA Costing Engine.xlsx");
    const stockFile = path.join(SOURCE_DIR, "OYSTA Stock and Purchasing Control.xlsx");

    const costingWb = new ExcelJS.Workbook();
    await costingWb.xlsx.readFile(costingFile);

    const stockWb = new ExcelJS.Workbook();
    await stockWb.xlsx.readFile(stockFile);

    const ingSheet = costingWb.getWorksheet("Ingredients")!;
    const yieldSheet = costingWb.getWorksheet("Yield Test")!;
    const stockSheet = stockWb.getWorksheet("Stock Items")!;

    if (!ingSheet || !yieldSheet || !stockSheet) {
      throw new Error("Missing expected worksheets in source workbooks");
    }

    // Parse Ingredients (header row 4, 88 rows)
    interface IngRow {
      rowNum: number;
      code: string;
      name: string;
      category: string;
      purchaseUnit: string;
      packSize: string;
      baseUnitRaw: string;
      price: string;
      yieldPct: string;
      priceDate: Date;
      stockUnit: string;
      basePerStock: string;
      mainSupplier: string;
      isCritical: boolean;
    }
    const ingRows: IngRow[] = [];
    ingSheet.eachRow({ includeEmpty: false }, (row, rowNum) => {
      if (rowNum <= 4) return;
      const code = cellStr(row.getCell(1));
      const name = cellStr(row.getCell(2));
      if (!code || !name) return;
      ingRows.push({
        rowNum,
        code,
        name,
        category: cellStr(row.getCell(3)) || "General",
        purchaseUnit: cellStr(row.getCell(4)) || "unit",
        packSize: cellNumStr(row.getCell(5)) ?? "1",
        baseUnitRaw: cellStr(row.getCell(6)) || "pc",
        price: cellNumStr(row.getCell(7)) ?? "0",
        yieldPct: cellNumStr(row.getCell(8)) ?? "1",
        priceDate: cellDateOnly(row.getCell(9), "2026-12-01"),
        stockUnit: cellStr(row.getCell(11)) || "unit",
        basePerStock: cellNumStr(row.getCell(12)) ?? "1",
        mainSupplier: cellStr(row.getCell(13)),
        isCritical: cellStr(row.getCell(14)).toUpperCase() === "Y",
      });
    });

    // Parse Stock Items (header row 5, 96 rows)
    interface StockItemRow {
      rowNum: number;
      code: string;
      name: string;
      category: string;
      stockUnit: string;
      purchaseUnit: string;
      stockPerPurch: string;
      price: string;
      isCritical: boolean;
      mainSupplier: string;
      backupSupplier: string;
      leadTimeDays: number;
    }
    const stockRows: StockItemRow[] = [];
    stockSheet.eachRow({ includeEmpty: false }, (row, rowNum) => {
      if (rowNum <= 5) return;
      const code = cellStr(row.getCell(1));
      const name = cellStr(row.getCell(2));
      if (!code || !name) return;
      const lt = Number(cellNumStr(row.getCell(12)) ?? "1");
      stockRows.push({
        rowNum,
        code,
        name,
        category: cellStr(row.getCell(3)) || "General",
        stockUnit: cellStr(row.getCell(4)) || "unit",
        purchaseUnit: cellStr(row.getCell(5)) || "unit",
        stockPerPurch: cellNumStr(row.getCell(6)) ?? "1",
        price: cellNumStr(row.getCell(7)) ?? "0",
        isCritical: cellStr(row.getCell(9)).toUpperCase() === "Y",
        mainSupplier: cellStr(row.getCell(10)),
        backupSupplier: cellStr(row.getCell(11)),
        leadTimeDays: Number.isFinite(lt) && lt > 0 ? Math.round(lt) : 1,
      });
    });

    // Parse Yield Test (header row 5, 6 rows)
    interface YieldRow {
      rowNum: number;
      date: Date;
      itemCode: string;
      asPurchased: string;
      trimLoss: string;
      cookingLoss: string;
      yieldPct: string;
      note: string;
    }
    const yieldRows: YieldRow[] = [];
    yieldSheet.eachRow({ includeEmpty: false }, (row, rowNum) => {
      if (rowNum <= 5) return;
      const itemCode = cellStr(row.getCell(2));
      if (!itemCode) return;
      const asPurchased = cellNumStr(row.getCell(4));
      const yieldPct = cellNumStr(row.getCell(8));
      if (!asPurchased || !yieldPct) return;
      yieldRows.push({
        rowNum,
        date: cellDateOnly(row.getCell(1), "2026-12-02"),
        itemCode,
        asPurchased,
        trimLoss: cellNumStr(row.getCell(5)) ?? "0",
        cookingLoss: cellNumStr(row.getCell(6)) ?? "0",
        yieldPct,
        note: cellStr(row.getCell(11)),
      });
    });

    if (ingRows.length !== 88) throw new Error(`Expected 88 Ingredients, got ${ingRows.length}`);
    if (stockRows.length !== 96) throw new Error(`Expected 96 Stock Items, got ${stockRows.length}`);
    if (yieldRows.length !== 6) throw new Error(`Expected 6 Yield Test rows, got ${yieldRows.length}`);

    const drRows = stockRows.filter((r) => !ingRows.some((i) => i.code === r.code));
    if (drRows.length !== 8) throw new Error(`Expected 8 DR- items, got ${drRows.length}`);

    const counts: Record<string, Counter> = {
      suppliers: { created: 0, updated: 0, unchanged: 0 },
      items: { created: 0, updated: 0, unchanged: 0 },
      packConversions: { created: 0, updated: 0, unchanged: 0 },
      costVersions: { created: 0, updated: 0, unchanged: 0 },
      supplierItems: { created: 0, updated: 0, unchanged: 0 },
      itemLocationPolicies: { created: 0, updated: 0, unchanged: 0 },
      yieldRecords: { created: 0, updated: 0, unchanged: 0 },
    };
    const conflicts: string[] = [];

    const runId = crypto.randomUUID();
    const combinedHash = crypto
      .createHash("sha256")
      .update(`${hashes["OYSTA Costing Engine.xlsx"]}:${hashes["OYSTA Stock and Purchasing Control.xlsx"]}`)
      .digest("hex");

    // Preload existing records in parallel before opening transaction
    const [
      centralStore,
      existingSuppliers,
      existingItems,
      existingPacks,
      existingCosts,
      existingPolicies,
      existingSupplierItems,
      existingYields,
    ] = await Promise.all([
      prisma.location.findUnique({ where: { code: "CENTRAL-STORE" } }),
      prisma.supplier.findMany(),
      prisma.item.findMany(),
      prisma.packConversion.findMany(),
      prisma.costVersion.findMany({ where: { isSample: true } }),
      prisma.itemLocationPolicy.findMany(),
      prisma.supplierItem.findMany(),
      prisma.yieldRecord.findMany({ where: { isSample: true } }),
    ]);

    if (!centralStore) throw new Error("CENTRAL-STORE location not found in DB");

    const supplierByCode = new Map(existingSuppliers.map((s) => [s.code, s]));
    const itemByCode = new Map(existingItems.map((i) => [i.code, i]));
    const packByKey = new Map(existingPacks.map((p) => [`${p.itemId}::${p.packName}`, p]));
    const costByKey = new Map(
      existingCosts.map((c) => [`${c.itemId}::${c.effectiveFrom.toISOString().slice(0, 10)}::${c.source}`, c]),
    );
    const policyByKey = new Map(existingPolicies.map((p) => [`${p.itemId}::${p.locationId}`, p]));
    const siByKey = new Map(
      existingSupplierItems.map((s) => [`${s.supplierId}::${s.itemId}::${s.packConversionId}`, s]),
    );
    const yieldByKey = new Map(
      existingYields.map((y) => [`${y.itemId}::${y.effectiveFrom.toISOString().slice(0, 10)}::${y.source}`, y]),
    );

    const newSuppliers: Prisma.SupplierCreateManyInput[] = [];
    const newItems: Prisma.ItemCreateManyInput[] = [];
    const newPacks: Prisma.PackConversionCreateManyInput[] = [];
    const newCosts: Prisma.CostVersionCreateManyInput[] = [];
    const newPolicies: Prisma.ItemLocationPolicyCreateManyInput[] = [];
    const newSupplierItems: Prisma.SupplierItemCreateManyInput[] = [];
    const newYields: Prisma.YieldRecordCreateManyInput[] = [];

    const updates: Array<() => Promise<unknown>> = [];

    // 1. Suppliers
    const supplierNames = new Set<string>();
    for (const r of ingRows) if (r.mainSupplier) supplierNames.add(r.mainSupplier);
    for (const r of stockRows) {
      if (r.mainSupplier) supplierNames.add(r.mainSupplier);
      if (r.backupSupplier) supplierNames.add(r.backupSupplier);
    }

    const supplierIdByName = new Map<string, string>();
    for (const name of Array.from(supplierNames).sort()) {
      const code = slugSupplierCode(name);
      const existing = supplierByCode.get(code);
      if (!existing) {
        const id = crypto.randomUUID();
        newSuppliers.push({
          id,
          code,
          name,
          paymentTerms: "CASH",
          isActive: true,
          isSample: true,
          importRunId: runId,
        });
        supplierIdByName.set(name, id);
        bump(counts.suppliers, "created");
      } else {
        supplierIdByName.set(name, existing.id);
        bump(counts.suppliers, "unchanged");
      }
    }

    const itemIdByCode = new Map<string, string>();
    const defaultPackIdByCode = new Map<string, string>();

    // 2. 88 Ingredients
    for (const r of ingRows) {
      const { baseUnit, oddNote } = mapBaseUnit(r.baseUnitRaw);
      if (oddNote) conflicts.push(`ODD_BASE_UNIT: ${r.code} (${r.baseUnitRaw})`);
      const { storageType, isPerishable } = inferStorage(r.category);

      const existingItem = itemByCode.get(r.code);
      let itemId: string;
      if (!existingItem) {
        itemId = crypto.randomUUID();
        newItems.push({
          id: itemId,
          code: r.code,
          name: r.name,
          specification: oddNote,
          category: r.category,
          baseUnit,
          storageType,
          isPerishable,
          isCritical: r.isCritical,
          isActive: true,
          isSample: true,
          importRunId: runId,
        });
        bump(counts.items, "created");
      } else {
        itemId = existingItem.id;
        bump(counts.items, "unchanged");
      }
      itemIdByCode.set(r.code, itemId);

      // Default purchase pack
      const packQty = new Prisma.Decimal(r.packSize);
      const existingPack = packByKey.get(`${itemId}::${r.purchaseUnit}`);
      let defaultPackId: string;
      if (!existingPack) {
        defaultPackId = crypto.randomUUID();
        newPacks.push({
          id: defaultPackId,
          itemId,
          packName: r.purchaseUnit,
          baseUnitsPerPack: packQty,
          isDefaultPurchase: true,
          isActive: true,
          isSample: true,
          importRunId: runId,
        });
        bump(counts.packConversions, "created");
      } else {
        defaultPackId = existingPack.id;
        bump(counts.packConversions, "unchanged");
      }
      defaultPackIdByCode.set(r.code, defaultPackId);

      // Stock unit pack if different
      if (r.stockUnit && r.stockUnit !== r.purchaseUnit) {
        const stockQty = new Prisma.Decimal(r.basePerStock);
        const existingStockPack = packByKey.get(`${itemId}::${r.stockUnit}`);
        if (!existingStockPack) {
          newPacks.push({
            id: crypto.randomUUID(),
            itemId,
            packName: r.stockUnit,
            baseUnitsPerPack: stockQty,
            isDefaultPurchase: false,
            isActive: true,
            isSample: true,
            importRunId: runId,
          });
          bump(counts.packConversions, "created");
        } else {
          bump(counts.packConversions, "unchanged");
        }
      }

      // CostVersion (UNVERIFIED)
      const unitCost = new Prisma.Decimal(r.price).div(packQty).toDecimalPlaces(8);
      const costSource = "OYSTA Costing Engine.xlsx#Ingredients";
      const costKey = `${itemId}::${r.priceDate.toISOString().slice(0, 10)}::${costSource}`;
      const existingCost = costByKey.get(costKey);
      if (!existingCost) {
        newCosts.push({
          id: crypto.randomUUID(),
          itemId,
          unitCostPerBase: unitCost,
          currency: "GHS",
          effectiveFrom: r.priceDate,
          source: costSource,
          status: "UNVERIFIED",
          isSample: true,
          importRunId: runId,
        });
        bump(counts.costVersions, "created");
      } else {
        bump(counts.costVersions, "unchanged");
      }
    }

    // 3. 8 DR- Items from Stock Items
    for (const r of drRows) {
      const existingItem = itemByCode.get(r.code);
      let itemId: string;
      if (!existingItem) {
        itemId = crypto.randomUUID();
        newItems.push({
          id: itemId,
          code: r.code,
          name: r.name,
          category: r.category,
          baseUnit: "PIECE",
          storageType: "DRY",
          isPerishable: false,
          isCritical: r.isCritical,
          isActive: true,
          isSample: true,
          importRunId: runId,
        });
        bump(counts.items, "created");
      } else {
        itemId = existingItem.id;
        bump(counts.items, "unchanged");
      }
      itemIdByCode.set(r.code, itemId);

      const packQty = new Prisma.Decimal(r.stockPerPurch);
      const existingPack = packByKey.get(`${itemId}::${r.purchaseUnit}`);
      let defaultPackId: string;
      if (!existingPack) {
        defaultPackId = crypto.randomUUID();
        newPacks.push({
          id: defaultPackId,
          itemId,
          packName: r.purchaseUnit,
          baseUnitsPerPack: packQty,
          isDefaultPurchase: true,
          isActive: true,
          isSample: true,
          importRunId: runId,
        });
        bump(counts.packConversions, "created");
      } else {
        defaultPackId = existingPack.id;
        bump(counts.packConversions, "unchanged");
      }
      defaultPackIdByCode.set(r.code, defaultPackId);

      if (r.stockUnit && r.stockUnit !== r.purchaseUnit) {
        const existingStockPack = packByKey.get(`${itemId}::${r.stockUnit}`);
        if (!existingStockPack) {
          newPacks.push({
            id: crypto.randomUUID(),
            itemId,
            packName: r.stockUnit,
            baseUnitsPerPack: new Prisma.Decimal(1),
            isDefaultPurchase: false,
            isActive: true,
            isSample: true,
            importRunId: runId,
          });
          bump(counts.packConversions, "created");
        } else {
          bump(counts.packConversions, "unchanged");
        }
      }

      const unitCost = new Prisma.Decimal(r.price).div(packQty).toDecimalPlaces(8);
      const costSource = "OYSTA Stock and Purchasing Control.xlsx#Stock Items";
      const effDate = new Date("2026-12-01T00:00:00.000Z");
      const costKey = `${itemId}::2026-12-01::${costSource}`;
      if (!costByKey.get(costKey)) {
        newCosts.push({
          id: crypto.randomUUID(),
          itemId,
          unitCostPerBase: unitCost,
          currency: "GHS",
          effectiveFrom: effDate,
          source: costSource,
          status: "UNVERIFIED",
          isSample: true,
          importRunId: runId,
        });
        bump(counts.costVersions, "created");
      } else {
        bump(counts.costVersions, "unchanged");
      }
    }

    // 4. Stock Items -> ItemLocationPolicy & SupplierItems
    const ingByCode = new Map(ingRows.map((r) => [r.code, r]));
    for (const r of stockRows) {
      const itemId = itemIdByCode.get(r.code)!;
      const packConversionId = defaultPackIdByCode.get(r.code)!;

      const ingMatch = ingByCode.get(r.code);
      if (ingMatch && !new Prisma.Decimal(ingMatch.price).equals(new Prisma.Decimal(r.price))) {
        conflicts.push(`PRICE_CONFLICT: ${r.code} (Ingredients=${ingMatch.price}, StockItems=${r.price})`);
      }

      const existingPolicy = policyByKey.get(`${itemId}::${centralStore.id}`);
      if (!existingPolicy) {
        newPolicies.push({
          id: crypto.randomUUID(),
          itemId,
          locationId: centralStore.id,
          leadTimeDays: r.leadTimeDays,
          countFrequency: "WEEKLY",
          isCritical: r.isCritical,
          isSample: true,
          importRunId: runId,
        });
        bump(counts.itemLocationPolicies, "created");
      } else {
        bump(counts.itemLocationPolicies, "unchanged");
      }

      const quotedPrice = new Prisma.Decimal(r.price).toDecimalPlaces(4);
      const supplierLinks: Array<{ name: string; isPreferred: boolean }> = [];
      if (r.mainSupplier) supplierLinks.push({ name: r.mainSupplier, isPreferred: true });
      if (r.backupSupplier && r.backupSupplier !== r.mainSupplier) {
        supplierLinks.push({ name: r.backupSupplier, isPreferred: false });
      }

      for (const sl of supplierLinks) {
        const supplierId = supplierIdByName.get(sl.name);
        if (!supplierId) continue;
        const siKey = `${supplierId}::${itemId}::${packConversionId}`;
        if (!siByKey.get(siKey)) {
          newSupplierItems.push({
            id: crypto.randomUUID(),
            supplierId,
            itemId,
            packConversionId,
            lastQuotedPrice: sl.isPreferred ? quotedPrice : null,
            leadTimeDays: r.leadTimeDays,
            isPreferred: sl.isPreferred,
            isActive: true,
            isSample: true,
            importRunId: runId,
          });
          bump(counts.supplierItems, "created");
        } else {
          bump(counts.supplierItems, "unchanged");
        }
      }
    }

    // 5. Yield Test -> YieldRecord
    for (const y of yieldRows) {
      const itemId = itemIdByCode.get(y.itemCode);
      if (!itemId) throw new Error(`Yield Test item code not found: ${y.itemCode}`);
      const yieldSource = "OYSTA Costing Engine.xlsx#Yield Test";
      const yFrac = new Prisma.Decimal(y.yieldPct).toDecimalPlaces(6);
      const yKey = `${itemId}::${y.date.toISOString().slice(0, 10)}::${yieldSource}`;
      if (!yieldByKey.get(yKey)) {
        newYields.push({
          id: crypto.randomUUID(),
          itemId,
          asPurchasedQty: new Prisma.Decimal(y.asPurchased),
          trimLossQty: new Prisma.Decimal(y.trimLoss),
          cookingLossQty: new Prisma.Decimal(y.cookingLoss),
          yieldFraction: yFrac,
          effectiveFrom: y.date,
          source: yieldSource,
          isSample: true,
          importRunId: runId,
        });
        bump(counts.yieldRecords, "created");
      } else {
        bump(counts.yieldRecords, "unchanged");
      }
    }

    // Execute all inserts in a single fast atomic transaction
    await prisma.$transaction(
      async (tx) => {
        await tx.importRun.create({
          data: {
            id: runId,
            sourceFile: "PHASE2_MASTERS (Costing Engine + Stock Control)",
            fileHash: combinedHash,
            mode: "SAMPLE_SEED",
            status: "STAGED",
            totalRows: ingRows.length + drRows.length + stockRows.length + yieldRows.length,
            acceptedRows: ingRows.length + drRows.length + stockRows.length + yieldRows.length,
            reviewRows: 0,
            rejectedRows: 0,
          },
        });

        if (newSuppliers.length) await tx.supplier.createMany({ data: newSuppliers });
        if (newItems.length) await tx.item.createMany({ data: newItems });
        if (newPacks.length) await tx.packConversion.createMany({ data: newPacks });
        if (newCosts.length) await tx.costVersion.createMany({ data: newCosts });
        if (newPolicies.length) await tx.itemLocationPolicy.createMany({ data: newPolicies });
        if (newSupplierItems.length) await tx.supplierItem.createMany({ data: newSupplierItems });
        if (newYields.length) await tx.yieldRecord.createMany({ data: newYields });
        for (const u of updates) await u();

        await tx.importRun.update({
          where: { id: runId },
          data: { status: "COMPLETED" },
        });
      },
      { timeout: 60000 },
    );

    const summaryMd = [
      "# Phase 2 — Commit Masters Report",
      "",
      `- **Target DB:** \`${dbName}\``,
      `- **ImportRun ID:** \`${runId}\``,
      "",
      "| Entity | Created | Updated | Unchanged | Total |",
      "|---|---|---|---|---|",
      ...Object.entries(counts).map(
        ([k, v]) => `| ${k} | ${v.created} | ${v.updated} | ${v.unchanged} | ${v.created + v.updated + v.unchanged} |`,
      ),
      "",
      "## Preserved Conflicts / Oddities",
      ...conflicts.map((c) => `- ${c}`),
      "",
    ].join("\n");

    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, "phase2-masters-report.md"), summaryMd, "utf8");

    console.log(`PHASE2_OK db=${dbName} runId=${runId}`);
    for (const [k, v] of Object.entries(counts)) {
      console.log(`  ${k}: created=${v.created} updated=${v.updated} unchanged=${v.unchanged}`);
    }
    if (conflicts.length) {
      console.log(`  conflicts: ${conflicts.join(" | ")}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
