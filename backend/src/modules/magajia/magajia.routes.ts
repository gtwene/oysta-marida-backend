import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { computeMagajiaPack, evaluatePotControl } from "./magajia.service.js";

export const magajiaRouter: Router = Router();

magajiaRouter.post(
  "/pack-cost",
  authenticate,
  requirePermission("reports:read"),
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          components: z.array(z.object({ name: z.string(), cost: z.string(), price: z.string() })),
          packagingCost: z.string(),
          minCashMargin: z.string().optional(),
        })
        .parse(req.body);
      res.json(computeMagajiaPack(body));
    } catch (err) {
      next(err);
    }
  },
);

magajiaRouter.post(
  "/pot-control",
  authenticate,
  requirePermission("counts:create"),
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          batchesCooked: z.string(),
          batchYield: z.string(),
          portionSize: z.string(),
          actualPortionsSold: z.string(),
          minYieldPct: z.string().optional(),
        })
        .parse(req.body);
      res.json(evaluatePotControl(body));
    } catch (err) {
      next(err);
    }
  },
);
