import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { errorHandler } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { decideApprovalRequest } from "../approvals/approvals.service.js";
import {
  assertLocationScope,
  assertOutletScope,
  authenticate,
  requirePermission,
  type AuthenticatedRequest,
} from "./auth.middleware.js";
import { authRouter } from "./auth.routes.js";
import { hashSecret, signAccessToken, verifySecret, type AuthContext } from "./auth.service.js";

describe("Slice 1: Auth, RBAC, Outlet Scope, Approvals & Audit", () => {
  it("hashes and verifies passwords and PINs with argon2id", async () => {
    const pinHash = await hashSecret("4829");
    expect(await verifySecret(pinHash, "4829")).toBe(true);
    expect(await verifySecret(pinHash, "0000")).toBe(false);
  });

  it("enforces RBAC permissions and outlet scope isolation (T08: Tayiba user blocked from Hooch)", async () => {
    const tayibaUser: AuthContext = {
      userId: "00000000-0000-4000-8000-000000000001",
      username: "tayiba.sup",
      fullName: "Tayiba Supervisor",
      roles: ["OUTLET_SUPERVISOR"],
      permissions: ["stockouts:read", "receipts:create"],
      outletIds: ["outlet-tay"],
      locationIds: ["loc-tay-kitchen"],
      hasGlobalScope: false,
    };

    const token = signAccessToken(tayibaUser);

    const app = express();
    app.get(
      "/api/v1/outlets/:outletId/records",
      authenticate,
      requirePermission("stockouts:read"),
      (req: AuthenticatedRequest, res) => {
        assertOutletScope(req.auth!, String(req.params.outletId));
        assertLocationScope(req.auth!, "loc-tay-kitchen");
        res.json({ ok: true });
      },
    );
    app.post(
      "/api/v1/audit",
      authenticate,
      requirePermission("audit:read"),
      (_req, res) => res.json({ ok: true }),
    );
    app.use(errorHandler);

    // Allowed: own outlet
    const okRes = await request(app)
      .get("/api/v1/outlets/outlet-tay/records")
      .set("Authorization", `Bearer ${token}`);
    expect(okRes.status).toBe(200);

    // Blocked (T08): Hooch outlet
    const hoochRes = await request(app)
      .get("/api/v1/outlets/outlet-hooch/records")
      .set("Authorization", `Bearer ${token}`);
    expect(hoochRes.status).toBe(403);
    expect(hoochRes.body.error.code).toBe("FORBIDDEN");

    // Blocked: missing permission
    const permRes = await request(app)
      .post("/api/v1/audit")
      .set("Authorization", `Bearer ${token}`);
    expect(permRes.status).toBe(403);
  });

  it("enforces segregation of duties on approvals (requester cannot approve own request)", async () => {
    const requesterId = "00000000-0000-4000-8000-000000000010";
    const cooId = "00000000-0000-4000-8000-000000000020";

    const mockTx = {
      approvalRequest: {
        findUnique: vi.fn().mockResolvedValue({
          id: "appr-1",
          entityType: "StockCount",
          entityId: "cnt-1",
          status: "PENDING",
          requestedById: requesterId,
        }),
        update: vi.fn().mockResolvedValue({
          id: "appr-1",
          status: "APPROVED",
          decidedById: cooId,
        }),
      },
      approvalRule: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      auditEvent: {
        create: vi.fn().mockResolvedValue({ id: "aud-1" }),
      },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof decideApprovalRequest>[1];

    // Self-approval must fail
    await expect(
      decideApprovalRequest(
        {
          approvalId: "appr-1",
          decision: "APPROVED",
          decider: {
            userId: requesterId,
            username: "storekeeper",
            fullName: "Storekeeper",
            roles: ["COO"],
            permissions: ["approvals:decide"],
            outletIds: [],
            locationIds: [],
            hasGlobalScope: true,
          },
          reason: "Self approve",
        },
        mockDb,
      ),
    ).rejects.toThrow("Segregation of duties violation");

    // Different authorized officer succeeds and writes audit event
    const result = await decideApprovalRequest(
      {
        approvalId: "appr-1",
        decision: "APPROVED",
        decider: {
          userId: cooId,
          username: "coo",
          fullName: "COO",
          roles: ["COO"],
          permissions: ["approvals:decide"],
          outletIds: [],
          locationIds: [],
          hasGlobalScope: true,
        },
        reason: "Verified recount",
      },
      mockDb,
    );

    expect(result.status).toBe("APPROVED");
    expect(mockTx.auditEvent.create).toHaveBeenCalledTimes(1);
  });

  it("extends active session via POST /api/v1/auth/extend and rejects unauthenticated requests", async () => {
    const userId = "00000000-0000-4000-8000-000000000099";
    const userCtx: AuthContext = {
      userId,
      username: "g.twene",
      fullName: "Godfrey Twene",
      roles: ["ADMIN"],
      permissions: ["*"],
      outletIds: [],
      locationIds: [],
      hasGlobalScope: true,
    };

    const spy = vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      id: userId,
      username: "g.twene",
      fullName: "Godfrey Twene",
      isActive: true,
      mustChangePassword: false,
      roles: [
        {
          role: {
            code: "ADMIN",
            permissions: [{ permission: { code: "*" } }],
          },
        },
      ],
      outletScopes: [],
    } as never);

    try {
      const app = express();
      app.use(express.json());
      app.use("/api/v1/auth", authRouter);
      app.use(errorHandler);

      // Unauthenticated must be rejected with 401
      const unauth = await request(app).post("/api/v1/auth/extend");
      expect(unauth.status).toBe(401);

      // Valid access token must return a renewed token and user context
      const token = signAccessToken(userCtx);
      const ok = await request(app)
        .post("/api/v1/auth/extend")
        .set("Authorization", `Bearer ${token}`);
      expect(ok.status).toBe(200);
      expect(typeof ok.body.accessToken).toBe("string");
      expect(ok.body.user.userId).toBe(userId);
      expect(ok.headers["set-cookie"]?.[0]).toContain("oysta_refresh=");
    } finally {
      spy.mockRestore();
    }
  });
});
