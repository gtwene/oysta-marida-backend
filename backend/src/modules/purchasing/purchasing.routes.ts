import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import {
  approvePurchaseOrder,
  clearPurchaseOrderFunding,
  createPurchaseOrder,
  releasePurchaseOrder,
} from "./purchasing.service.js";

export const purchasingRouter: Router = Router();

purchasingRouter.get(
  "/orders",
  authenticate,
  requirePermission("reports:read"),
  async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const orders = await prisma.purchaseOrder.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  },
);

purchasingRouter.post(
  "/orders",
  authenticate,
  requirePermission("purchasing:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          requestId: z.string().min(8),
          supplierId: z.string().uuid(),
          locationId: z.string().uuid(),
          paymentTerms: z.enum(["CASH", "CREDIT", "MIXED"]).default("CASH"),
          expectedDate: z.string().optional(),
          lines: z.array(
            z.object({
              itemId: z.string().uuid(),
              packConversionId: z.string().uuid().optional(),
              orderedQty: z.string(),
              unitPrice: z.string(),
            }),
          ),
        })
        .parse(req.body);
      const result = await createPurchaseOrder(body, req.auth!);
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      next(err);
    }
  },
);

purchasingRouter.post(
  "/orders/:id/approve",
  authenticate,
  requirePermission("purchasing:approve"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const po = await approvePurchaseOrder(String(req.params.id), req.auth!);
      res.json({ purchaseOrder: po });
    } catch (err) {
      next(err);
    }
  },
);

purchasingRouter.post(
  "/orders/:id/clear-funding",
  authenticate,
  requirePermission("finance:clear"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const po = await clearPurchaseOrderFunding(String(req.params.id), req.auth!);
      res.json({ purchaseOrder: po });
    } catch (err) {
      next(err);
    }
  },
);

purchasingRouter.post(
  "/orders/:id/release",
  authenticate,
  requirePermission("purchasing:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const po = await releasePurchaseOrder(String(req.params.id), req.auth!);
      res.json({ purchaseOrder: po });
    } catch (err) {
      next(err);
    }
  },
);
