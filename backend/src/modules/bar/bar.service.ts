import { Decimal, roundCurrency } from "@oysta/shared";

/**
 * T06: Hooch Bar ml-level pour calculation.
 * Example: 750ml bottle @ GHS 460, 30ml pour -> 25 shots @ GHS 18.40;
 * with 4% expected loss -> 720 saleable ml, 24 shots @ GHS 19.17.
 */
export function computePourYieldAndCost(input: {
  bottleCost: Decimal.Value;
  bottleMl: Decimal.Value;
  pourMl: Decimal.Value;
  expectedLossPct?: Decimal.Value;
}) {
  const cost = new Decimal(input.bottleCost);
  const bottleMl = new Decimal(input.bottleMl);
  const pourMl = new Decimal(input.pourMl);
  const lossPct = new Decimal(input.expectedLossPct ?? 0);

  const saleableMl = bottleMl.mul(new Decimal(1).minus(lossPct.div(100)));
  const poursPerBottle = saleableMl.div(pourMl).floor();
  const costPerPour = poursPerBottle.gt(0) ? roundCurrency(cost.div(poursPerBottle)) : null;

  return {
    saleableMl: saleableMl.toFixed(2),
    poursPerBottle: poursPerBottle.toNumber(),
    costPerPour: costPerPour ? costPerPour.toFixed(2) : null,
  };
}

export function reconcileBarMl(input: {
  openingFullBottles: number;
  openingOpenMl: Decimal.Value[];
  bottleMl: Decimal.Value;
  receiptsMl: Decimal.Value;
  transfersOutMl: Decimal.Value;
  theoreticalSoldMl: Decimal.Value;
  authorisedWasteMl: Decimal.Value;
  closingFullBottles: number;
  closingOpenMl: Decimal.Value[];
}) {
  const size = new Decimal(input.bottleMl);
  const sumOpen = (arr: Decimal.Value[]) => arr.reduce<Decimal>((a, v) => a.plus(v), new Decimal(0));

  const openingMl = size.mul(input.openingFullBottles).plus(sumOpen(input.openingOpenMl));
  const closingActualMl = size.mul(input.closingFullBottles).plus(sumOpen(input.closingOpenMl));

  const expectedClosingMl = openingMl
    .plus(input.receiptsMl)
    .minus(input.transfersOutMl)
    .minus(input.theoreticalSoldMl)
    .minus(input.authorisedWasteMl);

  const varianceMl = closingActualMl.minus(expectedClosingMl);

  return {
    openingMl: openingMl.toFixed(2),
    expectedClosingMl: expectedClosingMl.toFixed(2),
    closingActualMl: closingActualMl.toFixed(2),
    varianceMl: varianceMl.toFixed(2),
  };
}
