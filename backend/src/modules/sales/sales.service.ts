import crypto from "node:crypto";
import { Decimal, ErrorCode, roundCurrency } from "@oysta/shared";
import type { PrismaClient, SalesAccountingMode } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertLocationScope, assertOutletScope } from "../auth/auth.middleware.js";
import type { AuthContext } from "../auth/auth.service.js";
import { executeIdempotent } from "../ledger/idempotency.service.js";
import { postLedgerEntries } from "../ledger/ledger.service.js";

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
  if (outletId) assertOutletScope(auth, outletId);
  const products = await db.product.findMany({
    where: {
      isActive: true,
      isSellable: true,
      ...(outletId ? { outletId } : auth.hasGlobalScope ? {} : { outletId: { in: auth.outletIds } }),
    },
    include: {
      variants: {
        where: { isActive: true },
        include: { prices: { orderBy: { effectiveFrom: "desc" }, take: 1 } },
      },
      recipes: {
        where: { isActive: true },
        include: { versions: { orderBy: { versionNumber: "desc" }, take: 1, include: { lines: true } } },
        take: 1,
      },
    },
    orderBy: [{ category: "asc" }, { name: "asc" }],
    take: 300,
  });

  return products.map((p) => {
    const rcpVer = p.recipes[0]?.versions[0] ?? null;
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      category: p.category,
      outletId: p.outletId,
      saleUnit: p.saleUnit,
      stockMode: p.stockMode,
      recipeVersionId: rcpVer?.id ?? null,
      recipeLineCount: rcpVer?.lines.length ?? 0,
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
  const [reports, outlets] = await Promise.all([
    db.salesReport.findMany({
      where: auth.hasGlobalScope ? {} : { outletId: { in: auth.outletIds } },
      include: { lines: { select: { id: true, isUncosted: true, quantitySold: true } } },
      orderBy: [{ businessDate: "desc" }, { createdAt: "desc" }],
      take: 100,
    }),
    db.outlet.findMany({ select: { id: true, code: true, name: true } }),
  ]);
  const outletMap = new Map(outlets.map((o) => [o.id, o]));
  return reports.map((r) => {
    const outlet = outletMap.get(r.outletId);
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
  assertOutletScope(auth, input.outletId);
  if (input.locationId) {
    assertLocationScope(auth, input.locationId);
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

      const reportId = crypto.randomUUID();
      let uncostedCount = 0;

      const lineCreates = input.lines.map((l) => {
        const snap = computeSaleLineSnapshot(l);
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
          recipeVersionId: l.recipeVersionId ?? null,
          frozenUnitCost: snap.frozenUnitCost,
          frozenTotalCost: snap.frozenTotalCost,
          isUncosted: snap.isUncosted,
          createdById: auth.userId,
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
          submittedById: auth.userId,
          postedAt: new Date(),
          createdById: auth.userId,
          lines: { create: lineCreates },
        },
        include: { lines: true },
      });

      // Optional atomic Sub-store 3 stock deduction on posted sales report
      const shouldDeduct = Boolean(input.locationId) && input.deductStock !== false;
      let deductedItemsCount = 0;
      const unmappedProducts: string[] = [];

      if (shouldDeduct && input.locationId) {
        const variantIds = input.lines.map((l) => l.variantId);
        const variants = await tx.productVariant.findMany({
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
        });
        const variantMap = new Map(variants.map((v) => [v.id, v]));

        // Preload sub-recipes referenced by recipe lines (1 level deep)
        const subRecipeIds = new Set<string>();
        for (const v of variants) {
          for (const rl of v.product.recipes[0]?.versions[0]?.lines ?? []) {
            if (rl.subRecipeId) subRecipeIds.add(rl.subRecipeId);
          }
        }
        const subRecipes =
          subRecipeIds.size > 0
            ? await tx.recipe.findMany({
                where: { id: { in: Array.from(subRecipeIds) } },
                include: { versions: { orderBy: { versionNumber: "desc" }, take: 1, include: { lines: true } } },
              })
            : [];
        const subRecipeMap = new Map(subRecipes.map((sr) => [sr.id, sr]));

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
          const recipeVer = product.recipes[0]?.versions[0] ?? null;

          if (recipeVer && recipeVer.lines.length > 0) {
            const batchYield = new Decimal(recipeVer.batchYieldQty.toString());
            const factor = batchYield.gt(0) ? qtySold.div(batchYield) : qtySold;
            for (const rl of recipeVer.lines) {
              const lineQty = new Decimal(rl.quantity.toString()).mul(factor);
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
            postedById: auth.userId,
          });
          deductedItemsCount = ledgerEntries.length;
        }
      }

      await recordAuditEvent(
        {
          actorId: auth.userId,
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
