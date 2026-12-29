import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";

vi.mock("../alerts/sms.service.js", () => ({
  sendSmsViaMnotify: vi.fn().mockResolvedValue({ sent: true, recipient: "0241234567" }),
}));

vi.mock("../audit/audit.service.js", () => ({
  recordAuditEvent: vi.fn().mockResolvedValue(undefined),
}));

import { recordAuditEvent } from "../audit/audit.service.js";
import {
  dismissPasswordResetRequest,
  GENERIC_FORGOT_PASSWORD_MESSAGE,
  PASSWORD_RESET_ALERT_TYPE,
  resolvePasswordResetRequestByReset,
  submitPasswordResetRequest,
} from "./password-reset.service.js";

describe("password-reset.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates an AlertEvent and logs PASSWORD_RESET_REQUESTED when an active user matches", async () => {
    const alertCreate = vi.fn().mockResolvedValue({ id: "alert-1" });
    const mockDb = {
      user: {
        findFirst: vi.fn().mockResolvedValue({
          id: "user-1",
          username: "g.twene",
          fullName: "Godfrey Twene",
          email: "g.twene@oystamarida.com",
          phone: "0241234567",
        }),
      },
      alertEvent: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: alertCreate,
        update: vi.fn(),
      },
    } as unknown as PrismaClient;

    const result = await submitPasswordResetRequest(
      { identifier: "G.TWENE", note: "Forgot PIN/password" },
      { ipAddress: "127.0.0.1", requestId: "req-1" },
      mockDb,
    );

    expect(result).toEqual({ ok: true, message: GENERIC_FORGOT_PASSWORD_MESSAGE });
    expect(alertCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          alertType: PASSWORD_RESET_ALERT_TYPE,
          severity: "HIGH",
          entityType: "User",
          entityId: "user-1",
          message: "Forgot PIN/password",
          isRead: false,
        }),
      }),
    );
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: "user-1",
        action: "PASSWORD_RESET_REQUESTED",
        entityType: "User",
        entityId: "user-1",
      }),
      mockDb,
    );
  });

  it("returns the identical generic response without creating an alert for an unknown user (anti-enumeration)", async () => {
    const alertCreate = vi.fn();
    const mockDb = {
      user: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      alertEvent: {
        findFirst: vi.fn(),
        create: alertCreate,
        update: vi.fn(),
      },
    } as unknown as PrismaClient;

    const result = await submitPasswordResetRequest(
      { identifier: "doesnotexist@example.com" },
      { ipAddress: "127.0.0.1", requestId: "req-2" },
      mockDb,
    );

    expect(result).toEqual({ ok: true, message: GENERIC_FORGOT_PASSWORD_MESSAGE });
    expect(alertCreate).not.toHaveBeenCalled();
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it("deduplicates repeated requests within 10 minutes by updating the existing open alert", async () => {
    const alertCreate = vi.fn();
    const alertUpdate = vi.fn().mockResolvedValue({ id: "alert-open-1" });
    const mockDb = {
      user: {
        findFirst: vi.fn().mockResolvedValue({
          id: "user-1",
          username: "g.twene",
          fullName: "Godfrey Twene",
          email: null,
          phone: "0241234567",
        }),
      },
      alertEvent: {
        findFirst: vi.fn().mockResolvedValue({
          id: "alert-open-1",
          alertType: PASSWORD_RESET_ALERT_TYPE,
          entityId: "user-1",
          resolvedAt: null,
          createdAt: new Date(),
        }),
        create: alertCreate,
        update: alertUpdate,
      },
    } as unknown as PrismaClient;

    const result = await submitPasswordResetRequest(
      { identifier: "0241234567", note: "Still locked out" },
      { ipAddress: "127.0.0.1", requestId: "req-3" },
      mockDb,
    );

    expect(result).toEqual({ ok: true, message: GENERIC_FORGOT_PASSWORD_MESSAGE });
    expect(alertCreate).not.toHaveBeenCalled();
    expect(alertUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "alert-open-1" },
        data: expect.objectContaining({ message: "Still locked out", isRead: false }),
      }),
    );
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "PASSWORD_RESET_REQUESTED",
        afterJson: expect.objectContaining({ deduplicated: true }),
      }),
      mockDb,
    );
  });

  it("resets password via updateManagedUser, sets mustChangePassword, returns temp password, and resolves open alerts", async () => {
    const userUpdate = vi.fn().mockResolvedValue({
      id: "user-1",
      username: "g.twene",
      email: "g.twene@oystamarida.com",
      phone: "0241234567",
      fullName: "Godfrey Twene",
      mustChangePassword: true,
      isActive: true,
    });
    const alertUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: "user-1",
          username: "g.twene",
          email: "g.twene@oystamarida.com",
          phone: "0241234567",
          fullName: "Godfrey Twene",
          isActive: true,
        }),
        update: userUpdate,
      },
      alertEvent: {
        updateMany: alertUpdateMany,
      },
    };
    const mockDb = {
      alertEvent: {
        findUnique: vi.fn().mockResolvedValue({
          id: "alert-open-1",
          alertType: PASSWORD_RESET_ALERT_TYPE,
          entityId: "user-1",
          resolvedAt: null,
        }),
        updateMany: alertUpdateMany,
      },
      $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaClient;

    const result = await resolvePasswordResetRequestByReset("alert-open-1", "admin-1", mockDb);

    expect(result.resolvedRequestId).toBe("alert-open-1");
    expect(result.temporaryPassword).toMatch(/^[A-Z]{2}\d{4}$/);
    expect(userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          mustChangePassword: true,
        }),
      }),
    );
    expect(alertUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          alertType: PASSWORD_RESET_ALERT_TYPE,
          entityId: "user-1",
          resolvedAt: null,
        },
        data: expect.objectContaining({ isRead: true }),
      }),
    );
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: "admin-1",
        action: "USER_PASSWORD_RESET",
        entityId: "user-1",
      }),
      tx,
    );
  });

  it("dismisses a password reset request, marks it resolved, and logs PASSWORD_RESET_REQUEST_DISMISSED", async () => {
    const alertUpdate = vi.fn().mockResolvedValue({ id: "alert-open-2" });
    const mockDb = {
      alertEvent: {
        findUnique: vi.fn().mockResolvedValue({
          id: "alert-open-2",
          alertType: PASSWORD_RESET_ALERT_TYPE,
          entityId: "user-2",
          resolvedAt: null,
        }),
        update: alertUpdate,
      },
    } as unknown as PrismaClient;

    const result = await dismissPasswordResetRequest("alert-open-2", "admin-1", "False alarm", mockDb);

    expect(result).toEqual({ ok: true, id: "alert-open-2" });
    expect(alertUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "alert-open-2" },
        data: expect.objectContaining({ isRead: true }),
      }),
    );
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: "admin-1",
        action: "PASSWORD_RESET_REQUEST_DISMISSED",
        entityType: "User",
        entityId: "user-2",
        reason: "False alarm",
      }),
      mockDb,
    );
  });
});
