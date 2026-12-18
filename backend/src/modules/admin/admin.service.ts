import crypto from "node:crypto";
import { ErrorCode } from "@oysta/shared";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { hashSecret } from "../auth/auth.service.js";

export async function listRolesWithPermissions(db: PrismaClient = prisma) {
  return db.role.findMany({
    where: { isActive: true },
    include: { permissions: { include: { permission: true } } },
    orderBy: { code: "asc" },
  });
}

export async function listUsersWithScopes(db: PrismaClient = prisma) {
  return db.user.findMany({
    where: { isActive: true },
    select: {
      id: true,
      username: true,
      email: true,
      fullName: true,
      twoFactorEnabled: true,
      isActive: true,
      createdAt: true,
      roles: { include: { role: true } },
      outletScopes: { include: { outlet: true, location: true } },
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function createManagedUser(
  input: {
    username: string;
    email?: string;
    fullName: string;
    password?: string;
    pin?: string;
    roleIds: string[];
    outletScopes?: Array<{ outletId?: string; locationId?: string }>;
  },
  actorId: string,
  db: PrismaClient = prisma,
) {
  const normalizedUsername = input.username.trim().toLowerCase();
  const normalizedEmail = input.email?.trim().toLowerCase() ?? null;
  const passwordHash = input.password ? await hashSecret(input.password) : null;
  const pinHash = input.pin ? await hashSecret(input.pin) : null;

  return db.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({
      where: { username: normalizedUsername },
    });

    if (existing) {
      if (existing.isActive) {
        throw new AppError(409, ErrorCode.DUPLICATE, `Username "${normalizedUsername}" already exists`);
      }

      // Reactivate previously soft-deleted user with new credentials & roles
      await tx.userRole.deleteMany({ where: { userId: existing.id } });
      await tx.userOutlet.deleteMany({ where: { userId: existing.id } });

      const reactivated = await tx.user.update({
        where: { id: existing.id },
        data: {
          email: normalizedEmail,
          fullName: input.fullName.trim(),
          passwordHash,
          pinHash,
          isActive: true,
          roles: { create: input.roleIds.map((roleId) => ({ roleId })) },
          outletScopes: {
            create: (input.outletScopes ?? []).map((s) => ({
              id: crypto.randomUUID(),
              outletId: s.outletId ?? null,
              locationId: s.locationId ?? null,
              createdById: actorId,
            })),
          },
        },
        select: { id: true, username: true, email: true, fullName: true, isActive: true },
      });

      await recordAuditEvent(
        {
          actorId,
          action: "USER_REACTIVATED",
          entityType: "User",
          entityId: reactivated.id,
          afterJson: { username: reactivated.username, roleIds: input.roleIds },
        },
        tx,
      );

      return reactivated;
    }

    const userId = crypto.randomUUID();
    const user = await tx.user.create({
      data: {
        id: userId,
        username: normalizedUsername,
        email: normalizedEmail,
        fullName: input.fullName.trim(),
        passwordHash,
        pinHash,
        createdById: actorId,
        roles: {
          create: input.roleIds.map((roleId) => ({ roleId })),
        },
        outletScopes: {
          create: (input.outletScopes ?? []).map((s) => ({
            id: crypto.randomUUID(),
            outletId: s.outletId ?? null,
            locationId: s.locationId ?? null,
            createdById: actorId,
          })),
        },
      },
      select: {
        id: true,
        username: true,
        email: true,
        fullName: true,
        isActive: true,
      },
    });

    await recordAuditEvent(
      {
        actorId,
        action: "USER_CREATED",
        entityType: "User",
        entityId: user.id,
        afterJson: { username: user.username, roleIds: input.roleIds },
      },
      tx,
    );

    return user;
  });
}

export async function assignUserRolesAndScopes(
  targetUserId: string,
  input: {
    roleIds: string[];
    outletScopes: Array<{ outletId?: string; locationId?: string }>;
    reason: string;
  },
  actorId: string,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({
      where: { id: targetUserId },
      include: { roles: true, outletScopes: true },
    });
    if (!existing) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "User not found");
    }

    await tx.userRole.deleteMany({ where: { userId: targetUserId } });
    await tx.userOutlet.deleteMany({ where: { userId: targetUserId } });

    if (input.roleIds.length > 0) {
      await tx.userRole.createMany({
        data: input.roleIds.map((roleId) => ({ userId: targetUserId, roleId })),
      });
    }

    if (input.outletScopes.length > 0) {
      await tx.userOutlet.createMany({
        data: input.outletScopes.map((s) => ({
          id: crypto.randomUUID(),
          userId: targetUserId,
          outletId: s.outletId ?? null,
          locationId: s.locationId ?? null,
          createdById: actorId,
        })),
      });
    }

    await recordAuditEvent(
      {
        actorId,
        action: "USER_ROLES_UPDATED",
        entityType: "User",
        entityId: targetUserId,
        beforeJson: { roleIds: existing.roles.map((r) => r.roleId) },
        afterJson: { roleIds: input.roleIds, outletScopes: input.outletScopes },
        reason: input.reason,
      },
      tx,
    );

    return tx.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        username: true,
        fullName: true,
        roles: { include: { role: true } },
        outletScopes: true,
      },
    });
  });
}

export async function deleteManagedUser(
  targetUserId: string,
  actorId: string,
  reason = "Removed by Super Admin",
  db: PrismaClient = prisma,
) {
  if (targetUserId === actorId) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Super Admin cannot delete their own account");
  }

  return db.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { id: targetUserId } });
    if (!existing) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "User not found");
    }

    await tx.userRole.deleteMany({ where: { userId: targetUserId } });
    await tx.userOutlet.deleteMany({ where: { userId: targetUserId } });

    const updated = await tx.user.update({
      where: { id: targetUserId },
      data: {
        isActive: false,
        passwordHash: null,
        pinHash: null,
      },
      select: { id: true, username: true, isActive: true },
    });

    await recordAuditEvent(
      {
        actorId,
        action: "USER_DELETED",
        entityType: "User",
        entityId: targetUserId,
        beforeJson: { username: existing.username, isActive: existing.isActive },
        afterJson: { isActive: false },
        reason,
      },
      tx,
    );

    return updated;
  });
}

export async function listAllLocationsAndOutlets(db: PrismaClient = prisma) {
  const [locations, outlets] = await Promise.all([
    db.location.findMany({
      where: { isActive: true },
      include: { outlet: true },
      orderBy: { code: "asc" },
    }),
    db.outlet.findMany({
      where: { isActive: true },
      orderBy: { code: "asc" },
    }),
  ]);
  return { locations, outlets };
}

export async function createManagedLocation(
  input: {
    code: string;
    name: string;
    locationType: "CENTRAL_STORE" | "UNIT_STORE" | "BAR" | "KITCHEN" | "COLD_ROOM" | "HOUSEKEEPING";
    outletId?: string | null;
  },
  actorId: string,
  db: PrismaClient = prisma,
) {
  const normalizedCode = input.code.trim().toUpperCase();
  return db.$transaction(async (tx) => {
    const existing = await tx.location.findUnique({ where: { code: normalizedCode } });
    if (existing) {
      if (existing.isActive) {
        throw new AppError(409, ErrorCode.DUPLICATE, `Location code "${normalizedCode}" already exists`);
      }
      const reactivated = await tx.location.update({
        where: { id: existing.id },
        data: {
          name: input.name.trim(),
          locationType: input.locationType,
          outletId: input.outletId ?? null,
          isActive: true,
        },
      });
      await recordAuditEvent(
        {
          actorId,
          action: "LOCATION_REACTIVATED",
          entityType: "Location",
          entityId: reactivated.id,
          afterJson: { code: reactivated.code, name: reactivated.name },
        },
        tx,
      );
      return reactivated;
    }

    const created = await tx.location.create({
      data: {
        id: crypto.randomUUID(),
        code: normalizedCode,
        name: input.name.trim(),
        locationType: input.locationType,
        outletId: input.outletId ?? null,
        createdById: actorId,
      },
    });
    await recordAuditEvent(
      {
        actorId,
        action: "LOCATION_CREATED",
        entityType: "Location",
        entityId: created.id,
        afterJson: { code: created.code, name: created.name, locationType: created.locationType },
      },
      tx,
    );
    return created;
  });
}

export async function deleteManagedLocation(
  locationId: string,
  actorId: string,
  reason = "Removed by Super Admin",
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const existing = await tx.location.findUnique({ where: { id: locationId } });
    if (!existing) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "Location not found");
    }
    const updated = await tx.location.update({
      where: { id: locationId },
      data: { isActive: false },
    });
    await recordAuditEvent(
      {
        actorId,
        action: "LOCATION_DELETED",
        entityType: "Location",
        entityId: locationId,
        beforeJson: { code: existing.code, isActive: true },
        afterJson: { isActive: false },
        reason,
      },
      tx,
    );
    return updated;
  });
}
