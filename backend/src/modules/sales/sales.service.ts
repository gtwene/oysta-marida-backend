import crypto from "node:crypto";
import { Decimal, ErrorCode, roundCurrency } from "@oysta/shared";
import type { PrismaClient, RecipeType, SalesAccountingMode } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertLocationScope, assertOutletScope } from "../auth/auth.middleware.js";
import { resolveEffectiveAuthScope, type AuthContext } from "../auth/auth.service.js";
import { executeIdempotent } from "../ledger/idempotency.service.js";
import { postLedgerEntries } from "../ledger/ledger.service.js";
import { getBeverageScaleFactor } from "../reporting/margin.service.js";

const BEVERAGE_CATEGORY_RE = /drink|cocktail|mocktail|wine|spirit|beer|soda|water|juice|beverage/i;

export function isBeverageCategory(category: string): boolean {
  return BEVERAGE_CATEGORY_RE.test(category);
}

export interface SalesLineInput {
  variantId: string;
  quantitySold: string;
  discountAmount?: string;
  returnAmount?: string;
  voidAmount?: string;
  compAmount?: string;
  taxAmount?: string;
  netRevenue: string;
  recipeVersionId?: string;
  unitStandardCost?: string | null; // null => UNCOSTED
}

export interface SubmitSalesReportInput {
  requestId: string;
  outletId: string;
  locationId?: string;
  deductStock?: boolean;
  businessDate: string;
  shift: string;
  channel: string;
  reportRef: string;
  accountingMode?: SalesAccountingMode;
  reportedTotal: string;
  lines: SalesLineInput[];
}

export interface MissingIngredientInfo {
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit: string;
  requiredPerServing: string;
  availableQty: string;
  shortageQty: string;
}

export interface RequiredIngredientInfo {
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit: string;
  qtyPerServing: string;
  availableQty: string;
}

export async function listSalesCatalog(
  outletId: string | undefined,
  auth: AuthContext,
  db: PrismaClient = prisma,
  locationId?: string,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  if (outletId) assertOutletScope(effectiveAuth, outletId);
  if (locationId) assertLocationScope(effectiveAuth, locationId);

  const targetOutletIds = outletId
    ? [outletId]
    : effectiveAuth.hasGlobalScope
      ? undefined
      : effectiveAuth.outletIds;

  if (targetOutletIds && targetOutletIds.length === 0) {
    return [];
  }

  const canQueryOutlets = typeof db.outlet?.findMany === "function";
  const allOutlets = canQueryOutlets
    ? await db.outlet.findMany({
        where: { isActive: true },
        select: { id: true, code: true, name: true, parentOutletId: true },
      })
    : [];
  const outletMap = new Map(allOutlets.map((o) => [o.id, o]));

  const canQueryLocations = typeof db.location?.findMany === "function";
  const allLocations = canQueryLocations
    ? await db.location.findMany({
        where: { isActive: true },
        select: { id: true, code: true, name: true, outletId: true, stockStage: true },
      })
    : [];
  const locationById = new Map(allLocations.map((l) => [l.id, l]));

  const resolveStockLocationId = (productOutletId: string, inheritedFromParent: boolean): string | null => {
    if (locationId) {
      const explicitLoc = locationById.get(locationId);
      if (outletId || explicitLoc?.outletId === productOutletId) {
        return locationId;
      }
    }
    const targetOid = inheritedFromParent && outletId ? outletId : productOutletId;
    const sub3 = allLocations.find(
      (l) => l.outletId === targetOid && l.stockStage === "SUB_STORE_3_OPERATING",
    );
    if (sub3) return sub3.id;
    const fallback = allLocations.find((l) => l.outletId === targetOid);
    if (fallback) return fallback.id;
    return locationId ?? null;
  };

  const parentOutletIds = targetOutletIds
    ? Array.from(
        new Set(
          targetOutletIds
            .map((id) => outletMap.get(id)?.parentOutletId)
            .filter((pid): pid is string => Boolean(pid) && !targetOutletIds.includes(pid!)),
        ),
      )
    : [];

  const productInclude = {
    variants: {
      where: { isActive: true },
      include: { prices: { orderBy: { effectiveFrom: "desc" as const }, take: 1 } },
    },
    recipes: {
      where: { isActive: true },
      include: {
        versions: {
          orderBy: { versionNumber: "desc" as const },
          take: 1,
          include: { lines: true },
        },
      },
      take: 1,
    },
  };

  const primaryProducts = await db.product.findMany({
    where: {
      isActive: true,
      isSellable: true,
      ...(targetOutletIds ? { outletId: { in: targetOutletIds } } : {}),
    },
    include: productInclude,
    orderBy: [{ category: "asc" }, { name: "asc" }],
    take: 1000,
  });

  const parentProductsRaw =
    parentOutletIds.length > 0
      ? await db.product.findMany({
          where: {
            isActive: true,
            isSellable: true,
            outletId: { in: parentOutletIds },
          },
          include: productInclude,
          orderBy: [{ category: "asc" }, { name: "asc" }],
          take: 1000,
        })
      : [];

  const primaryNormNames = new Set(primaryProducts.map((p) => p.name.trim().toLowerCase()));
  const inheritedProducts = parentProductsRaw.filter(
    (p) => isBeverageCategory(p.category) && !primaryNormNames.has(p.name.trim().toLowerCase()),
  );

  const combined = [
    ...primaryProducts.map((p) => ({ product: p, inheritedFromParent: false })),
    ...inheritedProducts.map((p) => ({ product: p, inheritedFromParent: true })),
  ];

  // Collect 1-level sub-recipes
  const subRecipeIds = new Set<string>();
  for (const { product } of combined) {
    for (const rl of product.recipes[0]?.versions[0]?.lines ?? []) {
      if (rl.subRecipeId) subRecipeIds.add(rl.subRecipeId);
    }
  }
  const subRecipes =
    subRecipeIds.size > 0 && typeof db.recipe?.findMany === "function"
      ? await db.recipe.findMany({
          where: { id: { in: Array.from(subRecipeIds) } },
          include: {
            versions: {
              orderBy: { versionNumber: "desc" },
              take: 1,
              include: { lines: true },
            },
          },
        })
      : [];
  const subRecipeMap = new Map(subRecipes.map((sr) => [sr.id, sr]));

  // Load active items for recipe ingredient previews and direct finished-good mapping
  const canQueryItems = typeof db.item?.findMany === "function";
  const items = canQueryItems
    ? await db.item.findMany({
        where: { isActive: true },
        select: { id: true, code: true, name: true, baseUnit: true },
      })
    : [];
  const itemById = new Map(items.map((i) => [i.id, i]));
  const itemByCode = new Map(
    items
      .filter((i): i is typeof i & { code: string } => typeof i.code === "string" && i.code.length > 0)
      .map((i) => [i.code.toLowerCase(), i]),
  );
  const itemByName = new Map(items.map((i) => [i.name.trim().toLowerCase(), i]));

  // Resolve stock locations & batch-load StockBalances
  const resolvedLocByProduct = new Map<string, string | null>();
  const resolvedLocationIdSet = new Set<string>();
  for (const { product, inheritedFromParent } of combined) {
    const locId = resolveStockLocationId(product.outletId, inheritedFromParent);
    resolvedLocByProduct.set(product.id, locId);
    if (locId) resolvedLocationIdSet.add(locId);
  }
  const resolvedLocationIds = Array.from(resolvedLocationIdSet);

  const canQueryBalances = typeof db.stockBalance?.findMany === "function";
  const balanceMap = new Map<string, Decimal>();
  if (canQueryBalances && resolvedLocationIds.length > 0) {
    const balances = await db.stockBalance.findMany({
      where: { locationId: { in: resolvedLocationIds } },
      select: { itemId: true, locationId: true, usableQty: true },
    });
    for (const b of balances) {
      balanceMap.set(`${b.itemId}:${b.locationId}`, new Decimal(b.usableQty.toString()));
    }
  }

  return combined.map(({ product: p, inheritedFromParent }) => {
    const rcp = p.recipes[0] ?? null;
    const rcpVer = rcp?.versions[0] ?? null;
    const recipeType: RecipeType = (rcp as { recipeType?: RecipeType } | null)?.recipeType ?? "DISH";
    const outlet = outletMap.get(p.outletId);
    const stockLocId = resolvedLocByProduct.get(p.id) ?? null;

    const recipeIngredients = (rcpVer?.lines ?? [])
      .filter((rl) => Boolean(rl.itemId))
      .map((rl) => {
        const itm = rl.itemId ? itemById.get(rl.itemId) : undefined;
        const isOptional = Boolean(rl.isOptionalGarnish);
        const qtyDec = new Decimal(rl.quantity.toString());
        const hasBalanceCheck = canQueryBalances && Boolean(stockLocId) && Boolean(rl.itemId);
        const availDec =
          hasBalanceCheck && rl.itemId && stockLocId
            ? balanceMap.get(`${rl.itemId}:${stockLocId}`) ?? new Decimal(0)
            : null;
        return {
          itemId: rl.itemId ?? null,
          itemName: itm?.name ?? "Ingredient",
          quantity: qtyDec.toString(),
          unit: rl.unit,
          baseUnit: itm?.baseUnit ?? rl.unit,
          isOptionalGarnish: isOptional,
          availableQty: availDec ? availDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString() : null,
          isOutOfStock:
            !isOptional && availDec !== null
              ? (() => {
                  const batchYieldRaw = (rcpVer as { batchYieldQty?: Decimal.Value | null } | null)?.batchYieldQty;
                  const batchYield = batchYieldRaw ? new Decimal(batchYieldRaw.toString()) : new Decimal(1);
                  const factor = batchYield.gt(0) ? new Decimal(1).div(batchYield) : new Decimal(1);
                  return availDec.lt(qtyDec.mul(factor));
                })()
              : false,
        };
      });

    return {
      id: p.id,
      code: p.code,
      name: p.name,
      category: p.category,
      outletId: p.outletId,
      outletCode: outlet?.code ?? "",
      outletName: outlet?.name ?? "",
      inheritedFromParent,
      saleUnit: p.saleUnit,
      stockMode: p.stockMode,
      recipeVersionId: rcpVer?.id ?? null,
      recipeLineCount: rcpVer?.lines.length ?? 0,
      recipeType: rcp?.recipeType ?? null,
      recipeIngredients,
      variants: p.variants.map((v) => {
        const requiredByItem = new Map<string, Decimal>();
        const addReq = (itemId: string, qty: Decimal) => {
          if (qty.lte(0)) return;
          requiredByItem.set(itemId, (requiredByItem.get(itemId) ?? new Decimal(0)).plus(qty));
        };

        if (rcpVer && rcpVer.lines.length > 0) {
          const batchYieldRaw = (rcpVer as { batchYieldQty?: Decimal.Value | null }).batchYieldQty;
          const batchYield = batchYieldRaw ? new Decimal(batchYieldRaw.toString()) : new Decimal(1);
          const factor = batchYield.gt(0) ? new Decimal(1).div(batchYield) : new Decimal(1);
          for (const rl of rcpVer.lines) {
            if (Boolean(rl.isOptionalGarnish)) continue;
            const rawLineQty = new Decimal(rl.quantity.toString());
            const scale = getBeverageScaleFactor(
              recipeType,
              v.code,
              rl.unit ?? "",
              rawLineQty.toString(),
            );
            const lineQty = rawLineQty.mul(scale.factor).mul(factor);
            if (rl.itemId) {
              addReq(rl.itemId, lineQty);
            } else if (rl.subRecipeId) {
              const sr = subRecipeMap.get(rl.subRecipeId);
              const srVer = sr?.versions[0];
              if (srVer) {
                const srYield = new Decimal(srVer.batchYieldQty.toString());
                const srFactor = srYield.gt(0) ? lineQty.div(srYield) : lineQty;
                for (const srl of srVer.lines) {
                  if (Boolean((srl as { isOptionalGarnish?: boolean }).isOptionalGarnish)) continue;
                  if (srl.itemId) {
                    addReq(srl.itemId, new Decimal(srl.quantity.toString()).mul(srFactor));
                  }
                }
              }
            }
          }
        } else {
          const matchedItem =
            itemByName.get(p.name.trim().toLowerCase()) ??
            itemByCode.get(p.code.toLowerCase()) ??
            itemByCode.get(`dr-${p.name.split(" ")[0]?.toLowerCase() ?? ""}`);
          if (matchedItem) {
            addReq(matchedItem.id, new Decimal(1));
          }
        }

        const requiredIngredients: RequiredIngredientInfo[] = [];
        const missingIngredients: MissingIngredientInfo[] = [];
        let availableServings: number | null = null;
        let isOutOfStock = false;

        if (canQueryBalances && stockLocId && requiredByItem.size > 0) {
          let minServings = Number.POSITIVE_INFINITY;
          for (const [reqItemId, reqPerServing] of requiredByItem.entries()) {
            const itm = itemById.get(reqItemId);
            const usableQty = balanceMap.get(`${reqItemId}:${stockLocId}`) ?? new Decimal(0);
            const servingsForItem = usableQty.lte(0)
              ? 0
              : usableQty.div(reqPerServing).floor().toNumber();
            if (servingsForItem < minServings) {
              minServings = servingsForItem;
            }
            const itemCode = (itm as { code?: string } | undefined)?.code ?? "";
            const itemName = itm?.name ?? reqItemId;
            const baseUnit = itm?.baseUnit ?? "PIECE";
            const availStr = usableQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString();
            const reqStr = reqPerServing.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString();

            requiredIngredients.push({
              itemId: reqItemId,
              itemCode,
              itemName,
              baseUnit,
              qtyPerServing: reqStr,
              availableQty: availStr,
            });

            if (usableQty.lt(reqPerServing)) {
              missingIngredients.push({
                itemId: reqItemId,
                itemCode,
                itemName,
                baseUnit,
                requiredPerServing: reqStr,
                availableQty: availStr,
                shortageQty: reqPerServing.minus(usableQty).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
              });
            }
          }
          availableServings = Number.isFinite(minServings) ? Math.max(0, minServings) : 0;
          isOutOfStock = availableServings <= 0;
        }

        return {
          id: v.id,
          code: v.code,
          name: v.name,
          netPrice: v.prices[0]?.netPrice.toString() ?? "0.00",
          grossPrice: v.prices[0]?.grossPrice.toString() ?? "0.00",
          stockLocationId: stockLocId,
          availableServings,
          isOutOfStock,
          missingIngredients,
          requiredIngredients,
        };
      }),
    };
  });
}

export async function listSalesReports(auth: AuthContext, db: PrismaClient = prisma) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  const [reports, outlets] = await Promise.all([
    db.salesReport.findMany({
      where: effectiveAuth.hasGlobalScope ? {} : { outletId: { in: effectiveAuth.outletIds } },
      include: {
        lines: {
          select: {
            id: true,
            variantId: true,
            isUncosted: true,
            quantitySold: true,
            netRevenue: true,
          },
        },
      },
      orderBy: [{ businessDate: "desc" }, { createdAt: "desc" }],
      take: 100,
    }),
    db.outlet.findMany({ select: { id: true, code: true, name: true } }),
  ]);

  const variantIds = Array.from(
    new Set(reports.flatMap((r) => r.lines.map((l) => l.variantId).filter(Boolean))),
  );
  const canQueryVariants = variantIds.length > 0 && typeof db.productVariant?.findMany === "function";
  const variants = canQueryVariants
    ? await db.productVariant.findMany({
        where: { id: { in: variantIds } },
        select: {
          id: true,
          name: true,
          product: { select: { name: true, category: true } },
        },
      })
    : [];
  const variantMap = new Map(variants.map((v) => [v.id, v]));
  const outletMap = new Map(outlets.map((o) => [o.id, o]));

  return reports.map((r) => {
    const outlet = outletMap.get(r.outletId);
    const itemsSummary = r.lines.map((l) => {
      const v = variantMap.get(l.variantId);
      return {
        productName: v?.product.name ?? "Item",
        variantName: v?.name ?? "Standard",
        category: v?.product.category ?? "",
        quantitySold: new Decimal(l.quantitySold.toString()).toString(),
        netRevenue: roundCurrency(new Decimal(l.netRevenue?.toString() ?? "0")).toFixed(2),
      };
    });
    return {
      id: r.id,
      reportRef: r.reportRef,
      outletId: r.outletId,
      outletName: outlet?.name ?? r.outletId,
      outletCode: outlet?.code ?? "",
      businessDate: r.businessDate.toISOString().slice(0, 10),
      shift: r.shift,
      channel: r.channel,
      reportedTotal: r.reportedTotal.toString(),
      status: r.status,
      lineCount: r.lines.length,
      uncostedCount: r.lines.filter((l) => l.isUncosted).length,
      postedAt: r.postedAt?.toISOString() ?? null,
      itemsSummary,
    };
  });
}

/**
 * T05: Computes frozen standard GP at sale time; flags UNCOSTED rather than fabricating 100% GP.
 */
export function computeSaleLineSnapshot(line: SalesLineInput) {
  const qty = new Decimal(line.quantitySold);
  const netRev = new Decimal(line.netRevenue);

  if (line.unitStandardCost === null || line.unitStandardCost === undefined) {
    return {
      isUncosted: true,
      frozenUnitCost: null,
      frozenTotalCost: null,
      standardGp: null,
    };
  }

  const unitCost = new Decimal(line.unitStandardCost);
  const totalCost = roundCurrency(qty.mul(unitCost));
  const standardGp = roundCurrency(netRev.minus(totalCost));

  return {
    isUncosted: false,
    frozenUnitCost: unitCost.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
    frozenTotalCost: totalCost.toFixed(2),
    standardGp: standardGp.toFixed(2),
  };
}

export async function submitDailySalesReport(
  input: SubmitSalesReportInput,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  assertOutletScope(effectiveAuth, input.outletId);
  if (input.locationId) {
    assertLocationScope(effectiveAuth, input.locationId);
  }

  if (input.lines.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Sales report must contain at least one line");
  }

  // Validate report total matches sum of line netRevenue within GHS 0.01
  let lineSum = new Decimal(0);
  for (const l of input.lines) {
    lineSum = lineSum.plus(new Decimal(l.netRevenue));
  }
  const reported = new Decimal(input.reportedTotal);
  if (lineSum.minus(reported).abs().gt("0.01")) {
    throw new AppError(
      400,
      ErrorCode.VALIDATION_ERROR,
      `Line netRevenue sum (${lineSum.toFixed(2)}) does not match reportedTotal (${reported.toFixed(2)})`,
    );
  }

  return executeIdempotent(
    { requestId: input.requestId, endpoint: "/api/v1/sales/reports", payload: input, db },
    async (tx) => {
      const businessDate = new Date(input.businessDate);

      // Unique key guard: outletId + businessDate + shift + channel + reportRef
      const duplicate = await tx.salesReport.findUnique({
        where: {
          outletId_businessDate_shift_channel_reportRef: {
            outletId: input.outletId,
            businessDate,
            shift: input.shift,
            channel: input.channel,
            reportRef: input.reportRef,
          },
        },
      });
      if (duplicate) {
        throw new AppError(
          409,
          ErrorCode.DUPLICATE,
          `Sales report already posted for ${input.outletId} ${input.businessDate} ${input.shift} ${input.channel} ${input.reportRef}`,
        );
      }

      const shouldDeduct = Boolean(input.locationId);
      const needsServerCost = input.lines.some(
        (l) => l.unitStandardCost === null || l.unitStandardCost === undefined,
      );

      // Preload variants + recipes + 1-level sub-recipes once for both costing & deduction
      const variantIds = Array.from(new Set(input.lines.map((l) => l.variantId)));
      const canQueryVariants =
        (shouldDeduct || needsServerCost) &&
        variantIds.length > 0 &&
        typeof tx.productVariant?.findMany === "function";

      const variants = canQueryVariants
        ? await tx.productVariant.findMany({
            where: { id: { in: variantIds } },
            include: {
              product: {
                include: {
                  recipes: {
                    where: { isActive: true },
                    include: {
                      versions: {
                        orderBy: { versionNumber: "desc" },
                        take: 1,
                        include: { lines: true },
                      },
                    },
                    take: 1,
                  },
                },
              },
            },
          })
        : [];
      const variantMap = new Map(variants.map((v) => [v.id, v]));

      const subRecipeIds = new Set<string>();
      for (const v of variants) {
        for (const rl of v.product.recipes[0]?.versions[0]?.lines ?? []) {
          if (rl.subRecipeId) subRecipeIds.add(rl.subRecipeId);
        }
      }
      const subRecipes =
        subRecipeIds.size > 0 && typeof tx.recipe?.findMany === "function"
          ? await tx.recipe.findMany({
              where: { id: { in: Array.from(subRecipeIds) } },
              include: {
                versions: {
                  orderBy: { versionNumber: "desc" },
                  take: 1,
                  include: { lines: true },
                },
              },
            })
          : [];
      const subRecipeMap = new Map(subRecipes.map((sr) => [sr.id, sr]));

      // Load latest non-superseded CostVersions for authoritative server-side costing
      const allRecipeItemIds = new Set<string>();
      for (const v of variants) {
        for (const rl of v.product.recipes[0]?.versions[0]?.lines ?? []) {
          if (rl.itemId) allRecipeItemIds.add(rl.itemId);
        }
      }
      for (const sr of subRecipes) {
        for (const srl of sr.versions[0]?.lines ?? []) {
          if (srl.itemId) allRecipeItemIds.add(srl.itemId);
        }
      }

      const canQueryCosts =
        needsServerCost &&
        allRecipeItemIds.size > 0 &&
        typeof (tx as { costVersion?: { findMany?: unknown } }).costVersion?.findMany === "function";

      const latestCostByItem = new Map<string, Decimal>();
      if (canQueryCosts) {
        const costRows = await tx.costVersion.findMany({
          where: {
            itemId: { in: Array.from(allRecipeItemIds) },
            status: { not: "SUPERSEDED" },
          },
          orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
          select: { itemId: true, unitCostPerBase: true },
        });
        for (const cv of costRows) {
          if (!latestCostByItem.has(cv.itemId)) {
            latestCostByItem.set(cv.itemId, new Decimal(cv.unitCostPerBase.toString()));
          }
        }
      }

      const computeServerUnitStandardCost = (variantId: string): { unitCost: string | null; recipeVersionId: string | null } => {
        const variant = variantMap.get(variantId);
        const recipe = variant?.product.recipes[0] ?? null;
        const recipeVer = recipe?.versions[0] ?? null;
        if (!variant || !recipe || !recipeVer || recipeVer.lines.length === 0 || !canQueryCosts) {
          return { unitCost: null, recipeVersionId: recipeVer?.id ?? null };
        }

        const recipeType: RecipeType = (recipe as { recipeType?: RecipeType }).recipeType ?? "DISH";
        let batchCost = new Decimal(0);
        let missingCost = false;

        for (const rl of recipeVer.lines) {
          const baseQty = new Decimal(rl.quantity.toString());
          const scale = getBeverageScaleFactor(
            recipeType,
            variant.code,
            rl.unit ?? "",
            baseQty.toString(),
          );
          const scaledQty = baseQty.mul(scale.factor);
          const isOptional = Boolean((rl as { isOptionalGarnish?: boolean }).isOptionalGarnish);

          if (rl.itemId) {
            const costPerBase = latestCostByItem.get(rl.itemId);
            if (!costPerBase) {
              if (!isOptional) {
                missingCost = true;
                break;
              }
              continue;
            }
            batchCost = batchCost.plus(scaledQty.mul(costPerBase));
          } else if (rl.subRecipeId) {
            const sr = subRecipeMap.get(rl.subRecipeId);
            const srVer = sr?.versions[0];
            if (!srVer || srVer.lines.length === 0) {
              if (!isOptional) {
                missingCost = true;
                break;
              }
              continue;
            }
            const srYield = new Decimal(srVer.batchYieldQty.toString());
            const srFactor = srYield.gt(0) ? scaledQty.div(srYield) : scaledQty;
            for (const srl of srVer.lines) {
              if (!srl.itemId) continue;
              const srCost = latestCostByItem.get(srl.itemId);
              if (!srCost) {
                if (!Boolean((srl as { isOptionalGarnish?: boolean }).isOptionalGarnish)) {
                  missingCost = true;
                  break;
                }
                continue;
              }
              batchCost = batchCost.plus(new Decimal(srl.quantity.toString()).mul(srFactor).mul(srCost));
            }
            if (missingCost) break;
          }
        }

        if (missingCost) {
          return { unitCost: null, recipeVersionId: recipeVer.id };
        }

        const rawSaleable = (recipeVer as { saleableUnits?: Decimal.Value | null }).saleableUnits;
        const saleableUnits =
          rawSaleable !== null && rawSaleable !== undefined
            ? new Decimal(rawSaleable.toString())
            : new Decimal(recipeVer.batchYieldQty.toString());
        const divisor = saleableUnits.gt(0) ? saleableUnits : new Decimal(1);

        return {
          unitCost: batchCost.div(divisor).toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
          recipeVersionId: recipeVer.id,
        };
      };

      // Pre-compute and strictly validate Sub-store 3 stock BEFORE creating the sales report
      const unmappedProducts: string[] = [];
      const deductionsByItem = new Map<string, Decimal>();
      const optionalGarnishByItem = new Map<string, Decimal>();

      if (shouldDeduct && input.locationId) {
        const activeItems = await tx.item.findMany({
          where: { isActive: true },
          select: { id: true, code: true, name: true, baseUnit: true },
        });
        const itemById = new Map(activeItems.map((i) => [i.id, i]));
        const itemByCode = new Map(activeItems.map((i) => [i.code.toLowerCase(), i]));
        const itemByName = new Map(activeItems.map((i) => [i.name.trim().toLowerCase(), i]));

        const addToMap = (map: Map<string, Decimal>, itemId: string, qty: Decimal) => {
          if (qty.lte(0)) return;
          map.set(itemId, (map.get(itemId) ?? new Decimal(0)).plus(qty));
        };

        for (const line of input.lines) {
          const qtySold = new Decimal(line.quantitySold);
          if (qtySold.lte(0)) continue;
          const variant = variantMap.get(line.variantId);
          if (!variant) continue;
          const product = variant.product;
          const recipe = product.recipes[0] ?? null;
          const recipeVer = recipe?.versions[0] ?? null;
          const recipeType: RecipeType = (recipe as { recipeType?: RecipeType } | null)?.recipeType ?? "DISH";

          if (recipeVer && recipeVer.lines.length > 0) {
            const batchYield = new Decimal(recipeVer.batchYieldQty.toString());
            const factor = batchYield.gt(0) ? qtySold.div(batchYield) : qtySold;
            for (const rl of recipeVer.lines) {
              const rawLineQty = new Decimal(rl.quantity.toString());
              const scale = getBeverageScaleFactor(
                recipeType,
                variant.code,
                rl.unit ?? "",
                rawLineQty.toString(),
              );
              const lineQty = rawLineQty.mul(scale.factor).mul(factor);
              const targetMap = Boolean((rl as { isOptionalGarnish?: boolean }).isOptionalGarnish)
                ? optionalGarnishByItem
                : deductionsByItem;

              if (rl.itemId) {
                addToMap(targetMap, rl.itemId, lineQty);
              } else if (rl.subRecipeId) {
                const sr = subRecipeMap.get(rl.subRecipeId);
                const srVer = sr?.versions[0];
                if (srVer) {
                  const srYield = new Decimal(srVer.batchYieldQty.toString());
                  const srFactor = srYield.gt(0) ? lineQty.div(srYield) : lineQty;
                  for (const srl of srVer.lines) {
                    if (srl.itemId) {
                      const srTarget = Boolean((srl as { isOptionalGarnish?: boolean }).isOptionalGarnish)
                        ? optionalGarnishByItem
                        : targetMap;
                      addToMap(srTarget, srl.itemId, new Decimal(srl.quantity.toString()).mul(srFactor));
                    }
                  }
                }
              }
            }
          } else {
            // Direct finished good (e.g. bottled beer / soft drink / water)
            const matchedItem =
              itemByName.get(product.name.trim().toLowerCase()) ??
              itemByCode.get(product.code.toLowerCase()) ??
              itemByCode.get(`dr-${product.name.split(" ")[0]?.toLowerCase() ?? ""}`);
            if (matchedItem) {
              addToMap(deductionsByItem, matchedItem.id, qtySold);
            } else {
              unmappedProducts.push(`${product.name} (${product.code})`);
            }
          }
        }

        const allCheckItemIds = Array.from(
          new Set([...deductionsByItem.keys(), ...optionalGarnishByItem.keys()]),
        );

        if (allCheckItemIds.length > 0) {
          const loc =
            typeof tx.location?.findUnique === "function"
              ? await tx.location.findUnique({ where: { id: input.locationId } })
              : null;
          const allowNegativeStock = Boolean(loc?.allowNegativeStock);

          const usableByItem = new Map<string, Decimal>();
          if (typeof tx.stockBalance?.findMany === "function") {
            const balRows = await tx.stockBalance.findMany({
              where: { locationId: input.locationId, itemId: { in: allCheckItemIds } },
              select: { itemId: true, usableQty: true },
            });
            for (const b of balRows) {
              usableByItem.set(b.itemId, new Decimal(b.usableQty.toString()));
            }
          } else if (typeof tx.stockBalance?.findUnique === "function") {
            for (const itemId of allCheckItemIds) {
              const bal = await tx.stockBalance.findUnique({
                where: { itemId_locationId: { itemId, locationId: input.locationId } },
              });
              if (bal) {
                usableByItem.set(itemId, new Decimal(bal.usableQty.toString()));
              }
            }
          }

          if (!allowNegativeStock) {
            const missingIngredients: Array<{
              itemId: string;
              itemCode: string;
              itemName: string;
              baseUnit: string;
              requiredQty: string;
              availableQty: string;
              shortageQty: string;
            }> = [];

            for (const [itemId, requiredQty] of deductionsByItem.entries()) {
              const usableQty = usableByItem.get(itemId) ?? new Decimal(0);
              if (usableQty.lt(requiredQty)) {
                const itm = itemById.get(itemId);
                missingIngredients.push({
                  itemId,
                  itemCode: itm?.code ?? "",
                  itemName: itm?.name ?? itemId,
                  baseUnit: (itm as { baseUnit?: string } | undefined)?.baseUnit ?? "PIECE",
                  requiredQty: requiredQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
                  availableQty: usableQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
                  shortageQty: requiredQty.minus(usableQty).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
                });
              }
            }

            if (missingIngredients.length > 0) {
              throw new AppError(
                400,
                ErrorCode.INSUFFICIENT_STOCK,
                `Cannot post sales — out of stock in Sub-store 3: ${missingIngredients
                  .map((m) => `${m.itemName} (need ${m.requiredQty} ${m.baseUnit}, have ${m.availableQty} ${m.baseUnit})`)
                  .join("; ")}. Request stock immediately before selling.`,
                {
                  locationId: input.locationId,
                  missingIngredients,
                },
              );
            }
          }

          // Merge optional garnish lines only when sufficient stock exists so garnish never blocks a sale
          for (const [itemId, optQty] of optionalGarnishByItem.entries()) {
            const existingReq = deductionsByItem.get(itemId) ?? new Decimal(0);
            const totalNeeded = existingReq.plus(optQty);
            const usableQty = usableByItem.get(itemId) ?? new Decimal(0);
            if (allowNegativeStock || usableQty.gte(totalNeeded)) {
              deductionsByItem.set(itemId, totalNeeded);
            }
          }
        }
      }

      const reportId = crypto.randomUUID();
      let uncostedCount = 0;

      const lineCreates = input.lines.map((l) => {
        let resolvedUnitCost: string | null | undefined = l.unitStandardCost;
        let resolvedRecipeVersionId: string | null = l.recipeVersionId ?? null;

        if (resolvedUnitCost === null || resolvedUnitCost === undefined) {
          const computed = computeServerUnitStandardCost(l.variantId);
          if (computed.unitCost !== null) {
            resolvedUnitCost = computed.unitCost;
          }
          if (!resolvedRecipeVersionId && computed.recipeVersionId) {
            resolvedRecipeVersionId = computed.recipeVersionId;
          }
        } else if (!resolvedRecipeVersionId) {
          resolvedRecipeVersionId = variantMap.get(l.variantId)?.product.recipes[0]?.versions[0]?.id ?? null;
        }

        const snap = computeSaleLineSnapshot({
          ...l,
          unitStandardCost: resolvedUnitCost ?? null,
        });
        if (snap.isUncosted) uncostedCount++;
        return {
          id: crypto.randomUUID(),
          variantId: l.variantId,
          quantitySold: l.quantitySold,
          discountAmount: l.discountAmount ?? "0",
          returnAmount: l.returnAmount ?? "0",
          voidAmount: l.voidAmount ?? "0",
          compAmount: l.compAmount ?? "0",
          taxAmount: l.taxAmount ?? "0",
          netRevenue: l.netRevenue,
          recipeVersionId: resolvedRecipeVersionId,
          frozenUnitCost: snap.frozenUnitCost,
          frozenTotalCost: snap.frozenTotalCost,
          isUncosted: snap.isUncosted,
          createdById: effectiveAuth.userId,
        };
      });

      const report = await tx.salesReport.create({
        data: {
          id: reportId,
          requestId: input.requestId,
          outletId: input.outletId,
          businessDate,
          shift: input.shift,
          channel: input.channel,
          reportRef: input.reportRef,
          accountingMode: input.accountingMode ?? "STANDARD",
          reportedTotal: input.reportedTotal,
          status: "POSTED",
          submittedById: effectiveAuth.userId,
          postedAt: new Date(),
          createdById: effectiveAuth.userId,
          lines: { create: lineCreates },
        },
        include: { lines: true },
      });

      // Atomic Sub-store 3 stock deduction on posted sales report
      let deductedItemsCount = 0;

      if (shouldDeduct && input.locationId && deductionsByItem.size > 0) {
        const ledgerEntries = Array.from(deductionsByItem.entries()).map(([itemId, qty]) => ({
          eventType: "PRODUCTION_CONSUME" as const,
          itemId,
          locationId: input.locationId!,
          baseQtyDelta: qty.negated().toFixed(6),
          refType: "SalesReport",
          refId: report.id,
          reason: `Sales deduction — POS report ${input.reportRef}`,
        }));
        await postLedgerEntries(tx, ledgerEntries, {
          requestId: `${input.requestId}-SALES-DEDUCT`,
          businessDate,
          postedById: effectiveAuth.userId,
        });
        deductedItemsCount = ledgerEntries.length;
      }

      await recordAuditEvent(
        {
          actorId: effectiveAuth.userId,
          action: "SALES_REPORT_POSTED",
          entityType: "SalesReport",
          entityId: report.id,
          afterJson: {
            reportRef: input.reportRef,
            reportedTotal: input.reportedTotal,
            uncostedLines: uncostedCount,
            locationId: input.locationId ?? null,
            deductedItemsCount,
            unmappedProducts,
          },
          requestId: input.requestId,
        },
        tx,
      );

      return {
        statusCode: 201,
        body: {
          report,
          uncostedLines: uncostedCount,
          deductedItemsCount,
          unmappedProducts,
        },
      };
    },
  );
}
