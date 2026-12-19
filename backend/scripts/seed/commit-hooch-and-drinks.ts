import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import "dotenv/config";
import { Prisma, PrismaClient, type BaseUnit } from "@prisma/client";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const FIXTURE_PATH = path.join(REPO_ROOT, "docs/seed/hooch-recipes-fixture.json");

interface RawHoochIngredient {
  ingredient: string;
  quantity: number | null;
  unit: string | null;
  rawLine?: string;
  isGarnish?: boolean;
}

interface RawHoochRecipe {
  code: string;
  category: "MOCKTAIL" | "COCKTAIL";
  name: string;
  glassware?: string;
  method?: string;
  yield?: string;
  status?: string;
  ingredients: RawHoochIngredient[];
}

interface CleanIngredient {
  name: string;
  quantity: string;
  unit: "ml" | "g" | "piece";
  isGarnish: boolean;
}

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

function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function slugCode(s: string): string {
  return s
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
}

// Explicit unambiguous mappings to existing seeded Item codes
const EXISTING_ITEM_MAP: Record<string, string> = {
  vodka: "VODKA",
  gin: "GIN",
  "white rum": "RUM",
  "pineapple juice": "PINE-JC",
  "orange juice": "OJ",
  salt: "SALT",
  "white sugar": "SUGAR",
  "fresh lime wedges": "LIME",
  "mint leaves": "MINT",
  "mint sprig": "MINT",
  "fresh pineapple flesh": "PINEAPPLE",
  "pineapple chunks": "PINEAPPLE",
  "pineapple wedge": "PINEAPPLE",
  "pineapple garnish": "PINEAPPLE",
};

// Map unlinked beverage products to their existing inventory Item code
const DRINK_PRODUCT_ITEM_LINKS: Array<{
  productCode: string;
  itemCode: string;
  quantity: string;
  unit: string;
}> = [
  { productCode: "DRK-BTL-01", itemCode: "DR-COKE", quantity: "1", unit: "piece" },
  { productCode: "DRK-BTL-02", itemCode: "DR-MALTA", quantity: "1", unit: "piece" },
  { productCode: "DRK-BTL-03", itemCode: "DR-CLUB", quantity: "1", unit: "piece" },
  { productCode: "DRK-BTL-04", itemCode: "DR-GUINNESS", quantity: "1", unit: "piece" },
  { productCode: "DRK-BTL-05", itemCode: "WATER-500", quantity: "1", unit: "piece" },
  { productCode: "DRK-BTL-06", itemCode: "DR-CLUB", quantity: "1", unit: "piece" },
  { productCode: "DRK-BTL-07", itemCode: "DR-COKE", quantity: "1", unit: "piece" },
  { productCode: "DRK-BTL-08", itemCode: "WATER-500", quantity: "1", unit: "piece" },
  { productCode: "DRK-WINE-01", itemCode: "DR-WINE-HSE", quantity: "1", unit: "piece" },
  { productCode: "DRK-WINE-02", itemCode: "DR-WINE-ROB", quantity: "1", unit: "piece" },
  { productCode: "DRK-SPR-01", itemCode: "VODKA", quantity: "30", unit: "ml" },
  { productCode: "DRK-SPR-02", itemCode: "GIN", quantity: "30", unit: "ml" },
  { productCode: "DRK-SPR-03", itemCode: "RUM", quantity: "30", unit: "ml" },
  { productCode: "DRK-SPR-04", itemCode: "DR-JWB", quantity: "1", unit: "piece" },
  { productCode: "DRK-SPR-07", itemCode: "DR-BITTERS", quantity: "1", unit: "piece" },
];

function guessBarCategory(name: string, isGarnish: boolean): string {
  const n = name.toLowerCase();
  if (isGarnish || /(cherry|wheel|slice|peel|olive|glitter|sprig)/.test(n)) return "Garnishers";
  if (/\bice\b/.test(n)) return "Ice Bags";
  if (/(vodka|rum|gin|tequila|whisky|whiskey|cognac|liqueur|curacao liqueur|triple sec|amaretto|vermouth|campari|schnapps|jagermeister|kahlua|baileys)/.test(n)) {
    return "Spirits & Liquers";
  }
  if (/(juice|puree)/.test(n)) return "Box & Bottle Juices";
  if (/(sprite|cola|soda|lemonade|red bull|ginger beer)/.test(n)) return "Malts & Sodas";
  if (/(syrup|grenadine|cream of coconut|orgeat|condensed milk|heavy cream|whipped cream|egg white)/.test(n)) {
    return "Cocktail Mixers";
  }
  if (/(apple|raspberry|pineapple|lime|lemon|mint)/.test(n)) return "Fruits & Spice";
  return "Cocktail Mixers";
}

function normalizeIngredientBase(name: string): string {
  const n = name.toLowerCase().trim();
  if (/^(shaking ice|serving ice|stirring ice|crushed ice|crushed ice \(total\)|ice \(total\)|ice)$/.test(n)) {
    return "Ice";
  }
  return name.trim();
}

function parseHoochRecipe(raw: RawHoochRecipe): { notes: string; ingredients: CleanIngredient[] } {
  const noteParts: string[] = [];
  if (raw.glassware) noteParts.push(`Glassware: ${raw.glassware}`);
  if (raw.method) noteParts.push(`Method: ${raw.method}`);
  if (raw.yield) noteParts.push(`Yield: ${raw.yield}`);

  const merged = new Map<string, CleanIngredient>();

  for (const ing of raw.ingredients) {
    const text = ing.ingredient.trim();

    // Extract leaked PDF header metadata into notes and skip as ingredient
    if (/^(glassware|method|yield):/i.test(text) || /yield:\s*one serving/i.test(text)) {
      if (!noteParts.some((p) => p.includes(text))) noteParts.push(text);
      continue;
    }

    let cleanName = text;
    let qtyNum = ing.quantity;
    let unitRaw = ing.unit?.toLowerCase().trim() ?? null;
    let isGarnish = Boolean(ing.isGarnish);

    if (qtyNum === null || !unitRaw) {
      // Skip orphan split-header rows like "20 ml"
      if (/^\d+(\.\d+)?\s*(ml|g|l|unit|units|pc)$/i.test(text)) {
        continue;
      }
      // Parse "<name> <N> unit(s)"
      const m = text.match(/^(.+?)\s+(\d+(?:\.\d+)?)\s+units?$/i);
      if (m) {
        cleanName = m[1]!.trim();
        qtyNum = Number(m[2]!);
        unitRaw = "piece";
        isGarnish = true;
      } else {
        continue;
      }
    }

    if (!Number.isFinite(qtyNum) || qtyNum <= 0) continue;

    let unit: "ml" | "g" | "piece" = "piece";
    if (unitRaw === "ml") unit = "ml";
    else if (unitRaw === "g") unit = "g";
    else if (unitRaw === "unit" || unitRaw === "units" || unitRaw === "pc" || unitRaw === "piece") {
      unit = "piece";
    } else {
      continue;
    }

    if (/(cherry|wheel|slice|peel|olive|sprig|garnish|wedge)/i.test(cleanName)) {
      isGarnish = true;
    }

    const canonicalName = normalizeIngredientBase(cleanName);
    const mergeKey = `${normalizeName(canonicalName)}::${unit}`;
    const existing = merged.get(mergeKey);
    if (existing) {
      const nextQty = Number(existing.quantity) + qtyNum;
      existing.quantity = String(Math.round(nextQty * 10000) / 10000);
      existing.isGarnish = existing.isGarnish && isGarnish;
    } else {
      merged.set(mergeKey, {
        name: canonicalName,
        quantity: String(qtyNum),
        unit,
        isGarnish,
      });
    }
  }

  return {
    notes: noteParts.join(" | "),
    ingredients: Array.from(merged.values()),
  };
}

function toBaseUnitEnum(unit: "ml" | "g" | "piece"): BaseUnit {
  if (unit === "ml") return "ML";
  if (unit === "g") return "G";
  return "PIECE";
}

async function main() {
  const dbName = assertGuards();
  if (!fs.existsSync(FIXTURE_PATH)) {
    throw new Error(`Missing Hooch fixture: ${FIXTURE_PATH}`);
  }
  const rawRecipes = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8")) as RawHoochRecipe[];
  if (rawRecipes.length !== 26) {
    throw new Error(`Expected 26 Hooch recipes, got ${rawRecipes.length}`);
  }

  const prisma = new PrismaClient();
  const runId = crypto.randomUUID();
  const effDate = new Date("2026-12-01T00:00:00.000Z");

  const stats = {
    newItems: 0,
    reusedItems: 0,
    hoochProductsCreated: 0,
    hoochProductsExisting: 0,
    hoochRecipesCreated: 0,
    hoochRecipesExisting: 0,
    drinkLinksCreated: 0,
    drinkLinksExisting: 0,
    drinkLinksSkipped: 0,
  };

  try {
    const hoochOutlet = await prisma.outlet.findUnique({ where: { code: "HOOCH" } });
    if (!hoochOutlet) throw new Error("HOOCH outlet not found in database");

    const [existingItems, existingProducts, existingVariants, existingRecipes] = await Promise.all([
      prisma.item.findMany(),
      prisma.product.findMany(),
      prisma.productVariant.findMany(),
      prisma.recipe.findMany({ include: { versions: true } }),
    ]);

    const itemByCode = new Map(existingItems.map((i) => [i.code, i]));
    const itemByNormName = new Map(existingItems.map((i) => [normalizeName(i.name), i]));
    const productByCode = new Map(existingProducts.map((p) => [p.code, p]));
    const variantByCode = new Map(existingVariants.map((v) => [v.code, v]));
    const recipeByCode = new Map(existingRecipes.map((r) => [r.code, r]));

    const newItems: Prisma.ItemCreateManyInput[] = [];
    const newProducts: Prisma.ProductCreateManyInput[] = [];
    const newVariants: Prisma.ProductVariantCreateManyInput[] = [];
    const newRecipes: Prisma.RecipeCreateManyInput[] = [];
    const newVersions: Prisma.RecipeVersionCreateManyInput[] = [];
    const newLines: Prisma.RecipeLineCreateManyInput[] = [];

    // 1. Seed 26 Hooch cocktails & mocktails
    for (const raw of rawRecipes) {
      const { notes, ingredients } = parseHoochRecipe(raw);
      if (ingredients.length === 0) {
        throw new Error(`Hooch recipe ${raw.code} (${raw.name}) has 0 cleaned ingredients`);
      }

      const prodCode = `HOO-${raw.code}`;
      const varCode = `${prodCode}-STD`;
      const rcpCode = `RCP-${prodCode}`;

      let productId: string;
      const existingProd = productByCode.get(prodCode);
      if (!existingProd) {
        productId = crypto.randomUUID();
        newProducts.push({
          id: productId,
          code: prodCode,
          outletId: hoochOutlet.id,
          name: raw.name.trim(),
          category: raw.category === "MOCKTAIL" ? "Mocktail" : "Cocktail",
          saleUnit: "glass",
          stockMode: "RAW_CONSUMPTION",
          isSellable: true,
          isActive: true,
          isSample: true,
          importRunId: runId,
        });
        productByCode.set(prodCode, { id: productId, code: prodCode, outletId: hoochOutlet.id, name: raw.name.trim(), saleUnit: "glass" } as typeof existingProducts[number]);
        stats.hoochProductsCreated += 1;
      } else {
        productId = existingProd.id;
        stats.hoochProductsExisting += 1;
      }

      if (!variantByCode.has(varCode)) {
        const varId = crypto.randomUUID();
        newVariants.push({
          id: varId,
          productId,
          code: varCode,
          name: "Standard",
          channel: "ALL",
          isActive: true,
          isSample: true,
        });
        variantByCode.set(varCode, { id: varId, code: varCode } as typeof existingVariants[number]);
      }

      if (recipeByCode.has(rcpCode)) {
        stats.hoochRecipesExisting += 1;
        continue;
      }

      // Resolve or queue creation of ingredient Items (NO fabricated CostVersions!)
      const resolvedLines: Array<{
        itemId: string;
        quantity: Prisma.Decimal;
        unit: string;
        isOptionalGarnish: boolean;
      }> = [];

      const seenItemInRecipe = new Set<string>();
      for (const ing of ingredients) {
        const norm = normalizeName(ing.name);
        const mappedCode = EXISTING_ITEM_MAP[norm];
        let item = mappedCode ? itemByCode.get(mappedCode) : undefined;
        if (!item) {
          item = itemByNormName.get(norm);
        }
        if (!item) {
          const codeCandidate = `HOO-ING-${slugCode(ing.name)}`;
          item = itemByCode.get(codeCandidate);
          if (!item) {
            const newItemId = crypto.randomUUID();
            newItems.push({
              id: newItemId,
              code: codeCandidate,
              name: ing.name,
              category: guessBarCategory(ing.name, ing.isGarnish),
              baseUnit: toBaseUnitEnum(ing.unit),
              handlingMode: "PASS_THROUGH",
              storageType: ing.unit === "ml" ? "CHILLED" : "DRY",
              isActive: true,
              isSample: true,
              importRunId: runId,
            });
            item = { id: newItemId, code: codeCandidate, name: ing.name } as typeof existingItems[number];
            itemByCode.set(item.code, item);
            itemByNormName.set(norm, item);
            stats.newItems += 1;
          } else {
            stats.reusedItems += 1;
          }
        } else {
          stats.reusedItems += 1;
        }

        if (seenItemInRecipe.has(item.id)) {
          const prev = resolvedLines.find((l) => l.itemId === item!.id)!;
          prev.quantity = prev.quantity.plus(new Prisma.Decimal(ing.quantity));
          prev.isOptionalGarnish = prev.isOptionalGarnish && ing.isGarnish;
        } else {
          seenItemInRecipe.add(item.id);
          resolvedLines.push({
            itemId: item.id,
            quantity: new Prisma.Decimal(ing.quantity),
            unit: ing.unit,
            isOptionalGarnish: ing.isGarnish,
          });
        }
      }

      const rcpId = crypto.randomUUID();
      const rvId = crypto.randomUUID();
      newRecipes.push({
        id: rcpId,
        code: rcpCode,
        name: raw.name.trim(),
        recipeType: "BEVERAGE",
        productId,
        outletId: hoochOutlet.id,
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
        batchYieldQty: "1",
        batchYieldUnit: "glass",
        portionSizeQty: "1",
        saleableUnits: "1",
        notes: notes || null,
        isSample: true,
        importRunId: runId,
      });
      for (const rl of resolvedLines) {
        newLines.push({
          id: crypto.randomUUID(),
          recipeVersionId: rvId,
          itemId: rl.itemId,
          subRecipeId: null,
          quantity: rl.quantity,
          unit: rl.unit,
          isEdibleQty: false,
          prepYieldFraction: "1",
          isPackaging: false,
          isOptionalGarnish: rl.isOptionalGarnish,
        });
      }
      recipeByCode.set(rcpCode, { id: rcpId, code: rcpCode } as typeof existingRecipes[number]);
      stats.hoochRecipesCreated += 1;
    }

    // 2. Link existing unlinked drink products to their matching existing inventory items
    for (const link of DRINK_PRODUCT_ITEM_LINKS) {
      const product = productByCode.get(link.productCode);
      const item = itemByCode.get(link.itemCode);
      if (!product || !item) {
        stats.drinkLinksSkipped += 1;
        continue;
      }
      const rcpCode = `RCP-${product.code}`;
      if (recipeByCode.has(rcpCode)) {
        stats.drinkLinksExisting += 1;
        continue;
      }
      const rcpId = crypto.randomUUID();
      const rvId = crypto.randomUUID();
      newRecipes.push({
        id: rcpId,
        code: rcpCode,
        name: product.name,
        recipeType: "BEVERAGE",
        productId: product.id,
        outletId: product.outletId,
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
        batchYieldQty: "1",
        batchYieldUnit: product.saleUnit || "bottle",
        portionSizeQty: "1",
        saleableUnits: "1",
        notes: "Auto-linked beverage inventory item",
        isSample: true,
        importRunId: runId,
      });
      newLines.push({
        id: crypto.randomUUID(),
        recipeVersionId: rvId,
        itemId: item.id,
        subRecipeId: null,
        quantity: new Prisma.Decimal(link.quantity),
        unit: link.unit,
        isEdibleQty: false,
        prepYieldFraction: "1",
        isPackaging: false,
        isOptionalGarnish: false,
      });
      recipeByCode.set(rcpCode, { id: rcpId, code: rcpCode } as typeof existingRecipes[number]);
      stats.drinkLinksCreated += 1;
    }

    // Commit in batched creates inside a single transaction (fast & atomic)
    await prisma.$transaction(
      async (tx) => {
        if (newItems.length > 0) await tx.item.createMany({ data: newItems, skipDuplicates: true });
        if (newProducts.length > 0) await tx.product.createMany({ data: newProducts, skipDuplicates: true });
        if (newVariants.length > 0) await tx.productVariant.createMany({ data: newVariants, skipDuplicates: true });
        if (newRecipes.length > 0) await tx.recipe.createMany({ data: newRecipes, skipDuplicates: true });
        if (newVersions.length > 0) await tx.recipeVersion.createMany({ data: newVersions, skipDuplicates: true });
        if (newLines.length > 0) await tx.recipeLine.createMany({ data: newLines, skipDuplicates: true });
      },
      { timeout: 60_000, maxWait: 20_000 },
    );

    console.log(`HOOCH_AND_DRINKS_SEED_OK db=${dbName}`);
    console.log(JSON.stringify(stats, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
