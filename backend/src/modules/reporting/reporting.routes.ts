import { Decimal, roundCurrency } from "@oysta/shared";
import ExcelJS from "exceljs";
import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertOutletScope, authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { getMyAnalytics } from "./analytics.service.js";
import { getCurrentAccraMonth, getMonthlyHistoricalReport } from "./historical.service.js";
import { loadExecutiveMargins } from "./margin.service.js";

export const reportingRouter: Router = Router();

reportingRouter.get(
  "/my-analytics",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = z
        .object({
          days: z.coerce.number().int().min(7).max(90).optional(),
          outletId: z.string().uuid().optional(),
        })
        .parse(req.query);
      const analytics = await getMyAnalytics(req.auth!, query);
      res.json(analytics);
    } catch (err) {
      next(err);
    }
  },
);

reportingRouter.get(
  "/monthly-snapshot",
  authenticate,
  requirePermission("reports:read"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = z
        .object({
          month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
          outletId: z.string().uuid().optional(),
        })
        .parse(req.query);
      const report = await getMonthlyHistoricalReport(query, req.auth!);
      res.json(report);
    } catch (err) {
      next(err);
    }
  },
);

function csvCell(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

reportingRouter.get(
  "/monthly-snapshot/export",
  authenticate,
  requirePermission("reports:export"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = z
        .object({
          month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
          outletId: z.string().uuid().optional(),
          format: z.enum(["xlsx", "csv"]).default("xlsx"),
        })
        .parse(req.query);

      const month = query.month ?? getCurrentAccraMonth();
      const report = await getMonthlyHistoricalReport({ month, outletId: query.outletId }, req.auth!);

      await recordAuditEvent({
        actorId: req.auth!.userId,
        action: "MONTHLY_SNAPSHOT_EXPORTED",
        entityType: "MonthlyReport",
        afterJson: {
          month: report.month,
          outletId: query.outletId ?? "CONSOLIDATED",
          format: query.format,
          rowCount: report.inventoryRows.length,
        },
      });

      if (query.format === "csv") {
        const headers = [
          "Month",
          "Item Code",
          "Item Name",
          "Category",
          "Base Unit",
          "Location Code",
          "Stage",
          "Opening Qty",
          "Opening Value (GHS)",
          "Receipts Qty",
          "Receipts Value (GHS)",
          "Transfers In Qty",
          "Transfers Out Qty",
          "Consumption Qty",
          "Waste Qty",
          "Waste Value (GHS)",
          "Returns Qty",
          "Count Adj Qty",
          "Closing Qty",
          "Closing Unit Cost (GHS)",
          "Closing Value (GHS)",
        ];
        const rows = report.inventoryRows.map((r) =>
          [
            report.month,
            r.itemCode,
            r.itemName,
            r.category,
            r.baseUnit,
            r.locationCode,
            r.stockStage,
            r.openingQty,
            r.openingValueGhs,
            r.receiptsQty,
            r.receiptsValueGhs,
            r.transfersInQty,
            r.transfersOutQty,
            r.consumptionQty,
            r.wasteQty,
            r.wasteValueGhs,
            r.returnsQty,
            r.countAdjQty,
            r.closingQty,
            r.closingUnitCostGhs,
            r.closingValueGhs,
          ]
            .map(csvCell)
            .join(","),
        );
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="oysta-monthly-snapshot-${report.month}.csv"`);
        res.send([headers.join(","), ...rows].join("\n"));
        return;
      }

      const wb = new ExcelJS.Workbook();
      wb.creator = "OYSTA-Marida Platform";
      wb.created = new Date();

      const styleHeader = (row: ExcelJS.Row) => {
        row.font = { bold: true, color: { argb: "FFFFFFFF" } };
        row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF282050" } };
        row.alignment = { vertical: "middle" };
        row.height = 22;
      };

      // Sheet 1: Executive Summary
      const wsSum = wb.addWorksheet("Executive Summary");
      wsSum.columns = [{ width: 34 }, { width: 22 }, { width: 42 }];
      styleHeader(wsSum.addRow(["OYSTA-Marida Monthly Historical Snapshot", report.monthLabel, `Status: ${report.periodStatus}`]));
      wsSum.addRow(["Outlet Scope", report.outletScope.name, `Period: ${report.periodStart} to ${report.periodEnd}`]);
      wsSum.addRow(["Generated At (UTC)", report.generatedAt, "Currency: GHS | Timezone: Africa/Accra"]);
      wsSum.addRow([]);
      styleHeader(wsSum.addRow(["Metric", "Value", "Definition / Notes"]));
      const sumRows: Array<[string, number | string, string]> = [
        ["Opening Stock Total (GHS)", Number(report.summary.openingTotalGhs), "Carried forward from prior month + in-month openings"],
        ["Purchases / Goods Receipts (GHS)", Number(report.summary.receiptsValueGhs), "Accepted net GRN receipts in month"],
        ["Closing Stock — Sub-store 1 Bulk (GHS)", Number(report.stageBreakdown.stage1ValueGhs), "Main Store Bulk/Receiving at month-end"],
        ["Closing Stock — Sub-store 2 Processed (GHS)", Number(report.stageBreakdown.stage2ValueGhs), "Processed & Portioned store at month-end"],
        ["Closing Stock — Sub-store 3 Units (GHS)", Number(report.stageBreakdown.stage3ValueGhs), "Operating Kitchens & Bar at month-end"],
        ["Combined Closing Stock (GHS)", Number(report.stageBreakdown.combinedClosingValueGhs), "Zero double counting across all 3 stages"],
        ["Net Sales (GHS)", Number(report.summary.netSalesGhs), `${report.summary.salesReportCount} posted POS sales report(s)`],
        ["Actual COGS (GHS)", Number(report.summary.actualCogsGhs), "Opening + Receipts + Trf In - Trf Out - Returns - Closing"],
        ["Actual Gross Profit (GHS)", Number(report.summary.actualGpGhs), "Net Sales - Actual COGS"],
        ["Actual GP %", report.summary.actualGpPct !== null ? Number(report.summary.actualGpPct) / 100 : "N/A", "Actual GP / Net Sales"],
        ["Standard COGS (GHS)", Number(report.summary.standardCogsGhs), "Frozen standard recipe cost at time of sale"],
        ["Standard GP (GHS)", Number(report.summary.standardGpGhs), "Net Sales - Standard COGS"],
        ["Cost Variance (GHS)", Number(report.summary.costVarianceGhs), "Actual - Standard (positive = adverse)"],
        ["Uncosted Sales Lines", report.summary.uncostedSalesLines, "Lines missing frozen cost at sale time"],
        ["Wastage / Spoilage Losses (GHS)", Number(report.summary.wasteValueGhs), `${report.summary.wasteEventCount} waste event(s)`],
        ["Stockout Incidents", report.summary.stockoutCount, `Est. lost revenue: GHS ${report.summary.estimatedLostRevenueGhs}`],
      ];
      for (const sr of sumRows) {
        const row = wsSum.addRow(sr);
        if (typeof sr[1] === "number") {
          row.getCell(2).numFmt = sr[0].includes("%") ? "0.00%" : sr[0].includes("Lines") || sr[0].includes("Incidents") ? "#,##0" : "#,##0.00";
        }
      }

      // Sheet 2: Inventory Snapshot
      const wsInv = wb.addWorksheet("Inventory Snapshot");
      styleHeader(
        wsInv.addRow([
          "Code",
          "Item Name",
          "Category",
          "Unit",
          "Location",
          "Stage",
          "Opening Qty",
          "Opening (GHS)",
          "Receipts Qty",
          "Receipts (GHS)",
          "Trf In Qty",
          "Trf Out Qty",
          "Usage Qty",
          "Waste Qty",
          "Waste (GHS)",
          "Returns Qty",
          "Count Adj Qty",
          "Closing Qty",
          "Closing Unit Cost (GHS)",
          "Closing Value (GHS)",
        ]),
      );
      for (const r of report.inventoryRows) {
        const row = wsInv.addRow([
          r.itemCode,
          r.itemName,
          r.category,
          r.baseUnit,
          r.locationCode,
          r.stockStage,
          Number(r.openingQty),
          Number(r.openingValueGhs),
          Number(r.receiptsQty),
          Number(r.receiptsValueGhs),
          Number(r.transfersInQty),
          Number(r.transfersOutQty),
          Number(r.consumptionQty),
          Number(r.wasteQty),
          Number(r.wasteValueGhs),
          Number(r.returnsQty),
          Number(r.countAdjQty),
          Number(r.closingQty),
          Number(r.closingUnitCostGhs),
          Number(r.closingValueGhs),
        ]);
        for (const col of [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20]) {
          row.getCell(col).numFmt = "#,##0.00";
        }
        row.getCell(19).numFmt = "#,##0.0000";
      }
      wsInv.columns.forEach((c) => { c.width = 16; });
      wsInv.getColumn(2).width = 28;

      // Sheet 3: Category Breakdown
      const wsCat = wb.addWorksheet("Category Breakdown");
      styleHeader(
        wsCat.addRow([
          "Category",
          "Group",
          "Items",
          "Opening (GHS)",
          "Receipts (GHS)",
          "Waste (GHS)",
          "Sub-store 1 (GHS)",
          "Sub-store 2 (GHS)",
          "Sub-store 3 (GHS)",
          "Total Closing (GHS)",
        ]),
      );
      for (const c of report.byCategory) {
        const row = wsCat.addRow([
          c.category,
          c.group,
          c.itemCount,
          Number(c.openingValueGhs),
          Number(c.receiptsValueGhs),
          Number(c.wasteValueGhs),
          Number(c.stage1ValueGhs),
          Number(c.stage2ValueGhs),
          Number(c.stage3ValueGhs),
          Number(c.closingValueGhs),
        ]);
        for (const col of [4, 5, 6, 7, 8, 9, 10]) row.getCell(col).numFmt = "#,##0.00";
      }
      wsCat.columns.forEach((c) => { c.width = 18; });
      wsCat.getColumn(1).width = 24;

      // Sheet 4: Sales & Outlets
      const wsSales = wb.addWorksheet("Sales & Outlets");
      styleHeader(wsSales.addRow(["Outlet", "Code", "Reports", "Net Sales (GHS)", "Std COGS (GHS)", "Std GP (GHS)", "Std GP %"]));
      for (const o of report.salesByOutlet) {
        const row = wsSales.addRow([
          o.outletName,
          o.outletCode,
          o.reportCount,
          Number(o.netSalesGhs),
          Number(o.standardCogsGhs),
          Number(o.standardGpGhs),
          o.standardGpPct !== null ? Number(o.standardGpPct) / 100 : "N/A",
        ]);
        for (const col of [4, 5, 6]) row.getCell(col).numFmt = "#,##0.00";
        if (o.standardGpPct !== null) row.getCell(7).numFmt = "0.00%";
      }
      wsSales.addRow([]);
      styleHeader(wsSales.addRow(["Business Date", "Outlet", "Shift", "Channel", "Report Ref", "Reported Total (GHS)", "Uncosted Lines"]));
      for (const sr of report.salesReports) {
        const row = wsSales.addRow([
          sr.businessDate,
          sr.outletName,
          sr.shift,
          sr.channel,
          sr.reportRef,
          Number(sr.reportedTotalGhs),
          sr.uncostedLines,
        ]);
        row.getCell(6).numFmt = "#,##0.00";
      }
      wsSales.columns.forEach((c) => { c.width = 18; });

      // Sheet 5: Waste & Stockouts
      const wsRisk = wb.addWorksheet("Waste & Stockouts");
      styleHeader(wsRisk.addRow(["Date", "Item", "Location", "Qty", "Unit", "Type", "Reason"]));
      for (const w of report.wasteEvents) {
        const row = wsRisk.addRow([w.businessDate, w.itemName, w.locationCode, Number(w.baseQty), w.baseUnit, w.wasteType, w.reason]);
        row.getCell(4).numFmt = "#,##0.00";
      }
      wsRisk.addRow([]);
      styleHeader(wsRisk.addRow(["Started At", "Outlet", "Product", "Limiting Item", "Lost Units", "Est Lost Rev (GHS)", "Reason"]));
      for (const s of report.stockoutIncidents) {
        const row = wsRisk.addRow([
          s.startedAt.slice(0, 16).replace("T", " "),
          s.outletName,
          s.productName,
          s.itemName ?? "",
          Number(s.estimatedLostUnits),
          Number(s.estimatedLostRevenueGhs),
          s.reason,
        ]);
        row.getCell(6).numFmt = "#,##0.00";
      }
      wsRisk.columns.forEach((c) => { c.width = 20; });

      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="oysta-monthly-snapshot-${report.month}.xlsx"`);
      const buf = await wb.xlsx.writeBuffer();
      res.send(Buffer.from(buf));
    } catch (err) {
      next(err);
    }
  },
);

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
        where: { status: { not: "SUPERSEDED" } },
        orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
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
              locationId: null as string | null,
              locationCode: "UNASSIGNED",
              locationName: "Unassigned",
              stockStage: "UNASSIGNED",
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
            locationId: bal.locationId,
            locationCode: bal.location.code,
            locationName: bal.location.name,
            stockStage: bal.location.stockStage,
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

      // Live Menu & Bar Profit Margins computed server-side from Recipes, CostVersions, StockBalances & Yields
      const marginRows = await loadExecutiveMargins(prisma, outletId);
      const costedMenuItems = marginRows.filter((r) => r.status !== "UNCOSTED").length;

      res.json({
        asOf: new Date().toISOString(),
        summary: {
          totalInventoryValueGhs: roundCurrency(totalInventoryValue).toFixed(2),
          totalTrackedItems: inventoryRows.length,
          outOfStockCount,
          uncostedCount,
          totalMenuMarginItems: marginRows.length,
          costedMenuItems,
        },
        inventoryRows,
        marginRows,
      });
    } catch (err) {
      next(err);
    }
  },
);
