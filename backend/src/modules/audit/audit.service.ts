import crypto from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";

export interface RecordAuditInput {
  actorId?: string | null;
  deviceId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  beforeJson?: Prisma.InputJsonValue | null;
  afterJson?: Prisma.InputJsonValue | null;
  reason?: string | null;
  requestId?: string | null;
  ipAddress?: string | null;
}

export async function recordAuditEvent(
  input: RecordAuditInput,
  db: PrismaClient | Prisma.TransactionClient = prisma,
) {
  return db.auditEvent.create({
    data: {
      id: crypto.randomUUID(),
      actorId: input.actorId ?? null,
      deviceId: input.deviceId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      beforeJson: input.beforeJson ?? undefined,
      afterJson: input.afterJson ?? undefined,
      reason: input.reason ?? null,
      requestId: input.requestId ?? null,
      ipAddress: input.ipAddress ?? null,
    },
  });
}

export async function queryAuditEvents(
  filters: {
    entityType?: string;
    entityId?: string;
    actorId?: string;
    limit?: number;
  },
  db: PrismaClient = prisma,
) {
  return db.auditEvent.findMany({
    where: {
      ...(filters.entityType ? { entityType: filters.entityType } : {}),
      ...(filters.entityId ? { entityId: filters.entityId } : {}),
      ...(filters.actorId ? { actorId: filters.actorId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: Math.min(filters.limit ?? 100, 500),
  });
}
