import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { quarantineLot, recordWasteEvent } from "./waste.service.js";

export const wasteRouter: Router = Router();

wasteRouter.post(
  "/",
  authenticate,
  requirePermission("waste:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          requestId: z.string().min(8),
          businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          locationId: z.string().uuid(),
          itemId: z.string().uuid(),
          lotId: z.string().uuid().optional(),
          baseQty: z.string(),
          wasteType: z.enum(["PREP_LOSS", "SPOILAGE", "BREAKAGE", "REJECT", "EXPIRED", "COMP"]),
          reason: z.string().min(3),
        })
        .parse(req.body);
      const result = await recordWasteEvent(body, req.auth!);
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      next(err);
    }
  },
);

wasteRouter.post(
  "/lots/:lotId/quarantine",
  authenticate,
  requirePermission("waste:approve"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { reason } = z.object({ reason: z.string().min(3) }).parse(req.body);
      const lot = await quarantineLot(String(req.params.lotId), reason, req.auth!);
      res.json({ lot });
    } catch (err) {
      next(err);
    }
  },
);
