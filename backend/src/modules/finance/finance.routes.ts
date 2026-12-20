import crypto from "node:crypto";
import { Decimal, ErrorCode } from "@oysta/shared";
import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { classifyAgeingBucket, computeInvoiceOutstanding } from "./finance.service.js";

export const financeRouter: Router = Router();

financeRouter.get(
  "/invoices",
  authenticate,
  requirePermission("reports:read"),
  async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const [invoices, suppliers] = await Promise.all([
        prisma.supplierInvoice.findMany({ orderBy: { dueDate: "asc" }, take: 500 }),
        prisma.supplier.findMany({ select: { id: true, name: true, code: true } }),
      ]);
      const supMap = new Map(suppliers.map((s) => [s.id, s]));
      const now = new Date();
      res.json({
        invoices: invoices.map((inv) => {
          const sup = supMap.get(inv.supplierId);
          return {
            ...inv,
            supplierName: sup?.name ?? inv.supplierId,
            supplierCode: sup?.code ?? "",
            outstanding: computeInvoiceOutstanding({
              grossPayable: inv.grossPayable.toString(),
              allocatedPaid: inv.allocatedPaid.toString(),
              appliedCredit: inv.appliedCredit.toString(),
            }),
            ageingBucket: classifyAgeingBucket(inv.dueDate, now),
          };
        }),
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
      await recordAuditEvent({
        actorId: req.auth!.userId,
        action: "SUPPLIER_INVOICE_CREATED",
        entityType: "SupplierInvoice",
        entityId: invoice.id,
        afterJson: {
          invoiceNumber: invoice.invoiceNumber,
          supplierId: invoice.supplierId,
          grossPayable: invoice.grossPayable.toString(),
          invoiceDate: body.invoiceDate,
          dueDate: body.dueDate,
          status: invoice.status,
        },
        reason: `Supplier invoice ${invoice.invoiceNumber} recorded`,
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
        await recordAuditEvent(
          {
            actorId: req.auth!.userId,
            action: "SUPPLIER_PAYMENT_ALLOCATED",
            entityType: "SupplierInvoice",
            entityId: inv.id,
            beforeJson: {
              allocatedPaid: inv.allocatedPaid.toString(),
              status: inv.status,
            },
            afterJson: {
              paymentRef: payment.paymentRef,
              amount: body.amount,
              method: body.method,
              paymentDate: body.paymentDate,
              allocatedPaid: nextPaid.toString(),
              status: nextStatus,
            },
            reason: `Allocated ${body.method} payment ${payment.paymentRef}`,
          },
          tx,
        );
        return { payment, invoice: updatedInv };
      });

      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

financeRouter.get(
  "/invoices/:id",
  authenticate,
  requirePermission("reports:read"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const inv = await prisma.supplierInvoice.findUnique({
        where: { id },
        include: { allocations: { include: { payment: true } } },
      });
      if (!inv) throw new AppError(404, ErrorCode.NOT_FOUND, "Invoice not found");

      const supplier = await prisma.supplier.findUnique({
        where: { id: inv.supplierId },
        select: { id: true, code: true, name: true, paymentTerms: true, creditDays: true },
      });

      const grnRef = inv.invoiceNumber.startsWith("INV-GRN-")
        ? inv.invoiceNumber.replace(/^INV-/, "")
        : null;

      const receiptEvents = grnRef
        ? await prisma.ledgerEvent.findMany({
            where: { refType: "SAMPLE_GRN", reason: `Sample GRN ${grnRef}` },
            include: {
              item: { select: { code: true, name: true, baseUnit: true } },
              location: { select: { code: true, name: true } },
            },
          })
        : [];

      const outstanding = computeInvoiceOutstanding({
        grossPayable: inv.grossPayable.toString(),
        allocatedPaid: inv.allocatedPaid.toString(),
        appliedCredit: inv.appliedCredit.toString(),
      });

      res.json({
        invoice: {
          ...inv,
          supplierName: supplier?.name ?? inv.supplierId,
          supplierCode: supplier?.code ?? "",
          paymentTerms: supplier?.paymentTerms ?? "CREDIT",
          creditDays: supplier?.creditDays ?? 14,
          outstanding,
          ageingBucket: classifyAgeingBucket(inv.dueDate, new Date()),
          lines: receiptEvents.map((e) => ({
            id: e.id,
            itemCode: e.item.code,
            itemName: e.item.name,
            baseUnit: e.item.baseUnit,
            locationName: e.location.name,
            baseQty: e.baseQtyDelta.toString(),
            inputQty: e.inputQty?.toString() ?? null,
            inputUnit: e.inputUnit,
            unitCost: e.unitCost.toString(),
            totalCost: e.totalCost.toString(),
            businessDate: e.businessDate.toISOString().slice(0, 10),
          })),
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

financeRouter.get(
  "/period-preview",
  authenticate,
  requirePermission("reports:read"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const startStr = typeof req.query.start === "string" ? req.query.start : "2026-12-01";
      const endStr = typeof req.query.end === "string" ? req.query.end : "2026-12-31";
      const startDate = new Date(`${startStr}T00:00:00.000Z`);
      const endDate = new Date(`${endStr}T23:59:59.999Z`);

      const [openingAgg, periodEvents, balances] = await Promise.all([
        prisma.ledgerEvent.findMany({
          where: { businessDate: { lt: startDate } },
          select: { baseQtyDelta: true, unitCost: true },
        }),
        prisma.ledgerEvent.findMany({
          where: { businessDate: { gte: startDate, lte: endDate } },
          select: { eventType: true, totalCost: true },
        }),
        prisma.stockBalance.findMany({
          select: { bookQty: true, avgUnitCost: true },
        }),
      ]);

      let openingVal = new Decimal(0);
      for (const e of openingAgg) {
        openingVal = openingVal.plus(
          new Decimal(e.baseQtyDelta.toString()).mul(new Decimal(e.unitCost.toString())),
        );
      }

      let receiptsVal = new Decimal(0);
      let transfersInVal = new Decimal(0);
      let transfersOutVal = new Decimal(0);
      let standardCogsEst = new Decimal(0);

      for (const e of periodEvents) {
        const tc = new Decimal(e.totalCost.toString());
        if (e.eventType === "RECEIPT") receiptsVal = receiptsVal.plus(tc);
        else if (e.eventType === "TRANSFER_IN") transfersInVal = transfersInVal.plus(tc);
        else if (e.eventType === "TRANSFER_OUT") transfersOutVal = transfersOutVal.plus(tc);
        else if (e.eventType === "ISSUE" || e.eventType === "PRODUCTION_CONSUME" || e.eventType === "WASTE") {
          standardCogsEst = standardCogsEst.plus(tc);
        }
      }

      let closingVal = new Decimal(0);
      for (const b of balances) {
        closingVal = closingVal.plus(
          new Decimal(b.bookQty.toString()).mul(new Decimal(b.avgUnitCost.toString())),
        );
      }

      res.json({
        periodStart: startStr,
        periodEnd: endStr,
        openingValue: openingVal.toFixed(2),
        receiptsValue: receiptsVal.toFixed(2),
        transfersInValue: transfersInVal.toFixed(2),
        transfersOutValue: transfersOutVal.toFixed(2),
        closingValue: closingVal.toFixed(2),
        standardCogs: standardCogsEst.toFixed(2),
      });
    } catch (err) {
      next(err);
    }
  },
);
