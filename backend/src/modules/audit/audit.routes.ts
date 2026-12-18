import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { authenticate, requirePermission } from "../auth/auth.middleware.js";
import { queryAuditEvents } from "./audit.service.js";

export const auditRouter: Router = Router();

const querySchema = z.object({
  entityType: z.string().optional(),
  entityId: z.string().uuid().optional(),
  actorId: z.string().uuid().optional(),
  limit: z.coerce.number().int().positive().max(500).optional(),
});

auditRouter.get(
  "/",
  authenticate,
  requirePermission("audit:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const filters = querySchema.parse(req.query);
      const events = await queryAuditEvents(filters);
      res.json({ events });
    } catch (err) {
      next(err);
    }
  },
);
