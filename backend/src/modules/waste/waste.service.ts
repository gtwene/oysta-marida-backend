import crypto from "node:crypto";
import { Decimal, ErrorCode } from "@oysta/shared";
import type { PrismaClient, WasteType } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertLocationScope } from "../auth/auth.middleware.js";
import type { AuthContext } from "../auth/auth.service.js";
import { executeIdempotent } from "../ledger/idempotency.service.js";
import { postLedgerEntries } from "../ledger/ledger.service.js";

export async function recordWasteEvent(
  input: {
    requestId: string;
    businessDate: string;
    locationId: string;
    itemId: string;
    lotId?: string;
    baseQty: string;
    wasteType: WasteType;
    reason: string;
  },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  assertLocationScope(auth, input.locationId);
  if (new Decimal(input.baseQty).lte(0)) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Waste quantity must be positive");
  }

  return executeIdempotent(
    { requestId: input.requestId, endpoint: "/api/v1/waste", payload: input, db },
    async (tx) => {
      const wasteId = crypto.randomUUID();
      const businessDate = new Date(input.businessDate);

      const waste = await tx.wasteEvent.create({
        data: {
          id: wasteId,
          requestId: input.requestId,
          businessDate,
          locationId: input.locationId,
          itemId: input.itemId,
          lotId: input.lotId ?? null,
          baseQty: input.baseQty,
          wasteType: input.wasteType,
          reason: input.reason,
          recordedById: auth.userId,
          createdById: auth.userId,
        },
      });

      const events = await postLedgerEntries(
        tx,
        [
          {
            eventType: "WASTE",
            itemId: input.itemId,
            locationId: input.locationId,
            lotId: input.lotId ?? null,
            baseQtyDelta: new Decimal(input.baseQty).neg().toString(),
            refType: "WasteEvent",
            refId: wasteId,
            reason: input.reason,
          },
        ],
        { requestId: input.requestId, businessDate, postedById: auth.userId },
      );

      await recordAuditEvent(
        {
          actorId: auth.userId,
          action: "WASTE_POSTED",
          entityType: "WasteEvent",
          entityId: wasteId,
          afterJson: { wasteType: input.wasteType, baseQty: input.baseQty },
          reason: input.reason,
          requestId: input.requestId,
        },
        tx,
      );

      return { statusCode: 201, body: { waste, ledgerEventId: events[0]?.id } };
    },
  );
}

export async function quarantineLot(
  lotId: string,
  reason: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const lot = await tx.stockLot.findUnique({ where: { id: lotId } });
    if (!lot) throw new AppError(404, ErrorCode.NOT_FOUND, "Stock lot not found");
    assertLocationScope(auth, lot.locationId);

    const updatedLot = await tx.stockLot.update({
      where: { id: lotId },
      data: { status: "QUARANTINED" },
    });

    const balance = await tx.stockBalance.findUnique({
      where: { itemId_locationId: { itemId: lot.itemId, locationId: lot.locationId } },
    });

    if (balance) {
      const usable = new Decimal(balance.usableQty.toString());
      const lotQty = new Decimal(lot.remainingQty.toString());
      const nextUsable = Decimal.max(0, usable.minus(lotQty));
      await tx.stockBalance.update({
        where: { id: balance.id },
        data: { usableQty: nextUsable.toFixed(6) },
      });
    }

    await recordAuditEvent(
      {
        actorId: auth.userId,
        action: "LOT_QUARANTINED",
        entityType: "StockLot",
        entityId: lotId,
        beforeJson: { status: lot.status },
        afterJson: { status: "QUARANTINED" },
        reason,
      },
      tx,
    );

    return updatedLot;
  });
}
