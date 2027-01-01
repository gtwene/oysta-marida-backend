import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { listInAppAlerts, markAlertRead, markAllAlertsRead } from "./alerts.service.js";

export const alertsRouter: Router = Router();

alertsRouter.get(
  "/",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const alertType = typeof req.query.type === "string" && req.query.type.trim()
        ? req.query.type.trim()
        : undefined;
      const unreadOnly = req.query.unreadOnly === "true" || req.query.unreadOnly === "1";
      const parsedLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
      const limit = parsedLimit && Number.isFinite(parsedLimit) ? parsedLimit : 20;
      const result = await listInAppAlerts(req.auth!, { alertType, unreadOnly, limit });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

alertsRouter.post(
  "/read-all",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          alertType: z.string().min(1).optional(),
        })
        .parse(req.body ?? {});
      const result = await markAllAlertsRead(req.auth!, body.alertType);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

alertsRouter.post(
  "/:id/read",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await markAlertRead(String(req.params.id), req.auth!);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);
