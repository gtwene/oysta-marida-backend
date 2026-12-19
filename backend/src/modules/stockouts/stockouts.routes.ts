import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import {
  getDailyAvailabilityCheck,
  getMenuAvailabilityCheck,
  logStockoutIncident,
  resolveStockoutIncident,
} from "./stockouts.service.js";

export const stockoutsRouter: Router = Router();

stockoutsRouter.get(
  "/menu-availability",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = z
        .object({
          outletId: z.string().uuid().optional(),
          q: z.string().max(120).optional(),
        })
        .parse(req.query);
      const data = await getMenuAvailabilityCheck(query, req.auth!);
      res.json(data);
    } catch (err) {
      next(err);
    }
  },
);

stockoutsRouter.get(
  "/daily-check",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const locationId = z.string().uuid().parse(req.query.locationId);
      const items = await getDailyAvailabilityCheck(locationId, req.auth!);
      res.json({ items });
    } catch (err) {
      next(err);
    }
  },
);

stockoutsRouter.post(
  "/",
  authenticate,
  requirePermission("stockouts:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          requestId: z.string().min(8),
          outletId: z.string().uuid(),
          locationId: z.string().uuid().optional(),
          itemId: z.string().uuid().optional(),
          productName: z.string().min(1),
          startedAt: z.string().datetime(),
          estimatedLostUnits: z.string().optional(),
          estimatedLostRevenue: z.string().optional(),
          reason: z.string().min(2),
          actionTaken: z.string().optional(),
        })
        .parse(req.body);
      const result = await logStockoutIncident(body, req.auth!);
      if (result.replayed) {
        res.setHeader("X-Idempotency-Replay", "true");
      }
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      next(err);
    }
  },
);

stockoutsRouter.patch(
  "/:id/resolve",
  authenticate,
  requirePermission("stockouts:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          endedAt: z.string().datetime(),
          actionTaken: z.string().min(3),
        })
        .parse(req.body);
      const incident = await resolveStockoutIncident(String(req.params.id), body, req.auth!);
      res.json({ incident });
    } catch (err) {
      next(err);
    }
  },
);
