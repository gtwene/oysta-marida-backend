import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import {
  DEFAULT_ESCALATION_ROLE_CODES,
  getEscalationConfig,
  saveEscalationConfig,
} from "./escalation-config.service.js";

describe("Unavailable Stock Escalation Config", () => {
  const roles = [
    { id: "r-ceo", code: "CEO", name: "CEO / Managing Director" },
    { id: "r-coo", code: "COO", name: "COO / GM Operations" },
    { id: "r-proc", code: "PROCUREMENT", name: "Procurement / Buyer" },
  ];

  it("defaults to CEO and COO when no custom config exists", async () => {
    const mockDb = {
      role: { findMany: vi.fn().mockResolvedValue(roles) },
      auditEvent: { findFirst: vi.fn().mockResolvedValue(null) },
      userRole: {
        groupBy: vi.fn().mockResolvedValue([
          { roleId: "r-ceo", _count: { roleId: 1 } },
          { roleId: "r-coo", _count: { roleId: 2 } },
        ]),
      },
    } as unknown as PrismaClient;

    const cfg = await getEscalationConfig(mockDb);
    expect(cfg.isCustom).toBe(false);
    expect(cfg.recipientRoleCodes).toEqual(DEFAULT_ESCALATION_ROLE_CODES);
    expect(cfg.recipientRoleNames).toEqual(["CEO / Managing Director", "COO / GM Operations"]);
    expect(cfg.roles.find((r) => r.code === "COO")?.activeUserCount).toBe(2);
  });

  it("validates role codes and records an audit event when Admin saves custom recipients", async () => {
    const createAudit = vi.fn().mockResolvedValue({ id: "aud-1" });
    const mockDb = {
      role: { findMany: vi.fn().mockResolvedValue(roles) },
      auditEvent: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({
            createdAt: new Date("2027-01-01T17:00:00.000Z"),
            afterJson: { recipientRoleCodes: ["CEO", "PROCUREMENT"] },
          }),
        create: createAudit,
      },
      userRole: { groupBy: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaClient;

    const saved = await saveEscalationConfig(["CEO", "procurement"], "admin-1", "Include buyer", mockDb);
    expect(createAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "STOCK_ESCALATION_CONFIG_UPDATED",
          entityType: "StockEscalationConfig",
          afterJson: { recipientRoleCodes: ["CEO", "PROCUREMENT"] },
        }),
      }),
    );
    expect(saved.isCustom).toBe(true);
    expect(saved.recipientRoleCodes).toEqual(["CEO", "PROCUREMENT"]);

    await expect(
      saveEscalationConfig(["UNKNOWN_ROLE"], "admin-1", undefined, mockDb),
    ).rejects.toBeInstanceOf(AppError);
  });
});
