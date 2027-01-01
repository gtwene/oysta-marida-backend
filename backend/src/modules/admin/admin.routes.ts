import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import {
  assignUserRolesAndScopes,
  createManagedLocation,
  createManagedUser,
  deleteManagedLocation,
  deleteManagedUser,
  listAllLocationsAndOutlets,
  listRolesWithPermissions,
  listUsersWithScopes,
  updateManagedUser,
} from "./admin.service.js";
import {
  dismissPasswordResetRequest,
  listPasswordResetRequests,
  resolvePasswordResetRequestByReset,
} from "./password-reset.service.js";
import {
  getEscalationConfig,
  saveEscalationConfig,
} from "./escalation-config.service.js";
import {
  getSidebarConfig,
  resetSidebarConfig,
  saveSidebarConfig,
} from "./sidebar-config.service.js";

export const adminRouter: Router = Router();

adminRouter.use(authenticate, requirePermission("admin:users"));

adminRouter.get("/roles", async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const roles = await listRolesWithPermissions();
    res.json({ roles });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/users", async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const users = await listUsersWithScopes();
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/users", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const body = z
      .object({
        username: z.string().min(3),
        email: z.string().email().optional(),
        phone: z.string().min(9).optional(),
        fullName: z.string().min(2),
        password: z.string().min(8).optional(),
        pin: z.string().min(4).max(12).optional(),
        sendSms: z.boolean().optional(),
        roleIds: z.array(z.string().uuid()).min(1),
        outletScopes: z
          .array(
            z.object({
              outletId: z.string().uuid().optional(),
              locationId: z.string().uuid().optional(),
            }),
          )
          .optional(),
      })
      .parse(req.body);

    const result = await createManagedUser(body, req.auth!.userId);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

adminRouter.patch(
  "/users/:id/roles",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          roleIds: z.array(z.string().uuid()),
          outletScopes: z
            .array(
              z.object({
                outletId: z.string().uuid().optional(),
                locationId: z.string().uuid().optional(),
              }),
            )
            .default([]),
          reason: z.string().min(3),
        })
        .parse(req.body);

      const user = await assignUserRolesAndScopes(
        String(req.params.id),
        body,
        req.auth!.userId,
      );
      res.json({ user });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.patch(
  "/users/:id",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          fullName: z.string().min(2).optional(),
          email: z.string().email().nullable().optional(),
          phone: z.string().min(9).nullable().optional(),
          pin: z.string().min(4).max(12).optional(),
          resetPassword: z.boolean().optional(),
        })
        .parse(req.body);
      const result = await updateManagedUser(String(req.params.id), body, req.auth!.userId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.delete(
  "/users/:id",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const reason = typeof req.body?.reason === "string" ? req.body.reason : "Removed by Super Admin";
      const result = await deleteManagedUser(String(req.params.id), req.auth!.userId, reason);
      res.json({ user: result });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.get("/locations", async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const data = await listAllLocationsAndOutlets();
    res.json(data);
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/locations", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const body = z
      .object({
        code: z.string().min(2).max(40),
        name: z.string().min(2).max(120),
        locationType: z.enum(["CENTRAL_STORE", "UNIT_STORE", "BAR", "KITCHEN", "COLD_ROOM", "HOUSEKEEPING"]),
        stockStage: z.enum(["SUB_STORE_1_BULK", "SUB_STORE_2_PROCESSED", "SUB_STORE_3_OPERATING"]).optional(),
        outletId: z.string().uuid().nullable().optional(),
      })
      .parse(req.body);
    const location = await createManagedLocation(body, req.auth!.userId);
    res.status(201).json({ location });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete("/locations/:id", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const location = await deleteManagedLocation(String(req.params.id), req.auth!.userId);
    res.json({ location });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/password-reset-requests", async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const requests = await listPasswordResetRequests();
    res.json({ requests });
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  "/password-reset-requests/:id/reset",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await resolvePasswordResetRequestByReset(
        String(req.params.id),
        req.auth!.userId,
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.post(
  "/password-reset-requests/:id/dismiss",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          reason: z.string().trim().max(250).optional(),
        })
        .parse(req.body ?? {});
      const result = await dismissPasswordResetRequest(
        String(req.params.id),
        req.auth!.userId,
        body.reason,
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.get("/sidebar-config", async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const [config, roles] = await Promise.all([
      getSidebarConfig(),
      listRolesWithPermissions(),
    ]);
    res.json({
      ...config,
      roles: roles.map((r) => ({ id: r.id, code: r.code, name: r.name })),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.put("/sidebar-config", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const body = z
      .object({
        items: z
          .array(
            z.object({
              href: z.string().min(1),
              label: z.string().min(1).max(60),
              section: z.enum(["MANAGEMENT", "OPERATIONS"]),
              order: z.number().int().min(0),
              visible: z.boolean(),
              allowedRoles: z.array(z.string().min(1)),
            }),
          )
          .min(1),
        reason: z.string().max(300).optional(),
      })
      .parse(req.body);
    const saved = await saveSidebarConfig(body.items, req.auth!.userId, body.reason);
    res.json(saved);
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/sidebar-config/reset", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const reset = await resetSidebarConfig(req.auth!.userId);
    res.json(reset);
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/escalation-config", async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const config = await getEscalationConfig();
    res.json(config);
  } catch (err) {
    next(err);
  }
});

adminRouter.put("/escalation-config", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const body = z
      .object({
        recipientRoleCodes: z.array(z.string().min(1)).min(1),
        reason: z.string().max(300).optional(),
      })
      .parse(req.body);
    const saved = await saveEscalationConfig(
      body.recipientRoleCodes,
      req.auth!.userId,
      body.reason,
    );
    res.json(saved);
  } catch (err) {
    next(err);
  }
});
