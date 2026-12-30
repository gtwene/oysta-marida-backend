import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { lookupRequestStatus } from "../ledger/idempotency.service.js";
import { listGoodsReceipts, postGoodsReceipt } from "./receiving.service.js";

export const receivingRouter: Router = Router();

const listReceiptsQuerySchema = z.object({
  locationId: z.string().uuid().optional(),
  search: z.string().optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const postReceiptSchema = z.object({
  requestId: z.string().min(8),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  locationId: z.string().uuid(),
  supplierId: z.string().uuid().optional(),
  purchaseOrderId: z.string().uuid().optional(),
  deliveryNoteRef: z.string().optional(),
  isEmergency: z.boolean().optional(),
  photoUrls: z.array(z.string()).optional(),
  lines: z.array(
    z.object({
      itemId: z.string().uuid(),
      packConversionId: z.string().uuid().optional(),
      orderedQty: z.string().optional(),
      acceptedQty: z.string(),
      rejectedQty: z.string().optional(),
      unitCost: z.string().optional(),
      lotNumber: z.string().optional(),
      expiryDate: z.string().optional(),
      rejectReason: z.string().optional(),
    }),
  ),
});

receivingRouter.get(
  "/",
  authenticate,
  requirePermission("receipts:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = listReceiptsQuerySchema.parse(req.query);
      const result = await listGoodsReceipts(query, req.auth!);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

receivingRouter.post(
  "/",
  authenticate,
  requirePermission("receipts:create"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = postReceiptSchema.parse(req.body);
      const result = await postGoodsReceipt(body, req.auth!);
      if (result.replayed) {
        res.setHeader("X-Idempotency-Replay", "true");
      }
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      next(err);
    }
  },
);

receivingRouter.get(
  "/requests/:requestId",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const record = await lookupRequestStatus(String(req.params.requestId));
      if (!record) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Request ID not found" } });
        return;
      }
      res.json(record);
    } catch (err) {
      next(err);
    }
  },
);
