import crypto from "node:crypto";
import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { computeCateringContribution } from "./catering.service.js";

export const cateringRouter: Router = Router();

cateringRouter.get(
  "/orders",
  authenticate,
  requirePermission("reports:read"),
  async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const orders = await prisma.cateringOrder.findMany({ orderBy: { serviceDate: "desc" }, take: 100 });
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  },
);

cateringRouter.post(
  "/orders",
  authenticate,
  requirePermission("sales:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          clientName: z.string().min(2),
          serviceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          confirmedHeads: z.number().int().positive(),
          perHeadNetPrice: z.string(),
          directCost: z.string().default("0"),
          unitInventoryCost: z.string().default("0"),
        })
        .parse(req.body);

      const orderNumber = `CAT-${Date.now()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
      const order = await prisma.cateringOrder.create({
        data: {
          id: crypto.randomUUID(),
          orderNumber,
          clientName: body.clientName,
          serviceDate: new Date(body.serviceDate),
          confirmedHeads: body.confirmedHeads,
          perHeadNetPrice: body.perHeadNetPrice,
          directCost: body.directCost,
          status: "CONFIRMED",
          createdById: req.auth!.userId,
        },
      });
      const metrics = computeCateringContribution({
        confirmedHeads: body.confirmedHeads,
        perHeadNetPrice: body.perHeadNetPrice,
        unitInventoryCost: body.unitInventoryCost,
        directServiceCost: body.directCost,
      });
      res.status(201).json({ order, metrics });
    } catch (err) {
      next(err);
    }
  },
);
