import crypto from "node:crypto";
import { Decimal, ErrorCode } from "@oysta/shared";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertLocationScope, assertOutletScope } from "../auth/auth.middleware.js";
import type { AuthContext } from "../auth/auth.service.js";
import { executeIdempotent } from "../ledger/idempotency.service.js";

export type AvailabilityStatus = "OUT" | "REORDER_NOW" | "LOW" | "OK";

export function classifyStockStatus(bookQty: Decimal, reorderLevel: Decimal): AvailabilityStatus {
  if (bookQty.lte(0)) return "OUT";
  if (bookQty.lte(reorderLevel)) return "REORDER_NOW";
  if (bookQty.lte(reorderLevel.mul(new Decimal("1.25")))) return "LOW";
  return "OK";
}

export async function getDailyAvailabilityCheck(
  locationId: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  assertLocationScope(auth, locationId);

  const policies = await db.itemLocationPolicy.findMany({
    where: { locationId, isCritical: true },
    include: { item: true },
  });

  const balances = await db.stockBalance.findMany({
    where: { locationId, itemId: { in: policies.map((p) => p.itemId) } },
  });
  const balMap = new Map(balances.map((b) => [b.itemId, b]));

  return policies.map((p) => {
    const bal = balMap.get(p.itemId);
    const bookQty = new Decimal(bal?.bookQty?.toString() ?? "0");
    const reorderLevel = new Decimal(p.reorderLevel.toString());
    return {
      itemId: p.itemId,
      itemCode: p.item.code,
      itemName: p.item.name,
      baseUnit: p.item.baseUnit,
      bookQty: bookQty.toFixed(6),
      reorderLevel: reorderLevel.toFixed(6),
      status: classifyStockStatus(bookQty, reorderLevel),
      asOf: bal?.lastEventAt?.toISOString() ?? null,
    };
  });
}

export async function logStockoutIncident(
  input: {
    requestId: string;
    outletId: string;
    locationId?: string;
    itemId?: string;
    productName: string;
    startedAt: string;
    estimatedLostUnits?: string;
    estimatedLostRevenue?: string;
    reason: string;
    actionTaken?: string;
  },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  assertOutletScope(auth, input.outletId);

  return executeIdempotent(
    { requestId: input.requestId, endpoint: "/api/v1/stockouts", payload: input, db },
    async (tx) => {
      const incident = await tx.stockoutIncident.create({
        data: {
          id: crypto.randomUUID(),
          requestId: input.requestId,
          outletId: input.outletId,
          locationId: input.locationId ?? null,
          itemId: input.itemId ?? null,
          productName: input.productName,
          startedAt: new Date(input.startedAt),
          estimatedLostUnits: input.estimatedLostUnits ?? "0",
          estimatedLostRevenue: input.estimatedLostRevenue ?? "0",
          reason: input.reason,
          actionTaken: input.actionTaken ?? null,
          ownerId: auth.userId,
          status: "OPEN",
          createdById: auth.userId,
        },
      });

      await recordAuditEvent(
        {
          actorId: auth.userId,
          action: "STOCKOUT_LOGGED",
          entityType: "StockoutIncident",
          entityId: incident.id,
          afterJson: { productName: incident.productName, reason: incident.reason },
          requestId: input.requestId,
        },
        tx,
      );

      return { statusCode: 201, body: { incident } };
    },
  );
}

export async function resolveStockoutIncident(
  incidentId: string,
  input: { endedAt: string; actionTaken: string },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const existing = await db.stockoutIncident.findUnique({ where: { id: incidentId } });
  if (!existing) {
    throw new AppError(404, ErrorCode.NOT_FOUND, "Stockout incident not found");
  }
  assertOutletScope(auth, existing.outletId);

  return db.stockoutIncident.update({
    where: { id: incidentId },
    data: {
      endedAt: new Date(input.endedAt),
      actionTaken: input.actionTaken,
      status: "RESOLVED",
    },
  });
}
