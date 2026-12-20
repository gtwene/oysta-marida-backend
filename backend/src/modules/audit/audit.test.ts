import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { auditContextMiddleware } from "./audit-context.js";
import {
  classifyAuditEvent,
  computeAuditChecksum,
  computeFieldDiffs,
  queryAuditTrail,
  recordAuditEvent,
  redactSensitive,
} from "./audit.service.js";

describe("Deep Standardized Audit Trail", () => {
  it("recursively redacts sensitive fields", () => {
    const redacted = redactSensitive({
      username: "g.twene",
      password: "secret-password",
      nested: {
        pinHash: "argon2hash",
        apiKey: "12345",
        safeField: "ok",
      },
      sessions: [{ accessToken: "jwt-abc", label: "web" }],
      authTokens: ["secret-1", "secret-2"],
    });

    expect(redacted).toEqual({
      username: "g.twene",
      password: "[REDACTED]",
      nested: {
        pinHash: "[REDACTED]",
        apiKey: "[REDACTED]",
        safeField: "ok",
      },
      sessions: [{ accessToken: "[REDACTED]", label: "web" }],
      authTokens: "[REDACTED]",
    });
  });

  it("computes accurate field-by-field before/after diffs and skips _auditMeta and unchanged fields", () => {
    const diffs = computeFieldDiffs(
      {
        name: "Rice",
        category: "Dry Foods",
        meta: { unitCostPerBase: "2.00", oldOnly: "legacy" },
      },
      {
        name: "Rice",
        category: "Grains",
        meta: { unitCostPerBase: "2.50", newOnly: true },
        _auditMeta: { httpMethod: "PATCH", httpPath: "/api/v1/masters/items/1", userAgent: "vitest" },
      },
    );

    expect(diffs).toEqual([
      { field: "category", before: "Dry Foods", after: "Grains", changeType: "MODIFIED" },
      { field: "meta.newOnly", before: null, after: true, changeType: "ADDED" },
      { field: "meta.oldOnly", before: "legacy", after: null, changeType: "REMOVED" },
      { field: "meta.unitCostPerBase", before: "2.00", after: "2.50", changeType: "MODIFIED" },
    ]);
  });

  it("classifies actions into standardized categories and severities", () => {
    expect(classifyAuditEvent("USER_DELETED", "User")).toEqual({
      category: "USER_ACCESS",
      severity: "CRITICAL",
      label: "User Deleted",
    });
    expect(classifyAuditEvent("LOGIN_FAILED", "User")).toEqual({
      category: "AUTH_SECURITY",
      severity: "HIGH",
      label: "Login Failed",
    });
    expect(classifyAuditEvent("SUPPLIER_PAYMENT_ALLOCATED", "SupplierInvoice")).toEqual({
      category: "FINANCE_PURCHASING",
      severity: "HIGH",
      label: "Supplier Payment Allocated",
    });
    expect(classifyAuditEvent("MARGIN_STATUS_APPROVED", "ProductVariant")).toEqual({
      category: "RECIPES_PRICING",
      severity: "MEDIUM",
      label: "Margin Status Approved",
    });
    // ITEM_UPDATED escalates to HIGH when unitCostPerBase changes
    expect(
      classifyAuditEvent("ITEM_UPDATED", "Item", [
        { field: "unitCostPerBase", before: "2.00", after: "3.00", changeType: "MODIFIED" },
      ]).severity,
    ).toBe("HIGH");
  });

  it("computes deterministic SHA-256 tamper-evident checksums", () => {
    const base = {
      id: "ev-1",
      createdAt: "2026-12-20T15:00:00.000Z",
      actorId: "u-1",
      action: "SUPPLIER_PAYMENT_ALLOCATED",
      entityType: "SupplierInvoice",
      entityId: "inv-1",
      beforeJson: { allocatedPaid: "0.00" },
      afterJson: { allocatedPaid: "500.00" },
      reason: "Paid cash",
      requestId: "req-1",
      ipAddress: "127.0.0.1",
    };
    const hash1 = computeAuditChecksum(base);
    const hash2 = computeAuditChecksum({ ...base });
    const tampered = computeAuditChecksum({ ...base, afterJson: { allocatedPaid: "50.00" } });

    expect(hash1).toMatch(/^[a-f0-9]{64}$/);
    expect(hash1).toBe(hash2);
    expect(tampered).not.toBe(hash1);
  });

  it("automatically inherits requestId, ipAddress, and _auditMeta from auditContextMiddleware", async () => {
    const createMock = vi.fn().mockResolvedValue({ id: "ev-ctx" });
    const mockDb = { auditEvent: { create: createMock } } as unknown as PrismaClient;

    const app = express();
    app.use((_req, res, next) => {
      res.locals.requestId = "req-abc-123";
      next();
    });
    app.use(auditContextMiddleware);
    app.post("/test-audit", async (_req, res) => {
      await recordAuditEvent(
        {
          actorId: "u-42",
          action: "ITEM_UPDATED",
          entityType: "Item",
          entityId: "i-1",
          beforeJson: { name: "Old", password: "nope" },
          afterJson: { name: "New", password: "still-nope" },
          reason: "Rename test",
        },
        mockDb,
      );
      res.json({ ok: true });
    });

    await request(app)
      .post("/test-audit")
      .set("x-forwarded-for", "41.66.200.10, 10.0.0.1")
      .set("user-agent", "OYSTA-Test-Agent/1.0")
      .expect(200);

    expect(createMock).toHaveBeenCalledTimes(1);
    const saved = createMock.mock.calls[0]![0].data;
    expect(saved.actorId).toBe("u-42");
    expect(saved.requestId).toBe("req-abc-123");
    expect(saved.ipAddress).toBe("41.66.200.10");
    expect(saved.beforeJson).toEqual({ name: "Old", password: "[REDACTED]" });
    expect(saved.afterJson).toEqual({
      name: "New",
      password: "[REDACTED]",
      _auditMeta: {
        httpMethod: "POST",
        httpPath: "/test-audit",
        userAgent: "OYSTA-Test-Agent/1.0",
      },
    });
  });

  it("filters, enriches, and summarizes audit trail results in queryAuditTrail", async () => {
    const now = new Date();
    const mockRows = [
      {
        id: "ev-1",
        createdAt: now,
        actorId: "u-1",
        action: "SUPPLIER_PAYMENT_ALLOCATED",
        entityType: "SupplierInvoice",
        entityId: "inv-1",
        beforeJson: { status: "APPROVED_OUTSTANDING", allocatedPaid: "0.00" },
        afterJson: { status: "PAID", allocatedPaid: "250.00" },
        reason: "Cleared invoice INV-101",
        requestId: "req-1",
        ipAddress: "41.66.1.1",
        actor: { id: "u-1", fullName: "Finance Lead", username: "f.lead", roles: [{ role: { code: "FINANCE" } }] },
      },
      {
        id: "ev-2",
        createdAt: new Date(now.getTime() - 48 * 60 * 60 * 1000),
        actorId: null,
        action: "LOGIN_FAILED",
        entityType: "User",
        entityId: null,
        beforeJson: null,
        afterJson: { username: "unknown" },
        reason: "Bad password",
        requestId: "req-2",
        ipAddress: "41.66.1.2",
        actor: null,
      },
    ];

    const mockDb = {
      auditEvent: {
        findMany: vi.fn().mockResolvedValue(mockRows),
      },
    } as unknown as PrismaClient;

    const all = await queryAuditTrail({ page: 1, pageSize: 10 }, mockDb);
    expect(all.summary.totalAll).toBe(2);
    expect(all.summary.last24hCount).toBe(1);
    expect(all.summary.criticalHighCount).toBe(2);
    expect(all.summary.failedLoginsCount).toBe(1);
    expect(all.summary.activeActorsCount).toBe(1);
    expect(all.events[0]!.changeCount).toBe(2);
    expect(all.events[0]!.checksum).toMatch(/^[a-f0-9]{64}$/);

    const finOnly = await queryAuditTrail({ category: "FINANCE_PURCHASING", q: "INV-101" }, mockDb);
    expect(finOnly.events).toHaveLength(1);
    expect(finOnly.events[0]!.id).toBe("ev-1");
  });
});
