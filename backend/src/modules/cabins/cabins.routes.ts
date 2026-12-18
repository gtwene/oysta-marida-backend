import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { computeCabinsDailyMetrics } from "./cabins.service.js";

export const cabinsRouter: Router = Router();

cabinsRouter.get(
  "/policies",
  authenticate,
  async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const policies = await prisma.cabinAmenityPolicy.findMany({ where: { isActive: true } });
      res.json({ policies });
    } catch (err) {
      next(err);
    }
  },
);

cabinsRouter.post(
  "/daily-metrics",
  authenticate,
  requirePermission("counts:create"),
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          occupiedNights: z.number().int().min(0),
          breakfastGuests: z.number().int().min(0),
          actualAmenityCost: z.string(),
          actualBreakfastCost: z.string(),
          standardAmenityCost: z.string(),
        })
        .parse(req.body);
      res.json(computeCabinsDailyMetrics(body));
    } catch (err) {
      next(err);
    }
  },
);
