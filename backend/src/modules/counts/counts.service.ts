import crypto from "node:crypto";
import { convertPackToBase, Decimal, ErrorCode, roundCurrency } from "@oysta/shared";
import type { PrismaClient, StockCountType } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertLocationScope } from "../auth/auth.middleware.js";
import type { AuthContext } from "../auth/auth.service.js";
import { postLedgerEntries } from "../ledger/ledger.service.js";

export async function listCountSessions(auth: AuthContext, db: PrismaClient = prisma) {
  const counts = await db.stockCount.findMany({
    where: auth.hasGlobalScope ? {} : { locationId: { in: auth.locationIds } },
    include: {
      location: { select: { id: true, code: true, name: true, stockStage: true } },
      lines: { select: { id: true, countedBaseQty: true, varianceQty: true, varianceValue: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  return counts.map((c) => {
    const isBlinded = c.status === "OPEN" || c.status === "RECOUNT";
    const countedLines = c.lines.filter((l) => l.countedBaseQty !== null).length;
    const varianceLines = isBlinded
      ? 0
      : c.lines.filter((l) => l.varianceQty !== null && !new Decimal(l.varianceQty.toString()).isZero()).length;
    return {
      id: c.id,
      countNumber: c.countNumber,
      locationId: c.locationId,
      locationCode: c.location.code,
      locationName: c.location.name,
      stockStage: c.location.stockStage,
      countType: c.countType,
      status: c.status,
      cutoffAt: c.cutoffAt,
      totalLines: c.lines.length,
      countedLines,
      varianceLines,
    };
  });
}

export async function openCountSession(
  input: {
    locationId: string;
    countType: StockCountType;
    cutoffAt: string;
    itemIds?: string[];
  },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  assertLocationScope(auth, input.locationId);

  const items = await db.item.findMany({
    where: {
      isActive: true,
      ...(input.itemIds && input.itemIds.length > 0 ? { id: { in: input.itemIds } } : {}),
    },
    select: { id: true },
  });

  if (items.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "No active items found for count session");
  }

  const countId = crypto.randomUUID();
  const countNumber = `CNT-${Date.now()}-${countId.slice(0, 6).toUpperCase()}`;

  return db.stockCount.create({
    data: {
      id: countId,
      countNumber,
      locationId: input.locationId,
      countType: input.countType,
      cutoffAt: new Date(input.cutoffAt),
      status: "OPEN",
      startedById: auth.userId,
      createdById: auth.userId,
      lines: {
        create: items.map((item) => ({
          id: crypto.randomUUID(),
          itemId: item.id,
          createdById: auth.userId,
        })),
      },
    },
    include: { lines: true },
  });
}

/**
 * Blinded count view: hides expectedBaseQty & variances while count is OPEN or RECOUNT.
 */
export async function getCountSession(
  countId: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const count = await db.stockCount.findUnique({
    where: { id: countId },
    include: { lines: { include: { item: true } } },
  });
  if (!count) {
    throw new AppError(404, ErrorCode.NOT_FOUND, "Stock count session not found");
  }
  assertLocationScope(auth, count.locationId);

  const isBlinded = count.status === "OPEN" || count.status === "RECOUNT";
  return {
    ...count,
    lines: count.lines.map((line) => ({
      ...line,
      expectedBaseQty: isBlinded ? null : line.expectedBaseQty,
      varianceQty: isBlinded ? null : line.varianceQty,
      varianceValue: isBlinded ? null : line.varianceValue,
    })),
  };
}

export async function recordCountLines(
  countId: string,
  lines: Array<{
    itemId: string;
    fullPacks: number;
    looseQty: string;
    packConversionId?: string;
    isZeroConfirmed?: boolean;
    causeReason?: string;
  }>,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const count = await db.stockCount.findUnique({ where: { id: countId } });
  if (!count) {
    throw new AppError(404, ErrorCode.NOT_FOUND, "Stock count session not found");
  }
  assertLocationScope(auth, count.locationId);

  if (count.status !== "OPEN" && count.status !== "RECOUNT") {
    throw new AppError(409, ErrorCode.STALE_VERSION, `Count session is ${count.status}`);
  }

  for (const line of lines) {
    const loose = new Decimal(line.looseQty);
    let packBase = new Decimal(0);

    if (line.packConversionId && line.fullPacks > 0) {
      const pack = await db.packConversion.findUnique({ where: { id: line.packConversionId } });
      if (!pack || pack.itemId !== line.itemId) {
        throw new AppError(400, ErrorCode.INVALID_UNIT, "Invalid pack conversion for count line");
      }
      packBase = convertPackToBase(line.fullPacks, pack.baseUnitsPerPack.toString());
    }

    const totalCounted = packBase.plus(loose);
    if (totalCounted.isZero() && !line.isZeroConfirmed) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_ERROR,
        "Zero count must be explicitly confirmed; omitted items remain 'not counted'",
      );
    }

    await db.stockCountLine.update({
      where: { stockCountId_itemId: { stockCountId: countId, itemId: line.itemId } },
      data: {
        fullPacks: line.fullPacks,
        looseQty: loose.toString(),
        countedBaseQty: totalCounted.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
        causeReason: line.causeReason ?? null,
      },
    });
  }

  return getCountSession(countId, auth, db);
}

export async function submitCountSession(
  countId: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const count = await tx.stockCount.findUnique({
      where: { id: countId },
      include: { lines: true },
    });
    if (!count) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "Stock count session not found");
    }
    assertLocationScope(auth, count.locationId);

    for (const line of count.lines) {
      // Omitted items (countedBaseQty === null) remain "not counted", NOT zero
      if (line.countedBaseQty === null) {
        continue;
      }
      const balance = await tx.stockBalance.findUnique({
        where: { itemId_locationId: { itemId: line.itemId, locationId: count.locationId } },
      });
      const expected = new Decimal(balance?.bookQty?.toString() ?? "0");
      const avgCost = new Decimal(balance?.avgUnitCost?.toString() ?? "0");
      const actual = new Decimal(line.countedBaseQty.toString());
      const varianceQty = actual.minus(expected);
      const varianceValue = roundCurrency(varianceQty.mul(avgCost));

      await tx.stockCountLine.update({
        where: { id: line.id },
        data: {
          expectedBaseQty: expected.toString(),
          varianceQty: varianceQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
          varianceValue: varianceValue.toString(),
        },
      });
    }

    return tx.stockCount.update({
      where: { id: countId },
      data: { status: "SUBMITTED" },
      include: { lines: true },
    });
  });
}

export async function approveCountAdjustment(
  countId: string,
  reason: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const count = await tx.stockCount.findUnique({
      where: { id: countId },
      include: { lines: true },
    });
    if (!count) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "Stock count session not found");
    }

    if (count.status !== "SUBMITTED") {
      throw new AppError(409, ErrorCode.STALE_VERSION, `Count must be SUBMITTED before approval (currently ${count.status})`);
    }

    // Segregation of duties
    if (count.startedById === auth.userId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, "Count starter cannot approve their own adjustment");
    }

    const ledgerEntries = [];
    for (const line of count.lines) {
      if (line.varianceQty === null) continue;
      const delta = new Decimal(line.varianceQty.toString());
      if (delta.isZero()) continue;

      ledgerEntries.push({
        eventType: "COUNT_ADJUSTMENT" as const,
        itemId: line.itemId,
        locationId: count.locationId,
        baseQtyDelta: delta.toString(),
        refType: "StockCount",
        refId: count.id,
        reason: line.causeReason ?? reason,
      });
    }

    if (ledgerEntries.length > 0) {
      await postLedgerEntries(tx, ledgerEntries, {
        requestId: `count-adj-${count.id}`,
        businessDate: count.cutoffAt,
        postedById: auth.userId,
      });
    }

    const updated = await tx.stockCount.update({
      where: { id: countId },
      data: { status: "POSTED", approvedById: auth.userId },
      include: { lines: true },
    });

    await recordAuditEvent(
      {
        actorId: auth.userId,
        action: "COUNT_ADJUSTMENT_POSTED",
        entityType: "StockCount",
        entityId: count.id,
        afterJson: { adjustmentCount: ledgerEntries.length },
        reason,
      },
      tx,
    );

    return updated;
  });
}
