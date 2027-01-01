import crypto from "node:crypto";
import { ErrorCode } from "@oysta/shared";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { getEscalationConfig } from "../admin/escalation-config.service.js";
import { resolveEffectiveAuthScope, type AuthContext } from "../auth/auth.service.js";

const STORE_FULFILLER_ROLES = new Set(["STOREKEEPER", "PROCUREMENT", "ADMIN", "COO"]);

export function isStoreFulfiller(auth: AuthContext): boolean {
  if (auth.hasGlobalScope && auth.roles.some((r) => r === "ADMIN" || r === "COO" || r === "STOREKEEPER" || r === "PROCUREMENT")) {
    return true;
  }
  if (auth.roles.some((r) => STORE_FULFILLER_ROLES.has(r))) return true;
  if (auth.permissions.includes("*")) return true;
  return (
    auth.permissions.includes("transfers:create") ||
    auth.permissions.includes("receipts:create")
  );
}

export function canReceiveEscalationAlert(auth: AuthContext, escalationRoleCodes: string[]): boolean {
  if (auth.roles.includes("ADMIN") || auth.permissions.includes("*")) return true;
  return auth.roles.some((r) => escalationRoleCodes.includes(r));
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
  const escalationConfig = await getEscalationConfig(db);
  const canReceiveStockAlerts = isStoreFulfiller(effectiveAuth);
  const canReceiveEscalationAlerts = canReceiveEscalationAlert(
    effectiveAuth,
    escalationConfig.recipientRoleCodes,
  );
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);

  const allowedTypes: string[] = [];
  if (canReceiveStockAlerts) allowedTypes.push("STOCK_REQUESTED");
  if (canReceiveEscalationAlerts) allowedTypes.push("PROCUREMENT_ESCALATION");

  if (options.alertType && !allowedTypes.includes(options.alertType)) {
    return {
      alerts: [],
      unreadCount: 0,
      pendingRequisitionsCount: 0,
      canReceiveStockAlerts,
      canReceiveEscalationAlerts,
      escalationRoleCodes: escalationConfig.recipientRoleCodes,
    };
  }

  if (allowedTypes.length === 0) {
    return {
      alerts: [],
      unreadCount: 0,
      pendingRequisitionsCount: 0,
      canReceiveStockAlerts,
      canReceiveEscalationAlerts,
      escalationRoleCodes: escalationConfig.recipientRoleCodes,
    };
  }

  const typeWhere = options.alertType
    ? { alertType: options.alertType }
    : { alertType: { in: allowedTypes } };

  const [alerts, unreadCount, pendingRequisitionsCount] = await Promise.all([
    db.alertEvent.findMany({
      where: {
        ...typeWhere,
        ...(options.unreadOnly ? { isRead: false, resolvedAt: null } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    db.alertEvent.count({
      where: {
        ...typeWhere,
        isRead: false,
        resolvedAt: null,
      },
    }),
    typeof db.purchaseRequisition?.count === "function"
      ? db.purchaseRequisition.count({
          where: {
            status: { in: ["SUBMITTED", "APPROVED"] },
            ...(canReceiveStockAlerts || canReceiveEscalationAlerts
              ? {}
              : { locationId: { in: effectiveAuth.locationIds } }),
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
    canReceiveStockAlerts,
    canReceiveEscalationAlerts,
    escalationRoleCodes: escalationConfig.recipientRoleCodes,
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
  const escalationConfig = await getEscalationConfig(db);
  const canStock = isStoreFulfiller(effectiveAuth);
  const canEsc = canReceiveEscalationAlert(effectiveAuth, escalationConfig.recipientRoleCodes);
  const allowed =
    (existing.alertType === "STOCK_REQUESTED" && canStock) ||
    (existing.alertType === "PROCUREMENT_ESCALATION" && canEsc) ||
    effectiveAuth.hasGlobalScope ||
    (existing.outletId && effectiveAuth.outletIds.includes(existing.outletId));
  if (!allowed) {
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
  const escalationConfig = await getEscalationConfig(db);
  const allowedTypes: string[] = [];
  if (isStoreFulfiller(effectiveAuth)) allowedTypes.push("STOCK_REQUESTED");
  if (canReceiveEscalationAlert(effectiveAuth, escalationConfig.recipientRoleCodes)) {
    allowedTypes.push("PROCUREMENT_ESCALATION");
  }

  const targetTypes = alertType ? allowedTypes.filter((t) => t === alertType) : allowedTypes;
  if (targetTypes.length === 0) {
    return { updatedCount: 0 };
  }

  const result = await db.alertEvent.updateMany({
    where: {
      alertType: { in: targetTypes },
      isRead: false,
    },
    data: { isRead: true },
  });

  return { updatedCount: result.count };
}
