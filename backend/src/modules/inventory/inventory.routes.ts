import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { ErrorCode } from "@oysta/shared";
import { AppError } from "../../lib/errors.js";
import { getEscalationConfig } from "../admin/escalation-config.service.js";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import {
  adjustItemBalanceAndCost,
  clearAllBookQuantities,
  createRequisition,
  escalateRequisitionShortage,
  fulfillRequisition,
  getBalances,
  getDailyStockSummary,
  getStockChain,
  listRequisitions,
  listStockBreakdowns,
  listTransfers,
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

const listTransfersQuerySchema = z.object({
  locationId: z.string().uuid().optional(),
  search: z.string().optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

inventoryRouter.get(
  "/transfers",
  authenticate,
  requirePermission("transfers:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = listTransfersQuerySchema.parse(req.query);
      const result = await listTransfers(query, req.auth!);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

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

inventoryRouter.get(
  "/escalation-targets",
  authenticate,
  async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const config = await getEscalationConfig();
      res.json({
        recipientRoleCodes: config.recipientRoleCodes,
        recipientRoleNames: config.recipientRoleNames,
      });
    } catch (err) {
      next(err);
    }
  },
);

inventoryRouter.post(
  "/requisitions/:id/escalate",
  authenticate,
  requirePermission("transfers:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          requestId: z.string().min(8),
          itemIds: z.array(z.string().uuid()).optional(),
          note: z.string().max(500).optional(),
        })
        .parse(req.body);
      const result = await escalateRequisitionShortage(String(req.params.id), body, req.auth!);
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

inventoryRouter.get(
  "/chain",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q : undefined;
      const category = typeof req.query.category === "string" ? req.query.category : undefined;
      const handlingMode =
        req.query.handlingMode === "PASS_THROUGH" || req.query.handlingMode === "PROCESSED"
          ? req.query.handlingMode
          : undefined;
      const chain = await getStockChain(req.auth!, { q, category, handlingMode });
      res.json(chain);
    } catch (err) {
      next(err);
    }
  },
);

inventoryRouter.get(
  "/daily-stock",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const date =
        typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : new Date().toISOString().slice(0, 10);
      const locationId = typeof req.query.locationId === "string" ? req.query.locationId : undefined;
      const daily = await getDailyStockSummary(req.auth!, { date, locationId });
      res.json(daily);
    } catch (err) {
      next(err);
    }
  },
);

inventoryRouter.get(
  "/breakdowns",
  authenticate,
  requirePermission("transfers:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = z
        .object({
          limit: z.coerce.number().int().min(1).max(200).optional(),
        })
        .parse(req.query);
      const result = await listStockBreakdowns(query, req.auth!);
      res.json(result);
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
          locationId: z.string().uuid().optional(),
          sourceLocationId: z.string().uuid().optional(),
          destinationLocationId: z.string().uuid().optional(),
          sourceItemId: z.string().uuid(),
          sourcePackConversionId: z.string().uuid().optional(),
          sourceQty: z.string(),
          wasteQtyBase: z.string().optional(),
          wasteType: z.enum(["SPOILAGE", "PREP_LOSS", "REJECT"]).optional(),
          wasteReason: z.string().optional(),
          reason: z.string().optional(),
          outputs: z
            .array(
              z.object({
                outputItemId: z.string().uuid(),
                portionCount: z.number().int().positive(),
                weightPerPortionBase: z.string().optional(),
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

const ADJUST_ALLOWED_ROLES = new Set(["ADMIN", "CEO", "COO", "FINANCE", "COSTING_ADMIN", "STOREKEEPER"]);

inventoryRouter.post(
  "/adjust-balance",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const auth = req.auth!;
      const allowed =
        auth.roles.some((r) => ADJUST_ALLOWED_ROLES.has(r)) ||
        auth.permissions.includes("*") ||
        auth.permissions.includes("masters:write") ||
        auth.permissions.includes("counts:approve");
      if (!allowed) {
        throw new AppError(403, ErrorCode.FORBIDDEN, "Not authorized to adjust stock balances or unit costs");
      }

      const body = z
        .object({
          requestId: z.string().min(8),
          itemId: z.string().uuid(),
          locationId: z.string().uuid().nullable().optional(),
          targetBookQty: z.string().optional(),
          targetUnitCost: z.string().nullable().optional(),
          clearUnitCost: z.boolean().optional(),
          reason: z.string().min(2).max(240),
        })
        .parse(req.body);

      const result = await adjustItemBalanceAndCost(body, auth);
      if (result.replayed) {
        res.setHeader("X-Idempotency-Replay", "true");
      }
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      next(err);
    }
  },
);

inventoryRouter.post(
  "/clear-book-qty",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const auth = req.auth!;
      const allowedRoles = new Set(["ADMIN", "CEO", "COO", "FINANCE"]);
      const canBulkClear =
        auth.permissions.includes("*") || auth.roles.some((r) => allowedRoles.has(r));
      if (!canBulkClear) {
        throw new AppError(403, ErrorCode.FORBIDDEN, "Only Admin, CEO, COO, or Finance can clear all Book Quantities");
      }

      const body = z
        .object({
          requestId: z.string().min(8),
          locationId: z.string().uuid().nullable().optional(),
          reason: z.string().min(2).max(240),
        })
        .parse(req.body);

      const result = await clearAllBookQuantities(body, auth);
      if (result.replayed) {
        res.setHeader("X-Idempotency-Replay", "true");
      }
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      next(err);
    }
  },
);
