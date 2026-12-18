import crypto from "node:crypto";
import { Decimal, ErrorCode } from "@oysta/shared";
import type { BaseUnit, PrismaClient, StorageType } from "@prisma/client";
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
    isCritical?: boolean;
    includeInactive?: boolean;
  },
  db: PrismaClient = prisma,
) {
  return db.item.findMany({
    where: {
      ...(filters.includeInactive ? {} : { isActive: true }),
      ...(filters.category ? { category: filters.category } : {}),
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
    take: 200,
  });
}

export async function createItemWithPacks(
  input: {
    code: string;
    name: string;
    specification?: string;
    category: string;
    baseUnit: BaseUnit;
    storageType?: StorageType;
    shelfLifeDays?: number;
    isPerishable?: boolean;
    trackLots?: boolean;
    isCritical?: boolean;
    densityGPerMl?: string;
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

  return db.$transaction(async (tx) => {
    const item = await tx.item.create({
      data: {
        id: crypto.randomUUID(),
        code: input.code.trim().toUpperCase(),
        name: input.name.trim(),
        specification: input.specification ?? null,
        category: input.category.trim(),
        baseUnit: input.baseUnit,
        storageType: input.storageType ?? "DRY",
        shelfLifeDays: input.shelfLifeDays ?? null,
        isPerishable: input.isPerishable ?? false,
        trackLots: input.trackLots ?? false,
        isCritical: input.isCritical ?? false,
        densityGPerMl: input.densityGPerMl ?? null,
        createdById: actorId,
        packConversions: {
          create: input.packs.map((p) => ({
            id: crypto.randomUUID(),
            packName: p.packName.trim(),
            baseUnitsPerPack: p.baseUnitsPerPack,
            isDefaultPurchase: p.isDefaultPurchase ?? false,
            createdById: actorId,
          })),
        },
      },
      include: { packConversions: true },
    });

    await recordAuditEvent(
      {
        actorId,
        action: "ITEM_CREATED",
        entityType: "Item",
        entityId: item.id,
        afterJson: { code: item.code, name: item.name, baseUnit: item.baseUnit },
      },
      tx,
    );

    return item;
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
