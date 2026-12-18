import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../../lib/errors.js";
import { signAccessToken, type AuthContext } from "../auth/auth.service.js";
import { adminRouter } from "./admin.routes.js";

describe("Admin RBAC Management", () => {
  it("blocks non-admin users from /api/v1/admin/users with 403 FORBIDDEN", async () => {
    const storekeeper: AuthContext = {
      userId: "u-store",
      username: "storekeeper",
      fullName: "Storekeeper",
      roles: ["STOREKEEPER"],
      permissions: ["receipts:create", "transfers:create"],
      outletIds: [],
      locationIds: ["loc-central"],
      hasGlobalScope: false,
    };

    const token = signAccessToken(storekeeper);
    const app = express();
    app.use("/api/v1/admin", adminRouter);
    app.use(errorHandler);

    const res = await request(app)
      .get("/api/v1/admin/users")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });
});

import { vi } from "vitest";
import { deleteManagedUser } from "./admin.service.js";

describe("Admin User Deletion", () => {
  it("prevents Super Admin from deleting their own account", async () => {
    await expect(deleteManagedUser("admin-1", "admin-1")).rejects.toThrow(
      "Super Admin cannot delete their own account",
    );
  });

  it("soft-deletes user, revokes credentials/roles, and records an AuditEvent", async () => {
    const mockTx = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ id: "u-2", username: "godfrey", isActive: true }),
        update: vi.fn().mockResolvedValue({ id: "u-2", username: "godfrey", isActive: false }),
      },
      userRole: { deleteMany: vi.fn() },
      userOutlet: { deleteMany: vi.fn() },
      auditEvent: { create: vi.fn() },
    };
    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof deleteManagedUser>[3];

    const res = await deleteManagedUser("u-2", "admin-1", "Left company", mockDb);
    expect(res.isActive).toBe(false);
    expect(mockTx.userRole.deleteMany).toHaveBeenCalledTimes(1);
    expect(mockTx.auditEvent.create).toHaveBeenCalledTimes(1);
  });
});
