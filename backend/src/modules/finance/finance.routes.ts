import crypto from "node:crypto";
import { Decimal, ErrorCode } from "@oysta/shared";
import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { classifyAgeingBucket, computeInvoiceOutstanding } from "./finance.service.js";

export const financeRouter: Router = Router();

financeRouter.get(
  "/invoices",
  authenticate,
  requirePermission("reports:read"),
  async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const invoices = await prisma.supplierInvoice.findMany({ orderBy: { dueDate: "asc" }, take: 100 });
      const now = new Date();
      res.json({
        invoices: invoices.map((inv) => ({
          ...inv,
          outstanding: computeInvoiceOutstanding({
            grossPayable: inv.grossPayable.toString(),
            allocatedPaid: inv.allocatedPaid.toString(),
            appliedCredit: inv.appliedCredit.toString(),
          }),
          ageingBucket: classifyAgeingBucket(inv.dueDate, now),
        })),
      });
    } catch (err) {
      next(err);
    }
  },
);

financeRouter.post(
  "/invoices",
  authenticate,
  requirePermission("finance:clear"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          supplierId: z.string().uuid(),
          invoiceNumber: z.string().min(1),
          purchaseOrderId: z.string().uuid().optional(),
          invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          grossPayable: z.string(),
        })
        .parse(req.body);

      const invoice = await prisma.supplierInvoice.create({
        data: {
          id: crypto.randomUUID(),
          supplierId: body.supplierId,
          invoiceNumber: body.invoiceNumber,
          purchaseOrderId: body.purchaseOrderId ?? null,
          invoiceDate: new Date(body.invoiceDate),
          dueDate: new Date(body.dueDate),
          grossPayable: body.grossPayable,
          status: "APPROVED_OUTSTANDING",
          createdById: req.auth!.userId,
        },
      });
      res.status(201).json({ invoice });
    } catch (err) {
      next(err);
    }
  },
);

financeRouter.post(
  "/payments",
  authenticate,
  requirePermission("finance:clear"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          supplierId: z.string().uuid(),
          supplierInvoiceId: z.string().uuid(),
          paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          amount: z.string(),
          method: z.string().min(2),
        })
        .parse(req.body);

      const result = await prisma.$transaction(async (tx) => {
        const inv = await tx.supplierInvoice.findUnique({ where: { id: body.supplierInvoiceId } });
        if (!inv) throw new AppError(404, ErrorCode.NOT_FOUND, "Invoice not found");

        const payment = await tx.supplierPayment.create({
          data: {
            id: crypto.randomUUID(),
            paymentRef: `PAY-${Date.now()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
            supplierId: body.supplierId,
            paymentDate: new Date(body.paymentDate),
            amount: body.amount,
            method: body.method,
            approvedById: req.auth!.userId,
            createdById: req.auth!.userId,
          },
        });

        await tx.paymentAllocation.create({
          data: {
            id: crypto.randomUUID(),
            supplierPaymentId: payment.id,
            supplierInvoiceId: inv.id,
            allocatedAmount: body.amount,
            createdById: req.auth!.userId,
          },
        });

        const nextPaid = new Decimal(inv.allocatedPaid.toString()).plus(body.amount);
        const gross = new Decimal(inv.grossPayable.toString());
        const nextStatus = nextPaid.gte(gross) ? "PAID" : "PART_PAID";

        const updatedInv = await tx.supplierInvoice.update({
          where: { id: inv.id },
          data: { allocatedPaid: nextPaid.toString(), status: nextStatus },
        });
        return { payment, invoice: updatedInv };
      });

      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);
