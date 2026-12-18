import crypto from "node:crypto";
import { Decimal, ErrorCode, roundCurrency } from "@oysta/shared";
import type { PaymentTerms, PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import type { AuthContext } from "../auth/auth.service.js";
import { executeIdempotent } from "../ledger/idempotency.service.js";

export function computeReorderQuantity(input: {
  freeQty: Decimal.Value;
  confirmedInboundQty: Decimal.Value;
  forecastDemandQty: Decimal.Value;
  targetLevel: Decimal.Value;
  packSize: Decimal.Value;
  minOrderQty?: Decimal.Value;
}) {
  const free = new Decimal(input.freeQty);
  const inbound = new Decimal(input.confirmedInboundQty);
  const demand = new Decimal(input.forecastDemandQty);
  const target = new Decimal(input.targetLevel);
  const pack = new Decimal(input.packSize);
  const minOrder = new Decimal(input.minOrderQty ?? 0);

  const projectedFree = free.plus(inbound).minus(demand);
  const rawShortfall = Decimal.max(0, target.minus(projectedFree));

  if (rawShortfall.lte(0)) {
    return {
      projectedFree: projectedFree.toFixed(6),
      recommendedBaseQty: "0.000000",
      recommendedPacks: "0",
    };
  }

  const packs = pack.gt(0) ? rawShortfall.div(pack).ceil() : rawShortfall;
  let baseQty = pack.gt(0) ? packs.mul(pack) : rawShortfall;
  if (minOrder.gt(0) && baseQty.lt(minOrder)) {
    baseQty = minOrder;
  }

  return {
    projectedFree: projectedFree.toFixed(6),
    recommendedBaseQty: baseQty.toFixed(6),
    recommendedPacks: packs.toString(),
  };
}

export async function createPurchaseOrder(
  input: {
    requestId: string;
    supplierId: string;
    locationId: string;
    paymentTerms: PaymentTerms;
    expectedDate?: string;
    lines: Array<{
      itemId: string;
      packConversionId?: string;
      orderedQty: string;
      unitPrice: string;
    }>;
  },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  return executeIdempotent(
    { requestId: input.requestId, endpoint: "/api/v1/purchasing/orders", payload: input, db },
    async (tx) => {
      const poId = crypto.randomUUID();
      const poNumber = `PO-${Date.now()}-${poId.slice(0, 6).toUpperCase()}`;
      let totalNet = new Decimal(0);

      for (const line of input.lines) {
        if (new Decimal(line.orderedQty).lte(0)) {
          throw new AppError(400, ErrorCode.VALIDATION_ERROR, "PO orderedQty must be positive");
        }
        totalNet = totalNet.plus(new Decimal(line.orderedQty).mul(new Decimal(line.unitPrice)));
      }

      const po = await tx.purchaseOrder.create({
        data: {
          id: poId,
          poNumber,
          requestId: input.requestId,
          supplierId: input.supplierId,
          locationId: input.locationId,
          paymentTerms: input.paymentTerms,
          poStatus: "DRAFT",
          fundingStatus: "REQUESTED",
          totalNetAmount: roundCurrency(totalNet).toString(),
          expectedDate: input.expectedDate ? new Date(input.expectedDate) : null,
          createdById: auth.userId,
          lines: {
            create: input.lines.map((l) => ({
              id: crypto.randomUUID(),
              itemId: l.itemId,
              packConversionId: l.packConversionId ?? null,
              orderedQty: l.orderedQty,
              unitPrice: l.unitPrice,
              createdById: auth.userId,
            })),
          },
        },
        include: { lines: true },
      });

      return { statusCode: 201, body: { purchaseOrder: po } };
    },
  );
}

export async function approvePurchaseOrder(
  poId: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { id: poId } });
    if (!po) throw new AppError(404, ErrorCode.NOT_FOUND, "Purchase order not found");
    if (po.createdById === auth.userId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, "PO creator cannot approve their own PO");
    }

    const updated = await tx.purchaseOrder.update({
      where: { id: poId },
      data: { poStatus: "APPROVED_PENDING_CLEARANCE", approvedById: auth.userId },
    });

    await recordAuditEvent(
      {
        actorId: auth.userId,
        action: "PO_APPROVED",
        entityType: "PurchaseOrder",
        entityId: poId,
        afterJson: { poStatus: updated.poStatus },
      },
      tx,
    );
    return updated;
  });
}

export async function clearPurchaseOrderFunding(
  poId: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { id: poId } });
    if (!po) throw new AppError(404, ErrorCode.NOT_FOUND, "Purchase order not found");

    const updated = await tx.purchaseOrder.update({
      where: { id: poId },
      data: { fundingStatus: "RELEASED", clearedById: auth.userId },
    });

    await recordAuditEvent(
      {
        actorId: auth.userId,
        action: "PO_FUNDING_CLEARED",
        entityType: "PurchaseOrder",
        entityId: poId,
        afterJson: { fundingStatus: updated.fundingStatus },
      },
      tx,
    );
    return updated;
  });
}

/**
 * T02: PO cannot be released to supplier until BOTH operational approval AND Finance clearance.
 */
export async function releasePurchaseOrder(
  poId: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const po = await db.purchaseOrder.findUnique({ where: { id: poId } });
  if (!po) throw new AppError(404, ErrorCode.NOT_FOUND, "Purchase order not found");

  if (po.poStatus !== "APPROVED_PENDING_CLEARANCE") {
    throw new AppError(400, ErrorCode.MISSING_APPROVAL, "PO must be operationally approved before release");
  }
  if (po.fundingStatus !== "RELEASED" && po.fundingStatus !== "NOT_REQUIRED") {
    throw new AppError(400, ErrorCode.MISSING_APPROVAL, "Finance funding clearance is required before release");
  }

  return db.purchaseOrder.update({
    where: { id: poId },
    data: { poStatus: "RELEASED", releasedAt: new Date() },
  });
}
