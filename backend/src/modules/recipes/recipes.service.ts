import crypto from "node:crypto";
import { Decimal, ErrorCode } from "@oysta/shared";
import type { PrismaClient, RecipeType } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import type { AuthContext } from "../auth/auth.service.js";
import { computeRecipeCost } from "../costing/costing.service.js";

/**
 * DFS cycle detection on sub-recipe BOM graph.
 */
export function detectRecipeCycle(
  rootRecipeId: string,
  adjacency: Map<string, string[]>,
): boolean {
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function dfs(node: string): boolean {
    if (visiting.has(node)) return true;
    if (visited.has(node)) return false;
    visiting.add(node);
    for (const next of adjacency.get(node) ?? []) {
      if (dfs(next)) return true;
    }
    visiting.delete(node);
    visited.add(node);
    return false;
  }

  return dfs(rootRecipeId);
}

export async function createRecipeVersion(
  input: {
    code: string;
    name: string;
    recipeType: RecipeType;
    productId?: string;
    outletId?: string;
    effectiveFrom: string;
    batchYieldQty: string;
    batchYieldUnit: string;
    portionSizeQty?: string;
    saleableUnits: string;
    notes?: string;
    lines: Array<{
      itemId?: string;
      subRecipeId?: string;
      quantity: string;
      unit: string;
      isEdibleQty?: boolean;
      prepYieldFraction?: string;
      isPackaging?: boolean;
      isOptionalGarnish?: boolean;
    }>;
  },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  if (input.lines.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Recipe must have at least one line");
  }

  // Duplicate component guard
  const seenKeys = new Set<string>();
  for (const line of input.lines) {
    if (new Decimal(line.quantity).lte(0)) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Recipe line quantity must be positive");
    }
    const key = line.itemId ? `item:${line.itemId}:${line.isPackaging ? "pkg" : "ing"}` : `sub:${line.subRecipeId}`;
    if (seenKeys.has(key)) {
      throw new AppError(400, ErrorCode.DUPLICATE, `Duplicate recipe component: ${key}`);
    }
    seenKeys.add(key);
  }

  return db.$transaction(async (tx) => {
    let recipe = await tx.recipe.findUnique({ where: { code: input.code.trim().toUpperCase() } });
    if (!recipe) {
      recipe = await tx.recipe.create({
        data: {
          id: crypto.randomUUID(),
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          recipeType: input.recipeType,
          productId: input.productId ?? null,
          outletId: input.outletId ?? null,
          createdById: auth.userId,
        },
      });
    }

    // Cycle check for any sub-recipes
    const subIds = input.lines.map((l) => l.subRecipeId).filter((v): v is string => Boolean(v));
    if (subIds.length > 0) {
      const adj = new Map<string, string[]>([[recipe.id, subIds]]);
      const allLines = await tx.recipeLine.findMany({
        where: { subRecipeId: { not: null } },
        include: { recipeVersion: true },
      });
      for (const rl of allLines) {
        if (!rl.subRecipeId) continue;
        const list = adj.get(rl.recipeVersion.recipeId) ?? [];
        list.push(rl.subRecipeId);
        adj.set(rl.recipeVersion.recipeId, list);
      }
      if (detectRecipeCycle(recipe.id, adj)) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Cyclic sub-recipe reference rejected");
      }
    }

    const lastVersion = await tx.recipeVersion.findFirst({
      where: { recipeId: recipe.id },
      orderBy: { versionNumber: "desc" },
    });

    const version = await tx.recipeVersion.create({
      data: {
        id: crypto.randomUUID(),
        recipeId: recipe.id,
        versionNumber: (lastVersion?.versionNumber ?? 0) + 1,
        status: "DRAFT",
        effectiveFrom: new Date(input.effectiveFrom),
        batchYieldQty: input.batchYieldQty,
        batchYieldUnit: input.batchYieldUnit,
        portionSizeQty: input.portionSizeQty ?? "1",
        saleableUnits: input.saleableUnits,
        notes: input.notes ?? null,
        createdById: auth.userId,
        lines: {
          create: input.lines.map((l) => ({
            id: crypto.randomUUID(),
            itemId: l.itemId ?? null,
            subRecipeId: l.subRecipeId ?? null,
            quantity: l.quantity,
            unit: l.unit,
            isEdibleQty: l.isEdibleQty ?? false,
            prepYieldFraction: l.prepYieldFraction ?? "1",
            isPackaging: l.isPackaging ?? false,
            isOptionalGarnish: l.isOptionalGarnish ?? false,
            createdById: auth.userId,
          })),
        },
      },
      include: { lines: true },
    });

    return version;
  });
}

export async function publishRecipeVersion(
  versionId: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const version = await tx.recipeVersion.findUnique({
      where: { id: versionId },
      include: { lines: true, recipe: true },
    });
    if (!version) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "Recipe version not found");
    }
    if (version.createdById === auth.userId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, "Recipe author cannot approve/publish their own version");
    }

    // Verify all raw item lines have approved CostVersion (UNCOSTED blocks publishing)
    const costingInputs = [];
    for (const line of version.lines) {
      if (line.itemId) {
        const latestCost = await tx.costVersion.findFirst({
          where: { itemId: line.itemId, status: "APPROVED" },
          orderBy: { effectiveFrom: "desc" },
        });
        costingInputs.push({
          itemId: line.itemId,
          unitCostPerBase: latestCost ? new Decimal(latestCost.unitCostPerBase.toString()) : null,
          quantity: line.quantity.toString(),
          isEdibleQty: line.isEdibleQty,
          prepYieldFraction: line.prepYieldFraction.toString(),
          isPackaging: line.isPackaging,
        });
      }
    }

    const costEval = computeRecipeCost(costingInputs, version.saleableUnits.toString());
    if (costEval.status === "UNCOSTED") {
      throw new AppError(
        400,
        ErrorCode.UNCOSTED,
        `Cannot publish UNCOSTED recipe: ${costEval.missingInputs.join("; ")}`,
      );
    }

    const published = await tx.recipeVersion.update({
      where: { id: versionId },
      data: {
        status: "PUBLISHED",
        approvedById: auth.userId,
        publishedAt: new Date(),
      },
    });

    await recordAuditEvent(
      {
        actorId: auth.userId,
        action: "RECIPE_PUBLISHED",
        entityType: "RecipeVersion",
        entityId: versionId,
        afterJson: { unitCost: costEval.unitCost, batchCost: costEval.batchCost },
      },
      tx,
    );

    return { version: published, costing: costEval };
  });
}

function getTodayAccraDate(): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Accra",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return new Date(`${parts}T00:00:00.000Z`);
}

export async function getRecipeEditorCatalog(db: PrismaClient = prisma) {
  const [items, costVersions, batchRecipes, yieldRecords] = await Promise.all([
    db.item.findMany({
      where: { isActive: true },
      include: { stockBalances: true },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    db.costVersion.findMany({
      where: { status: { not: "SUPERSEDED" } },
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    }),
    db.recipe.findMany({
      where: { isActive: true, recipeType: "BATCH" },
      include: {
        versions: {
          where: { status: { not: "ARCHIVED" } },
          orderBy: { versionNumber: "desc" },
          include: { lines: true },
        },
      },
      orderBy: { name: "asc" },
    }),
    db.yieldRecord.findMany({ orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }] }),
  ]);

  const latestCostByItem = new Map<string, { unitCost: string; source: string; createdAt: Date }>();
  for (const cv of costVersions) {
    if (!latestCostByItem.has(cv.itemId)) {
      latestCostByItem.set(cv.itemId, {
        unitCost: cv.unitCostPerBase.toString(),
        source: cv.source,
        createdAt: cv.createdAt,
      });
    }
  }
  const latestYieldByItem = new Map<string, string>();
  for (const yr of yieldRecords) {
    if (!latestYieldByItem.has(yr.itemId)) {
      latestYieldByItem.set(yr.itemId, yr.yieldFraction.toString());
    }
  }

  const itemCostMap = new Map<string, Decimal>();
  const catalogItems = items.map((item) => {
    let weightedSum = new Decimal(0);
    let qtySum = new Decimal(0);
    let latestBalanceEventAt: Date | null = null;
    for (const bal of item.stockBalances) {
      const q = new Decimal(bal.bookQty.toString());
      const c = new Decimal(bal.avgUnitCost.toString());
      if (bal.lastEventAt && (!latestBalanceEventAt || bal.lastEventAt > latestBalanceEventAt)) {
        latestBalanceEventAt = bal.lastEventAt;
      }
      if (q.gt(0) && c.gt(0)) {
        weightedSum = weightedSum.plus(q.mul(c));
        qtySum = qtySum.plus(q);
      }
    }
    const latestCv = latestCostByItem.get(item.id);
    const isNewerManualCost =
      latestCv &&
      (latestCv.source === "MANUAL_ADJUSTMENT" || latestCv.source === "MANUAL_EDIT") &&
      (!latestBalanceEventAt || latestCv.createdAt > latestBalanceEventAt);

    const costStr = isNewerManualCost
      ? latestCv.unitCost
      : qtySum.gt(0)
        ? weightedSum.div(qtySum).toString()
        : (latestCv?.unitCost ?? null);

    const y = new Decimal(latestYieldByItem.get(item.id) ?? "1");
    const effYield = y.gt(0) && y.lte(1) ? y : new Decimal(1);
    const usableCostStr = costStr !== null ? new Decimal(costStr).div(effYield).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toFixed(6) : null;

    if (costStr !== null) {
      itemCostMap.set(item.id, new Decimal(costStr));
    }
    return {
      id: item.id,
      code: item.code,
      name: item.name,
      category: item.category,
      baseUnit: item.baseUnit,
      unitCostGhs: costStr ? new Decimal(costStr).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4) : null,
      yieldFraction: effYield.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString(),
      usableUnitCostGhs: usableCostStr,
    };
  });

  // Compute approximate batch unit costs (with cycle protection)
  const batchById = new Map(batchRecipes.map((b) => [b.id, b]));
  const batchUnitCost = new Map<string, Decimal | null>();
  const evalBatch = (id: string, seen: Set<string>): Decimal | null => {
    if (batchUnitCost.has(id)) return batchUnitCost.get(id)!;
    if (seen.has(id)) return null;
    const br = batchById.get(id);
    const rv = br?.versions.find((v) => v.status === "PUBLISHED") ?? br?.versions[0];
    if (!br || !rv || rv.lines.length === 0) {
      batchUnitCost.set(id, null);
      return null;
    }
    seen.add(id);
    let total = new Decimal(0);
    let ok = true;
    for (const l of rv.lines) {
      const qty = new Decimal(l.quantity.toString());
      if (l.itemId) {
        const raw = itemCostMap.get(l.itemId);
        if (!raw) {
          ok = false;
          break;
        }
        const y = new Decimal(latestYieldByItem.get(l.itemId) ?? "1");
        const effY = y.gt(0) && y.lte(1) ? y : new Decimal(1);
        total = total.plus(qty.mul(raw.div(effY)));
      } else if (l.subRecipeId) {
        const subC = evalBatch(l.subRecipeId, seen);
        if (!subC) {
          ok = false;
          break;
        }
        total = total.plus(qty.mul(subC));
      }
    }
    seen.delete(id);
    const yieldQty = new Decimal(rv.batchYieldQty.toString());
    const result = ok && yieldQty.gt(0) ? total.div(yieldQty) : null;
    batchUnitCost.set(id, result);
    return result;
  };

  const catalogBatches = batchRecipes.map((b) => {
    const rv = b.versions.find((v) => v.status === "PUBLISHED") ?? b.versions[0];
    const uc = evalBatch(b.id, new Set());
    return {
      id: b.id,
      code: b.code,
      name: b.name,
      batchYieldQty: rv?.batchYieldQty.toString() ?? "1",
      batchYieldUnit: rv?.batchYieldUnit ?? "g",
      unitCostGhs: uc ? uc.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4) : null,
    };
  });

  return { items: catalogItems, batchRecipes: catalogBatches };
}

export async function upsertProductRecipeAndPrice(
  productId: string,
  input: {
    variantId?: string;
    sellingPriceGhs?: string;
    notes?: string;
    reason?: string;
    lines: Array<{
      itemId?: string;
      subRecipeId?: string;
      quantity: string;
      unit: string;
      prepYieldFraction?: string;
      isPackaging?: boolean;
      isOptionalGarnish?: boolean;
    }>;
  },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  if (input.lines.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Recipe must have at least one ingredient or sub-recipe line");
  }

  const seenKeys = new Set<string>();
  for (const line of input.lines) {
    if (!line.itemId && !line.subRecipeId) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Each recipe line must reference an item or batch sub-recipe");
    }
    if (line.itemId && line.subRecipeId) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Recipe line cannot reference both an item and a sub-recipe");
    }
    if (new Decimal(line.quantity).lte(0)) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Recipe line quantity must be greater than 0");
    }
    const key = line.itemId
      ? `item:${line.itemId}:${line.isPackaging ? "pkg" : "ing"}`
      : `sub:${line.subRecipeId}`;
    if (seenKeys.has(key)) {
      throw new AppError(400, ErrorCode.DUPLICATE, `Duplicate recipe component: ${key}`);
    }
    seenKeys.add(key);
  }

  const product = await db.product.findUnique({
    where: { id: productId },
    include: { variants: { where: { isActive: true } } },
  });
  if (!product) {
    throw new AppError(404, ErrorCode.NOT_FOUND, "Product not found");
  }

  const isBeverage = /^(cocktail|mocktail|drinks)/i.test(product.category);
  const recipeCode = `RCP-${product.code}`;

  return db.$transaction(async (tx) => {
    let recipe = await tx.recipe.findFirst({
      where: {
        OR: [{ productId: product.id }, { code: recipeCode }],
      },
      include: {
        versions: {
          where: { status: { not: "ARCHIVED" } },
          orderBy: { versionNumber: "desc" },
        },
      },
    });

    const isNewRecipe = !recipe;
    if (!recipe) {
      recipe = await tx.recipe.create({
        data: {
          id: crypto.randomUUID(),
          code: recipeCode,
          name: product.name,
          recipeType: isBeverage ? "BEVERAGE" : "DISH",
          productId: product.id,
          outletId: product.outletId,
          isActive: true,
          isSample: false,
          createdById: auth.userId,
        },
        include: { versions: true },
      });
    } else if (!recipe.productId) {
      recipe = await tx.recipe.update({
        where: { id: recipe.id },
        data: { productId: product.id, outletId: product.outletId },
        include: {
          versions: {
            where: { status: { not: "ARCHIVED" } },
            orderBy: { versionNumber: "desc" },
          },
        },
      });
    }

    // Cycle check for any sub-recipes
    const subIds = input.lines.map((l) => l.subRecipeId).filter((v): v is string => Boolean(v));
    if (subIds.length > 0) {
      const adj = new Map<string, string[]>([[recipe.id, subIds]]);
      const allSubLines = await tx.recipeLine.findMany({
        where: { subRecipeId: { not: null } },
        include: { recipeVersion: true },
      });
      for (const rl of allSubLines) {
        if (!rl.subRecipeId) continue;
        if (rl.recipeVersion.recipeId === recipe.id) continue;
        const list = adj.get(rl.recipeVersion.recipeId) ?? [];
        list.push(rl.subRecipeId);
        adj.set(rl.recipeVersion.recipeId, list);
      }
      if (detectRecipeCycle(recipe.id, adj)) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Cyclic sub-recipe reference rejected");
      }
    }

    const latestVersion = recipe.versions[0];
    let savedVersionId: string;

    const linesCreateData = input.lines.map((l) => ({
      id: crypto.randomUUID(),
      itemId: l.itemId ?? null,
      subRecipeId: l.subRecipeId ?? null,
      quantity: new Decimal(l.quantity).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
      unit: l.unit.trim(),
      isEdibleQty: false,
      prepYieldFraction: l.prepYieldFraction
        ? new Decimal(l.prepYieldFraction).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString()
        : "1",
      isPackaging: l.isPackaging ?? false,
      isOptionalGarnish: l.isOptionalGarnish ?? false,
      createdById: auth.userId,
    }));

    if (!latestVersion || latestVersion.status === "PUBLISHED") {
      const nextVersionNum = (latestVersion?.versionNumber ?? 0) + 1;
      const created = await tx.recipeVersion.create({
        data: {
          id: crypto.randomUUID(),
          recipeId: recipe.id,
          versionNumber: nextVersionNum,
          status: "DRAFT",
          effectiveFrom: getTodayAccraDate(),
          batchYieldQty: "1",
          batchYieldUnit: product.saleUnit || "portion",
          portionSizeQty: "1",
          saleableUnits: "1",
          notes: input.notes ?? latestVersion?.notes ?? null,
          isSample: false,
          createdById: auth.userId,
          lines: { create: linesCreateData },
        },
      });
      savedVersionId = created.id;
    } else {
      await tx.recipeLine.deleteMany({ where: { recipeVersionId: latestVersion.id } });
      await tx.recipeVersion.update({
        where: { id: latestVersion.id },
        data: {
          notes: input.notes !== undefined ? input.notes : latestVersion.notes,
          lines: { create: linesCreateData },
        },
      });
      savedVersionId = latestVersion.id;
    }

    let updatedPrice: string | null = null;
    if (input.sellingPriceGhs !== undefined && input.sellingPriceGhs.trim() !== "") {
      const priceDec = new Decimal(input.sellingPriceGhs);
      if (priceDec.lte(0)) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Selling price must be greater than 0");
      }
      const targetVariant = input.variantId
        ? product.variants.find((v) => v.id === input.variantId)
        : product.variants[0];
      if (!targetVariant) {
        throw new AppError(404, ErrorCode.NOT_FOUND, "Product variant not found");
      }
      const roundedPrice = priceDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString();
      await tx.productPriceVersion.create({
        data: {
          id: crypto.randomUUID(),
          variantId: targetVariant.id,
          grossPrice: roundedPrice,
          netPrice: roundedPrice,
          effectiveFrom: getTodayAccraDate(),
          isSample: false,
          createdById: auth.userId,
        },
      });
      updatedPrice = priceDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
    }

    await recordAuditEvent(
      {
        actorId: auth.userId,
        action: isNewRecipe ? "RECIPE_LINKED" : "RECIPE_UPDATED",
        entityType: "Recipe",
        entityId: recipe.id,
        afterJson: {
          productId: product.id,
          recipeCode: recipe.code,
          recipeVersionId: savedVersionId,
          lineCount: input.lines.length,
          sellingPriceGhs: updatedPrice,
        },
        reason: input.reason ?? "Recipe / price update",
      },
      tx,
    );

    return {
      recipeId: recipe.id,
      recipeCode: recipe.code,
      recipeVersionId: savedVersionId,
      lineCount: input.lines.length,
      sellingPriceGhs: updatedPrice,
      outletId: product.outletId,
    };
  });
}

export async function updateVariantSellingPrice(
  variantId: string,
  input: { sellingPriceGhs: string; reason?: string },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  let priceDec: Decimal;
  try {
    priceDec = new Decimal(input.sellingPriceGhs.trim());
  } catch {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Invalid selling price");
  }
  if (!priceDec.isFinite() || priceDec.lte(0)) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Selling price must be greater than 0");
  }

  return db.$transaction(async (tx) => {
    const variant = await tx.productVariant.findUnique({
      where: { id: variantId },
      include: {
        product: true,
        prices: { orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }], take: 1 },
      },
    });
    if (!variant) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "Product variant not found");
    }

    const previousPrice = variant.prices[0]?.netPrice?.toString() ?? "0";
    const roundedPrice = priceDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString();

    await tx.productPriceVersion.create({
      data: {
        id: crypto.randomUUID(),
        variantId: variant.id,
        grossPrice: roundedPrice,
        netPrice: roundedPrice,
        effectiveFrom: getTodayAccraDate(),
        isSample: false,
        createdById: auth.userId,
      },
    });

    await recordAuditEvent(
      {
        actorId: auth.userId,
        action: "PRODUCT_PRICE_UPDATED",
        entityType: "ProductVariant",
        entityId: variant.id,
        beforeJson: { netPrice: previousPrice },
        afterJson: { netPrice: roundedPrice, productCode: variant.product.code, variantCode: variant.code },
        reason: input.reason ?? "Selling price update from CEO Command Center",
      },
      tx,
    );

    return {
      variantId: variant.id,
      productId: variant.productId,
      sellingPriceGhs: priceDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    };
  });
}
