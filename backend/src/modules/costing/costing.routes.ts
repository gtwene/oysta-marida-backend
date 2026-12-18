import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { computeButcheryYieldAndMargin } from "./butchery.service.js";

export const costingRouter: Router = Router();

costingRouter.post(
  "/butchery-yield",
  authenticate,
  requirePermission("reports:read"),
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          animalName: z.string().min(1),
          purchasedGrams: z.string(),
          purchaseCostGhs: z.string(),
          slaughterAndButcherFeeGhs: z.string().optional(),
          cuts: z.array(
            z.object({
              cutName: z.string().min(1),
              usableGrams: z.string(),
              gramsPerPortion: z.string(),
              netSellingPricePerPortion: z.string(),
              otherCostPerPortion: z.string().optional(),
            }),
          ),
        })
        .parse(req.body);
      res.json(computeButcheryYieldAndMargin(body));
    } catch (err) {
      next(err);
    }
  },
);
