import { Decimal, ErrorCode, roundCurrency } from "@oysta/shared";
import type { PeriodStatus, PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";

/**
 * T07: Actual COGS = Opening + Accepted Net Receipts + Transfers In - Transfers Out - Returns - Closing.
 */
export function computePeriodActualCogsAndGp(input: {
  openingValue: Decimal.Value;
  receiptsValue: Decimal.Value;
  transfersInValue: Decimal.Value;
  transfersOutValue: Decimal.Value;
  returnsValue?: Decimal.Value;
  closingValue: Decimal.Value;
  netSales: Decimal.Value;
  standardCogs: Decimal.Value;
}) {
  const actualCogs = new Decimal(input.openingValue)
    .plus(input.receiptsValue)
    .plus(input.transfersInValue)
    .minus(input.transfersOutValue)
    .minus(input.returnsValue ?? 0)
    .minus(input.closingValue);

  const netSales = new Decimal(input.netSales);
  const stdCogs = new Decimal(input.standardCogs);
  const actualGp = netSales.minus(actualCogs);
  const stdGp = netSales.minus(stdCogs);
  const costVariance = actualCogs.minus(stdCogs); // positive = adverse

  return {
    actualCogs: roundCurrency(actualCogs).toFixed(2),
    actualGp: roundCurrency(actualGp).toFixed(2),
    actualGpPct: netSales.gt(0) ? actualGp.div(netSales).mul(100).toFixed(2) : null,
    standardGp: roundCurrency(stdGp).toFixed(2),
    standardGpPct: netSales.gt(0) ? stdGp.div(netSales).mul(100).toFixed(2) : null,
    costVariance: roundCurrency(costVariance).toFixed(2),
  };
}

export function assertPeriodNotLocked(status: PeriodStatus): void {
  if (status === "CERTIFIED_LOCKED") {
    throw new AppError(403, ErrorCode.LOCKED_PERIOD, "Period is CERTIFIED_LOCKED; unapproved edits are rejected");
  }
}

export async function checkDateInOpenPeriod(
  businessDate: Date,
  outletId?: string | null,
  db: PrismaClient = prisma,
): Promise<void> {
  const locked = await db.periodClose.findFirst({
    where: {
      status: "CERTIFIED_LOCKED",
      periodStart: { lte: businessDate },
      periodEnd: { gte: businessDate },
      ...(outletId ? { OR: [{ outletId }, { outletId: null }] } : {}),
    },
  });
  if (locked) {
    assertPeriodNotLocked(locked.status);
  }
}
