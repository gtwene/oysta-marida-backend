import { Decimal, roundCurrency } from "@oysta/shared";

/**
 * T09: Corporate Catering order contribution & single sales posting calculation.
 */
export function computeCateringContribution(input: {
  confirmedHeads: number;
  perHeadNetPrice: Decimal.Value;
  unitInventoryCost: Decimal.Value;
  directServiceCost: Decimal.Value;
}) {
  const heads = new Decimal(input.confirmedHeads);
  const netRev = heads.mul(input.perHeadNetPrice);
  const inventoryCogs = heads.mul(input.unitInventoryCost);
  const standardGp = netRev.minus(inventoryCogs);
  const direct = new Decimal(input.directServiceCost);
  const contribution = standardGp.minus(direct);

  return {
    netRevenue: roundCurrency(netRev).toFixed(2),
    standardInventoryCogs: roundCurrency(inventoryCogs).toFixed(2),
    standardGp: roundCurrency(standardGp).toFixed(2),
    standardGpPct: netRev.gt(0) ? standardGp.div(netRev).mul(100).toFixed(2) : null,
    contribution: roundCurrency(contribution).toFixed(2),
    contributionPct: netRev.gt(0) ? contribution.div(netRev).mul(100).toFixed(2) : null,
  };
}
