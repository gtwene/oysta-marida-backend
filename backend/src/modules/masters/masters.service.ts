import crypto from "node:crypto";
import { Decimal, ErrorCode } from "@oysta/shared";
import type { BaseUnit, ItemHandlingMode, Prisma, PrismaClient, StorageType } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import type { AuthContext } from "../auth/auth.service.js";

export async function listOutlets(auth: AuthContext, db: PrismaClient = prisma) {
  return db.outlet.findMany({
    where: {
      isActive: true,
      ...(auth.hasGlobalScope ? {} : { id: { in: auth.outletIds } }),
    },
    orderBy: { code: "asc" },
  });
}

export async function listLocations(auth: AuthContext, db: PrismaClient = prisma) {
  return db.location.findMany({
    where: {
      isActive: true,
      ...(auth.hasGlobalScope
        ? {}
        : {
            OR: [{ id: { in: auth.locationIds } }, { outletId: { in: auth.outletIds } }],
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

  return items.map((item) => {
    const lc = latestCostByItem.get(item.id);
    return {
      ...item,
      latestCostPerBase: lc?.unitCostPerBase ?? null,
      latestCostStatus: lc?.status ?? null,
      latestCostDate: lc?.effectiveFrom ?? null,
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
      const ledgerCount = await tx.ledgerEvent.count({ where: { itemId } });
      if (ledgerCount > 0) {
        throw new AppError(
          409,
          ErrorCode.VALIDATION_ERROR,
          "Cannot change base unit after stock movements exist for this item",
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
