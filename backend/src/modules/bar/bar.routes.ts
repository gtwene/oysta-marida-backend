import crypto from "node:crypto";
import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { assertLocationScope, authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { computePourYieldAndCost, reconcileBarMl } from "./bar.service.js";

export const barRouter: Router = Router();

barRouter.post(
  "/pour-cost",
  authenticate,
  requirePermission("reports:read"),
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          bottleCost: z.string(),
          bottleMl: z.string(),
          pourMl: z.string(),
          expectedLossPct: z.string().optional(),
        })
        .parse(req.body);
      res.json(computePourYieldAndCost(body));
    } catch (err) {
      next(err);
    }
  },
);

barRouter.post(
  "/open-bottles",
  authenticate,
  requirePermission("counts:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          locationId: z.string().uuid(),
          itemId: z.string().uuid(),
          bottleLabel: z.string().min(1),
          measuredMl: z.string(),
        })
        .parse(req.body);
      assertLocationScope(req.auth!, body.locationId);
      const bottle = await prisma.barOpenBottle.create({
        data: {
          id: crypto.randomUUID(),
          locationId: body.locationId,
          itemId: body.itemId,
          bottleLabel: body.bottleLabel,
          measuredMl: body.measuredMl,
          measuredById: req.auth!.userId,
          createdById: req.auth!.userId,
        },
      });
      res.status(201).json({ bottle });
    } catch (err) {
      next(err);
    }
  },
);

barRouter.post(
  "/reconcile",
  authenticate,
  requirePermission("counts:create"),
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          openingFullBottles: z.number().int().min(0),
          openingOpenMl: z.array(z.string()),
          bottleMl: z.string(),
          receiptsMl: z.string(),
          transfersOutMl: z.string(),
          theoreticalSoldMl: z.string(),
          authorisedWasteMl: z.string(),
          closingFullBottles: z.number().int().min(0),
          closingOpenMl: z.array(z.string()),
        })
        .parse(req.body);
      res.json(reconcileBarMl(body));
    } catch (err) {
      next(err);
    }
  },
);
