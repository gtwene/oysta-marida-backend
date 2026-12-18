import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { authenticate, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { getBalances, postTransfer } from "../inventory/inventory.service.js";
import { postGoodsReceipt } from "../receiving/receiving.service.js";
import { logStockoutIncident } from "../stockouts/stockouts.service.js";

export const syncRouter: Router = Router();

syncRouter.get(
  "/delta",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const sinceStr = typeof req.query.since === "string" ? req.query.since : undefined;
      const since = sinceStr ? new Date(sinceStr) : new Date(0);
      const locationId = typeof req.query.locationId === "string" ? req.query.locationId : undefined;

      const [items, packConversions, suppliers, balances] = await Promise.all([
        prisma.item.findMany({ where: { updatedAt: { gte: since } } }),
        prisma.packConversion.findMany({ where: { updatedAt: { gte: since } } }),
        prisma.supplier.findMany({ where: { updatedAt: { gte: since } } }),
        getBalances(req.auth!, { locationId }),
      ]);

      res.json({
        serverTime: new Date().toISOString(),
        items,
        packConversions,
        suppliers,
        balancesAsOf: {
          asOf: new Date().toISOString(),
          rows: balances,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

const batchMutationSchema = z.object({
  mutations: z.array(
    z.object({
      requestId: z.string().min(8),
      type: z.enum(["RECEIPT", "TRANSFER", "STOCKOUT"]),
      payload: z.record(z.unknown()),
    }),
  ),
});

syncRouter.post(
  "/batch",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { mutations } = batchMutationSchema.parse(req.body);
      const results = [];

      for (const m of mutations) {
        try {
          if (m.type === "RECEIPT") {
            const r = await postGoodsReceipt(
              { ...(m.payload as Record<string, unknown>), requestId: m.requestId } as Parameters<typeof postGoodsReceipt>[0],
              req.auth!,
            );
            results.push({ requestId: m.requestId, status: r.replayed ? "REPLAYED" : "POSTED", result: r.body });
          } else if (m.type === "TRANSFER") {
            const r = await postTransfer(
              { ...(m.payload as Record<string, unknown>), requestId: m.requestId } as Parameters<typeof postTransfer>[0],
              req.auth!,
            );
            results.push({ requestId: m.requestId, status: r.replayed ? "REPLAYED" : "POSTED", result: r.body });
          } else {
            const r = await logStockoutIncident(
              { ...(m.payload as Record<string, unknown>), requestId: m.requestId } as Parameters<typeof logStockoutIncident>[0],
              req.auth!,
            );
            results.push({ requestId: m.requestId, status: r.replayed ? "REPLAYED" : "POSTED", result: r.body });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : "Sync failed";
          const code = (err as { code?: string }).code ?? "VALIDATION_ERROR";
          results.push({ requestId: m.requestId, status: "REJECTED", errorCode: code, message });
        }
      }

      res.json({ results });
    } catch (err) {
      next(err);
    }
  },
);
