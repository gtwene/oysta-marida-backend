import crypto from "node:crypto";
import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { computePeriodActualCogsAndGp } from "./periods.service.js";

export const periodsRouter: Router = Router();

periodsRouter.get(
  "/",
  authenticate,
  requirePermission("reports:read"),
  async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const periods = await prisma.periodClose.findMany({ orderBy: { periodEnd: "desc" }, take: 24 });
      res.json({ periods });
    } catch (err) {
      next(err);
    }
  },
);

periodsRouter.post(
  "/close",
  authenticate,
  requirePermission("finance:clear"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          outletId: z.string().uuid().optional(),
          periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          openingValue: z.string(),
          receiptsValue: z.string(),
          transfersInValue: z.string(),
          transfersOutValue: z.string(),
          closingValue: z.string(),
          netSales: z.string(),
          standardCogs: z.string(),
        })
        .parse(req.body);

      const calc = computePeriodActualCogsAndGp(body);
      const period = await prisma.periodClose.create({
        data: {
          id: crypto.randomUUID(),
          outletId: body.outletId ?? null,
          periodStart: new Date(body.periodStart),
          periodEnd: new Date(body.periodEnd),
          status: "CERTIFIED_LOCKED",
          actualCogs: calc.actualCogs,
          standardCogs: body.standardCogs,
          netSales: body.netSales,
          certifiedById: req.auth!.userId,
          certifiedAt: new Date(),
          createdById: req.auth!.userId,
        },
      });

      await recordAuditEvent({
        actorId: req.auth!.userId,
        action: "PERIOD_CERTIFIED_LOCKED",
        entityType: "PeriodClose",
        entityId: period.id,
        afterJson: calc,
      });

      res.status(201).json({ period, metrics: calc });
    } catch (err) {
      next(err);
    }
  },
);
