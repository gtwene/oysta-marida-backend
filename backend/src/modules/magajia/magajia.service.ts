import { Decimal, roundCurrency } from "@oysta/shared";

export function computeMagajiaPack(input: {
  components: Array<{ name: string; cost: Decimal.Value; price: Decimal.Value }>;
  packagingCost: Decimal.Value;
  minCashMargin?: Decimal.Value;
}) {
  let ingredientCost = new Decimal(0);
  let netPrice = new Decimal(0);

  for (const c of input.components) {
    ingredientCost = ingredientCost.plus(new Decimal(c.cost));
    netPrice = netPrice.plus(new Decimal(c.price));
  }

  const packCost = new Decimal(input.packagingCost);
  const totalCost = ingredientCost.plus(packCost);
  const gp = netPrice.minus(totalCost);
  const gpPct = netPrice.gt(0) ? gp.div(netPrice).mul(100) : null;
  const minMargin = new Decimal(input.minCashMargin ?? 12);

  return {
    ingredientCost: roundCurrency(ingredientCost).toFixed(2),
    packagingCost: roundCurrency(packCost).toFixed(2),
    totalCost: roundCurrency(totalCost).toFixed(2),
    netPrice: roundCurrency(netPrice).toFixed(2),
    gp: roundCurrency(gp).toFixed(2),
    gpPct: gpPct ? gpPct.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) : null,
    belowMinMargin: gp.lt(minMargin),
  };
}

export function evaluatePotControl(input: {
  batchesCooked: Decimal.Value;
  batchYield: Decimal.Value;
  portionSize: Decimal.Value;
  actualPortionsSold: Decimal.Value;
  minYieldPct?: Decimal.Value;
}) {
  const expectedPortions = new Decimal(input.batchesCooked)
    .mul(input.batchYield)
    .div(input.portionSize);

  const actual = new Decimal(input.actualPortionsSold);
  const yieldPct = expectedPortions.gt(0) ? actual.div(expectedPortions).mul(100) : new Decimal(0);
  const minPct = new Decimal(input.minYieldPct ?? 95);

  return {
    expectedPortions: expectedPortions.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    yieldPct: yieldPct.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    shortfallPortions: Decimal.max(0, expectedPortions.minus(actual)).toFixed(2),
    isFlagged: yieldPct.lt(minPct),
  };
}
