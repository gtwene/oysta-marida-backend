import { Decimal } from "@oysta/shared";
import ExcelJS from "exceljs";
import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertOutletScope, authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";

export const reportingRouter: Router = Router();

reportingRouter.get(
  "/dashboard",
  authenticate,
  requirePermission("reports:read"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const outletId = typeof req.query.outletId === "string" ? req.query.outletId : undefined;
      if (outletId) assertOutletScope(req.auth!, outletId);

      const outletFilter = outletId
        ? { outletId }
        : req.auth!.hasGlobalScope
          ? {}
          : { outletId: { in: req.auth!.outletIds } };

      const [salesReports, openStockouts, unreadAlerts, uncostedLines] = await Promise.all([
        prisma.salesReport.findMany({
          where: { ...outletFilter, status: "POSTED" },
          include: { lines: true },
          orderBy: { businessDate: "desc" },
          take: 50,
        }),
        prisma.stockoutIncident.count({ where: { ...outletFilter, status: "OPEN" } }),
        prisma.alertEvent.count({ where: { ...outletFilter, isRead: false } }),
        prisma.salesReportLine.count({ where: { isUncosted: true } }),
      ]);

      let totalNetSales = new Decimal(0);
      let totalFrozenCost = new Decimal(0);
      for (const r of salesReports) {
        totalNetSales = totalNetSales.plus(r.reportedTotal.toString());
        for (const l of r.lines) {
          if (l.frozenTotalCost) {
            totalFrozenCost = totalFrozenCost.plus(l.frozenTotalCost.toString());
          }
        }
      }

      const gpPct = totalNetSales.gt(0)
        ? totalNetSales.minus(totalFrozenCost).div(totalNetSales).mul(100).toFixed(2)
        : null;

      res.json({
        asOf: new Date().toISOString(),
        reportCount: salesReports.length,
        totalNetSalesGhs: totalNetSales.toFixed(2),
        standardGpPct: gpPct,
        openStockouts,
        unreadAlerts,
        uncostedLines,
        reports: salesReports,
      });
    } catch (err) {
      next(err);
    }
  },
);

reportingRouter.get(
  "/exceptions",
  authenticate,
  requirePermission("approvals:read"),
  async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const [pendingApprovals, pendingPos, submittedCounts, uncostedLines, openStockouts] =
        await Promise.all([
          prisma.approvalRequest.findMany({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, take: 50 }),
          prisma.purchaseOrder.findMany({
            where: { poStatus: { in: ["DRAFT", "SUBMITTED", "APPROVED_PENDING_CLEARANCE"] } },
            take: 50,
          }),
          prisma.stockCount.findMany({ where: { status: "SUBMITTED" }, take: 50 }),
          prisma.salesReportLine.count({ where: { isUncosted: true } }),
          prisma.stockoutIncident.count({ where: { status: "OPEN" } }),
        ]);

      res.json({
        counts: {
          pendingApprovals: pendingApprovals.length,
          pendingPos: pendingPos.length,
          countVariances: submittedCounts.length,
          uncostedLines,
          openStockouts,
        },
        pendingApprovals,
        pendingPos,
        submittedCounts,
      });
    } catch (err) {
      next(err);
    }
  },
);

reportingRouter.get(
  "/export",
  authenticate,
  requirePermission("reports:export"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const outletId = z.string().uuid().optional().parse(req.query.outletId);
      if (outletId) assertOutletScope(req.auth!, outletId);

      const format = z.enum(["csv", "xlsx", "json"]).default("csv").parse(req.query.format);

      const outletFilter = outletId
        ? { outletId }
        : req.auth!.hasGlobalScope
          ? {}
          : { outletId: { in: req.auth!.outletIds } };

      const reports = await prisma.salesReport.findMany({
        where: outletFilter,
        orderBy: { businessDate: "desc" },
        take: 1000,
      });

      await recordAuditEvent({
        actorId: req.auth!.userId,
        action: "REPORT_EXPORTED",
        entityType: "SalesReport",
        afterJson: { format, outletId: outletId ?? "SCOPED_ALL", rowCount: reports.length },
      });

      if (format === "json") {
        res.json({ exportedAt: new Date().toISOString(), currency: "GHS", rows: reports });
        return;
      }

      if (format === "xlsx") {
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet("Sales Reports");
        ws.addRow(["Business Date", "Outlet ID", "Shift", "Channel", "Report Ref", "Net Total (GHS)", "Status"]);
        for (const r of reports) {
          ws.addRow([
            r.businessDate.toISOString().slice(0, 10),
            r.outletId,
            r.shift,
            r.channel,
            r.reportRef,
            Number(r.reportedTotal.toString()),
            r.status,
          ]);
        }
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", 'attachment; filename="oysta-sales-export.xlsx"');
        const buf = await wb.xlsx.writeBuffer();
        res.send(Buffer.from(buf));
        return;
      }

      const header = "businessDate,outletId,shift,channel,reportRef,reportedTotal,status";
      const lines = reports.map(
        (r) =>
          `${r.businessDate.toISOString().slice(0, 10)},${r.outletId},${r.shift},${r.channel},${r.reportRef},${r.reportedTotal.toString()},${r.status}`,
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="oysta-sales-export.csv"');
      res.send([header, ...lines].join("\n"));
    } catch (err) {
      next(err);
    }
  },
);

import { roundCurrency } from "@oysta/shared";

reportingRouter.get(
  "/executive-detail",
  authenticate,
  requirePermission("reports:read"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const outletId = typeof req.query.outletId === "string" ? req.query.outletId : undefined;
      if (outletId) assertOutletScope(req.auth!, outletId);

      const items = await prisma.item.findMany({
        where: { isActive: true },
        include: {
          packConversions: { where: { isActive: true }, take: 1 },
          stockBalances: { include: { location: { include: { outlet: true } } } },
          locationPolicies: true,
        },
        orderBy: [{ category: "asc" }, { name: "asc" }],
      });

      const costVersions = await prisma.costVersion.findMany({
        orderBy: { effectiveFrom: "desc" },
      });
      const latestCostByItem = new Map<string, { unitCost: string; status: string }>();
      for (const cv of costVersions) {
        if (!latestCostByItem.has(cv.itemId)) {
          latestCostByItem.set(cv.itemId, {
            unitCost: cv.unitCostPerBase.toString(),
            status: cv.status,
          });
        }
      }

      let totalInventoryValue = new Decimal(0);
      let outOfStockCount = 0;
      let uncostedCount = 0;

      const inventoryRows = items.flatMap((item) => {
        const latestCost = latestCostByItem.get(item.id);
        const pack = item.packConversions[0];

        if (item.stockBalances.length === 0) {
          const unitCostDec = latestCost ? new Decimal(latestCost.unitCost) : null;
          if (!unitCostDec) uncostedCount++;
          outOfStockCount++;
          return [
            {
              itemId: item.id,
              code: item.code,
              name: item.name,
              category: item.category,
              baseUnit: item.baseUnit,
              packName: pack?.packName ?? item.baseUnit,
              locationCode: "UNASSIGNED",
              outletCode: "CENTRAL",
              bookQty: "0.000000",
              freeQty: "0.000000",
              unitCostGhs: unitCostDec ? unitCostDec.toFixed(4) : null,
              costStatus: latestCost?.status ?? "UNCOSTED",
              totalValueGhs: "0.00",
              stockStatus: "OUT",
              isSample: item.isSample,
            },
          ];
        }

        return item.stockBalances.map((bal) => {
          const book = new Decimal(bal.bookQty.toString());
          const usable = new Decimal(bal.usableQty.toString());
          const reserved = new Decimal(bal.reservedQty.toString());
          const free = usable.minus(reserved);
          const avgCost = new Decimal(bal.avgUnitCost.toString());
          const effectiveCost = avgCost.gt(0)
            ? avgCost
            : latestCost
              ? new Decimal(latestCost.unitCost)
              : null;

          if (!effectiveCost) uncostedCount++;
          if (book.lte(0)) outOfStockCount++;

          const val = effectiveCost ? roundCurrency(book.mul(effectiveCost)) : new Decimal(0);
          totalInventoryValue = totalInventoryValue.plus(val);

          const policy = item.locationPolicies.find((p) => p.locationId === bal.locationId);
          const reorder = new Decimal(policy?.reorderLevel?.toString() ?? "0");
          const stockStatus = book.lte(0)
            ? "OUT"
            : book.lte(reorder)
              ? "REORDER_NOW"
              : "OK";

          return {
            itemId: item.id,
            code: item.code,
            name: item.name,
            category: item.category,
            baseUnit: item.baseUnit,
            packName: pack?.packName ?? item.baseUnit,
            locationCode: bal.location.code,
            outletCode: bal.location.outlet?.code ?? "CENTRAL",
            bookQty: book.toFixed(2),
            freeQty: free.toFixed(2),
            unitCostGhs: effectiveCost ? effectiveCost.toFixed(4) : null,
            costStatus: avgCost.gt(0) ? "MOVING_AVG" : (latestCost?.status ?? "UNCOSTED"),
            totalValueGhs: val.toFixed(2),
            stockStatus,
            isSample: item.isSample,
          };
        });
      });

      // Live Menu & Bar Profit Margins from PostgreSQL Products/Variants
      const products = await prisma.product.findMany({
        where: { isActive: true },
        include: {
          variants: {
            where: { isActive: true },
            include: { prices: { orderBy: { effectiveFrom: "desc" }, take: 1 } },
          },
        },
        orderBy: { name: "asc" },
      });

      const marginRows = products.flatMap((p) =>
        p.variants.map((v) => {
          const price = v.prices[0]?.netPrice?.toString() ?? "0";
          return {
            code: v.code,
            outlet: p.outletId,
            item: `${p.name} (${v.name})`,
            sellingPriceGhs: Number(price).toFixed(2),
            ingredientCostGhs: "0.00",
            packagingCostGhs: "0.00",
            totalCostGhs: "0.00",
            gpPerUnitGhs: null,
            gpPct: null,
            foodCostPct: null,
            status: "UNCOSTED",
            isSample: p.isSample,
          };
        }),
      );

      res.json({
        asOf: new Date().toISOString(),
        summary: {
          totalInventoryValueGhs: roundCurrency(totalInventoryValue).toFixed(2),
          totalTrackedItems: inventoryRows.length,
          outOfStockCount,
          uncostedCount,
          totalMenuMarginItems: marginRows.length,
        },
        inventoryRows,
        marginRows,
      });
    } catch (err) {
      next(err);
    }
  },
);
