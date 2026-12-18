import { Decimal, roundCurrency } from "@oysta/shared";

export type CostGapStatus = "OK" | "WATCH" | "INVESTIGATE";

export function computeActualUsage(input: {
  openingQty: Decimal.Value;
  receiptsQty: Decimal.Value;
  transfersInQty: Decimal.Value;
  transfersOutQty: Decimal.Value;
  returnsQty: Decimal.Value;
  closingQty: Decimal.Value;
}): Decimal {
  return new Decimal(input.openingQty)
    .plus(input.receiptsQty)
    .plus(input.transfersInQty)
    .minus(input.transfersOutQty)
    .minus(input.returnsQty)
    .minus(input.closingQty);
}

export function evaluateCostGap(input: {
  netSales: Decimal.Value;
  actualCost: Decimal.Value;
  theoreticalCost: Decimal.Value;
  watchThresholdPts?: Decimal.Value;
  investigateThresholdPts?: Decimal.Value;
}) {
  const sales = new Decimal(input.netSales);
  const actual = new Decimal(input.actualCost);
  const theoretical = new Decimal(input.theoreticalCost);
  const watchPts = new Decimal(input.watchThresholdPts ?? "1.5");
  const invPts = new Decimal(input.investigateThresholdPts ?? "3.0");

  if (sales.lte(0)) {
    return {
      actualCostPct: null,
      theoreticalCostPct: null,
      gapPctPoints: null,
      gapValueGhs: roundCurrency(actual.minus(theoretical)).toFixed(2),
      status: "OK" as CostGapStatus,
    };
  }

  const actualPct = actual.div(sales).mul(100);
  const theoPct = theoretical.div(sales).mul(100);
  const gapPts = actualPct.minus(theoPct);
  const gapValue = actual.minus(theoretical);

  let status: CostGapStatus = "OK";
  if (gapPts.gt(invPts)) status = "INVESTIGATE";
  else if (gapPts.gt(watchPts)) status = "WATCH";

  return {
    actualCostPct: actualPct.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    theoreticalCostPct: theoPct.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    gapPctPoints: gapPts.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    gapValueGhs: roundCurrency(gapValue).toFixed(2),
    status,
  };
}
