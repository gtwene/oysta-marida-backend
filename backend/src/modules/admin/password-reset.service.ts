import { ErrorCode } from "@oysta/shared";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { updateManagedUser } from "./admin.service.js";

export const PASSWORD_RESET_ALERT_TYPE = "PASSWORD_RESET_REQUEST";
const DEDUP_WINDOW_MS = 10 * 60 * 1000;

export const GENERIC_FORGOT_PASSWORD_MESSAGE =
  "If an active account matches your details, your password reset request has been reported to the Super Admin.";

export interface ForgotPasswordSubmissionResult {
  ok: true;
  message: string;
}

export interface PasswordResetRequestDto {
  id: string;
  userId: string;
  username: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  roles: string[];
  note: string;
  status: "OPEN" | "RESOLVED";
  createdAt: string;
  resolvedAt: string | null;
}

export async function submitPasswordResetRequest(
  input: { identifier: string; note?: string },
  meta: { ipAddress?: string | null; requestId?: string | null },
  db: PrismaClient = prisma,
): Promise<ForgotPasswordSubmissionResult> {
  const identifier = input.identifier.trim();
  const note = input.note?.trim() || "Employee reported a forgotten password from the login screen.";

  const user = await db.user.findFirst({
    where: {
      isActive: true,
      OR: [
        { username: { equals: identifier, mode: "insensitive" } },
        { email: { equals: identifier, mode: "insensitive" } },
        { phone: identifier },
      ],
    },
    select: {
      id: true,
      username: true,
      fullName: true,
      email: true,
      phone: true,
    },
  });

  if (user) {
    const cutoff = new Date(Date.now() - DEDUP_WINDOW_MS);
    const existingOpen = await db.alertEvent.findFirst({
      where: {
        alertType: PASSWORD_RESET_ALERT_TYPE,
        entityType: "User",
        entityId: user.id,
        resolvedAt: null,
        createdAt: { gte: cutoff },
      },
      orderBy: { createdAt: "desc" },
    });

    if (existingOpen) {
      await db.alertEvent.update({
        where: { id: existingOpen.id },
        data: {
          message: note,
          isRead: false,
          updatedAt: new Date(),
        },
      });
    } else {
      await db.alertEvent.create({
        data: {
          alertType: PASSWORD_RESET_ALERT_TYPE,
          severity: "HIGH",
          title: `Password Reset Request: ${user.fullName} (${user.username})`,
          message: note,
          entityType: "User",
          entityId: user.id,
          isRead: false,
          createdById: user.id,
        },
      });
    }

    await recordAuditEvent(
      {
        actorId: user.id,
        action: "PASSWORD_RESET_REQUESTED",
        entityType: "User",
        entityId: user.id,
        afterJson: {
          username: user.username,
          deduplicated: Boolean(existingOpen),
          note,
        },
        reason: note,
        requestId: meta.requestId ?? null,
        ipAddress: meta.ipAddress ?? null,
      },
      db,
    );
  }

  return {
    ok: true,
    message: GENERIC_FORGOT_PASSWORD_MESSAGE,
  };
}

export async function listPasswordResetRequests(
  db: PrismaClient = prisma,
): Promise<PasswordResetRequestDto[]> {
  const alerts = await db.alertEvent.findMany({
    where: {
      alertType: PASSWORD_RESET_ALERT_TYPE,
    },
    orderBy: [{ resolvedAt: "asc" }, { createdAt: "desc" }],
    take: 50,
  });

  const userIds = Array.from(
    new Set(alerts.map((a) => a.entityId).filter((id): id is string => Boolean(id))),
  );

  const users =
    userIds.length > 0
      ? await db.user.findMany({
          where: { id: { in: userIds } },
          select: {
            id: true,
            username: true,
            fullName: true,
            email: true,
            phone: true,
            roles: {
              include: {
                role: { select: { code: true, name: true } },
              },
            },
          },
        })
      : [];

  const userById = new Map(users.map((u) => [u.id, u]));

  return alerts
    .filter((a) => Boolean(a.entityId))
    .map((a) => {
      const user = a.entityId ? userById.get(a.entityId) : undefined;
      return {
        id: a.id,
        userId: a.entityId!,
        username: user?.username ?? "unknown",
        fullName: user?.fullName ?? a.title.replace(/^Password Reset Request:\s*/, ""),
        email: user?.email ?? null,
        phone: user?.phone ?? null,
        roles: user?.roles.map((r) => r.role.code) ?? [],
        note: a.message,
        status: a.resolvedAt ? "RESOLVED" : "OPEN",
        createdAt: a.createdAt.toISOString(),
        resolvedAt: a.resolvedAt ? a.resolvedAt.toISOString() : null,
      };
    });
}

export async function resolvePasswordResetRequestByReset(
  alertId: string,
  actorId: string,
  db: PrismaClient = prisma,
) {
  const alert = await db.alertEvent.findUnique({ where: { id: alertId } });
  if (!alert || alert.alertType !== PASSWORD_RESET_ALERT_TYPE || !alert.entityId) {
    throw new AppError(404, ErrorCode.NOT_FOUND, "Password reset request not found");
  }

  const resetResult = await updateManagedUser(
    alert.entityId,
    { resetPassword: true },
    actorId,
    db,
  );

  await db.alertEvent.updateMany({
    where: {
      alertType: PASSWORD_RESET_ALERT_TYPE,
      entityId: alert.entityId,
      resolvedAt: null,
    },
    data: {
      resolvedAt: new Date(),
      isRead: true,
    },
  });

  return {
    ...resetResult,
    resolvedRequestId: alertId,
  };
}

export async function dismissPasswordResetRequest(
  alertId: string,
  actorId: string,
  reason?: string,
  db: PrismaClient = prisma,
) {
  const alert = await db.alertEvent.findUnique({ where: { id: alertId } });
  if (!alert || alert.alertType !== PASSWORD_RESET_ALERT_TYPE) {
    throw new AppError(404, ErrorCode.NOT_FOUND, "Password reset request not found");
  }

  const now = new Date();
  await db.alertEvent.update({
    where: { id: alertId },
    data: {
      resolvedAt: now,
      isRead: true,
    },
  });

  await recordAuditEvent(
    {
      actorId,
      action: "PASSWORD_RESET_REQUEST_DISMISSED",
      entityType: "User",
      entityId: alert.entityId ?? alertId,
      beforeJson: { requestId: alertId, status: "OPEN" },
      afterJson: { requestId: alertId, status: "RESOLVED" },
      reason: reason?.trim() || "Password reset request dismissed by Super Admin",
    },
    db,
  );

  return {
    ok: true,
    id: alertId,
  };
}
