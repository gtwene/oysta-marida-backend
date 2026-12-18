import crypto from "node:crypto";
import { ErrorCode } from "@oysta/shared";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import type { AuthContext } from "../auth/auth.service.js";

export async function createApprovalRequest(
  input: {
    entityType: string;
    entityId: string;
    requestedById: string;
    reason?: string;
  },
  db: PrismaClient | Prisma.TransactionClient = prisma,
) {
  const created = await db.approvalRequest.create({
    data: {
      id: crypto.randomUUID(),
      entityType: input.entityType,
      entityId: input.entityId,
      status: "PENDING",
      requestedById: input.requestedById,
      reason: input.reason ?? null,
      createdById: input.requestedById,
    },
  });

  await recordAuditEvent(
    {
      actorId: input.requestedById,
      action: "APPROVAL_REQUESTED",
      entityType: input.entityType,
      entityId: input.entityId,
      afterJson: { approvalRequestId: created.id, status: "PENDING" },
      reason: input.reason,
    },
    db,
  );

  return created;
}

export async function decideApprovalRequest(
  input: {
    approvalId: string;
    decision: "APPROVED" | "REJECTED";
    decider: AuthContext;
    reason: string;
    requestId?: string;
  },
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const existing = await tx.approvalRequest.findUnique({
      where: { id: input.approvalId },
    });

    if (!existing) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "Approval request not found");
    }

    if (existing.status !== "PENDING") {
      throw new AppError(409, ErrorCode.STALE_VERSION, `Approval is already ${existing.status}`);
    }

    // Non-negotiable Rule 10: Segregation of duties (cannot approve own request)
    if (existing.requestedById === input.decider.userId) {
      throw new AppError(
        403,
        ErrorCode.FORBIDDEN,
        "Segregation of duties violation: requester cannot approve or reject their own submission",
      );
    }

    // Check configurable ApprovalRule for entityType
    const rules = await tx.approvalRule.findMany({
      where: { entityType: existing.entityType, isActive: true },
      include: { approverRole: true },
    });

    if (rules.length > 0) {
      const allowedRoles = new Set(rules.map((r) => r.approverRole.code));
      const hasRole = input.decider.roles.some((r) => allowedRoles.has(r) || r === "ADMIN");
      if (!hasRole) {
        throw new AppError(
          403,
          ErrorCode.MISSING_APPROVAL,
          `Requires one of roles: ${Array.from(allowedRoles).join(", ")}`,
        );
      }
    }

    const updated = await tx.approvalRequest.update({
      where: { id: existing.id },
      data: {
        status: input.decision,
        decidedById: input.decider.userId,
        decidedAt: new Date(),
        reason: input.reason,
      },
    });

    await recordAuditEvent(
      {
        actorId: input.decider.userId,
        action: `APPROVAL_${input.decision}`,
        entityType: existing.entityType,
        entityId: existing.entityId,
        beforeJson: { status: existing.status },
        afterJson: { status: updated.status, decidedById: input.decider.userId },
        reason: input.reason,
        requestId: input.requestId,
      },
      tx,
    );

    return updated;
  });
}

export async function listPendingApprovals(db: PrismaClient = prisma) {
  return db.approvalRequest.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "asc" },
  });
}
