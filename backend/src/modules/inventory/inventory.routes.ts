import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import {
  createRequisition,
  fulfillRequisition,
  getBalances,
  listRequisitions,
  postStockBreakdown,
  postTransfer,
} from "./inventory.service.js";

export const inventoryRouter: Router = Router();

const postTransferSchema = z.object({
  requestId: z.string().min(8),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sourceLocationId: z.string().uuid(),
  destinationLocationId: z.string().uuid(),
  transferType: z.enum(["TRANSFER", "STORE_ISSUE"]).default("TRANSFER"),
  reason: z.string().optional(),
  lines: z.array(
    z.object({
      itemId: z.string().uuid(),
      packConversionId: z.string().uuid().optional(),
      inputQty: z.string(),
    }),
  ),
});

inventoryRouter.post(
  "/transfers",
  authenticate,
  requirePermission("transfers:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = postTransferSchema.parse(req.body);
      const result = await postTransfer(body, req.auth!);
      if (result.replayed) {
        res.setHeader("X-Idempotency-Replay", "true");
      }
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      next(err);
    }
  },
);

inventoryRouter.get(
  "/balances",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const locationId = typeof req.query.locationId === "string" ? req.query.locationId : undefined;
      const itemId = typeof req.query.itemId === "string" ? req.query.itemId : undefined;
      const balances = await getBalances(req.auth!, { locationId, itemId });
      res.json({ balances });
    } catch (err) {
      next(err);
    }
  },
);

inventoryRouter.get(
  "/requisitions",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const requisitions = await listRequisitions(req.auth!);
      res.json({ requisitions });
    } catch (err) {
      next(err);
    }
  },
);

inventoryRouter.post(
  "/requisitions",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          requestId: z.string().min(8),
          locationId: z.string().uuid(),
          neededByDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          reason: z.string().optional(),
          lines: z.array(
            z.object({
              itemId: z.string().uuid(),
              requestedQty: z.string(),
              unit: z.string().min(1),
            }),
          ),
        })
        .parse(req.body);
      const result = await createRequisition(body, req.auth!);
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      next(err);
    }
  },
);

inventoryRouter.post(
  "/requisitions/:id/fulfill",
  authenticate,
  requirePermission("transfers:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          requestId: z.string().min(8),
          sourceLocationId: z.string().uuid(),
          businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        })
        .parse(req.body);
      const result = await fulfillRequisition(String(req.params.id), body, req.auth!);
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      next(err);
    }
  },
);

inventoryRouter.post(
  "/breakdown",
  authenticate,
  requirePermission("transfers:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          requestId: z.string().min(8),
          businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          locationId: z.string().uuid(),
          sourceItemId: z.string().uuid(),
          sourcePackConversionId: z.string().uuid().optional(),
          sourceQty: z.string(),
          reason: z.string().optional(),
          outputs: z
            .array(
              z.object({
                outputItemId: z.string().uuid(),
                portionCount: z.number().int().positive(),
                weightPerPortionBase: z.string(),
              }),
            )
            .min(1),
        })
        .parse(req.body);
      const result = await postStockBreakdown(body, req.auth!);
      if (result.replayed) {
        res.setHeader("X-Idempotency-Replay", "true");
      }
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      next(err);
    }
  },
);
