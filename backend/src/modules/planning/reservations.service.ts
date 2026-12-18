import crypto from "node:crypto";
import { Decimal, ErrorCode } from "@oysta/shared";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";

/**
 * T04: Atomically reserves stock using SELECT ... FOR UPDATE so two concurrent requests
 * cannot allocate the same usable stock.
 */
export async function reserveStockAtomically(
  input: {
    demandLineId: string;
    itemId: string;
    locationId: string;
    qty: string;
    actorId: string;
  },
  db: PrismaClient = prisma,
) {
  const qty = new Decimal(input.qty);
  if (qty.lte(0)) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Reservation quantity must be positive");
  }

  return db.$transaction(async (tx) => {
    if (typeof (tx as unknown as { $queryRaw?: unknown }).$queryRaw === "function") {
      await tx.$queryRaw`
        SELECT id FROM "StockBalance"
        WHERE "itemId" = ${input.itemId}::uuid AND "locationId" = ${input.locationId}::uuid
        FOR UPDATE
      `;
    }

    const balance = await tx.stockBalance.findUnique({
      where: { itemId_locationId: { itemId: input.itemId, locationId: input.locationId } },
    });

    const usable = new Decimal(balance?.usableQty?.toString() ?? "0");
    const reserved = new Decimal(balance?.reservedQty?.toString() ?? "0");
    const free = usable.minus(reserved);

    if (free.lt(qty)) {
      throw new AppError(
        400,
        ErrorCode.INSUFFICIENT_STOCK,
        `Insufficient free stock to reserve: free ${free.toFixed(6)}, requested ${qty.toFixed(6)}`,
      );
    }

    const reservation = await tx.reservation.create({
      data: {
        id: crypto.randomUUID(),
        demandLineId: input.demandLineId,
        itemId: input.itemId,
        locationId: input.locationId,
        reservedQty: qty.toString(),
        status: "ACTIVE",
        createdById: input.actorId,
      },
    });

    await tx.stockBalance.update({
      where: { id: balance!.id },
      data: { reservedQty: reserved.plus(qty).toFixed(6) },
    });

    return reservation;
  });
}

export async function cancelReservation(
  reservationId: string,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const res = await tx.reservation.findUnique({ where: { id: reservationId } });
    if (!res || res.status !== "ACTIVE") {
      throw new AppError(404, ErrorCode.NOT_FOUND, "Active reservation not found");
    }

    const remaining = new Decimal(res.reservedQty.toString()).minus(res.fulfilledQty.toString());
    const balance = await tx.stockBalance.findUnique({
      where: { itemId_locationId: { itemId: res.itemId, locationId: res.locationId } },
    });

    if (balance && remaining.gt(0)) {
      const currentReserved = new Decimal(balance.reservedQty.toString());
      await tx.stockBalance.update({
        where: { id: balance.id },
        data: { reservedQty: Decimal.max(0, currentReserved.minus(remaining)).toFixed(6) },
      });
    }

    return tx.reservation.update({
      where: { id: reservationId },
      data: { status: "CANCELLED" },
    });
  });
}
