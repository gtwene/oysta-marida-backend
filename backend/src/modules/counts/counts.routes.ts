import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import {
  approveCountAdjustment,
  getCountSession,
  listCountSessions,
  openCountSession,
  recordCountLines,
  submitCountSession,
} from "./counts.service.js";

export const countsRouter: Router = Router();

countsRouter.get("/", authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const counts = await listCountSessions(req.auth!);
    res.json({ counts });
  } catch (err) {
    next(err);
  }
});

countsRouter.post(
  "/",
  authenticate,
  requirePermission("counts:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          locationId: z.string().uuid(),
          countType: z.enum(["DAILY_CRITICAL", "SPOT", "FULL"]).default("DAILY_CRITICAL"),
          cutoffAt: z.string().datetime(),
          itemIds: z.array(z.string().uuid()).optional(),
        })
        .parse(req.body);
      const count = await openCountSession(body, req.auth!);
      res.status(201).json({ count });
    } catch (err) {
      next(err);
    }
  },
);

countsRouter.get(
  "/:id",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const count = await getCountSession(String(req.params.id), req.auth!);
      res.json({ count });
    } catch (err) {
      next(err);
    }
  },
);

countsRouter.put(
  "/:id/lines",
  authenticate,
  requirePermission("counts:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          lines: z.array(
            z.object({
              itemId: z.string().uuid(),
              fullPacks: z.number().int().min(0),
              looseQty: z.string(),
              packConversionId: z.string().uuid().optional(),
              isZeroConfirmed: z.boolean().optional(),
              causeReason: z.string().optional(),
            }),
          ),
        })
        .parse(req.body);
      const count = await recordCountLines(String(req.params.id), body.lines, req.auth!);
      res.json({ count });
    } catch (err) {
      next(err);
    }
  },
);

countsRouter.post(
  "/:id/submit",
  authenticate,
  requirePermission("counts:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const count = await submitCountSession(String(req.params.id), req.auth!);
      res.json({ count });
    } catch (err) {
      next(err);
    }
  },
);

countsRouter.post(
  "/:id/approve",
  authenticate,
  requirePermission("counts:approve"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { reason } = z.object({ reason: z.string().min(3) }).parse(req.body);
      const count = await approveCountAdjustment(String(req.params.id), reason, req.auth!);
      res.json({ count });
    } catch (err) {
      next(err);
    }
  },
);
