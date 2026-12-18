import crypto from "node:crypto";
import { Decimal, ErrorCode, roundCurrency } from "@oysta/shared";
import type { PrismaClient, SalesAccountingMode } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertOutletScope } from "../auth/auth.middleware.js";
import type { AuthContext } from "../auth/auth.service.js";
import { executeIdempotent } from "../ledger/idempotency.service.js";

export interface SalesLineInput {
  variantId: string;
  quantitySold: string;
  discountAmount?: string;
  returnAmount?: string;
  voidAmount?: string;
  compAmount?: string;
  taxAmount?: string;
  netRevenue: string;
  recipeVersionId?: string;
  unitStandardCost?: string | null; // null => UNCOSTED
}

export interface SubmitSalesReportInput {
  requestId: string;
  outletId: string;
  businessDate: string;
  shift: string;
  channel: string;
  reportRef: string;
  accountingMode?: SalesAccountingMode;
  reportedTotal: string;
  lines: SalesLineInput[];
}

/**
 * T05: Computes frozen standard GP at sale time; flags UNCOSTED rather than fabricating 100% GP.
 */
export function computeSaleLineSnapshot(line: SalesLineInput) {
  const qty = new Decimal(line.quantitySold);
  const netRev = new Decimal(line.netRevenue);

  if (line.unitStandardCost === null || line.unitStandardCost === undefined) {
    return {
      isUncosted: true,
      frozenUnitCost: null,
      frozenTotalCost: null,
      standardGp: null,
    };
  }

  const unitCost = new Decimal(line.unitStandardCost);
  const totalCost = roundCurrency(qty.mul(unitCost));
  const standardGp = roundCurrency(netRev.minus(totalCost));

  return {
    isUncosted: false,
    frozenUnitCost: unitCost.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
    frozenTotalCost: totalCost.toFixed(2),
    standardGp: standardGp.toFixed(2),
  };
}

export async function submitDailySalesReport(
  input: SubmitSalesReportInput,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  assertOutletScope(auth, input.outletId);

  if (input.lines.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Sales report must contain at least one line");
  }

  // Validate report total matches sum of line netRevenue within GHS 0.01
  let lineSum = new Decimal(0);
  for (const l of input.lines) {
    lineSum = lineSum.plus(new Decimal(l.netRevenue));
  }
  const reported = new Decimal(input.reportedTotal);
  if (lineSum.minus(reported).abs().gt("0.01")) {
    throw new AppError(
      400,
      ErrorCode.VALIDATION_ERROR,
      `Line netRevenue sum (${lineSum.toFixed(2)}) does not match reportedTotal (${reported.toFixed(2)})`,
    );
  }

  return executeIdempotent(
    { requestId: input.requestId, endpoint: "/api/v1/sales/reports", payload: input, db },
    async (tx) => {
      const businessDate = new Date(input.businessDate);

      // Unique key guard: outletId + businessDate + shift + channel + reportRef
      const duplicate = await tx.salesReport.findUnique({
        where: {
          outletId_businessDate_shift_channel_reportRef: {
            outletId: input.outletId,
            businessDate,
            shift: input.shift,
            channel: input.channel,
            reportRef: input.reportRef,
          },
        },
      });
      if (duplicate) {
        throw new AppError(
          409,
          ErrorCode.DUPLICATE,
          `Sales report already posted for ${input.outletId} ${input.businessDate} ${input.shift} ${input.channel} ${input.reportRef}`,
        );
      }

      const reportId = crypto.randomUUID();
      let uncostedCount = 0;

      const lineCreates = input.lines.map((l) => {
        const snap = computeSaleLineSnapshot(l);
        if (snap.isUncosted) uncostedCount++;
        return {
          id: crypto.randomUUID(),
          variantId: l.variantId,
          quantitySold: l.quantitySold,
          discountAmount: l.discountAmount ?? "0",
          returnAmount: l.returnAmount ?? "0",
          voidAmount: l.voidAmount ?? "0",
          compAmount: l.compAmount ?? "0",
          taxAmount: l.taxAmount ?? "0",
          netRevenue: l.netRevenue,
          recipeVersionId: l.recipeVersionId ?? null,
          frozenUnitCost: snap.frozenUnitCost,
          frozenTotalCost: snap.frozenTotalCost,
          isUncosted: snap.isUncosted,
          createdById: auth.userId,
        };
      });

      const report = await tx.salesReport.create({
        data: {
          id: reportId,
          requestId: input.requestId,
          outletId: input.outletId,
          businessDate,
          shift: input.shift,
          channel: input.channel,
          reportRef: input.reportRef,
          accountingMode: input.accountingMode ?? "STANDARD",
          reportedTotal: input.reportedTotal,
          status: "POSTED",
          submittedById: auth.userId,
          postedAt: new Date(),
          createdById: auth.userId,
          lines: { create: lineCreates },
        },
        include: { lines: true },
      });

      await recordAuditEvent(
        {
          actorId: auth.userId,
          action: "SALES_REPORT_POSTED",
          entityType: "SalesReport",
          entityId: report.id,
          afterJson: {
            reportRef: input.reportRef,
            reportedTotal: input.reportedTotal,
            uncostedLines: uncostedCount,
          },
          requestId: input.requestId,
        },
        tx,
      );

      return { statusCode: 201, body: { report, uncostedLines: uncostedCount } };
    },
  );
}
