import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";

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

interface Counter {
  created: number;
  unchanged: number;
}

function bump(c: Counter, action: "created" | "unchanged") {
  c[action] += 1;
}

async function main() {
  const dbName = assertGuards();
  const hashes = verifySourceHashes();
  const prisma = new PrismaClient();

  try {
    const costingFile = path.join(SOURCE_DIR, "OYSTA Costing Engine.xlsx");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(costingFile);

    const batchSheet = wb.getWorksheet("Batch Recipes")!;
    const batchLineSheet = wb.getWorksheet("Batch Lines")!;
    const menuSheet = wb.getWorksheet("Menu Costing")!;
    const recipeLineSheet = wb.getWorksheet("Recipe Lines")!;
    const bottledSheet = wb.getWorksheet("Drinks - Bottled")!;
    const wineSheet = wb.getWorksheet("Drinks - Wine")!;
    const spiritsSheet = wb.getWorksheet("Drinks - Spirits")!;
    const cateringSheet = wb.getWorksheet("Catering Quote")!;
    const cabinsSheet = wb.getWorksheet("Cabins Amenities")!;

    // 1. Parse Batch Recipes (header row 4, 14 rows)
    const batches: Array<{ code: string; name: string; yieldQty: string; yieldUnit: string }> = [];
    batchSheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 4) return;
      const code = cellStr(row.getCell(1));
      const name = cellStr(row.getCell(2));
      if (!code || !name || !code.startsWith("SR-")) return;
      batches.push({
        code,
        name,
        yieldQty: cellNumStr(row.getCell(3)) ?? "1",
        yieldUnit: cellStr(row.getCell(4)) || "g",
      });
    });

    // 2. Parse Batch Lines (header row 4, 109 rows)
    const batchLines: Array<{ batchCode: string; compCode: string; qty: string; unit: string }> = [];
    batchLineSheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 4) return;
      const batchCode = cellStr(row.getCell(1));
      const compCode = cellStr(row.getCell(3));
      const qty = cellNumStr(row.getCell(5));
      if (!batchCode || !compCode || !qty) return;
      batchLines.push({
        batchCode,
        compCode,
        qty,
        unit: cellStr(row.getCell(6)) || "g",
      });
    });

    // 3. Parse Menu Costing (header row 4, 51 rows)
    const dishes: Array<{ code: string; unitCode: string; name: string; category: string; price: string }> = [];
    menuSheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 4) return;
      const code = cellStr(row.getCell(1));
      const unitCode = cellStr(row.getCell(2));
      const name = cellStr(row.getCell(3));
      if (!code || !unitCode || !name) return;
      dishes.push({
        code,
        unitCode,
        name,
        category: cellStr(row.getCell(4)) || "Main",
        price: cellNumStr(row.getCell(5)) ?? "0",
      });
    });

    // 4. Parse Recipe Lines (header row 4, 208 rows)
    const recipeLines: Array<{ dishCode: string; compCode: string; qty: string; unit: string }> = [];
    recipeLineSheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 4) return;
      const dishCode = cellStr(row.getCell(1));
      const compCode = cellStr(row.getCell(3));
      const qty = cellNumStr(row.getCell(5));
      if (!dishCode || !compCode || !qty) return;
      recipeLines.push({
        dishCode,
        compCode,
        qty,
        unit: cellStr(row.getCell(6)) || "g",
      });
    });

    // 5. Parse Drinks sheets
    const bottledDrinks: Array<{ idx: number; unitCode: string; name: string; sellPrice: string }> = [];
    bottledSheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 5) return;
      const unitCode = cellStr(row.getCell(1));
      const name = cellStr(row.getCell(2));
      const sellPrice = cellNumStr(row.getCell(8));
      if (!unitCode || !name || !sellPrice) return;
      bottledDrinks.push({ idx: bottledDrinks.length + 1, unitCode, name, sellPrice });
    });

    const wineDrinks: Array<{ idx: number; name: string; bottlePrice: string; glassPrice: string | null }> = [];
    wineSheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 5) return;
      const name = cellStr(row.getCell(1));
      const bottlePrice = cellNumStr(row.getCell(4));
      if (!name || !bottlePrice) return;
      const gp = cellNumStr(row.getCell(10));
      wineDrinks.push({
        idx: wineDrinks.length + 1,
        name,
        bottlePrice,
        glassPrice: gp && Number(gp) > 0 ? gp : null,
      });
    });

    const spiritDrinks: Array<{ idx: number; name: string; shotPrice: string; bottlePrice: string }> = [];
    spiritsSheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 5) return;
      const name = cellStr(row.getCell(1));
      const shotPrice = cellNumStr(row.getCell(7));
      const bottlePrice = cellNumStr(row.getCell(11));
      if (!name || !shotPrice || !bottlePrice) return;
      spiritDrinks.push({ idx: spiritDrinks.length + 1, name, shotPrice, bottlePrice });
    });

    // Assert expected Phase 3 counts
    if (batches.length !== 14) throw new Error(`Expected 14 Batch Recipes, got ${batches.length}`);
    if (batchLines.length !== 109) throw new Error(`Expected 109 Batch Lines, got ${batchLines.length}`);
    if (dishes.length !== 51) throw new Error(`Expected 51 Menu Costing dishes, got ${dishes.length}`);
    if (recipeLines.length !== 208) throw new Error(`Expected 208 Recipe Lines, got ${recipeLines.length}`);
    if (bottledDrinks.length !== 8) throw new Error(`Expected 8 Bottled Drinks, got ${bottledDrinks.length}`);
    if (wineDrinks.length !== 4) throw new Error(`Expected 4 Wines, got ${wineDrinks.length}`);
    if (spiritDrinks.length !== 7) throw new Error(`Expected 7 Spirits, got ${spiritDrinks.length}`);

    // Catering Quote
    const clientName = cellStr(cateringSheet.getRow(3).getCell(2)) || "Sample Client Ltd";
    const headcount = Math.round(Number(cellNumStr(cateringSheet.getRow(6).getCell(2)) ?? "150"));
    let cateringPerHeadPrice = new Prisma.Decimal(0);
    for (let r = 10; r <= 19; r++) {
      const code = cellStr(cateringSheet.getRow(r).getCell(1));
      const val = cellNumStr(cateringSheet.getRow(r).getCell(7));
      if (code.startsWith("CAT-") && val) {
        cateringPerHeadPrice = cateringPerHeadPrice.add(new Prisma.Decimal(val));
      }
    }
    let cateringDirectCost = new Prisma.Decimal(0);
    for (let r = 26; r <= 29; r++) {
      const qty = cellNumStr(cateringSheet.getRow(r).getCell(3));
      const rate = cellNumStr(cateringSheet.getRow(r).getCell(4));
      if (qty && rate) {
        cateringDirectCost = cateringDirectCost.add(new Prisma.Decimal(qty).mul(new Prisma.Decimal(rate)));
      }
    }

    // Cabins Amenities (rows 12..21)
    const cabinAmenityLines: Array<{ code: string; qtyPerRoomNight: string }> = [];
    for (let r = 12; r <= 21; r++) {
      const code = cellStr(cabinsSheet.getRow(r).getCell(1));
      const qty = cellNumStr(cabinsSheet.getRow(r).getCell(3));
      if (code && qty) cabinAmenityLines.push({ code, qtyPerRoomNight: qty });
    }

    const effDate = new Date("2026-12-01T00:00:00.000Z");
    const runId = crypto.randomUUID();
    const counts: Record<string, Counter> = {
      batchRecipes: { created: 0, unchanged: 0 },
      batchRecipeLines: { created: 0, unchanged: 0 },
      products: { created: 0, unchanged: 0 },
      productVariants: { created: 0, unchanged: 0 },
      productPrices: { created: 0, unchanged: 0 },
      dishRecipes: { created: 0, unchanged: 0 },
      dishRecipeLines: { created: 0, unchanged: 0 },
      cateringOrders: { created: 0, unchanged: 0 },
      cabinAmenityPolicies: { created: 0, unchanged: 0 },
    };
    const notes: string[] = [];

    // Preload existing records in parallel
    const [
      outlets,
      items,
      existingRecipes,
      existingRecipeVersions,
      existingRecipeLines,
      existingProducts,
      existingVariants,
      existingPrices,
      existingCatering,
      existingCabins,
    ] = await Promise.all([
      prisma.outlet.findMany(),
      prisma.item.findMany(),
      prisma.recipe.findMany(),
      prisma.recipeVersion.findMany(),
      prisma.recipeLine.findMany(),
      prisma.product.findMany(),
      prisma.productVariant.findMany(),
      prisma.productPriceVersion.findMany({ where: { isSample: true } }),
      prisma.cateringOrder.findMany(),
      prisma.cabinAmenityPolicy.findMany(),
    ]);

    const outletByCode = new Map(outlets.map((o) => [o.code, o]));
    const hoochOutlet = outletByCode.get("HOOCH");
    if (!hoochOutlet) throw new Error("HOOCH outlet not found");

    const itemByCode = new Map(items.map((i) => [i.code, i]));
    const recipeByCode = new Map(existingRecipes.map((r) => [r.code, r]));
    const versionByRecipeId = new Map(existingRecipeVersions.map((rv) => [rv.recipeId, rv]));
    const linesByVersionId = new Map<string, number>();
    for (const l of existingRecipeLines) {
      linesByVersionId.set(l.recipeVersionId, (linesByVersionId.get(l.recipeVersionId) ?? 0) + 1);
    }

    const productByCode = new Map(existingProducts.map((p) => [p.code, p]));
    const variantByCode = new Map(existingVariants.map((v) => [v.code, v]));
    const priceByVariantId = new Set(existingPrices.map((p) => p.variantId));
    const cateringByNum = new Map(existingCatering.map((c) => [c.orderNumber, c]));
    const cabinByKey = new Set(existingCabins.map((c) => `${c.roomType}::${c.itemId}`));

    const newRecipes: Prisma.RecipeCreateManyInput[] = [];
    const newVersions: Prisma.RecipeVersionCreateManyInput[] = [];
    const newLines: Prisma.RecipeLineCreateManyInput[] = [];
    const newProducts: Prisma.ProductCreateManyInput[] = [];
    const newVariants: Prisma.ProductVariantCreateManyInput[] = [];
    const newPrices: Prisma.ProductPriceVersionCreateManyInput[] = [];
    const newCatering: Prisma.CateringOrderCreateManyInput[] = [];
    const newCabins: Prisma.CabinAmenityPolicyCreateManyInput[] = [];

    const batchRecipeIdByCode = new Map<string, string>();
    const batchVersionIdByCode = new Map<string, string>();

    // A. Batch Recipes (14)
    for (const b of batches) {
      const existing = recipeByCode.get(b.code);
      let recipeId: string;
      let versionId: string;
      if (!existing) {
        recipeId = crypto.randomUUID();
        versionId = crypto.randomUUID();
        newRecipes.push({
          id: recipeId,
          code: b.code,
          name: b.name,
          recipeType: "BATCH",
          isActive: true,
          isSample: true,
          importRunId: runId,
        });
        const yQty = new Prisma.Decimal(b.yieldQty);
        newVersions.push({
          id: versionId,
          recipeId,
          versionNumber: 1,
          status: "DRAFT_SAMPLE",
          effectiveFrom: effDate,
          batchYieldQty: yQty,
          batchYieldUnit: b.yieldUnit,
          portionSizeQty: new Prisma.Decimal(1),
          saleableUnits: yQty,
          isSample: true,
          importRunId: runId,
        });
        bump(counts.batchRecipes, "created");
      } else {
        recipeId = existing.id;
        versionId = versionByRecipeId.get(recipeId)!.id;
        bump(counts.batchRecipes, "unchanged");
      }
      batchRecipeIdByCode.set(b.code, recipeId);
      batchVersionIdByCode.set(b.code, versionId);
    }

    // B. Batch Lines (109)
    for (const bl of batchLines) {
      const rvId = batchVersionIdByCode.get(bl.batchCode);
      if (!rvId) throw new Error(`Unknown batch code in Batch Lines: ${bl.batchCode}`);
      if ((linesByVersionId.get(rvId) ?? 0) > 0) {
        bump(counts.batchRecipeLines, "unchanged");
        continue;
      }
      const item = itemByCode.get(bl.compCode);
      const subRecipeId = batchRecipeIdByCode.get(bl.compCode);
      if (!item && !subRecipeId) {
        throw new Error(`Unresolved Batch Line component ${bl.compCode} in ${bl.batchCode}`);
      }
      newLines.push({
        id: crypto.randomUUID(),
        recipeVersionId: rvId,
        itemId: item?.id ?? null,
        subRecipeId: subRecipeId ?? null,
        quantity: new Prisma.Decimal(bl.qty),
        unit: bl.unit,
      });
      bump(counts.batchRecipeLines, "created");
    }

    // C. Menu Dishes (51) -> Product, ProductVariant, ProductPriceVersion, Recipe, RecipeVersion
    const dishVersionIdByCode = new Map<string, string>();
    for (const d of dishes) {
      const outlet = outletByCode.get(d.unitCode);
      if (!outlet) throw new Error(`Unknown outlet code ${d.unitCode} for dish ${d.code}`);

      const existingProd = productByCode.get(d.code);
      let productId: string;
      if (!existingProd) {
        productId = crypto.randomUUID();
        newProducts.push({
          id: productId,
          code: d.code,
          outletId: outlet.id,
          name: d.name,
          category: d.category,
          saleUnit: "portion",
          stockMode: "RAW_CONSUMPTION",
          isSellable: true,
          isActive: true,
          isSample: true,
          importRunId: runId,
        });
        bump(counts.products, "created");
      } else {
        productId = existingProd.id;
        bump(counts.products, "unchanged");
      }

      const varCode = `${d.code}-STD`;
      const existingVar = variantByCode.get(varCode);
      let variantId: string;
      if (!existingVar) {
        variantId = crypto.randomUUID();
        newVariants.push({
          id: variantId,
          productId,
          code: varCode,
          name: "Standard",
          channel: "ALL",
          isActive: true,
          isSample: true,
        });
        bump(counts.productVariants, "created");
      } else {
        variantId = existingVar.id;
        bump(counts.productVariants, "unchanged");
      }

      if (!priceByVariantId.has(variantId)) {
        const p = new Prisma.Decimal(d.price).toDecimalPlaces(4);
        newPrices.push({
          id: crypto.randomUUID(),
          variantId,
          grossPrice: p,
          netPrice: p,
          effectiveFrom: effDate,
          isSample: true,
        });
        bump(counts.productPrices, "created");
      } else {
        bump(counts.productPrices, "unchanged");
      }

      const rcpCode = `RCP-${d.code}`;
      const existingRcp = recipeByCode.get(rcpCode);
      let rvId: string;
      if (!existingRcp) {
        const rcpId = crypto.randomUUID();
        rvId = crypto.randomUUID();
        newRecipes.push({
          id: rcpId,
          code: rcpCode,
          name: d.name,
          recipeType: "DISH",
          productId,
          outletId: outlet.id,
          isActive: true,
          isSample: true,
          importRunId: runId,
        });
        newVersions.push({
          id: rvId,
          recipeId: rcpId,
          versionNumber: 1,
          status: "DRAFT_SAMPLE",
          effectiveFrom: effDate,
          batchYieldQty: new Prisma.Decimal(1),
          batchYieldUnit: "portion",
          portionSizeQty: new Prisma.Decimal(1),
          saleableUnits: new Prisma.Decimal(1),
          isSample: true,
          importRunId: runId,
        });
        bump(counts.dishRecipes, "created");
      } else {
        rvId = versionByRecipeId.get(existingRcp.id)!.id;
        bump(counts.dishRecipes, "unchanged");
      }
      dishVersionIdByCode.set(d.code, rvId);
    }

    // D. Dish Recipe Lines (208)
    for (const rl of recipeLines) {
      const rvId = dishVersionIdByCode.get(rl.dishCode);
      if (!rvId) throw new Error(`Unknown dish code in Recipe Lines: ${rl.dishCode}`);
      if ((linesByVersionId.get(rvId) ?? 0) > 0) {
        bump(counts.dishRecipeLines, "unchanged");
        continue;
      }
      const item = itemByCode.get(rl.compCode);
      const subRecipeId = batchRecipeIdByCode.get(rl.compCode);
      if (!item && !subRecipeId) {
        throw new Error(`Unresolved Recipe Line component ${rl.compCode} in ${rl.dishCode}`);
      }
      newLines.push({
        id: crypto.randomUUID(),
        recipeVersionId: rvId,
        itemId: item?.id ?? null,
        subRecipeId: subRecipeId ?? null,
        quantity: new Prisma.Decimal(rl.qty),
        unit: rl.unit,
      });
      bump(counts.dishRecipeLines, "created");
    }

    // E. Drinks (Bottled, Wine, Spirits)
    const addBeverageProduct = (
      prodCode: string,
      outletId: string,
      name: string,
      category: string,
      saleUnit: string,
      variants: Array<{ code: string; name: string; price: string }>,
    ) => {
      const existingProd = productByCode.get(prodCode);
      let productId: string;
      if (!existingProd) {
        productId = crypto.randomUUID();
        newProducts.push({
          id: productId,
          code: prodCode,
          outletId,
          name,
          category,
          saleUnit,
          stockMode: "STOCKED_FINISHED",
          isSellable: true,
          isActive: true,
          isSample: true,
          importRunId: runId,
        });
        bump(counts.products, "created");
      } else {
        productId = existingProd.id;
        bump(counts.products, "unchanged");
      }

      for (const v of variants) {
        const existingVar = variantByCode.get(v.code);
        let variantId: string;
        if (!existingVar) {
          variantId = crypto.randomUUID();
          newVariants.push({
            id: variantId,
            productId,
            code: v.code,
            name: v.name,
            channel: "ALL",
            isActive: true,
            isSample: true,
          });
          bump(counts.productVariants, "created");
        } else {
          variantId = existingVar.id;
          bump(counts.productVariants, "unchanged");
        }
        if (!priceByVariantId.has(variantId)) {
          const p = new Prisma.Decimal(v.price).toDecimalPlaces(4);
          newPrices.push({
            id: crypto.randomUUID(),
            variantId,
            grossPrice: p,
            netPrice: p,
            effectiveFrom: effDate,
            isSample: true,
          });
          bump(counts.productPrices, "created");
        } else {
          bump(counts.productPrices, "unchanged");
        }
      }
    };

    for (const bd of bottledDrinks) {
      const outlet = outletByCode.get(bd.unitCode) ?? hoochOutlet;
      const pCode = `DRK-BTL-${String(bd.idx).padStart(2, "0")}`;
      addBeverageProduct(pCode, outlet.id, bd.name, "Drinks - Bottled", "bottle", [
        { code: `${pCode}-STD`, name: "Bottle", price: bd.sellPrice },
      ]);
    }

    for (const wd of wineDrinks) {
      const pCode = `DRK-WINE-${String(wd.idx).padStart(2, "0")}`;
      const vars = [{ code: `${pCode}-BTL`, name: "Bottle (750ml)", price: wd.bottlePrice }];
      if (wd.glassPrice) {
        vars.push({ code: `${pCode}-GLS`, name: "Glass (175ml)", price: wd.glassPrice });
      } else {
        notes.push(`Wine ${wd.name}: glass price is 0 in workbook, only Bottle variant priced`);
      }
      addBeverageProduct(pCode, hoochOutlet.id, wd.name, "Drinks - Wine", "bottle", vars);
    }

    for (const sd of spiritDrinks) {
      const pCode = `DRK-SPR-${String(sd.idx).padStart(2, "0")}`;
      addBeverageProduct(pCode, hoochOutlet.id, sd.name, "Drinks - Spirits", "shot", [
        { code: `${pCode}-SHOT`, name: "Shot (30ml)", price: sd.shotPrice },
        { code: `${pCode}-BTL`, name: "Whole Bottle", price: sd.bottlePrice },
      ]);
    }

    // F. Catering Quote (1 draft order)
    const catOrderNum = "CAT-SAMPLE-2027-01";
    if (!cateringByNum.get(catOrderNum)) {
      newCatering.push({
        id: crypto.randomUUID(),
        orderNumber: catOrderNum,
        clientName,
        serviceDate: new Date("2027-01-15T00:00:00.000Z"),
        confirmedHeads: headcount,
        perHeadNetPrice: cateringPerHeadPrice.toDecimalPlaces(4),
        directCost: cateringDirectCost.toDecimalPlaces(4),
        status: "DRAFT",
      });
      bump(counts.cateringOrders, "created");
    } else {
      bump(counts.cateringOrders, "unchanged");
    }

    // G. Cabins Amenities
    for (const ca of cabinAmenityLines) {
      const item = itemByCode.get(ca.code);
      if (!item) {
        notes.push(`Cabins Amenities row "${ca.code}" is a Product (not an Item), skipped for CabinAmenityPolicy`);
        continue;
      }
      const key = `Standard Cabin::${item.id}`;
      if (!cabinByKey.has(key)) {
        newCabins.push({
          id: crypto.randomUUID(),
          roomType: "Standard Cabin",
          itemId: item.id,
          driver: "PER_OCCUPIED_NIGHT",
          qtyPerDriver: new Prisma.Decimal(ca.qtyPerRoomNight),
          isActive: true,
        });
        bump(counts.cabinAmenityPolicies, "created");
      } else {
        bump(counts.cabinAmenityPolicies, "unchanged");
      }
    }

    // Execute all inserts atomically
    await prisma.$transaction(
      async (tx) => {
        await tx.importRun.create({
          data: {
            id: runId,
            sourceFile: "PHASE3_RECIPES_PRODUCTS (Costing Engine)",
            fileHash: hashes["OYSTA Costing Engine.xlsx"],
            mode: "SAMPLE_SEED",
            status: "STAGED",
            totalRows: batches.length + batchLines.length + dishes.length + recipeLines.length + bottledDrinks.length + wineDrinks.length + spiritDrinks.length + 1 + cabinAmenityLines.length,
            acceptedRows: batches.length + batchLines.length + dishes.length + recipeLines.length + bottledDrinks.length + wineDrinks.length + spiritDrinks.length + 1 + cabinAmenityLines.length,
            reviewRows: 0,
            rejectedRows: 0,
          },
        });

        if (newProducts.length) await tx.product.createMany({ data: newProducts });
        if (newVariants.length) await tx.productVariant.createMany({ data: newVariants });
        if (newPrices.length) await tx.productPriceVersion.createMany({ data: newPrices });
        if (newRecipes.length) await tx.recipe.createMany({ data: newRecipes });
        if (newVersions.length) await tx.recipeVersion.createMany({ data: newVersions });
        if (newLines.length) await tx.recipeLine.createMany({ data: newLines });
        if (newCatering.length) await tx.cateringOrder.createMany({ data: newCatering });
        if (newCabins.length) await tx.cabinAmenityPolicy.createMany({ data: newCabins });

        await tx.importRun.update({
          where: { id: runId },
          data: { status: "COMPLETED" },
        });
      },
      { timeout: 60000 },
    );

    const summaryMd = [
      "# Phase 3 — Commit Recipes, Products & Pricing Report",
      "",
      `- **Target DB:** \`${dbName}\``,
      `- **ImportRun ID:** \`${runId}\``,
      "",
      "| Entity | Created | Unchanged | Total |",
      "|---|---|---|---|",
      ...Object.entries(counts).map(
        ([k, v]) => `| ${k} | ${v.created} | ${v.unchanged} | ${v.created + v.unchanged} |`,
      ),
      "",
      "## Notes",
      ...notes.map((n) => `- ${n}`),
      "",
    ].join("\n");

    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, "phase3-recipes-report.md"), summaryMd, "utf8");

    console.log(`PHASE3_OK db=${dbName} runId=${runId}`);
    for (const [k, v] of Object.entries(counts)) {
      console.log(`  ${k}: created=${v.created} unchanged=${v.unchanged}`);
    }
    if (notes.length) {
      console.log(`  notes: ${notes.join(" | ")}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
