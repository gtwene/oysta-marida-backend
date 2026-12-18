import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { submitDailySalesReport } from "./sales.service.js";

export const salesRouter: Router = Router();

salesRouter.post(
  "/reports",
  authenticate,
  requirePermission("sales:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          requestId: z.string().min(8),
          outletId: z.string().uuid(),
          businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          shift: z.string().min(1).default("ALL"),
          channel: z.string().min(1).default("ALL"),
          reportRef: z.string().min(1),
          accountingMode: z.enum(["STANDARD", "PACK_LEVEL", "COMPONENT_LEVEL"]).optional(),
          reportedTotal: z.string(),
          lines: z.array(
            z.object({
              variantId: z.string().uuid(),
              quantitySold: z.string(),
              discountAmount: z.string().optional(),
              returnAmount: z.string().optional(),
              voidAmount: z.string().optional(),
              compAmount: z.string().optional(),
              taxAmount: z.string().optional(),
              netRevenue: z.string(),
              recipeVersionId: z.string().uuid().optional(),
              unitStandardCost: z.string().nullable().optional(),
            }),
          ),
        })
        .parse(req.body);

      const result = await submitDailySalesReport(body, req.auth!);
      if (result.replayed) res.setHeader("X-Idempotency-Replay", "true");
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      next(err);
    }
  },
);
