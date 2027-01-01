import type { Prisma, PrismaClient } from "@prisma/client";
import { ErrorCode } from "@oysta/shared";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";

export const DEFAULT_ESCALATION_ROLE_CODES = ["CEO", "COO"];

export interface EscalationRoleOption {
  id: string;
  code: string;
  name: string;
  activeUserCount: number;
}

export interface EscalationConfigResult {
  recipientRoleCodes: string[];
  recipientRoleNames: string[];
  isCustom: boolean;
  updatedAt: string | null;
  roles: EscalationRoleOption[];
}

export async function getEscalationConfig(
  db: PrismaClient | Prisma.TransactionClient = prisma,
): Promise<EscalationConfigResult> {
  const canQueryRoles = typeof db.role?.findMany === "function";
  const canQueryAudit = typeof db.auditEvent?.findFirst === "function";
  const canQueryUserRoles = typeof db.userRole?.groupBy === "function";

  const [roles, latestAudit, userRoleCounts] = await Promise.all([
    canQueryRoles
      ? db.role.findMany({
          select: { id: true, code: true, name: true },
          orderBy: { code: "asc" },
        })
      : Promise.resolve([]),
    canQueryAudit
      ? db.auditEvent.findFirst({
          where: {
            action: "STOCK_ESCALATION_CONFIG_UPDATED",
            entityType: "StockEscalationConfig",
          },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve(null),
    canQueryUserRoles
      ? db.userRole.groupBy({
          by: ["roleId"],
          _count: { roleId: true },
        })
      : Promise.resolve([]),
  ]);

  const countByRoleId = new Map<string, number>();
  for (const row of userRoleCounts) {
    countByRoleId.set(row.roleId, row._count.roleId);
  }

  const validCodes = new Set(roles.map((r) => r.code));
  const after = latestAudit?.afterJson as Record<string, unknown> | null | undefined;
  const rawSaved = Array.isArray(after?.recipientRoleCodes)
    ? after.recipientRoleCodes.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
    : null;

  let recipientRoleCodes: string[];
  let isCustom = false;

  if (rawSaved && rawSaved.length > 0) {
    const filtered = validCodes.size > 0 ? rawSaved.filter((c) => validCodes.has(c)) : rawSaved;
    if (filtered.length > 0) {
      recipientRoleCodes = Array.from(new Set(filtered));
      isCustom = true;
    } else {
      recipientRoleCodes = DEFAULT_ESCALATION_ROLE_CODES.filter((c) => validCodes.size === 0 || validCodes.has(c));
    }
  } else {
    recipientRoleCodes = DEFAULT_ESCALATION_ROLE_CODES.filter((c) => validCodes.size === 0 || validCodes.has(c));
    if (recipientRoleCodes.length === 0) {
      recipientRoleCodes = [...DEFAULT_ESCALATION_ROLE_CODES];
    }
  }

  const roleNameByCode = new Map(roles.map((r) => [r.code, r.name]));
  const recipientRoleNames = recipientRoleCodes.map((code) => roleNameByCode.get(code) ?? code);

  return {
    recipientRoleCodes,
    recipientRoleNames,
    isCustom,
    updatedAt: latestAudit?.createdAt ? latestAudit.createdAt.toISOString() : null,
    roles: roles.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      activeUserCount: countByRoleId.get(r.id) ?? 0,
    })),
  };
}

export async function saveEscalationConfig(
  inputRoleCodes: string[],
  actorId: string,
  reason?: string,
  db: PrismaClient = prisma,
): Promise<EscalationConfigResult> {
  const uniqueCodes = Array.from(
    new Set(inputRoleCodes.map((c) => c.trim().toUpperCase()).filter(Boolean)),
  );
  if (uniqueCodes.length === 0) {
    throw new AppError(
      400,
      ErrorCode.VALIDATION_ERROR,
      "Select at least one role to receive unavailable stock alerts.",
    );
  }

  const existingRoles = await db.role.findMany({
    select: { id: true, code: true, name: true },
  });
  const validCodes = new Set(existingRoles.map((r) => r.code));
  const invalid = uniqueCodes.filter((c) => !validCodes.has(c));
  if (invalid.length > 0) {
    throw new AppError(
      400,
      ErrorCode.VALIDATION_ERROR,
      `Unknown role code(s): ${invalid.join(", ")}`,
    );
  }

  const prev = await getEscalationConfig(db);

  await recordAuditEvent(
    {
      actorId,
      action: "STOCK_ESCALATION_CONFIG_UPDATED",
      entityType: "StockEscalationConfig",
      beforeJson: { recipientRoleCodes: prev.recipientRoleCodes },
      afterJson: { recipientRoleCodes: uniqueCodes },
      reason: reason?.trim() || "Updated unavailable stock escalation roles",
    },
    db,
  );

  return getEscalationConfig(db);
}
