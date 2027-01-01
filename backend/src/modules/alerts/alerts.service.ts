import crypto from "node:crypto";
import { ErrorCode } from "@oysta/shared";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { resolveEffectiveAuthScope, type AuthContext } from "../auth/auth.service.js";

const STORE_FULFILLER_ROLES = new Set(["STOREKEEPER", "PROCUREMENT", "ADMIN", "COO", "CEO"]);

export function isStoreFulfiller(auth: AuthContext): boolean {
  if (auth.hasGlobalScope) return true;
  if (auth.roles.some((r) => STORE_FULFILLER_ROLES.has(r))) return true;
  if (auth.permissions.includes("*")) return true;
  return (
    auth.permissions.includes("transfers:create") ||
    auth.permissions.includes("receipts:create")
  );
}

export interface NotificationChannel {
  send(recipient: string, title: string, message: string): Promise<void>;
}

export async function createInAppAlert(
  input: {
    alertType: string;
    severity?: "INFO" | "WARNING" | "CRITICAL";
    outletId?: string;
    title: string;
    message: string;
    entityType?: string;
    entityId?: string;
  },
  db: PrismaClient = prisma,
) {
  return db.alertEvent.create({
    data: {
      id: crypto.randomUUID(),
      alertType: input.alertType,
      severity: input.severity ?? "WARNING",
      outletId: input.outletId ?? null,
      title: input.title,
      message: input.message,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
    },
  });
}

export async function listInAppAlerts(
  auth: AuthContext,
  options: { alertType?: string; unreadOnly?: boolean; limit?: number } = {},
  db: PrismaClient = prisma,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  const fulfiller = isStoreFulfiller(effectiveAuth);
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);

  const scopeWhere =
    fulfiller && (!options.alertType || options.alertType === "STOCK_REQUESTED")
      ? {}
      : effectiveAuth.hasGlobalScope
        ? {}
        : { outletId: { in: effectiveAuth.outletIds } };

  const baseWhere = {
    ...(options.alertType ? { alertType: options.alertType } : {}),
    ...scopeWhere,
  };

  const [alerts, unreadCount, pendingRequisitionsCount] = await Promise.all([
    db.alertEvent.findMany({
      where: {
        ...baseWhere,
        ...(options.unreadOnly ? { isRead: false, resolvedAt: null } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    db.alertEvent.count({
      where: {
        ...baseWhere,
        isRead: false,
        resolvedAt: null,
      },
    }),
    typeof db.purchaseRequisition?.count === "function"
      ? db.purchaseRequisition.count({
          where: {
            status: { in: ["SUBMITTED", "APPROVED"] },
            ...(fulfiller ? {} : { locationId: { in: effectiveAuth.locationIds } }),
          },
        })
      : Promise.resolve(0),
  ]);

  return {
    alerts: alerts.map((a) => ({
      id: a.id,
      alertType: a.alertType,
      severity: a.severity,
      outletId: a.outletId,
      title: a.title,
      message: a.message,
      entityType: a.entityType,
      entityId: a.entityId,
      isRead: a.isRead,
      resolvedAt: a.resolvedAt ? a.resolvedAt.toISOString() : null,
      createdAt: a.createdAt.toISOString(),
    })),
    unreadCount,
    pendingRequisitionsCount,
  };
}

export async function markAlertRead(
  alertId: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  const existing = await db.alertEvent.findUnique({ where: { id: alertId } });
  if (!existing) {
    throw new AppError(404, ErrorCode.NOT_FOUND, "Notification not found");
  }
  const fulfiller = isStoreFulfiller(effectiveAuth);
  if (
    !fulfiller &&
    !effectiveAuth.hasGlobalScope &&
    existing.outletId &&
    !effectiveAuth.outletIds.includes(existing.outletId)
  ) {
    throw new AppError(403, ErrorCode.FORBIDDEN, "Not authorized for this notification");
  }

  const updated = await db.alertEvent.update({
    where: { id: alertId },
    data: { isRead: true },
  });
  return { id: updated.id, isRead: updated.isRead };
}

export async function markAllAlertsRead(
  auth: AuthContext,
  alertType?: string,
  db: PrismaClient = prisma,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  const fulfiller = isStoreFulfiller(effectiveAuth);
  const scopeWhere =
    fulfiller && (!alertType || alertType === "STOCK_REQUESTED")
      ? {}
      : effectiveAuth.hasGlobalScope
        ? {}
        : { outletId: { in: effectiveAuth.outletIds } };

  const result = await db.alertEvent.updateMany({
    where: {
      ...(alertType ? { alertType } : {}),
      ...scopeWhere,
      isRead: false,
    },
    data: { isRead: true },
  });

  return { updatedCount: result.count };
}
