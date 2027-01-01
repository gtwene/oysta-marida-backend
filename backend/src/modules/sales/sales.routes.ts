import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { listSalesCatalog, listSalesReports, submitDailySalesReport } from "./sales.service.js";

export const salesRouter: Router = Router();

salesRouter.get("/catalog", authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const outletId = typeof req.query.outletId === "string" ? req.query.outletId : undefined;
    const locationId =
      typeof req.query.locationId === "string" && req.query.locationId.trim()
        ? req.query.locationId.trim()
        : undefined;
    const products = await listSalesCatalog(outletId, req.auth!, undefined, locationId);
    res.json({ products });
  } catch (err) {
    next(err);
  }
});

salesRouter.get("/reports", authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const reports = await listSalesReports(req.auth!);
    res.json({ reports });
  } catch (err) {
    next(err);
  }
});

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
          locationId: z.string().uuid().optional(),
          deductStock: z.boolean().optional(),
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
