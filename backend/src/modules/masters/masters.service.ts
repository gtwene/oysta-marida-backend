import crypto from "node:crypto";
import { Decimal, ErrorCode, roundCurrency } from "@oysta/shared";
import type { BaseUnit, ItemHandlingMode, Prisma, PrismaClient, StorageType } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { resolveEffectiveAuthScope, type AuthContext } from "../auth/auth.service.js";

export async function listOutlets(auth: AuthContext, db: PrismaClient = prisma) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  return db.outlet.findMany({
    where: {
      isActive: true,
      ...(effectiveAuth.hasGlobalScope ? {} : { id: { in: effectiveAuth.outletIds } }),
    },
    orderBy: { code: "asc" },
  });
}

export async function listLocations(auth: AuthContext, db: PrismaClient = prisma) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  return db.location.findMany({
    where: {
      isActive: true,
      ...(effectiveAuth.hasGlobalScope
        ? {}
        : {
            OR: [
              { id: { in: effectiveAuth.locationIds } },
              { outletId: { in: effectiveAuth.outletIds } },
            ],
          }),
    },
    orderBy: { code: "asc" },
  });
}

export async function searchItems(
  filters: {
    q?: string;
    category?: string;
    handlingMode?: ItemHandlingMode;
    isCritical?: boolean;
    includeInactive?: boolean;
  },
  db: PrismaClient = prisma,
) {
  const items = await db.item.findMany({
    where: {
      ...(filters.includeInactive ? {} : { isActive: true }),
      ...(filters.category ? { category: filters.category } : {}),
      ...(filters.handlingMode ? { handlingMode: filters.handlingMode } : {}),
      ...(filters.isCritical !== undefined ? { isCritical: filters.isCritical } : {}),
      ...(filters.q
        ? {
            OR: [
              { name: { contains: filters.q, mode: "insensitive" } },
              { code: { contains: filters.q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: {
      packConversions: {
        where: { isActive: true },
        orderBy: { isDefaultPurchase: "desc" },
      },
    },
    orderBy: { name: "asc" },
    take: 500,
  });

  if (items.length === 0) return [];
  const itemIds = items.map((i) => i.id);
  const costVersions = await db.costVersion.findMany({
    where: { itemId: { in: itemIds }, status: { not: "SUPERSEDED" } },
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
  });
  const latestCostByItem = new Map<string, { unitCostPerBase: string; status: string; effectiveFrom: string }>();
  for (const cv of costVersions) {
    if (!latestCostByItem.has(cv.itemId)) {
      latestCostByItem.set(cv.itemId, {
        unitCostPerBase: cv.unitCostPerBase.toString(),
        status: cv.status,
        effectiveFrom: cv.effectiveFrom.toISOString().slice(0, 10),
      });
    }
  }

  const inactiveIds = items.filter((i) => !i.isActive).map((i) => i.id);
  const deactivationByItem = new Map<
    string,
    { deactivatedAt: string; deactivatedBy: string; deactivationReason: string | null }
  >();
  if (
    inactiveIds.length > 0 &&
    typeof (db as { auditEvent?: { findMany?: unknown } }).auditEvent?.findMany === "function"
  ) {
    const auditEvents = await db.auditEvent.findMany({
      where: {
        entityType: "Item",
        action: "ITEM_DEACTIVATED",
        entityId: { in: inactiveIds },
      },
      include: { actor: { select: { fullName: true, username: true } } },
      orderBy: { createdAt: "desc" },
    });
    for (const ev of auditEvents) {
      if (ev.entityId && !deactivationByItem.has(ev.entityId)) {
        deactivationByItem.set(ev.entityId, {
          deactivatedAt: ev.createdAt.toISOString(),
          deactivatedBy: ev.actor?.fullName ?? ev.actor?.username ?? "System",
          deactivationReason: ev.reason ?? null,
        });
      }
    }
  }

  return items.map((item) => {
    const lc = latestCostByItem.get(item.id);
    const deact = !item.isActive ? deactivationByItem.get(item.id) : undefined;
    return {
      ...item,
      latestCostPerBase: lc?.unitCostPerBase ?? null,
      latestCostStatus: lc?.status ?? null,
      latestCostDate: lc?.effectiveFrom ?? null,
      deactivatedAt: !item.isActive ? (deact?.deactivatedAt ?? item.updatedAt.toISOString()) : null,
      deactivatedBy: !item.isActive ? (deact?.deactivatedBy ?? "System") : null,
      deactivationReason: !item.isActive ? (deact?.deactivationReason ?? null) : null,
    };
  });
}

export const ITEM_CODE_DIGITS = 6;
const ITEM_CODE_LOCK_KEY = 8801001;

export function formatItemCode(seq: number): string {
  return String(seq).padStart(ITEM_CODE_DIGITS, "0");
}

export function extractItemSequence(code: string): number | null {
  const match = /^(\d{6,})$/.exec(code.trim());
  if (!match) return null;
  const num = Number.parseInt(match[1]!, 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

async function allocateNextItemCode(
  tx: Prisma.TransactionClient | PrismaClient,
): Promise<string> {
  if (typeof (tx as { $executeRawUnsafe?: unknown }).$executeRawUnsafe === "function") {
    await (tx as PrismaClient).$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${ITEM_CODE_LOCK_KEY})`);
  }
  const existing = await tx.item.findMany({
    select: { code: true },
  });
  let maxSeq = 0;
  for (const row of existing) {
    const seq = extractItemSequence(row.code);
    if (seq !== null && seq > maxSeq) {
      maxSeq = seq;
    }
  }
  return formatItemCode(maxSeq + 1);
}

export async function previewNextItemCode(db: PrismaClient = prisma): Promise<string> {
  const existing = await db.item.findMany({
    select: { code: true },
  });
  let maxSeq = 0;
  for (const row of existing) {
    const seq = extractItemSequence(row.code);
    if (seq !== null && seq > maxSeq) {
      maxSeq = seq;
    }
  }
  return formatItemCode(maxSeq + 1);
}

export async function renumberLegacyItemCodes(
  actorId: string | null,
  db: PrismaClient = prisma,
) {
  return db.$transaction(
    async (tx) => {
      if (typeof (tx as { $executeRawUnsafe?: unknown }).$executeRawUnsafe === "function") {
        await (tx as PrismaClient).$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${ITEM_CODE_LOCK_KEY})`);
      }
      const allItems = await tx.item.findMany({
        select: { id: true, code: true, name: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      });

      const usedCodes = new Set<string>();
      let maxSeq = 0;
      const legacyItems: Array<{ id: string; code: string; name: string }> = [];
      for (const item of allItems) {
        const seq = extractItemSequence(item.code);
        if (seq !== null) {
          usedCodes.add(formatItemCode(seq));
          if (seq > maxSeq) maxSeq = seq;
        } else {
          legacyItems.push(item);
        }
      }

      if (legacyItems.length === 0) {
        return {
          updatedCount: 0,
          totalItems: allItems.length,
          nextCode: formatItemCode(maxSeq + 1),
          mappings: [] as Array<{ id: string; name: string; oldCode: string; newCode: string }>,
        };
      }

      const mappings: Array<{ id: string; name: string; oldCode: string; newCode: string }> = [];
      for (const item of legacyItems) {
        const oystMatch = /^OYST-(\d+)$/i.exec(item.code.trim());
        let newCode: string;
        if (oystMatch) {
          const candidateSeq = Number.parseInt(oystMatch[1]!, 10);
          const candidateCode = formatItemCode(candidateSeq);
          if (Number.isFinite(candidateSeq) && candidateSeq > 0 && !usedCodes.has(candidateCode)) {
            newCode = candidateCode;
            if (candidateSeq > maxSeq) maxSeq = candidateSeq;
          } else {
            do {
              maxSeq += 1;
              newCode = formatItemCode(maxSeq);
            } while (usedCodes.has(newCode));
          }
        } else {
          do {
            maxSeq += 1;
            newCode = formatItemCode(maxSeq);
          } while (usedCodes.has(newCode));
        }

        usedCodes.add(newCode);
        mappings.push({
          id: item.id,
          name: item.name,
          oldCode: item.code,
          newCode,
        });
      }

      const BATCH_SIZE = 25;
      for (let i = 0; i < mappings.length; i += BATCH_SIZE) {
        const batch = mappings.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map((m) =>
            tx.item.update({
              where: { id: m.id },
              data: { code: m.newCode },
            }),
          ),
        );
      }

      const nextCode = formatItemCode(maxSeq + 1);
      await recordAuditEvent(
        {
          actorId,
          action: "ITEM_CODES_RENUMBERED",
          entityType: "Item",
          afterJson: {
            updatedCount: mappings.length,
            totalItems: allItems.length,
            nextCode,
            sampleMappings: mappings.slice(0, 25),
          },
        },
        tx,
      );

      return {
        updatedCount: mappings.length,
        totalItems: allItems.length,
        nextCode,
        mappings,
      };
    },
    { timeout: 120_000, maxWait: 15_000 },
  );
}

export async function createItemWithPacks(
  input: {
    code?: string;
    name: string;
    specification?: string;
    category: string;
    baseUnit: BaseUnit;
    handlingMode?: ItemHandlingMode;
    storageType?: StorageType;
    shelfLifeDays?: number;
    isPerishable?: boolean;
    trackLots?: boolean;
    isCritical?: boolean;
    densityGPerMl?: string;
    initialUnitCostPerBase?: string;
    packs: Array<{ packName: string; baseUnitsPerPack: string; isDefaultPurchase?: boolean }>;
  },
  actorId: string,
  db: PrismaClient = prisma,
) {
  for (const pack of input.packs) {
    if (new Decimal(pack.baseUnitsPerPack).lte(0)) {
      throw new AppError(
        400,
        ErrorCode.INVALID_UNIT,
        `Pack "${pack.packName}" must have positive baseUnitsPerPack`,
      );
    }
  }

  const normalizedPacksMap = new Map<
    string,
    { packName: string; baseUnitsPerPack: string; isDefaultPurchase: boolean }
  >();
  for (const pack of input.packs) {
    const cleanName = pack.packName.trim();
    normalizedPacksMap.set(cleanName, {
      packName: cleanName,
      baseUnitsPerPack: pack.baseUnitsPerPack,
      isDefaultPurchase: pack.isDefaultPurchase ?? false,
    });
  }
  const normalizedPacks = Array.from(normalizedPacksMap.values());
  let lastDefaultPackIdx = -1;
  for (let i = 0; i < normalizedPacks.length; i++) {
    if (normalizedPacks[i]!.isDefaultPurchase) {
      lastDefaultPackIdx = i;
    }
  }
  const finalPacks = normalizedPacks.map((p, i) => ({
    ...p,
    isDefaultPurchase: lastDefaultPackIdx >= 0 ? i === lastDefaultPackIdx : false,
  }));

  return db.$transaction(async (tx) => {
    const generatedCode = await allocateNextItemCode(tx);
    const item = await tx.item.create({
      data: {
        id: crypto.randomUUID(),
        code: generatedCode,
        name: input.name.trim(),
        specification: input.specification ?? null,
        category: input.category.trim(),
        baseUnit: input.baseUnit,
        handlingMode: input.handlingMode ?? "PASS_THROUGH",
        storageType: input.storageType ?? "DRY",
        shelfLifeDays: input.shelfLifeDays ?? null,
        isPerishable: input.isPerishable ?? false,
        trackLots: input.trackLots ?? false,
        isCritical: input.isCritical ?? false,
        densityGPerMl: input.densityGPerMl ?? null,
        createdById: actorId,
        packConversions: {
          create: finalPacks.map((p) => ({
            id: crypto.randomUUID(),
            packName: p.packName,
            baseUnitsPerPack: p.baseUnitsPerPack,
            isDefaultPurchase: p.isDefaultPurchase,
            createdById: actorId,
          })),
        },
      },
      include: { packConversions: true },
    });

    if (input.initialUnitCostPerBase && new Decimal(input.initialUnitCostPerBase).gt(0)) {
      await tx.costVersion.create({
        data: {
          id: crypto.randomUUID(),
          itemId: item.id,
          unitCostPerBase: new Decimal(input.initialUnitCostPerBase).toFixed(8),
          effectiveFrom: new Date(),
          source: "MANUAL_CREATE",
          status: "UNVERIFIED",
          createdById: actorId,
        },
      });
    }

    await recordAuditEvent(
      {
        actorId,
        action: "ITEM_CREATED",
        entityType: "Item",
        entityId: item.id,
        afterJson: {
          code: item.code,
          name: item.name,
          baseUnit: item.baseUnit,
          handlingMode: item.handlingMode,
        },
      },
      tx,
    );

    return item;
  });
}

export async function getItemBaseUnitChangeImpact(
  itemId: string,
  db: PrismaClient = prisma,
) {
  const item = await db.item.findUnique({ where: { id: itemId } });
  if (!item) {
    throw new AppError(404, ErrorCode.NOT_FOUND, "Item not found");
  }

  const [balances, nonZeroLots, activeReservationCount, linkedRecipeCount, ledgerCount] =
    await Promise.all([
      db.stockBalance.findMany({
        where: { itemId },
        include: { location: { select: { id: true, code: true, name: true } } },
        orderBy: [{ locationId: "asc" }],
      }),
      db.stockLot.findMany({
        where: { itemId, remainingQty: { not: 0 } },
        select: { id: true, remainingQty: true },
      }),
      db.reservation.count({
        where: { itemId, status: "ACTIVE" },
      }),
      db.recipeLine.count({
        where: { itemId },
      }),
      db.ledgerEvent.count({
        where: { itemId },
      }),
    ]);

  let totalBook = new Decimal(0);
  let totalUsable = new Decimal(0);
  let totalReserved = new Decimal(0);

  const nonZeroBalances = balances.filter((b) => {
    const book = new Decimal(b.bookQty.toString());
    const usable = new Decimal(b.usableQty.toString());
    const reserved = new Decimal(b.reservedQty.toString());
    totalBook = totalBook.plus(book);
    totalUsable = totalUsable.plus(usable);
    totalReserved = totalReserved.plus(reserved);
    return !book.isZero() || !usable.isZero() || !reserved.isZero();
  });

  return {
    itemId: item.id,
    code: item.code,
    name: item.name,
    currentBaseUnit: item.baseUnit,
    nonZeroBalances: nonZeroBalances.map((b) => ({
      locationId: b.locationId,
      locationCode: b.location.code,
      locationName: b.location.name,
      bookQty: new Decimal(b.bookQty.toString()).toString(),
      usableQty: new Decimal(b.usableQty.toString()).toString(),
      reservedQty: new Decimal(b.reservedQty.toString()).toString(),
    })),
    totalBookQty: totalBook.toString(),
    totalUsableQty: totalUsable.toString(),
    totalReservedQty: totalReserved.toString(),
    nonZeroLotCount: nonZeroLots.length,
    activeReservationCount,
    linkedRecipeCount,
    hasLedgerHistory: ledgerCount > 0,
    canChangeDirectly:
      nonZeroBalances.length === 0 && nonZeroLots.length === 0 && activeReservationCount === 0,
  };
}

export async function updateItemWithPacks(
  itemId: string,
  input: {
    name?: string;
    specification?: string | null;
    category?: string;
    baseUnit?: BaseUnit;
    handlingMode?: ItemHandlingMode;
    storageType?: StorageType;
    shelfLifeDays?: number | null;
    isPerishable?: boolean;
    trackLots?: boolean;
    isCritical?: boolean;
    isActive?: boolean;
    newUnitCostPerBase?: string;
    forceZeroBalancesForBaseUnitChange?: boolean;
    baseUnitChangeReason?: string;
    packs?: Array<{ packName: string; baseUnitsPerPack: string; isDefaultPurchase?: boolean }>;
  },
  actorId: string,
  db: PrismaClient = prisma,
) {
  if (input.packs) {
    for (const pack of input.packs) {
      if (new Decimal(pack.baseUnitsPerPack).lte(0)) {
        throw new AppError(
          400,
          ErrorCode.INVALID_UNIT,
          `Pack "${pack.packName}" must have positive baseUnitsPerPack`,
        );
      }
    }
  }

  return db.$transaction(async (tx) => {
    const existing = await tx.item.findUnique({
      where: { id: itemId },
      include: { packConversions: { where: { isActive: true }, orderBy: { isDefaultPurchase: "desc" } } },
    });
    if (!existing) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "Item not found");
    }
    const prevCost =
      typeof (tx as { costVersion?: { findFirst?: unknown } }).costVersion?.findFirst === "function"
        ? await tx.costVersion.findFirst({
            where: { itemId, status: { not: "SUPERSEDED" } },
            orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
          })
        : null;

    if (input.baseUnit && input.baseUnit !== existing.baseUnit) {
      if (prevCost && (!input.newUnitCostPerBase || new Decimal(input.newUnitCostPerBase).lte(0))) {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          `Please enter a New Cost per Unit in ${input.baseUnit} when changing base unit from ${existing.baseUnit} to ${input.baseUnit}.`,
        );
      }

      const balances =
        typeof (tx as { stockBalance?: { findMany?: unknown } }).stockBalance?.findMany === "function"
          ? await tx.stockBalance.findMany({
              where: { itemId },
              include: { location: { select: { code: true, name: true } } },
              orderBy: [{ locationId: "asc" }],
            })
          : [];

      let totalBook = new Decimal(0);
      let totalUsable = new Decimal(0);
      let totalReserved = new Decimal(0);

      const nonZeroBalances = balances.filter((b) => {
        const book = new Decimal(b.bookQty.toString());
        const usable = new Decimal(b.usableQty.toString());
        const reserved = new Decimal(b.reservedQty.toString());
        totalBook = totalBook.plus(book);
        totalUsable = totalUsable.plus(usable);
        totalReserved = totalReserved.plus(reserved);
        return !book.isZero() || !usable.isZero() || !reserved.isZero();
      });

      const nonZeroLots =
        typeof (tx as { stockLot?: { findMany?: unknown } }).stockLot?.findMany === "function"
          ? await tx.stockLot.findMany({
              where: { itemId, remainingQty: { not: 0 } },
              select: { id: true, remainingQty: true },
            })
          : [];

      const activeReservations =
        typeof (tx as { reservation?: { findMany?: unknown } }).reservation?.findMany === "function"
          ? await tx.reservation.findMany({
              where: { itemId, status: "ACTIVE" },
              select: { id: true },
            })
          : [];

      const hasNonZeroState =
        nonZeroBalances.length > 0 || nonZeroLots.length > 0 || activeReservations.length > 0;

      if (hasNonZeroState) {
        if (!input.forceZeroBalancesForBaseUnitChange) {
          throw new AppError(
            409,
            ErrorCode.VALIDATION_ERROR,
            `Cannot change base unit from ${existing.baseUnit} to ${input.baseUnit} while non-zero stock or reservations exist across ${nonZeroBalances.length} location(s). Zero stock first or confirm Force Zero to 0.`,
            {
              code: "NON_ZERO_BALANCES",
              nonZeroLocations: nonZeroBalances.map((b) => ({
                locationId: b.locationId,
                locationCode: b.location.code,
                locationName: b.location.name,
                bookQty: new Decimal(b.bookQty.toString()).toString(),
                usableQty: new Decimal(b.usableQty.toString()).toString(),
                reservedQty: new Decimal(b.reservedQty.toString()).toString(),
              })),
              totalBookQty: totalBook.toString(),
              totalUsableQty: totalUsable.toString(),
              totalReservedQty: totalReserved.toString(),
              nonZeroLotCount: nonZeroLots.length,
              activeReservationCount: activeReservations.length,
            },
          );
        }

        if (typeof (tx as unknown as { $queryRaw?: unknown }).$queryRaw === "function") {
          for (const bal of nonZeroBalances) {
            await tx.$queryRaw`
              SELECT id FROM "StockBalance"
              WHERE "itemId" = ${itemId}::uuid AND "locationId" = ${bal.locationId}::uuid
              FOR UPDATE
            `;
          }
        }

        const todayIso = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Africa/Accra",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date());
        const businessDate = new Date(`${todayIso}T00:00:00.000Z`);
        const now = new Date();
        const resetBatchId = crypto.randomUUID();
        const requestId = crypto.randomUUID();
        const reason =
          input.baseUnitChangeReason?.trim() ||
          `Force-zeroed stock balances for base unit change (${existing.baseUnit} -> ${input.baseUnit})`;

        const ledgerEvents = nonZeroBalances
          .filter((bal) => !new Decimal(bal.bookQty.toString()).isZero())
          .map((bal) => {
            const book = new Decimal(bal.bookQty.toString());
            const delta = book.negated();
            const avgCost = new Decimal(bal.avgUnitCost.toString());
            return {
              id: crypto.randomUUID(),
              requestId,
              businessDate,
              postedAt: now,
              eventType: "COUNT_ADJUSTMENT" as const,
              itemId,
              locationId: bal.locationId,
              baseQtyDelta: delta.toFixed(6),
              unitCost: avgCost.toFixed(8),
              totalCost: roundCurrency(delta.mul(avgCost)).toFixed(4),
              inputUnit: existing.baseUnit,
              refType: "BaseUnitChangeReset",
              refId: resetBatchId,
              reason,
              postedById: actorId,
              createdById: actorId,
            };
          });

        if (
          ledgerEvents.length > 0 &&
          typeof (tx as { ledgerEvent?: { createMany?: unknown } }).ledgerEvent?.createMany ===
            "function"
        ) {
          await tx.ledgerEvent.createMany({ data: ledgerEvents });
        }

        if (nonZeroBalances.length > 0) {
          await tx.stockBalance.updateMany({
            where: { id: { in: nonZeroBalances.map((b) => b.id) } },
            data: {
              bookQty: "0",
              usableQty: "0",
              reservedQty: "0",
              lastEventAt: now,
            },
          });
        }

        if (nonZeroLots.length > 0) {
          await tx.stockLot.updateMany({
            where: { id: { in: nonZeroLots.map((l) => l.id) } },
            data: { remainingQty: "0" },
          });
        }

        if (activeReservations.length > 0) {
          await tx.reservation.updateMany({
            where: { id: { in: activeReservations.map((r) => r.id) } },
            data: { status: "CANCELLED" },
          });
        }

        await recordAuditEvent(
          {
            actorId,
            action: "ITEM_FORCE_ZEROED_FOR_BASE_UNIT_CHANGE",
            entityType: "Item",
            entityId: itemId,
            beforeJson: {
              code: existing.code,
              name: existing.name,
              baseUnit: existing.baseUnit,
              zeroedLocations: nonZeroBalances.map((b) => ({
                locationId: b.locationId,
                locationCode: b.location.code,
                locationName: b.location.name,
                bookQty: new Decimal(b.bookQty.toString()).toString(),
                usableQty: new Decimal(b.usableQty.toString()).toString(),
                reservedQty: new Decimal(b.reservedQty.toString()).toString(),
              })),
              totalBookQty: totalBook.toString(),
              totalUsableQty: totalUsable.toString(),
              totalReservedQty: totalReserved.toString(),
              nonZeroLotCount: nonZeroLots.length,
              activeReservationCount: activeReservations.length,
            },
            afterJson: {
              baseUnit: input.baseUnit,
              resetBatchId,
              clearedLocationCount: nonZeroBalances.length,
              ledgerEventCount: ledgerEvents.length,
              clearedLotCount: nonZeroLots.length,
              cancelledReservationCount: activeReservations.length,
            },
            reason,
            requestId,
          },
          tx,
        );
      }
    }

    await tx.item.update({
      where: { id: itemId },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.specification !== undefined ? { specification: input.specification } : {}),
        ...(input.category !== undefined ? { category: input.category.trim() } : {}),
        ...(input.baseUnit !== undefined ? { baseUnit: input.baseUnit } : {}),
        ...(input.handlingMode !== undefined ? { handlingMode: input.handlingMode } : {}),
        ...(input.storageType !== undefined ? { storageType: input.storageType } : {}),
        ...(input.shelfLifeDays !== undefined ? { shelfLifeDays: input.shelfLifeDays } : {}),
        ...(input.isPerishable !== undefined ? { isPerishable: input.isPerishable } : {}),
        ...(input.trackLots !== undefined ? { trackLots: input.trackLots } : {}),
        ...(input.isCritical !== undefined ? { isCritical: input.isCritical } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    if (input.packs && input.packs.length > 0) {
      const hasDefaultInBatch = input.packs.some((p) => p.isDefaultPurchase);
      let lastDefaultIndex = -1;
      if (hasDefaultInBatch) {
        await tx.packConversion.updateMany({
          where: { itemId, isDefaultPurchase: true },
          data: { isDefaultPurchase: false },
        });
        for (let i = 0; i < input.packs.length; i++) {
          if (input.packs[i]!.isDefaultPurchase) {
            lastDefaultIndex = i;
          }
        }
      }

      for (let i = 0; i < input.packs.length; i++) {
        const pack = input.packs[i]!;
        const cleanName = pack.packName.trim();
        const isDefault = hasDefaultInBatch ? i === lastDefaultIndex : false;
        await tx.packConversion.upsert({
          where: { itemId_packName: { itemId, packName: cleanName } },
          update: {
            baseUnitsPerPack: pack.baseUnitsPerPack,
            isDefaultPurchase: isDefault,
            isActive: true,
          },
          create: {
            id: crypto.randomUUID(),
            itemId,
            packName: cleanName,
            baseUnitsPerPack: pack.baseUnitsPerPack,
            isDefaultPurchase: isDefault,
            isActive: true,
            createdById: actorId,
          },
        });
      }
    }

    if (input.newUnitCostPerBase && new Decimal(input.newUnitCostPerBase).gt(0)) {
      await tx.costVersion.updateMany({
        where: { itemId, status: { not: "SUPERSEDED" } },
        data: { status: "SUPERSEDED" },
      });
      await tx.costVersion.create({
        data: {
          id: crypto.randomUUID(),
          itemId,
          unitCostPerBase: new Decimal(input.newUnitCostPerBase).toFixed(8),
          effectiveFrom: new Date(),
          source: "MANUAL_EDIT",
          status: "UNVERIFIED",
          createdById: actorId,
        },
      });
    }

    const updated = await tx.item.findUnique({
      where: { id: itemId },
      include: { packConversions: { where: { isActive: true }, orderBy: { isDefaultPurchase: "desc" } } },
    });

    const prevDefaultPack =
      existing.packConversions?.find((p) => p.isDefaultPurchase) ?? existing.packConversions?.[0] ?? null;
    const nextDefaultPack =
      updated?.packConversions?.find((p) => p.isDefaultPurchase) ?? updated?.packConversions?.[0] ?? null;
    const nextCostPerBase =
      input.newUnitCostPerBase && new Decimal(input.newUnitCostPerBase).gt(0)
        ? new Decimal(input.newUnitCostPerBase).toFixed(8)
        : (prevCost?.unitCostPerBase?.toString() ?? null);

    await recordAuditEvent(
      {
        actorId,
        action: "ITEM_UPDATED",
        entityType: "Item",
        entityId: itemId,
        beforeJson: {
          code: existing.code,
          name: existing.name,
          category: existing.category,
          baseUnit: existing.baseUnit,
          handlingMode: existing.handlingMode,
          storageType: existing.storageType,
          isCritical: existing.isCritical,
          isActive: existing.isActive,
          defaultPack: prevDefaultPack
            ? `${prevDefaultPack.packName} (${prevDefaultPack.baseUnitsPerPack.toString()})`
            : null,
          unitCostPerBase: prevCost?.unitCostPerBase?.toString() ?? null,
        },
        afterJson: {
          code: updated?.code,
          name: updated?.name,
          category: updated?.category,
          baseUnit: updated?.baseUnit,
          handlingMode: updated?.handlingMode,
          storageType: updated?.storageType,
          isCritical: updated?.isCritical,
          isActive: updated?.isActive,
          defaultPack: nextDefaultPack
            ? `${nextDefaultPack.packName} (${nextDefaultPack.baseUnitsPerPack.toString()})`
            : null,
          unitCostPerBase: nextCostPerBase,
        },
      },
      tx,
    );

    return updated!;
  });
}

export async function deactivateItem(
  itemId: string,
  reason: string,
  actorId: string,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const existing = await tx.item.findUnique({ where: { id: itemId } });
    if (!existing) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "Item not found");
    }

    const updated = await tx.item.update({
      where: { id: itemId },
      data: { isActive: false },
    });

    await recordAuditEvent(
      {
        actorId,
        action: "ITEM_DEACTIVATED",
        entityType: "Item",
        entityId: itemId,
        beforeJson: { isActive: existing.isActive },
        afterJson: { isActive: false },
        reason,
      },
      tx,
    );

    return updated;
  });
}

export async function listSuppliers(db: PrismaClient = prisma) {
  return db.supplier.findMany({
    where: { isActive: true },
    include: { supplierItems: { where: { isActive: true } } },
    orderBy: { name: "asc" },
  });
}

export async function listLocationPolicies(
  auth: AuthContext,
  locationId?: string,
  db: PrismaClient = prisma,
) {
  return db.itemLocationPolicy.findMany({
    where: {
      ...(locationId ? { locationId } : {}),
      ...(auth.hasGlobalScope ? {} : { locationId: { in: auth.locationIds } }),
    },
    include: { item: true, location: true },
  });
}
