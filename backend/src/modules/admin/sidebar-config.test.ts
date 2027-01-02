import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  DEFAULT_SIDEBAR_MENU_ITEMS,
  getSidebarConfig,
  saveSidebarConfig,
} from "./sidebar-config.service.js";

const mockRoles = [
  {
    id: "role-admin",
    code: "ADMIN",
    name: "Super Admin",
    permissions: [{ permission: { id: "perm-star", code: "*" } }],
  },
  {
    id: "role-ceo",
    code: "CEO",
    name: "CEO / MD",
    permissions: [
      { permission: { id: "perm-rep", code: "reports:read" } },
      { permission: { id: "perm-exp", code: "reports:export" } },
      { permission: { id: "perm-aud", code: "audit:read" } },
    ],
  },
  {
    id: "role-cashier",
    code: "CASHIER",
    name: "Cashier",
    permissions: [{ permission: { id: "perm-avail", code: "availability:read" } }],
  },
];

const mockPermissions = [
  { id: "perm-star", code: "*" },
  { id: "perm-rep", code: "reports:read" },
  { id: "perm-exp", code: "reports:export" },
  { id: "perm-aud", code: "audit:read" },
  { id: "perm-avail", code: "availability:read" },
  { id: "perm-fin", code: "finance:clear" },
];

describe("Sidebar Arrangement & Role Menu Assignment", () => {
  it("returns default menu order and role assignments when no custom config exists", async () => {
    const mockDb = {
      role: { findMany: vi.fn().mockResolvedValue(mockRoles) },
      auditEvent: { findFirst: vi.fn().mockResolvedValue(null) },
    } as unknown as PrismaClient;

    const config = await getSidebarConfig(mockDb);
    expect(config.isCustom).toBe(false);
    expect(config.items).toHaveLength(DEFAULT_SIDEBAR_MENU_ITEMS.length);
    const dashboard = config.items.find((i) => i.href === "/dashboard")!;
    expect(dashboard.label).toBe("Dashboard");
    expect(dashboard.allowedRoles).toEqual(["ADMIN", "CASHIER", "CEO"]);
    expect(config.items.find((i) => i.href === "/ops")).toBeUndefined();
    const availability = config.items.find((i) => i.href === "/ops/availability")!;
    expect(availability.allowedRoles).toEqual(["ADMIN", "CASHIER"]);
  });

  it("merges legacy /ops Operations Home roles into /dashboard and drops /ops", async () => {
    const mockDb = {
      role: { findMany: vi.fn().mockResolvedValue(mockRoles) },
      auditEvent: {
        findFirst: vi.fn().mockResolvedValue({
          createdAt: new Date("2026-12-25T10:00:00.000Z"),
          afterJson: {
            items: [
              {
                href: "/dashboard",
                label: "Dashboard",
                section: "MANAGEMENT",
                order: 0,
                visible: true,
                allowedRoles: ["ADMIN", "CEO"],
              },
              {
                href: "/ops",
                label: "Operations Home",
                section: "OPERATIONS",
                order: 1,
                visible: true,
                allowedRoles: ["ADMIN", "CASHIER"],
              },
            ],
          },
        }),
      },
    } as unknown as PrismaClient;

    const config = await getSidebarConfig(mockDb);
    expect(config.items.find((i) => i.href === "/ops")).toBeUndefined();
    const dashboard = config.items.find((i) => i.href === "/dashboard")!;
    expect(dashboard.label).toBe("Dashboard");
    expect(dashboard.allowedRoles).toEqual(expect.arrayContaining(["ADMIN", "CEO", "CASHIER"]));
  });

  it("migrates legacy saved /tablet/* hrefs to /ops/* while preserving custom label, order, and roles", async () => {
    const mockDb = {
      role: { findMany: vi.fn().mockResolvedValue(mockRoles) },
      auditEvent: {
        findFirst: vi.fn().mockResolvedValue({
          createdAt: new Date("2026-12-21T10:00:00.000Z"),
          afterJson: {
            items: [
              {
                href: "/tablet/sales",
                label: "Bar & Food Punch-In",
                section: "OPERATIONS",
                order: 0,
                visible: true,
                allowedRoles: ["ADMIN", "CASHIER"],
              },
            ],
          },
        }),
      },
    } as unknown as PrismaClient;

    const config = await getSidebarConfig(mockDb);
    expect(config.isCustom).toBe(true);
    expect(config.items[0]!.href).toBe("/ops/sales");
    expect(config.items[0]!.label).toBe("Bar & Food Punch-In");
    expect(config.items[0]!.allowedRoles).toEqual(["ADMIN", "CASHIER"]);
  });

  it("merges saved config and appends newly introduced default routes without losing them", async () => {
    const mockDb = {
      role: { findMany: vi.fn().mockResolvedValue(mockRoles) },
      auditEvent: {
        findFirst: vi.fn().mockResolvedValue({
          createdAt: new Date("2026-12-21T10:00:00.000Z"),
          afterJson: {
            items: [
              {
                href: "/audit",
                label: "Compliance Log",
                section: "MANAGEMENT",
                order: 0,
                visible: true,
                allowedRoles: ["ADMIN", "CEO"],
              },
              {
                href: "/admin/users",
                label: "Users & Locations",
                section: "MANAGEMENT",
                order: 1,
                visible: false, // invariant must force visible: true + ADMIN
                allowedRoles: ["CEO"],
              },
            ],
          },
        }),
      },
    } as unknown as PrismaClient;

    const config = await getSidebarConfig(mockDb);
    expect(config.isCustom).toBe(true);
    expect(config.items[0]!.href).toBe("/audit");
    expect(config.items[0]!.label).toBe("Compliance Log");
    expect(config.items[1]!.href).toBe("/admin/users");
    expect(config.items[1]!.visible).toBe(true);
    expect(config.items[1]!.allowedRoles).toContain("ADMIN");
    expect(config.items).toHaveLength(DEFAULT_SIDEBAR_MENU_ITEMS.length);
  });

  it("saves custom order, locks /admin/users, syncs menu permissions, preserves non-menu permissions, and writes audit event", async () => {
    const upsertPerm = vi.fn().mockResolvedValue({});
    const deletePerm = vi.fn().mockResolvedValue({});
    const createAudit = vi.fn().mockResolvedValue({ id: "aud-sidebar" });

    const mockTx = {
      role: { findMany: vi.fn().mockResolvedValue(mockRoles) },
      permission: { findMany: vi.fn().mockResolvedValue(mockPermissions) },
      auditEvent: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: createAudit,
      },
      rolePermission: {
        upsert: upsertPerm,
        delete: deletePerm,
      },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as PrismaClient;

    // Give CASHIER reports:read via /reports/historical, remove audit:read from CEO, move /finance to top
    const inputItems = DEFAULT_SIDEBAR_MENU_ITEMS.map((d, idx) => {
      if (d.href === "/finance") {
        return { href: d.href, label: "Payables Hub", section: "MANAGEMENT" as const, order: 0, visible: true, allowedRoles: ["ADMIN", "CEO"] };
      }
      if (d.href === "/reports/historical") {
        return { href: d.href, label: d.label, section: "MANAGEMENT" as const, order: 1, visible: true, allowedRoles: ["ADMIN", "CEO", "CASHIER"] };
      }
      if (d.href === "/audit") {
        return { href: d.href, label: d.label, section: "MANAGEMENT" as const, order: idx + 1, visible: true, allowedRoles: ["ADMIN"] };
      }
      if (d.href === "/admin/users") {
        return { href: d.href, label: d.label, section: "MANAGEMENT" as const, order: idx + 1, visible: false, allowedRoles: [] };
      }
      return {
        href: d.href,
        label: d.label,
        section: d.section,
        order: idx + 2,
        visible: true,
        allowedRoles: d.requiredPermission === "availability:read" ? ["ADMIN", "CASHIER"] : ["ADMIN"],
      };
    });

    const saved = await saveSidebarConfig(inputItems, "admin-1", "Reordered for MD", mockDb);
    expect(saved.items[0]!.href).toBe("/finance");
    expect(saved.items[0]!.label).toBe("Payables Hub");
    const adminItem = saved.items.find((i) => i.href === "/admin/users")!;
    expect(adminItem.visible).toBe(true);
    expect(adminItem.allowedRoles).toContain("ADMIN");

    // CEO gained finance:clear
    expect(upsertPerm).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { roleId_permissionId: { roleId: "role-ceo", permissionId: "perm-fin" } },
      }),
    );
    // CASHIER gained reports:read
    expect(upsertPerm).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { roleId_permissionId: { roleId: "role-cashier", permissionId: "perm-rep" } },
      }),
    );
    // CEO lost audit:read
    expect(deletePerm).toHaveBeenCalledWith({
      where: { roleId_permissionId: { roleId: "role-ceo", permissionId: "perm-aud" } },
    });
    // Non-menu permission reports:export was NEVER deleted
    expect(deletePerm).not.toHaveBeenCalledWith({
      where: { roleId_permissionId: { roleId: "role-ceo", permissionId: "perm-exp" } },
    });
    expect(createAudit).toHaveBeenCalledTimes(1);
    expect(createAudit.mock.calls[0]![0].data.action).toBe("SIDEBAR_CONFIG_UPDATED");
  });
});
