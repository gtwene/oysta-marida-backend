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

export async function listSalesCatalog(outletId: string | undefined, auth: AuthContext, db: PrismaClient = prisma) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  if (outletId) assertOutletScope(effectiveAuth, outletId);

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

  // Batch-load item names for recipe ingredient previews
  const referencedItemIds = new Set<string>();
  for (const { product } of combined) {
    for (const rl of product.recipes[0]?.versions[0]?.lines ?? []) {
      if (rl.itemId) referencedItemIds.add(rl.itemId);
    }
  }
  const canQueryItems = referencedItemIds.size > 0 && typeof db.item?.findMany === "function";
  const items = canQueryItems
    ? await db.item.findMany({
        where: { id: { in: Array.from(referencedItemIds) } },
        select: { id: true, name: true, baseUnit: true },
      })
    : [];
  const itemById = new Map(items.map((i) => [i.id, i]));

  return combined.map(({ product: p, inheritedFromParent }) => {
    const rcp = p.recipes[0] ?? null;
    const rcpVer = rcp?.versions[0] ?? null;
    const outlet = outletMap.get(p.outletId);
    const recipeIngredients = (rcpVer?.lines ?? [])
      .filter((rl) => Boolean(rl.itemId))
      .map((rl) => {
        const itm = rl.itemId ? itemById.get(rl.itemId) : undefined;
        return {
          itemName: itm?.name ?? "Ingredient",
          quantity: new Decimal(rl.quantity.toString()).toString(),
          unit: rl.unit,
          isOptionalGarnish: Boolean(rl.isOptionalGarnish),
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
      variants: p.variants.map((v) => ({
        id: v.id,
        code: v.code,
        name: v.name,
        netPrice: v.prices[0]?.netPrice.toString() ?? "0.00",
        grossPrice: v.prices[0]?.grossPrice.toString() ?? "0.00",
      })),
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

      const shouldDeduct = Boolean(input.locationId) && input.deductStock !== false;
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

      // Optional atomic Sub-store 3 stock deduction on posted sales report
      let deductedItemsCount = 0;
      const unmappedProducts: string[] = [];

      if (shouldDeduct && input.locationId) {
        const activeItems = await tx.item.findMany({ where: { isActive: true }, select: { id: true, code: true, name: true } });
        const itemByCode = new Map(activeItems.map((i) => [i.code.toLowerCase(), i]));
        const itemByName = new Map(activeItems.map((i) => [i.name.trim().toLowerCase(), i]));

        const deductionsByItem = new Map<string, Decimal>();
        const addDeduction = (itemId: string, qty: Decimal) => {
          if (qty.lte(0)) return;
          deductionsByItem.set(itemId, (deductionsByItem.get(itemId) ?? new Decimal(0)).plus(qty));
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
              if (rl.itemId) {
                addDeduction(rl.itemId, lineQty);
              } else if (rl.subRecipeId) {
                const sr = subRecipeMap.get(rl.subRecipeId);
                const srVer = sr?.versions[0];
                if (srVer) {
                  const srYield = new Decimal(srVer.batchYieldQty.toString());
                  const srFactor = srYield.gt(0) ? lineQty.div(srYield) : lineQty;
                  for (const srl of srVer.lines) {
                    if (srl.itemId) {
                      addDeduction(srl.itemId, new Decimal(srl.quantity.toString()).mul(srFactor));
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
              addDeduction(matchedItem.id, qtySold);
            } else {
              unmappedProducts.push(`${product.name} (${product.code})`);
            }
          }
        }

        if (deductionsByItem.size > 0) {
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
