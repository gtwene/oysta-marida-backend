import crypto from "node:crypto";
import { Decimal, ErrorCode, roundCurrency } from "@oysta/shared";
import type { LedgerEventType, Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";

export type ValuationPolicy = "MWAC" | "LATEST";

export interface LedgerPostEntry {
  eventType: LedgerEventType;
  itemId: string;
  locationId: string;
  lotId?: string | null;
  baseQtyDelta: string;
  unitCost?: string; // Required on inbound (RECEIPT, OPENING); derived from avgUnitCost on outbound if omitted
  packConversionId?: string | null;
  inputQty?: string | null;
  inputUnit?: string | null;
  refType: string;
  refId: string;
  linkedEventId?: string | null;
  reversalOfId?: string | null;
  reason?: string | null;
  isSample?: boolean;
  importRunId?: string | null;
}

export interface PostLedgerOptions {
  requestId: string;
  businessDate: Date;
  postedById: string;
  valuationPolicy?: ValuationPolicy;
  allowNegativeOverride?: boolean;
}

/**
 * Compute new Moving Weighted Average Cost (MWAC) or LATEST cost on inbound stock.
 */
export function computeNewAverageCost(
  prevQty: Decimal,
  prevAvgCost: Decimal,
  deltaQty: Decimal,
  inboundUnitCost: Decimal,
  policy: ValuationPolicy = "MWAC",
): Decimal {
  if (deltaQty.lte(0)) {
    return prevAvgCost;
  }
  if (policy === "LATEST" || prevQty.lte(0)) {
    return inboundUnitCost.toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
  }
  const totalQty = prevQty.plus(deltaQty);
  if (totalQty.lte(0)) {
    return inboundUnitCost.toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
  }
  const prevValue = prevQty.mul(prevAvgCost);
  const inboundValue = deltaQty.mul(inboundUnitCost);
  return prevValue.plus(inboundValue).div(totalQty).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
}

/**
 * Authoritative atomic ledger posting service.
 * Must be called inside a Prisma transaction (`tx`).
 */
export async function postLedgerEntries(
  tx: Prisma.TransactionClient,
  entries: LedgerPostEntry[],
  opts: PostLedgerOptions,
) {
  if (entries.length === 0) {
    return [];
  }

  // Deterministic key ordering to prevent deadlocks on concurrent postings
  const uniqueKeys = Array.from(
    new Map(entries.map((e) => [`${e.itemId}:${e.locationId}`, { itemId: e.itemId, locationId: e.locationId }])).values(),
  ).sort((a, b) => a.itemId.localeCompare(b.itemId) || a.locationId.localeCompare(b.locationId));

  // Lock existing StockBalance rows in deterministic order
  for (const key of uniqueKeys) {
    if (typeof (tx as unknown as { $queryRaw?: unknown }).$queryRaw === "function") {
      await tx.$queryRaw`
        SELECT id FROM "StockBalance"
        WHERE "itemId" = ${key.itemId}::uuid AND "locationId" = ${key.locationId}::uuid
        FOR UPDATE
      `;
    }
  }

  const createdEvents = [];
  const policy = opts.valuationPolicy ?? "MWAC";

  for (const entry of entries) {
    const delta = new Decimal(entry.baseQtyDelta);
    if (delta.isZero()) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "LedgerEvent baseQtyDelta cannot be zero");
    }

    const item = await tx.item.findUnique({ where: { id: entry.itemId } });
    if (!item || !item.isActive) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Item ${entry.itemId} is inactive or missing`);
    }

    const location = await tx.location.findUnique({ where: { id: entry.locationId } });
    if (!location || !location.isActive) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Location ${entry.locationId} is inactive or missing`);
    }

    let balance = await tx.stockBalance.findUnique({
      where: { itemId_locationId: { itemId: entry.itemId, locationId: entry.locationId } },
    });

    const prevBookQty = new Decimal(balance?.bookQty?.toString() ?? "0");
    const prevUsableQty = new Decimal(balance?.usableQty?.toString() ?? "0");
    const prevAvgCost = new Decimal(balance?.avgUnitCost?.toString() ?? "0");

    const newBookQty = prevBookQty.plus(delta);
    const newUsableQty = prevUsableQty.plus(delta);

    // Block negative stock by default (Non-negotiable Rule 3)
    if (newBookQty.lt(0) && !location.allowNegativeStock && !opts.allowNegativeOverride) {
      throw new AppError(
        400,
        ErrorCode.INSUFFICIENT_STOCK,
        `Insufficient stock for ${item.code} at ${location.code}: available ${prevBookQty.toFixed(6)}, delta ${delta.toFixed(6)}`,
        { itemId: item.id, locationId: location.id, available: prevBookQty.toString() },
      );
    }

    const effectiveUnitCost =
      entry.unitCost !== undefined
        ? new Decimal(entry.unitCost)
        : prevAvgCost;

    if (effectiveUnitCost.lt(0)) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Unit cost cannot be negative");
    }

    const newAvgCost = computeNewAverageCost(prevBookQty, prevAvgCost, delta, effectiveUnitCost, policy);
    const totalCost = roundCurrency(delta.abs().mul(effectiveUnitCost));

    const event = await tx.ledgerEvent.create({
      data: {
        id: crypto.randomUUID(),
        requestId: opts.requestId,
        businessDate: opts.businessDate,
        eventType: entry.eventType,
        itemId: entry.itemId,
        locationId: entry.locationId,
        lotId: entry.lotId ?? null,
        baseQtyDelta: delta.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
        unitCost: effectiveUnitCost.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
        totalCost: totalCost.toString(),
        packConversionId: entry.packConversionId ?? null,
        inputQty: entry.inputQty ?? null,
        inputUnit: entry.inputUnit ?? null,
        refType: entry.refType,
        refId: entry.refId,
        linkedEventId: entry.linkedEventId ?? null,
        reversalOfId: entry.reversalOfId ?? null,
        reason: entry.reason ?? null,
        postedById: opts.postedById,
        isSample: entry.isSample ?? false,
        importRunId: entry.importRunId ?? null,
        createdById: opts.postedById,
      },
    });

    if (!balance) {
      balance = await tx.stockBalance.create({
        data: {
          id: crypto.randomUUID(),
          itemId: entry.itemId,
          locationId: entry.locationId,
          bookQty: newBookQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
          usableQty: newUsableQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
          reservedQty: "0",
          avgUnitCost: newAvgCost.toString(),
          lastEventAt: event.postedAt,
          createdById: opts.postedById,
        },
      });
    } else {
      balance = await tx.stockBalance.update({
        where: { id: balance.id },
        data: {
          bookQty: newBookQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
          usableQty: newUsableQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
          avgUnitCost: newAvgCost.toString(),
          lastEventAt: event.postedAt,
        },
      });
    }

    createdEvents.push(event);
  }

  return createdEvents;
}

/**
 * Rebuild StockBalance from immutable LedgerEvent rows (proves balances are derived).
 */
export async function rebuildBalancesFromLedger(
  locationId?: string,
  db: PrismaClient = prisma,
) {
  const events = await db.ledgerEvent.findMany({
    where: locationId ? { locationId } : {},
    orderBy: [{ postedAt: "asc" }, { createdAt: "asc" }],
  });

  const map = new Map<string, { itemId: string; locationId: string; qty: Decimal; avgCost: Decimal; lastAt: Date }>();
  for (const ev of events) {
    const key = `${ev.itemId}:${ev.locationId}`;
    const cur = map.get(key) ?? {
      itemId: ev.itemId,
      locationId: ev.locationId,
      qty: new Decimal(0),
      avgCost: new Decimal(0),
      lastAt: ev.postedAt,
    };
    const delta = new Decimal(ev.baseQtyDelta.toString());
    const uCost = new Decimal(ev.unitCost.toString());
    cur.avgCost = computeNewAverageCost(cur.qty, cur.avgCost, delta, uCost, "MWAC");
    cur.qty = cur.qty.plus(delta);
    cur.lastAt = ev.postedAt;
    map.set(key, cur);
  }

  return Array.from(map.values());
}
