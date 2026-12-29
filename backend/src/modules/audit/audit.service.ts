import crypto from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { getAuditContext } from "./audit-context.js";

export type AuditCategory =
  | "AUTH_SECURITY"
  | "USER_ACCESS"
  | "INVENTORY_LEDGER"
  | "MASTER_DATA"
  | "RECIPES_PRICING"
  | "FINANCE_PURCHASING"
  | "REPORTING_EXPORTS"
  | "SYSTEM";

export type AuditSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

export interface AuditFieldChange {
  field: string;
  before: unknown;
  after: unknown;
  changeType: "ADDED" | "REMOVED" | "MODIFIED";
}

export interface AuditHttpMeta {
  httpMethod: string;
  httpPath: string;
  userAgent: string | null;
}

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

const SENSITIVE_KEY_RE = /password|pin|token|secret|apikey|otp|hash/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = redactSensitive(v);
    }
  }
  return out;
}

function humanizeAction(action: string): string {
  return action
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((w) => (w === "po" ? "PO" : w === "qty" ? "Qty" : w === "pin" ? "PIN" : w[0]!.toUpperCase() + w.slice(1)))
    .join(" ");
}

const ACTION_TAXONOMY: Record<string, { category: AuditCategory; severity: AuditSeverity; label?: string }> = {
  // AUTH_SECURITY
  LOGIN_SUCCESS: { category: "AUTH_SECURITY", severity: "LOW", label: "Login Succeeded" },
  LOGIN_FAILED: { category: "AUTH_SECURITY", severity: "HIGH", label: "Login Failed" },
  PIN_SWITCH_SUCCESS: { category: "AUTH_SECURITY", severity: "LOW", label: "PIN Switch Succeeded" },
  PIN_SWITCH_FAILED: { category: "AUTH_SECURITY", severity: "HIGH", label: "PIN Switch Failed" },
  PASSWORD_CHANGED: { category: "AUTH_SECURITY", severity: "HIGH", label: "Password Changed" },
  PASSWORD_RESET_REQUESTED: { category: "AUTH_SECURITY", severity: "HIGH", label: "Password Reset Requested" },
  LOGOUT: { category: "AUTH_SECURITY", severity: "LOW", label: "Logged Out" },

  // USER_ACCESS
  USER_CREATED: { category: "USER_ACCESS", severity: "HIGH", label: "User Created" },
  USER_UPDATED: { category: "USER_ACCESS", severity: "HIGH", label: "User Updated" },
  USER_DELETED: { category: "USER_ACCESS", severity: "CRITICAL", label: "User Deleted" },
  USER_PASSWORD_RESET: { category: "USER_ACCESS", severity: "HIGH", label: "User Password Reset" },
  PASSWORD_RESET_REQUEST_DISMISSED: { category: "USER_ACCESS", severity: "MEDIUM", label: "Password Reset Request Dismissed" },
  USER_ROLES_UPDATED: { category: "USER_ACCESS", severity: "CRITICAL", label: "User Roles Updated" },
  USER_SCOPES_UPDATED: { category: "USER_ACCESS", severity: "HIGH", label: "User Scopes Updated" },
  SIDEBAR_CONFIG_UPDATED: { category: "USER_ACCESS", severity: "HIGH", label: "Sidebar & Role Menus Updated" },
  LOCATION_CREATED: { category: "USER_ACCESS", severity: "MEDIUM", label: "Location Created" },
  LOCATION_UPDATED: { category: "USER_ACCESS", severity: "MEDIUM", label: "Location Updated" },

  // INVENTORY_LEDGER
  ITEM_FORCE_ZEROED_FOR_BASE_UNIT_CHANGE: {
    category: "INVENTORY_LEDGER",
    severity: "CRITICAL",
    label: "Stock Force-Zeroed for Base Unit Change",
  },
  BOOK_QTY_BULK_CLEARED: { category: "INVENTORY_LEDGER", severity: "CRITICAL", label: "Bulk Book Qty Cleared" },
  STOCK_BALANCE_ADJUSTED: { category: "INVENTORY_LEDGER", severity: "HIGH", label: "Stock Balance Adjusted" },
  COUNT_ADJUSTMENT_POSTED: { category: "INVENTORY_LEDGER", severity: "HIGH", label: "Count Adjustment Posted" },
  COUNT_APPROVED: { category: "INVENTORY_LEDGER", severity: "HIGH", label: "Stock Count Approved" },
  RECEIPT_POSTED: { category: "INVENTORY_LEDGER", severity: "MEDIUM", label: "Goods Receipt Posted" },
  TRANSFER_POSTED: { category: "INVENTORY_LEDGER", severity: "MEDIUM", label: "Stock Transfer Posted" },
  PORTIONING_POSTED: { category: "INVENTORY_LEDGER", severity: "MEDIUM", label: "Portioning Posted" },
  WASTE_POSTED: { category: "INVENTORY_LEDGER", severity: "MEDIUM", label: "Wastage Recorded" },
  WASTE_APPROVED: { category: "INVENTORY_LEDGER", severity: "HIGH", label: "Wastage Approved" },
  STOCKOUT_LOGGED: { category: "INVENTORY_LEDGER", severity: "MEDIUM", label: "Stockout Logged" },
  SALES_CLOSE_POSTED: { category: "INVENTORY_LEDGER", severity: "MEDIUM", label: "Daily Sales Close Posted" },

  // MASTER_DATA
  ITEM_CODES_RENUMBERED: { category: "MASTER_DATA", severity: "CRITICAL", label: "Item Codes Renumbered" },
  ITEM_DEACTIVATED: { category: "MASTER_DATA", severity: "HIGH", label: "Item Deactivated" },
  ITEM_CREATED: { category: "MASTER_DATA", severity: "MEDIUM", label: "Item Created" },
  ITEM_UPDATED: { category: "MASTER_DATA", severity: "MEDIUM", label: "Item Updated" },

  // RECIPES_PRICING
  VARIANT_PRICE_UPDATED: { category: "RECIPES_PRICING", severity: "HIGH", label: "Selling Price Updated" },
  MARGIN_STATUS_APPROVED: { category: "RECIPES_PRICING", severity: "MEDIUM", label: "Margin Status Approved" },
  RECIPE_PUBLISHED: { category: "RECIPES_PRICING", severity: "HIGH", label: "Recipe Published" },
  RECIPE_CREATED: { category: "RECIPES_PRICING", severity: "MEDIUM", label: "Recipe Created" },
  RECIPE_UPDATED: { category: "RECIPES_PRICING", severity: "MEDIUM", label: "Recipe Updated" },
  RECIPE_VERSION_CREATED: { category: "RECIPES_PRICING", severity: "MEDIUM", label: "Recipe Version Created" },
  PRODUCT_CREATED: { category: "RECIPES_PRICING", severity: "MEDIUM", label: "Menu / Bar Item Created" },
  PRODUCT_COPIED_TO_OUTLET: { category: "RECIPES_PRICING", severity: "MEDIUM", label: "Item Copied to Outlet" },
  PRODUCT_VARIANT_ADDED: { category: "RECIPES_PRICING", severity: "MEDIUM", label: "Serving Variant Added" },

  // FINANCE_PURCHASING
  PERIOD_CLOSED: { category: "FINANCE_PURCHASING", severity: "CRITICAL", label: "Period Closed" },
  PERIOD_LOCKED: { category: "FINANCE_PURCHASING", severity: "CRITICAL", label: "Period Locked" },
  SUPPLIER_PAYMENT_ALLOCATED: { category: "FINANCE_PURCHASING", severity: "HIGH", label: "Supplier Payment Allocated" },
  SUPPLIER_INVOICE_CREATED: { category: "FINANCE_PURCHASING", severity: "HIGH", label: "Supplier Invoice Created" },
  PO_FUNDING_CLEARED: { category: "FINANCE_PURCHASING", severity: "HIGH", label: "PO Funding Cleared" },
  PO_APPROVED: { category: "FINANCE_PURCHASING", severity: "HIGH", label: "PO Approved" },
  APPROVAL_DECIDED: { category: "FINANCE_PURCHASING", severity: "HIGH", label: "Approval Decided" },
  APPROVAL_REQUESTED: { category: "FINANCE_PURCHASING", severity: "MEDIUM", label: "Approval Requested" },
  PO_CREATED: { category: "FINANCE_PURCHASING", severity: "MEDIUM", label: "Purchase Order Created" },

  // REPORTING_EXPORTS
  AUDIT_LOG_EXPORTED: { category: "REPORTING_EXPORTS", severity: "HIGH", label: "Audit Trail Exported" },
  REPORT_EXPORTED: { category: "REPORTING_EXPORTS", severity: "LOW", label: "Report Exported" },
  HISTORICAL_REPORT_EXPORTED: { category: "REPORTING_EXPORTS", severity: "LOW", label: "Historical Report Exported" },

  // SYSTEM
  CUTOVER_IMPORTED: { category: "SYSTEM", severity: "CRITICAL", label: "Cutover Data Imported" },
};

export function classifyAuditEvent(
  action: string,
  entityType: string,
  changes?: AuditFieldChange[],
): { category: AuditCategory; severity: AuditSeverity; label: string } {
  const exact = ACTION_TAXONOMY[action];
  if (exact) {
    let severity = exact.severity;
    if (
      action === "ITEM_UPDATED" &&
      changes?.some((c) => c.field === "unitCostPerBase" || c.field.endsWith(".unitCostPerBase"))
    ) {
      severity = "HIGH";
    }
    return {
      category: exact.category,
      severity,
      label: exact.label ?? humanizeAction(action),
    };
  }

  const upperAction = action.toUpperCase();
  const upperEntity = entityType.toUpperCase();
  let category: AuditCategory = "SYSTEM";
  let severity: AuditSeverity = "MEDIUM";

  if (upperAction.includes("LOGIN") || upperAction.includes("PASSWORD") || upperAction.includes("PIN") || upperAction.includes("AUTH")) {
    category = "AUTH_SECURITY";
    severity = upperAction.includes("FAIL") ? "HIGH" : "LOW";
  } else if (upperEntity.includes("USER") || upperEntity.includes("ROLE") || upperEntity.includes("LOCATION")) {
    category = "USER_ACCESS";
    severity = upperAction.includes("DELETE") ? "CRITICAL" : "HIGH";
  } else if (
    upperEntity.includes("LEDGER") ||
    upperEntity.includes("STOCK") ||
    upperEntity.includes("TRANSFER") ||
    upperEntity.includes("RECEIPT") ||
    upperEntity.includes("WASTE") ||
    upperEntity.includes("COUNT") ||
    upperEntity.includes("SALES")
  ) {
    category = "INVENTORY_LEDGER";
  } else if (upperEntity.includes("ITEM") || upperEntity.includes("SUPPLIER") || upperEntity.includes("PACK")) {
    category = "MASTER_DATA";
  } else if (upperEntity.includes("RECIPE") || upperEntity.includes("PRODUCT") || upperEntity.includes("VARIANT") || upperEntity.includes("PRICE")) {
    category = "RECIPES_PRICING";
  } else if (upperEntity.includes("INVOICE") || upperEntity.includes("PAYMENT") || upperEntity.includes("PERIOD") || upperEntity.includes("PURCHASE") || upperEntity.includes("APPROVAL")) {
    category = "FINANCE_PURCHASING";
    if (upperAction.includes("LOCK") || upperAction.includes("CLOSE")) severity = "CRITICAL";
  } else if (upperAction.includes("EXPORT") || upperEntity.includes("REPORT") || upperEntity.includes("AUDIT")) {
    category = "REPORTING_EXPORTS";
    severity = upperEntity.includes("AUDIT") ? "HIGH" : "LOW";
  }

  return { category, severity, label: humanizeAction(action) };
}

function flattenObject(value: unknown, prefix = "", depth = 0): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (!isPlainObject(value)) return result;

  for (const [key, val] of Object.entries(value)) {
    if (key === "_auditMeta") continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(val) && depth < 4 && Object.keys(val).length > 0) {
      Object.assign(result, flattenObject(val, path, depth + 1));
    } else {
      result[path] = val;
    }
  }
  return result;
}

function normalizeCompare(value: unknown): string {
  if (value === undefined) return "__UNDEFINED__";
  if (value === null) return "__NULL__";
  if (typeof value === "object") {
    return canonicalJson(value);
  }
  return JSON.stringify(value);
}

function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export function computeFieldDiffs(beforeJson: unknown, afterJson: unknown): AuditFieldChange[] {
  const safeBefore = redactSensitive(beforeJson);
  const safeAfter = redactSensitive(afterJson);

  const beforeFlat = flattenObject(safeBefore);
  const afterFlat = flattenObject(safeAfter);
  const allKeys = Array.from(new Set([...Object.keys(beforeFlat), ...Object.keys(afterFlat)])).sort();

  const changes: AuditFieldChange[] = [];
  for (const field of allKeys) {
    const hasBefore = Object.prototype.hasOwnProperty.call(beforeFlat, field);
    const hasAfter = Object.prototype.hasOwnProperty.call(afterFlat, field);
    const beforeVal = hasBefore ? beforeFlat[field] : undefined;
    const afterVal = hasAfter ? afterFlat[field] : undefined;

    if (!hasBefore && hasAfter) {
      if (afterVal === undefined || afterVal === null) continue;
      changes.push({ field, before: null, after: afterVal, changeType: "ADDED" });
    } else if (hasBefore && !hasAfter) {
      if (beforeVal === undefined || beforeVal === null) continue;
      changes.push({ field, before: beforeVal, after: null, changeType: "REMOVED" });
    } else if (normalizeCompare(beforeVal) !== normalizeCompare(afterVal)) {
      changes.push({ field, before: beforeVal ?? null, after: afterVal ?? null, changeType: "MODIFIED" });
    }
  }
  return changes;
}

export interface AuditChecksumInput {
  id: string;
  createdAt: Date | string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeJson: unknown;
  afterJson: unknown;
  reason: string | null;
  requestId: string | null;
  ipAddress: string | null;
}

export function computeAuditChecksum(row: AuditChecksumInput): string {
  const payload = canonicalJson({
    id: row.id,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    actorId: row.actorId,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    beforeJson: row.beforeJson ?? null,
    afterJson: row.afterJson ?? null,
    reason: row.reason,
    requestId: row.requestId,
    ipAddress: row.ipAddress,
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

function formatAccraTimestamp(date: Date): { timestampAccra: string; businessDate: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Accra",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const businessDate = `${get("year")}-${get("month")}-${get("day")}`;
  return {
    businessDate,
    timestampAccra: `${businessDate} ${get("hour")}:${get("minute")}:${get("second")}`,
  };
}

function extractHttpMeta(afterJson: unknown): AuditHttpMeta | null {
  if (!isPlainObject(afterJson)) return null;
  const meta = afterJson._auditMeta;
  if (!isPlainObject(meta)) return null;
  if (typeof meta.httpMethod !== "string" || typeof meta.httpPath !== "string") return null;
  return {
    httpMethod: meta.httpMethod,
    httpPath: meta.httpPath,
    userAgent: typeof meta.userAgent === "string" ? meta.userAgent : null,
  };
}

export async function recordAuditEvent(
  input: RecordAuditInput,
  db: PrismaClient | Prisma.TransactionClient = prisma,
) {
  const ctx = getAuditContext();
  const redactedBefore =
    input.beforeJson !== undefined && input.beforeJson !== null
      ? (redactSensitive(input.beforeJson) as Prisma.InputJsonValue)
      : undefined;

  let redactedAfter: Prisma.InputJsonValue | undefined;
  if (input.afterJson !== undefined && input.afterJson !== null) {
    const cleaned = redactSensitive(input.afterJson);
    if (ctx && isPlainObject(cleaned)) {
      redactedAfter = {
        ...cleaned,
        _auditMeta: {
          httpMethod: ctx.httpMethod,
          httpPath: ctx.httpPath,
          userAgent: ctx.userAgent,
        },
      } as Prisma.InputJsonValue;
    } else {
      redactedAfter = cleaned as Prisma.InputJsonValue;
    }
  } else if (ctx) {
    redactedAfter = {
      _auditMeta: {
        httpMethod: ctx.httpMethod,
        httpPath: ctx.httpPath,
        userAgent: ctx.userAgent,
      },
    } as Prisma.InputJsonValue;
  }

  return db.auditEvent.create({
    data: {
      id: crypto.randomUUID(),
      actorId: input.actorId ?? ctx?.actorId ?? null,
      deviceId: input.deviceId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      beforeJson: redactedBefore,
      afterJson: redactedAfter,
      reason: input.reason ?? null,
      requestId: input.requestId ?? ctx?.requestId ?? null,
      ipAddress: input.ipAddress ?? ctx?.ipAddress ?? null,
    },
  });
}

export interface AuditTrailFilters {
  q?: string;
  category?: AuditCategory;
  severity?: AuditSeverity;
  action?: string;
  entityType?: string;
  entityId?: string;
  actorId?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface EnrichedAuditEvent {
  id: string;
  createdAt: string;
  timestampAccra: string;
  businessDate: string;
  action: string;
  label: string;
  category: AuditCategory;
  severity: AuditSeverity;
  entityType: string;
  entityId: string | null;
  actorId: string | null;
  actorName: string;
  actorUsername: string | null;
  actorRoles: string[];
  reason: string | null;
  requestId: string | null;
  ipAddress: string | null;
  httpMeta: AuditHttpMeta | null;
  beforeJson: unknown;
  afterJson: unknown;
  changes: AuditFieldChange[];
  changeCount: number;
  checksum: string;
}

export interface AuditTrailResult {
  events: EnrichedAuditEvent[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  summary: {
    totalAll: number;
    totalFiltered: number;
    last24hCount: number;
    criticalHighCount: number;
    failedLoginsCount: number;
    activeActorsCount: number;
    byCategory: Record<string, number>;
    bySeverity: Record<AuditSeverity, number>;
  };
  filterOptions: {
    entityTypes: string[];
    actions: string[];
    actors: Array<{ id: string; label: string }>;
  };
}

export async function queryAuditTrail(
  filters: AuditTrailFilters,
  db: PrismaClient = prisma,
): Promise<AuditTrailResult> {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(Math.max(1, filters.pageSize ?? 25), 2000);

  const createdAtFilter: { gte?: Date; lte?: Date } = {};
  if (filters.dateFrom) {
    createdAtFilter.gte = new Date(`${filters.dateFrom}T00:00:00.000Z`);
  }
  if (filters.dateTo) {
    createdAtFilter.lte = new Date(`${filters.dateTo}T23:59:59.999Z`);
  }

  const rows = await db.auditEvent.findMany({
    where: {
      ...(filters.entityType ? { entityType: filters.entityType } : {}),
      ...(filters.entityId ? { entityId: filters.entityId } : {}),
      ...(filters.actorId ? { actorId: filters.actorId } : {}),
      ...(filters.action ? { action: filters.action } : {}),
      ...(Object.keys(createdAtFilter).length > 0 ? { createdAt: createdAtFilter } : {}),
    },
    include: {
      actor: {
        select: {
          id: true,
          fullName: true,
          username: true,
          roles: { include: { role: { select: { code: true } } } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 2000,
  });

  const nowMs = Date.now();
  const last24hThreshold = nowMs - 24 * 60 * 60 * 1000;

  const byCategory: Record<string, number> = {};
  const bySeverity: Record<AuditSeverity, number> = {
    CRITICAL: 0,
    HIGH: 0,
    MEDIUM: 0,
    LOW: 0,
  };
  let last24hCount = 0;
  let failedLoginsCount = 0;
  const actorIds = new Set<string>();
  const entityTypesSet = new Set<string>();
  const actionsSet = new Set<string>();
  const actorOptionMap = new Map<string, string>();

  const enriched: EnrichedAuditEvent[] = rows.map((row) => {
    const changes = computeFieldDiffs(row.beforeJson, row.afterJson);
    const { category, severity, label } = classifyAuditEvent(row.action, row.entityType, changes);
    const { timestampAccra, businessDate } = formatAccraTimestamp(row.createdAt);
    const actorRoles = row.actor?.roles?.map((ur) => ur.role.code) ?? [];
    const actorName = row.actor?.fullName ?? row.actor?.username ?? "System / CLI";
    const actorUsername = row.actor?.username ?? null;
    const checksum = computeAuditChecksum(row);
    const httpMeta = extractHttpMeta(row.afterJson);

    byCategory[category] = (byCategory[category] ?? 0) + 1;
    bySeverity[severity] += 1;
    if (row.createdAt.getTime() >= last24hThreshold) last24hCount += 1;
    if (row.action === "LOGIN_FAILED" || row.action === "PIN_SWITCH_FAILED") failedLoginsCount += 1;
    if (row.actorId) {
      actorIds.add(row.actorId);
      if (!actorOptionMap.has(row.actorId)) {
        actorOptionMap.set(row.actorId, actorUsername ? `${actorName} (${actorUsername})` : actorName);
      }
    }
    entityTypesSet.add(row.entityType);
    actionsSet.add(row.action);

    return {
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      timestampAccra,
      businessDate,
      action: row.action,
      label,
      category,
      severity,
      entityType: row.entityType,
      entityId: row.entityId,
      actorId: row.actorId,
      actorName,
      actorUsername,
      actorRoles,
      reason: row.reason,
      requestId: row.requestId,
      ipAddress: row.ipAddress,
      httpMeta,
      beforeJson: redactSensitive(row.beforeJson ?? null),
      afterJson: redactSensitive(row.afterJson ?? null),
      changes,
      changeCount: changes.length,
      checksum,
    };
  });

  const q = filters.q?.trim().toLowerCase() ?? "";
  const filtered = enriched.filter((ev) => {
    if (filters.category && ev.category !== filters.category) return false;
    if (filters.severity && ev.severity !== filters.severity) return false;
    if (q) {
      const hay = [
        ev.id,
        ev.action,
        ev.label,
        ev.category,
        ev.severity,
        ev.entityType,
        ev.entityId ?? "",
        ev.actorName,
        ev.actorUsername ?? "",
        ev.reason ?? "",
        ev.ipAddress ?? "",
        ev.requestId ?? "",
        ev.httpMeta?.httpPath ?? "",
        ...ev.changes.map((c) => `${c.field} ${String(c.before ?? "")} ${String(c.after ?? "")}`),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const paginated = filtered.slice(start, start + pageSize);

  return {
    events: paginated,
    pagination: {
      page: safePage,
      pageSize,
      total,
      totalPages,
    },
    summary: {
      totalAll: enriched.length,
      totalFiltered: total,
      last24hCount,
      criticalHighCount: bySeverity.CRITICAL + bySeverity.HIGH,
      failedLoginsCount,
      activeActorsCount: actorIds.size,
      byCategory,
      bySeverity,
    },
    filterOptions: {
      entityTypes: Array.from(entityTypesSet).sort(),
      actions: Array.from(actionsSet).sort(),
      actors: Array.from(actorOptionMap.entries())
        .map(([id, label]) => ({ id, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    },
  };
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
