import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { decideApprovalRequest, listPendingApprovals } from "./approvals.service.js";

export const approvalsRouter: Router = Router();

const decideSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  reason: z.string().min(3),
});

approvalsRouter.get(
  "/pending",
  authenticate,
  requirePermission("approvals:read"),
  async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const approvals = await listPendingApprovals();
      res.json({ approvals });
    } catch (err) {
      next(err);
    }
  },
);

approvalsRouter.post(
  "/:id/decide",
  authenticate,
  requirePermission("approvals:decide"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = decideSchema.parse(req.body);
      const updated = await decideApprovalRequest({
        approvalId: String(req.params.id),
        decision: body.decision,
        decider: req.auth!,
        reason: body.reason,
        requestId: res.locals.requestId as string | undefined,
      });
      res.json({ approval: updated });
    } catch (err) {
      next(err);
    }
  },
);
