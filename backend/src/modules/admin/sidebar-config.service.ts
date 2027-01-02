import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";

export type SidebarSection = "MANAGEMENT" | "OPERATIONS";

export type SidebarIconName =
  | "home"
  | "chart"
  | "calendar"
  | "wallet"
  | "scissors"
  | "alert"
  | "shield"
  | "users"
  | "grid"
  | "box"
  | "receive"
  | "cut"
  | "clipboard"
  | "transfer"
  | "check"
  | "cash"
  | "trash";

export interface SidebarMenuItemConfig {
  href: string;
  label: string;
  icon: SidebarIconName;
  section: SidebarSection;
  order: number;
  visible: boolean;
  requiredPermission: string | null;
  allowedRoles: string[];
}

export interface SidebarConfigResult {
  items: SidebarMenuItemConfig[];
  isCustom: boolean;
  updatedAt: string | null;
}

interface DefaultMenuDefinition {
  href: string;
  label: string;
  icon: SidebarIconName;
  section: SidebarSection;
  requiredPermission: string | null;
}

export const DEFAULT_SIDEBAR_MENU_ITEMS: DefaultMenuDefinition[] = [
  { href: "/dashboard", label: "Dashboard", icon: "chart", section: "MANAGEMENT", requiredPermission: null },
  { href: "/dashboard/inventory", label: "Every Item in Store & Bar", icon: "box", section: "MANAGEMENT", requiredPermission: "reports:read" },
  { href: "/dashboard/margins", label: "Every Dish & Drink Profit Margin", icon: "cash", section: "MANAGEMENT", requiredPermission: "reports:read" },
  { href: "/reports/historical", label: "Historical Reports", icon: "calendar", section: "MANAGEMENT", requiredPermission: "reports:read" },
  { href: "/finance", label: "Finance & Payables", icon: "wallet", section: "MANAGEMENT", requiredPermission: "finance:clear" },
  { href: "/costing/butchery", label: "Bulk Yield & Margin", icon: "scissors", section: "MANAGEMENT", requiredPermission: "reports:read" },
  { href: "/exceptions", label: "Exceptions & Approvals", icon: "alert", section: "MANAGEMENT", requiredPermission: "approvals:read" },
  { href: "/audit", label: "Audit Trail", icon: "shield", section: "MANAGEMENT", requiredPermission: "audit:read" },
  { href: "/admin/users", label: "Users & Locations", icon: "users", section: "MANAGEMENT", requiredPermission: "admin:users" },
  { href: "/ops/availability", label: "Check Food Availability", icon: "check", section: "OPERATIONS", requiredPermission: "availability:read" },
  { href: "/ops/stock", label: "Stock Chain & Daily", icon: "box", section: "OPERATIONS", requiredPermission: null },
  { href: "/inventory/items", label: "Stock Items (Add/Edit)", icon: "clipboard", section: "OPERATIONS", requiredPermission: "masters:write" },
  { href: "/ops/receive", label: "Receive Goods (GRN)", icon: "receive", section: "OPERATIONS", requiredPermission: "receipts:create" },
  { href: "/ops/portioning", label: "Portion / Break Down", icon: "cut", section: "OPERATIONS", requiredPermission: "transfers:create" },
  { href: "/ops/requisitions", label: "Request Items", icon: "clipboard", section: "OPERATIONS", requiredPermission: "stockouts:create" },
  { href: "/ops/transfer", label: "Transfer / Store Issue", icon: "transfer", section: "OPERATIONS", requiredPermission: "transfers:create" },
  { href: "/ops/count", label: "Blinded Stock Count", icon: "check", section: "OPERATIONS", requiredPermission: "counts:create" },
  { href: "/ops/sales", label: "Daily Sales Close", icon: "cash", section: "OPERATIONS", requiredPermission: "sales:create" },
  { href: "/ops/waste", label: "Record Wastage", icon: "trash", section: "OPERATIONS", requiredPermission: "waste:create" },
  { href: "/ops/stockouts", label: "Daily Check & Stockouts", icon: "alert", section: "OPERATIONS", requiredPermission: "stockouts:create" },
];

export function normalizeLegacyHref(href: string): string {
  if (href === "/tablet") return "/ops";
  if (href.startsWith("/tablet/")) return `/ops${href.slice("/tablet".length)}`;
  return href;
}

const DEFAULT_BY_HREF = new Map(DEFAULT_SIDEBAR_MENU_ITEMS.map((d) => [d.href, d]));

export const MENU_CONTROLLED_PERMISSIONS = Array.from(
  new Set(
    DEFAULT_SIDEBAR_MENU_ITEMS.map((d) => d.requiredPermission).filter(
      (p): p is string => Boolean(p),
    ),
  ),
);

interface RoleWithPermCodes {
  id: string;
  code: string;
  name: string;
  permissions: Array<{ permission: { id: string; code: string } }>;
}

export function buildDefaultSidebarConfig(roles: RoleWithPermCodes[]): SidebarMenuItemConfig[] {
  return DEFAULT_SIDEBAR_MENU_ITEMS.map((def, idx) => {
    const allowedRoles = roles
      .filter((r) => {
        if (r.code === "ADMIN") return true;
        const permCodes = r.permissions.map((p) => p.permission.code);
        if (permCodes.includes("*")) return true;
        if (!def.requiredPermission) return true;
        return permCodes.includes(def.requiredPermission);
      })
      .map((r) => r.code)
      .sort();

    return {
      href: def.href,
      label: def.label,
      icon: def.icon,
      section: def.section,
      order: idx,
      visible: true,
      requiredPermission: def.requiredPermission,
      allowedRoles,
    };
  });
}

function enforceInvariants(item: SidebarMenuItemConfig): SidebarMenuItemConfig {
  const uniqueRoles = Array.from(new Set(item.allowedRoles.map((r) => r.trim()).filter(Boolean)));
  if (item.href === "/admin/users") {
    if (!uniqueRoles.includes("ADMIN")) {
      uniqueRoles.unshift("ADMIN");
    }
    return {
      ...item,
      visible: true,
      allowedRoles: uniqueRoles,
    };
  }
  return {
    ...item,
    allowedRoles: uniqueRoles,
  };
}

function normalizeMergedItems(
  rawSaved: unknown,
  fallbackDefaults: SidebarMenuItemConfig[],
): SidebarMenuItemConfig[] {
  const defaultMap = new Map(fallbackDefaults.map((d) => [d.href, d]));
  const seen = new Set<string>();
  const merged: SidebarMenuItemConfig[] = [];

  if (Array.isArray(rawSaved)) {
    // Collect any allowedRoles from legacy /ops (Operations Home) entries so they merge into /dashboard
    const legacyOpsRoles = new Set<string>();
    for (const raw of rawSaved) {
      if (typeof raw !== "object" || raw === null) continue;
      const obj = raw as Record<string, unknown>;
      const rawHref = typeof obj.href === "string" ? obj.href : "";
      const normHref = normalizeLegacyHref(rawHref);
      if (normHref === "/ops" && Array.isArray(obj.allowedRoles)) {
        for (const r of obj.allowedRoles) {
          if (typeof r === "string" && r.trim()) legacyOpsRoles.add(r.trim());
        }
      }
    }

    for (const raw of rawSaved) {
      if (typeof raw !== "object" || raw === null) continue;
      const obj = raw as Record<string, unknown>;
      const rawHref = typeof obj.href === "string" ? obj.href : "";
      const href = normalizeLegacyHref(rawHref);
      if (href === "/ops") continue;
      const def = DEFAULT_BY_HREF.get(href);
      if (!def || seen.has(href)) continue;
      seen.add(href);

      const fallback = defaultMap.get(href)!;
      const section: SidebarSection =
        obj.section === "MANAGEMENT" || obj.section === "OPERATIONS"
          ? obj.section
          : def.section;
      const label =
        typeof obj.label === "string" && obj.label.trim().length > 0
          ? obj.label.trim().slice(0, 60)
          : def.label;
      const order =
        typeof obj.order === "number" && Number.isFinite(obj.order)
          ? obj.order
          : merged.length;
      const visible = typeof obj.visible === "boolean" ? obj.visible : true;
      const baseAllowedRoles = Array.isArray(obj.allowedRoles)
        ? obj.allowedRoles.filter((r): r is string => typeof r === "string")
        : fallback.allowedRoles;
      const allowedRoles =
        href === "/dashboard" && legacyOpsRoles.size > 0
          ? Array.from(new Set([...baseAllowedRoles, ...legacyOpsRoles]))
          : baseAllowedRoles;

      merged.push(
        enforceInvariants({
          href: def.href,
          label,
          icon: def.icon,
          section,
          order,
          visible,
          requiredPermission: def.requiredPermission,
          allowedRoles,
        }),
      );
    }
  }

  merged.sort((a, b) => a.order - b.order);

  // Append any newly added default routes missing from an older saved config
  for (const defItem of fallbackDefaults) {
    if (!seen.has(defItem.href)) {
      merged.push(enforceInvariants({ ...defItem, order: merged.length }));
    }
  }

  return merged.map((item, idx) => ({ ...item, order: idx }));
}

export async function getSidebarConfig(
  db: PrismaClient | Prisma.TransactionClient = prisma,
): Promise<SidebarConfigResult> {
  const [roles, latestAudit] = await Promise.all([
    db.role.findMany({
      include: { permissions: { include: { permission: true } } },
      orderBy: { code: "asc" },
    }),
    db.auditEvent.findFirst({
      where: {
        action: "SIDEBAR_CONFIG_UPDATED",
        entityType: "SidebarConfig",
      },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const defaults = buildDefaultSidebarConfig(roles);
  const after = latestAudit?.afterJson as Record<string, unknown> | null | undefined;
  if (!latestAudit || !after || !Array.isArray(after.items)) {
    return {
      items: defaults,
      isCustom: false,
      updatedAt: null,
    };
  }

  return {
    items: normalizeMergedItems(after.items, defaults),
    isCustom: true,
    updatedAt: latestAudit.createdAt.toISOString(),
  };
}

export interface SidebarItemInput {
  href: string;
  label: string;
  section: SidebarSection;
  order: number;
  visible: boolean;
  allowedRoles: string[];
}

export async function saveSidebarConfig(
  inputItems: SidebarItemInput[],
  actorId: string,
  reason?: string,
  db: PrismaClient = prisma,
): Promise<SidebarConfigResult> {
  return db.$transaction(async (tx) => {
    const [roles, allPermissions, prevConfig] = await Promise.all([
      tx.role.findMany({
        include: { permissions: { include: { permission: true } } },
        orderBy: { code: "asc" },
      }),
      tx.permission.findMany(),
      getSidebarConfig(tx),
    ]);

    const defaults = buildDefaultSidebarConfig(roles);
    const normalizedInput = inputItems.map((item) => ({
      ...item,
      href: normalizeLegacyHref(item.href),
    }));
    const normalizedItems = normalizeMergedItems(normalizedInput, defaults);
    const permIdByCode = new Map(allPermissions.map((p) => [p.code, p.id]));

    // Sync real RolePermission rows for non-ADMIN roles across menu-controlled permissions
    for (const role of roles) {
      if (role.code === "ADMIN") continue;
      const currentPermCodes = new Set(role.permissions.map((rp) => rp.permission.code));
      if (currentPermCodes.has("*")) continue;

      for (const permCode of MENU_CONTROLLED_PERMISSIONS) {
        const permId = permIdByCode.get(permCode);
        if (!permId) continue;

        const shouldHave = normalizedItems.some(
          (item) =>
            item.visible &&
            item.requiredPermission === permCode &&
            item.allowedRoles.includes(role.code),
        );
        const alreadyHas = currentPermCodes.has(permCode);

        if (shouldHave && !alreadyHas) {
          await tx.rolePermission.upsert({
            where: { roleId_permissionId: { roleId: role.id, permissionId: permId } },
            update: {},
            create: { roleId: role.id, permissionId: permId },
          });
        } else if (!shouldHave && alreadyHas) {
          await tx.rolePermission.delete({
            where: { roleId_permissionId: { roleId: role.id, permissionId: permId } },
          });
        }
      }
    }

    const updatedAt = new Date().toISOString();
    await recordAuditEvent(
      {
        actorId,
        action: "SIDEBAR_CONFIG_UPDATED",
        entityType: "SidebarConfig",
        beforeJson: {
          items: prevConfig.items.map((i) => ({
            href: i.href,
            label: i.label,
            section: i.section,
            order: i.order,
            visible: i.visible,
            allowedRoles: i.allowedRoles,
          })),
        },
        afterJson: {
          items: normalizedItems.map((i) => ({
            href: i.href,
            label: i.label,
            section: i.section,
            order: i.order,
            visible: i.visible,
            allowedRoles: i.allowedRoles,
          })),
        },
        reason: reason?.trim() || "Updated sidebar menu order and role assignments",
      },
      tx,
    );

    return {
      items: normalizedItems,
      isCustom: true,
      updatedAt,
    };
  });
}

export async function resetSidebarConfig(
  actorId: string,
  db: PrismaClient = prisma,
): Promise<SidebarConfigResult> {
  return db.$transaction(async (tx) => {
    const [roles, prevConfig] = await Promise.all([
      tx.role.findMany({
        include: { permissions: { include: { permission: true } } },
        orderBy: { code: "asc" },
      }),
      getSidebarConfig(tx),
    ]);

    const defaults = buildDefaultSidebarConfig(roles);
    const updatedAt = new Date().toISOString();

    await recordAuditEvent(
      {
        actorId,
        action: "SIDEBAR_CONFIG_UPDATED",
        entityType: "SidebarConfig",
        beforeJson: {
          items: prevConfig.items.map((i) => ({
            href: i.href,
            label: i.label,
            section: i.section,
            order: i.order,
            visible: i.visible,
            allowedRoles: i.allowedRoles,
          })),
        },
        afterJson: {
          items: defaults.map((i) => ({
            href: i.href,
            label: i.label,
            section: i.section,
            order: i.order,
            visible: i.visible,
            allowedRoles: i.allowedRoles,
          })),
        },
        reason: "Reset sidebar layout to defaults",
      },
      tx,
    );

    return {
      items: defaults,
      isCustom: true,
      updatedAt,
    };
  });
}
