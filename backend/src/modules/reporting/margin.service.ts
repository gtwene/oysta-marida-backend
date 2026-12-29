import { Decimal, roundCurrency } from "@oysta/shared";
import type { PricingMethod, PrismaClient } from "@prisma/client";
import { evaluateMenuPricing, type MenuCostStatus } from "../costing/costing.service.js";

export interface RecipeBreakdownLine {
  id: string;
  kind: "ITEM" | "BATCH";
  itemId: string | null;
  subRecipeId: string | null;
  code: string;
  name: string;
  quantity: string;
  unit: string;
  prepYieldFraction: string;
  unitCostGhs: string | null;
  lineCostGhs: string | null;
  isPackaging: boolean;
  isOptionalGarnish: boolean;
  costStatus: "COSTED" | "UNCOSTED";
  subLines?: RecipeBreakdownLine[];
}

export interface ExecutiveMarginRow {
  productId: string;
  variantId: string;
  code: string;
  productCode: string;
  outlet: string;
  outletName: string;
  category: string;
  item: string;
  sellingPriceGhs: string;
  ingredientCostGhs: string | null;
  packagingCostGhs: string;
  totalCostGhs: string | null;
  gpPerUnitGhs: string | null;
  gpPct: string | null;
  foodCostPct: string | null;
  suggestedPriceGhs: string | null;
  status: MenuCostStatus;
  rawStatus?: MenuCostStatus;
  marginVerified?: boolean;
  marginVerifiedBy?: string | null;
  marginVerifiedAt?: string | null;
  isSample: boolean;
  recipeId: string | null;
  recipeCode: string | null;
  recipeStatus: "PUBLISHED" | "DRAFT_SAMPLE" | "DRAFT" | "NO_RECIPE";
  recipeNotes: string | null;
  ingredientCount: number;
  missingCostItems: string[];
  recipeLines: RecipeBreakdownLine[];
}

export interface MarginOutletInput {
  id: string;
  code: string;
  name: string;
  pricingMethod: PricingMethod;
  targetCostPct: string;
  minCashMargin: string;
}

export interface MarginItemInput {
  id: string;
  code: string;
  name: string;
  baseUnit: string;
  effectiveUnitCost: string | null; // null => UNCOSTED
  yieldFraction: string | null; // null => 1
}

export interface MarginRecipeLineInput {
  id: string;
  itemId: string | null;
  subRecipeId: string | null;
  quantity: string;
  unit: string;
  prepYieldFraction: string;
  isPackaging: boolean;
  isOptionalGarnish: boolean;
}

export interface MarginRecipeInput {
  id: string;
  code: string;
  name: string;
  recipeType: "BATCH" | "DISH" | "BEVERAGE";
  productId: string | null;
  status: "PUBLISHED" | "DRAFT_SAMPLE" | "DRAFT" | "SUBMITTED" | "ARCHIVED";
  notes: string | null;
  batchYieldQty: string;
  saleableUnits: string;
  lines: MarginRecipeLineInput[];
}

export interface MarginProductInput {
  id: string;
  code: string;
  outletId: string;
  name: string;
  category: string;
  isSample: boolean;
  variants: Array<{
    id: string;
    code: string;
    name: string;
    netPrice: string;
  }>;
}

export interface MarginApprovalSnapshot {
  sellingPriceGhs: string;
  totalCostGhs: string;
  originalStatus: string;
  approvedBy: string;
  approvedAt: string;
}

export interface ComputeMarginsInput {
  outlets: MarginOutletInput[];
  items: MarginItemInput[];
  recipes: MarginRecipeInput[];
  products: MarginProductInput[];
  approvedMargins?: Map<string, MarginApprovalSnapshot>;
}

const MAX_RECIPE_DEPTH = 4;

function formatQty(value: Decimal): string {
  if (value.isInteger()) return value.toFixed(0);
  const s = value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString();
  return s;
}

interface BeverageScaleResult {
  factor: Decimal;
  displayQty?: string;
  displayUnit?: string;
}

export function getBeverageScaleFactor(
  recipeType: MarginRecipeInput["recipeType"],
  variantCode: string,
  lineUnit: string,
  lineQty: string,
): BeverageScaleResult {
  const one: BeverageScaleResult = { factor: new Decimal(1) };
  if (recipeType !== "BEVERAGE") return one;

  const unitLower = lineUnit.trim().toLowerCase();
  const isBottleUnit =
    unitLower === "piece" || unitLower === "bottle" || unitLower === "btl" || unitLower === "pc";
  const isMlUnit = unitLower === "ml";
  const baseQty = new Decimal(lineQty || "1");

  const mlScale = (targetMl: number): BeverageScaleResult => {
    const targetDec = new Decimal(targetMl);
    if (isBottleUnit) {
      return { factor: targetDec.div(750), displayQty: String(targetMl), displayUnit: "ml" };
    }
    if (isMlUnit && baseQty.gt(0)) {
      return { factor: targetDec.div(baseQty), displayQty: String(targetMl), displayUnit: "ml" };
    }
    return one;
  };

  if (variantCode.endsWith("-GLS") || variantCode.endsWith("-GLS175")) return mlScale(175);
  if (variantCode.endsWith("-GLS250")) return mlScale(250);
  if (variantCode.endsWith("-SHOT") || variantCode.endsWith("-SHOT30")) return mlScale(30);
  if (variantCode.endsWith("-DBL") || variantCode.endsWith("-DBL60")) return mlScale(60);
  if (variantCode.endsWith("-BTL")) {
    if (isMlUnit && baseQty.gt(0)) return mlScale(750);
    return one;
  }
  if (variantCode.endsWith("-HALF")) {
    return { factor: new Decimal("0.5") };
  }

  const customMatch = variantCode.match(/-(\d+(?:\.\d+)?)ML$/i);
  if (customMatch) {
    const ml = Number(customMatch[1]);
    if (Number.isFinite(ml) && ml > 0) return mlScale(ml);
  }

  return one;
}

function normalizeRecipeStatus(
  status: MarginRecipeInput["status"],
): "PUBLISHED" | "DRAFT_SAMPLE" | "DRAFT" {
  if (status === "PUBLISHED") return "PUBLISHED";
  if (status === "DRAFT_SAMPLE") return "DRAFT_SAMPLE";
  return "DRAFT";
}

interface BatchEvalResult {
  unitCostPerBase: Decimal | null;
  batchCost: Decimal | null;
  lines: RecipeBreakdownLine[];
  missingInputs: string[];
}

function evaluateRecipeLines(
  recipe: MarginRecipeInput,
  scaleFactor: Decimal,
  depth: number,
  itemById: Map<string, MarginItemInput>,
  recipeById: Map<string, MarginRecipeInput>,
  batchCache: Map<string, BatchEvalResult>,
  visiting: Set<string>,
): {
  lines: RecipeBreakdownLine[];
  ingredientCost: Decimal;
  packagingCost: Decimal;
  missingInputs: string[];
} {
  const breakdown: RecipeBreakdownLine[] = [];
  let ingredientCost = new Decimal(0);
  let packagingCost = new Decimal(0);
  const missingInputs: string[] = [];

  for (const line of recipe.lines) {
    const qty = new Decimal(line.quantity).mul(scaleFactor);

    if (line.subRecipeId) {
      const subRecipe = recipeById.get(line.subRecipeId);
      if (!subRecipe) {
        if (!line.isOptionalGarnish) missingInputs.push(`Missing sub-recipe (${line.subRecipeId})`);
        breakdown.push({
          id: line.id,
          kind: "BATCH",
          itemId: null,
          subRecipeId: line.subRecipeId,
          code: "UNKNOWN",
          name: "Unknown Sub-Recipe",
          quantity: formatQty(qty),
          unit: line.unit,
          prepYieldFraction: "1",
          unitCostGhs: null,
          lineCostGhs: null,
          isPackaging: line.isPackaging,
          isOptionalGarnish: line.isOptionalGarnish,
          costStatus: "UNCOSTED",
          subLines: [],
        });
        continue;
      }

      const subEval = evaluateBatch(subRecipe, depth + 1, itemById, recipeById, batchCache, visiting);
      const subUnitCost = subEval.unitCostPerBase;

      // Scale nested subLines by (qty / subRecipe.batchYieldQty) for display context if needed
      if (subUnitCost === null) {
        if (!line.isOptionalGarnish) {
          const reason =
            subEval.missingInputs.length > 0
              ? `${subRecipe.name} (${subEval.missingInputs.slice(0, 2).join(", ")})`
              : subRecipe.name;
          missingInputs.push(reason);
        }
        breakdown.push({
          id: line.id,
          kind: "BATCH",
          itemId: null,
          subRecipeId: subRecipe.id,
          code: subRecipe.code,
          name: subRecipe.name,
          quantity: formatQty(qty),
          unit: line.unit,
          prepYieldFraction: "1",
          unitCostGhs: null,
          lineCostGhs: null,
          isPackaging: line.isPackaging,
          isOptionalGarnish: line.isOptionalGarnish,
          costStatus: "UNCOSTED",
          subLines: depth < MAX_RECIPE_DEPTH ? subEval.lines : [],
        });
        continue;
      }

      const lineCost = qty.mul(subUnitCost);
      if (line.isPackaging) packagingCost = packagingCost.plus(lineCost);
      else ingredientCost = ingredientCost.plus(lineCost);

      breakdown.push({
        id: line.id,
        kind: "BATCH",
        itemId: null,
        subRecipeId: subRecipe.id,
        code: subRecipe.code,
        name: subRecipe.name,
        quantity: formatQty(qty),
        unit: line.unit,
        prepYieldFraction: "1",
        unitCostGhs: subUnitCost.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toFixed(6),
        lineCostGhs: roundCurrency(lineCost).toFixed(2),
        isPackaging: line.isPackaging,
        isOptionalGarnish: line.isOptionalGarnish,
        costStatus: "COSTED",
        subLines: depth < MAX_RECIPE_DEPTH ? subEval.lines : [],
      });
      continue;
    }

    if (line.itemId) {
      const item = itemById.get(line.itemId);
      if (!item) {
        if (!line.isOptionalGarnish) missingInputs.push(`Missing item (${line.itemId})`);
        breakdown.push({
          id: line.id,
          kind: "ITEM",
          itemId: line.itemId,
          subRecipeId: null,
          code: "UNKNOWN",
          name: "Unknown Item",
          quantity: formatQty(qty),
          unit: line.unit,
          prepYieldFraction: line.prepYieldFraction,
          unitCostGhs: null,
          lineCostGhs: null,
          isPackaging: line.isPackaging,
          isOptionalGarnish: line.isOptionalGarnish,
          costStatus: "UNCOSTED",
        });
        continue;
      }

      const lineYield = new Decimal(line.prepYieldFraction || "1");
      const itemYield = item.yieldFraction ? new Decimal(item.yieldFraction) : new Decimal(1);
      // Use line yield if explicitly < 1; otherwise use item YieldRecord. Never apply twice.
      const effectiveYield =
        lineYield.gt(0) && lineYield.lt(1)
          ? lineYield
          : itemYield.gt(0) && itemYield.lte(1)
            ? itemYield
            : new Decimal(1);

      if (item.effectiveUnitCost === null) {
        if (!line.isOptionalGarnish) missingInputs.push(item.name);
        breakdown.push({
          id: line.id,
          kind: "ITEM",
          itemId: item.id,
          subRecipeId: null,
          code: item.code,
          name: item.name,
          quantity: formatQty(qty),
          unit: line.unit,
          prepYieldFraction: effectiveYield.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString(),
          unitCostGhs: null,
          lineCostGhs: null,
          isPackaging: line.isPackaging,
          isOptionalGarnish: line.isOptionalGarnish,
          costStatus: "UNCOSTED",
        });
        continue;
      }

      const rawUnitCost = new Decimal(item.effectiveUnitCost);
      const usableUnitCost = rawUnitCost.div(effectiveYield);
      const lineCost = qty.mul(usableUnitCost);

      if (line.isPackaging) packagingCost = packagingCost.plus(lineCost);
      else ingredientCost = ingredientCost.plus(lineCost);

      breakdown.push({
        id: line.id,
        kind: "ITEM",
        itemId: item.id,
        subRecipeId: null,
        code: item.code,
        name: item.name,
        quantity: formatQty(qty),
        unit: line.unit,
        prepYieldFraction: effectiveYield.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString(),
        unitCostGhs: usableUnitCost.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toFixed(6),
        lineCostGhs: roundCurrency(lineCost).toFixed(2),
        isPackaging: line.isPackaging,
        isOptionalGarnish: line.isOptionalGarnish,
        costStatus: "COSTED",
      });
    }
  }

  return { lines: breakdown, ingredientCost, packagingCost, missingInputs };
}

function evaluateBatch(
  recipe: MarginRecipeInput,
  depth: number,
  itemById: Map<string, MarginItemInput>,
  recipeById: Map<string, MarginRecipeInput>,
  batchCache: Map<string, BatchEvalResult>,
  visiting: Set<string>,
): BatchEvalResult {
  const cached = batchCache.get(recipe.id);
  if (cached) return cached;

  if (depth > MAX_RECIPE_DEPTH || visiting.has(recipe.id)) {
    return {
      unitCostPerBase: null,
      batchCost: null,
      lines: [],
      missingInputs: [`Cycle/depth limit in ${recipe.name}`],
    };
  }

  visiting.add(recipe.id);
  const evalRes = evaluateRecipeLines(
    recipe,
    new Decimal(1),
    depth,
    itemById,
    recipeById,
    batchCache,
    visiting,
  );
  visiting.delete(recipe.id);

  const yieldQty = new Decimal(recipe.batchYieldQty || "1");
  if (evalRes.missingInputs.length > 0 || yieldQty.lte(0)) {
    const res: BatchEvalResult = {
      unitCostPerBase: null,
      batchCost: null,
      lines: evalRes.lines,
      missingInputs:
        evalRes.missingInputs.length > 0
          ? evalRes.missingInputs
          : [`Invalid batch yield on ${recipe.name}`],
    };
    batchCache.set(recipe.id, res);
    return res;
  }

  const batchCost = evalRes.ingredientCost.plus(evalRes.packagingCost);
  const unitCostPerBase = batchCost.div(yieldQty);
  const res: BatchEvalResult = {
    unitCostPerBase,
    batchCost,
    lines: evalRes.lines,
    missingInputs: [],
  };
  batchCache.set(recipe.id, res);
  return res;
}

export function computeExecutiveMargins(input: ComputeMarginsInput): ExecutiveMarginRow[] {
  const outletById = new Map(input.outlets.map((o) => [o.id, o]));
  const itemById = new Map(input.items.map((i) => [i.id, i]));
  const recipeById = new Map(input.recipes.map((r) => [r.id, r]));
  const recipeByProductId = new Map<string, MarginRecipeInput>();

  for (const r of input.recipes) {
    if (!r.productId) continue;
    const prev = recipeByProductId.get(r.productId);
    if (!prev || (prev.status !== "PUBLISHED" && r.status === "PUBLISHED")) {
      recipeByProductId.set(r.productId, r);
    }
  }

  const batchCache = new Map<string, BatchEvalResult>();
  const rows: ExecutiveMarginRow[] = [];

  for (const product of input.products) {
    const outlet = outletById.get(product.outletId);
    const outletCode = outlet?.code ?? "UNASSIGNED";
    const outletName = outlet?.name ?? "Unassigned";
    const recipe = recipeByProductId.get(product.id) ?? null;

    for (const variant of product.variants) {
      const sellingPrice = new Decimal(variant.netPrice || "0");
      const itemLabel = variant.name === "Standard" ? product.name : `${product.name} (${variant.name})`;

      if (!recipe || recipe.lines.length === 0) {
        rows.push({
          productId: product.id,
          variantId: variant.id,
          code: variant.code,
          productCode: product.code,
          outlet: outletCode,
          outletName,
          category: product.category,
          item: itemLabel,
          sellingPriceGhs: roundCurrency(sellingPrice).toFixed(2),
          ingredientCostGhs: null,
          packagingCostGhs: "0.00",
          totalCostGhs: null,
          gpPerUnitGhs: null,
          gpPct: null,
          foodCostPct: null,
          suggestedPriceGhs: null,
          status: "UNCOSTED",
          isSample: product.isSample,
          recipeId: recipe?.id ?? null,
          recipeCode: recipe?.code ?? null,
          recipeStatus: recipe ? normalizeRecipeStatus(recipe.status) : "NO_RECIPE",
          recipeNotes: recipe?.notes ?? null,
          ingredientCount: 0,
          missingCostItems: ["No recipe linked yet"],
          recipeLines: [],
        });
        continue;
      }

      // Compute per-line scale factor for beverage variants (-GLS, -GLS250, -SHOT, -DBL, -BTL, -HALF, -<N>ML)
      const scaleByLineId = new Map<string, BeverageScaleResult>();
      const evalInputRecipe: MarginRecipeInput =
        recipe.recipeType === "BEVERAGE"
          ? {
              ...recipe,
              lines: recipe.lines.map((l) => {
                const scale = getBeverageScaleFactor(recipe.recipeType, variant.code, l.unit, l.quantity);
                scaleByLineId.set(l.id, scale);
                return {
                  ...l,
                  quantity: new Decimal(l.quantity).mul(scale.factor).toString(),
                };
              }),
            }
          : recipe;

      const evalRes = evaluateRecipeLines(
        evalInputRecipe,
        new Decimal(1),
        0,
        itemById,
        recipeById,
        batchCache,
        new Set([recipe.id]),
      );

      const displayLines = evalRes.lines.map((bl) => {
        const scale = scaleByLineId.get(bl.id);
        if (scale && scale.displayQty && scale.displayUnit) {
          return { ...bl, quantity: scale.displayQty, unit: scale.displayUnit };
        }
        return bl;
      });

      const saleableUnits = new Decimal(recipe.saleableUnits || "1");
      const divisor = saleableUnits.gt(0) ? saleableUnits : new Decimal(1);

      if (evalRes.missingInputs.length > 0) {
        rows.push({
          productId: product.id,
          variantId: variant.id,
          code: variant.code,
          productCode: product.code,
          outlet: outletCode,
          outletName,
          category: product.category,
          item: itemLabel,
          sellingPriceGhs: roundCurrency(sellingPrice).toFixed(2),
          ingredientCostGhs: null,
          packagingCostGhs: roundCurrency(evalRes.packagingCost.div(divisor)).toFixed(2),
          totalCostGhs: null,
          gpPerUnitGhs: null,
          gpPct: null,
          foodCostPct: null,
          suggestedPriceGhs: null,
          status: "UNCOSTED",
          isSample: product.isSample,
          recipeId: recipe.id,
          recipeCode: recipe.code,
          recipeStatus: normalizeRecipeStatus(recipe.status),
          recipeNotes: recipe.notes,
          ingredientCount: recipe.lines.length,
          missingCostItems: evalRes.missingInputs,
          recipeLines: displayLines,
        });
        continue;
      }

      const ingCostPerUnit = evalRes.ingredientCost.div(divisor);
      const packCostPerUnit = evalRes.packagingCost.div(divisor);
      const totalCostPerUnit = ingCostPerUnit.plus(packCostPerUnit);

      const targetCostPct = outlet ? new Decimal(outlet.targetCostPct) : new Decimal(35);
      const pricingMethod: PricingMethod = outlet?.pricingMethod ?? "COST_PLUS";
      const minCashMargin = outlet ? new Decimal(outlet.minCashMargin) : new Decimal(0);

      const suggestedFromTarget = targetCostPct.gt(0)
        ? roundCurrency(totalCostPerUnit.div(targetCostPct.div(100)).ceil()).toFixed(2)
        : null;

      if (sellingPrice.lte(0)) {
        rows.push({
          productId: product.id,
          variantId: variant.id,
          code: variant.code,
          productCode: product.code,
          outlet: outletCode,
          outletName,
          category: product.category,
          item: itemLabel,
          sellingPriceGhs: "0.00",
          ingredientCostGhs: roundCurrency(ingCostPerUnit).toFixed(2),
          packagingCostGhs: roundCurrency(packCostPerUnit).toFixed(2),
          totalCostGhs: roundCurrency(totalCostPerUnit).toFixed(2),
          gpPerUnitGhs: null,
          gpPct: null,
          foodCostPct: null,
          suggestedPriceGhs: suggestedFromTarget,
          status: "UNCOSTED",
          isSample: product.isSample,
          recipeId: recipe.id,
          recipeCode: recipe.code,
          recipeStatus: normalizeRecipeStatus(recipe.status),
          recipeNotes: recipe.notes,
          ingredientCount: recipe.lines.length,
          missingCostItems: ["Selling price not set yet"],
          recipeLines: displayLines,
        });
        continue;
      }

      const pricingEval = evaluateMenuPricing({
        unitCost: totalCostPerUnit,
        netSellingPrice: sellingPrice,
        pricingMethod,
        targetCostPct,
        minCashMargin,
      });

      const sellingPriceStr = roundCurrency(sellingPrice).toFixed(2);
      const totalCostStr = roundCurrency(totalCostPerUnit).toFixed(2);
      let effectiveStatus: MenuCostStatus = pricingEval.status;
      let marginVerified = false;
      let marginVerifiedBy: string | null = null;
      let marginVerifiedAt: string | null = null;
      if (pricingEval.status === "CHECK" || pricingEval.status === "WATCH") {
        const approval = input.approvedMargins?.get(variant.id);
        if (
          approval &&
          approval.sellingPriceGhs === sellingPriceStr &&
          approval.totalCostGhs === totalCostStr
        ) {
          effectiveStatus = "OK";
          marginVerified = true;
          marginVerifiedBy = approval.approvedBy;
          marginVerifiedAt = approval.approvedAt;
        }
      }

      rows.push({
        productId: product.id,
        variantId: variant.id,
        code: variant.code,
        productCode: product.code,
        outlet: outletCode,
        outletName,
        category: product.category,
        item: itemLabel,
        sellingPriceGhs: sellingPriceStr,
        ingredientCostGhs: roundCurrency(ingCostPerUnit).toFixed(2),
        packagingCostGhs: roundCurrency(packCostPerUnit).toFixed(2),
        totalCostGhs: totalCostStr,
        gpPerUnitGhs: pricingEval.standardGp,
        gpPct: pricingEval.gpPct,
        foodCostPct: pricingEval.foodCostPct,
        suggestedPriceGhs: pricingEval.suggestedNetPrice ?? suggestedFromTarget,
        status: effectiveStatus,
        rawStatus: pricingEval.status,
        marginVerified,
        marginVerifiedBy,
        marginVerifiedAt,
        isSample: product.isSample,
        recipeId: recipe.id,
        recipeCode: recipe.code,
        recipeStatus: normalizeRecipeStatus(recipe.status),
        recipeNotes: recipe.notes,
        ingredientCount: recipe.lines.length,
        missingCostItems: [],
        recipeLines: displayLines,
      });
    }
  }

  return rows;
}

export async function loadExecutiveMargins(
  db: PrismaClient,
  outletId?: string,
): Promise<ExecutiveMarginRow[]> {
  const [outlets, products, recipes, items, costVersions, yieldRecords, marginApprovals] = await Promise.all([
    db.outlet.findMany({ where: { isActive: true } }),
    db.product.findMany({
      where: { isActive: true, ...(outletId ? { outletId } : {}) },
      include: {
        variants: {
          where: { isActive: true },
          include: { prices: { orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }], take: 1 } },
        },
      },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    db.recipe.findMany({
      where: { isActive: true },
      include: {
        versions: {
          where: { status: { not: "ARCHIVED" } },
          orderBy: { versionNumber: "desc" },
          include: { lines: true },
        },
      },
    }),
    db.item.findMany({
      where: { isActive: true },
      include: { stockBalances: true },
    }),
    db.costVersion.findMany({
      where: { status: { not: "SUPERSEDED" } },
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    }),
    db.yieldRecord.findMany({
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    }),
    db.auditEvent.findMany({
      where: { action: "MARGIN_STATUS_APPROVED", entityType: "ProductVariant" },
      orderBy: { createdAt: "desc" },
      include: { actor: { select: { fullName: true, username: true } } },
    }),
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

  const itemInputs: MarginItemInput[] = items.map((item) => {
    let weightedCostSum = new Decimal(0);
    let weightedQtySum = new Decimal(0);
    let latestBalanceEventAt: Date | null = null;
    for (const bal of item.stockBalances) {
      const qty = new Decimal(bal.bookQty.toString());
      const avg = new Decimal(bal.avgUnitCost.toString());
      if (bal.lastEventAt && (!latestBalanceEventAt || bal.lastEventAt > latestBalanceEventAt)) {
        latestBalanceEventAt = bal.lastEventAt;
      }
      if (qty.gt(0) && avg.gt(0)) {
        weightedCostSum = weightedCostSum.plus(qty.mul(avg));
        weightedQtySum = weightedQtySum.plus(qty);
      }
    }

    const latestCv = latestCostByItem.get(item.id);
    const isNewerManualCost =
      latestCv &&
      (latestCv.source === "MANUAL_ADJUSTMENT" || latestCv.source === "MANUAL_EDIT") &&
      (!latestBalanceEventAt || latestCv.createdAt > latestBalanceEventAt);

    const effectiveUnitCost = isNewerManualCost
      ? latestCv.unitCost
      : weightedQtySum.gt(0)
        ? weightedCostSum.div(weightedQtySum).toString()
        : (latestCv?.unitCost ?? null);

    return {
      id: item.id,
      code: item.code,
      name: item.name,
      baseUnit: item.baseUnit,
      effectiveUnitCost,
      yieldFraction: latestYieldByItem.get(item.id) ?? null,
    };
  });

  const recipeInputs: MarginRecipeInput[] = [];
  for (const r of recipes) {
    const version =
      r.versions.find((v) => v.status === "PUBLISHED") ?? r.versions[0];
    if (!version) continue;
    recipeInputs.push({
      id: r.id,
      code: r.code,
      name: r.name,
      recipeType: r.recipeType,
      productId: r.productId,
      status: version.status,
      notes: version.notes ?? null,
      batchYieldQty: version.batchYieldQty.toString(),
      saleableUnits: version.saleableUnits.toString(),
      lines: version.lines.map((l) => ({
        id: l.id,
        itemId: l.itemId,
        subRecipeId: l.subRecipeId,
        quantity: l.quantity.toString(),
        unit: l.unit,
        prepYieldFraction: l.prepYieldFraction.toString(),
        isPackaging: l.isPackaging,
        isOptionalGarnish: l.isOptionalGarnish,
      })),
    });
  }

  const outletInputs: MarginOutletInput[] = outlets.map((o) => ({
    id: o.id,
    code: o.code,
    name: o.name,
    pricingMethod: o.pricingMethod,
    targetCostPct: o.targetCostPct.toString(),
    minCashMargin: o.minCashMargin.toString(),
  }));

  const productInputs: MarginProductInput[] = products.map((p) => ({
    id: p.id,
    code: p.code,
    outletId: p.outletId,
    name: p.name,
    category: p.category,
    isSample: p.isSample,
    variants: p.variants.map((v) => ({
      id: v.id,
      code: v.code,
      name: v.name,
      netPrice: v.prices[0]?.netPrice?.toString() ?? "0",
    })),
  }));

  const approvedMargins = new Map<string, MarginApprovalSnapshot>();
  for (const ev of marginApprovals) {
    if (!ev.entityId || approvedMargins.has(ev.entityId)) continue;
    const json = (ev.afterJson ?? {}) as Record<string, unknown>;
    if (typeof json.sellingPriceGhs !== "string" || typeof json.totalCostGhs !== "string") continue;
    approvedMargins.set(ev.entityId, {
      sellingPriceGhs: json.sellingPriceGhs,
      totalCostGhs: json.totalCostGhs,
      originalStatus: typeof json.originalStatus === "string" ? json.originalStatus : "CHECK",
      approvedBy:
        typeof json.approvedByName === "string"
          ? json.approvedByName
          : (ev.actor?.fullName ?? ev.actor?.username ?? "Manager"),
      approvedAt: typeof json.approvedAt === "string" ? json.approvedAt : ev.createdAt.toISOString(),
    });
  }

  return computeExecutiveMargins({
    outlets: outletInputs,
    items: itemInputs,
    recipes: recipeInputs,
    products: productInputs,
    approvedMargins,
  });
}
