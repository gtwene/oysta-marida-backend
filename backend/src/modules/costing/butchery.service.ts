import { Decimal, roundCurrency } from "@oysta/shared";

export interface ButcheryCutInput {
  cutName: string; // e.g. "Goat Light Soup", "Goat Stew", "Suya Skewers"
  usableGrams: Decimal.Value;
  gramsPerPortion: Decimal.Value;
  netSellingPricePerPortion: Decimal.Value;
  otherCostPerPortion?: Decimal.Value; // spices, soup base, packaging
}

export function computeButcheryYieldAndMargin(input: {
  animalName: string;
  purchasedGrams: Decimal.Value;
  purchaseCostGhs: Decimal.Value;
  slaughterAndButcherFeeGhs?: Decimal.Value;
  cuts: ButcheryCutInput[];
}) {
  const purchasedG = new Decimal(input.purchasedGrams);
  const totalCarcassCost = new Decimal(input.purchaseCostGhs).plus(
    input.slaughterAndButcherFeeGhs ?? 0,
  );

  let totalUsableG = new Decimal(0);
  for (const c of input.cuts) {
    totalUsableG = totalUsableG.plus(c.usableGrams);
  }

  if (purchasedG.lte(0) || totalUsableG.lte(0)) {
    return {
      status: "UNCOSTED" as const,
      animalName: input.animalName,
      usableYieldPct: "0.00",
      lossGrams: purchasedG.toFixed(2),
      costPerUsableGram: null,
      totalCarcassCostGhs: roundCurrency(totalCarcassCost).toFixed(2),
      totalRevenueGhs: "0.00",
      totalOtherCostGhs: "0.00",
      wholeAnimalGpGhs: null,
      wholeAnimalGpPct: null,
      cuts: [],
    };
  }

  const lossGrams = Decimal.max(0, purchasedG.minus(totalUsableG));
  const usableYieldPct = totalUsableG.div(purchasedG).mul(100);
  const costPerUsableGram = totalCarcassCost.div(totalUsableG);

  let totalRevenue = new Decimal(0);
  let totalOtherCost = new Decimal(0);

  const cutResults = input.cuts.map((c) => {
    const cutG = new Decimal(c.usableGrams);
    const portionG = new Decimal(c.gramsPerPortion);
    const sellPrice = new Decimal(c.netSellingPricePerPortion);
    const otherPerPortion = new Decimal(c.otherCostPerPortion ?? 0);

    const portions = portionG.gt(0) ? cutG.div(portionG).floor() : new Decimal(0);
    const allocatedMeatCost = cutG.mul(costPerUsableGram);
    const meatCostPerPortion = portionG.mul(costPerUsableGram);
    const totalUnitCost = meatCostPerPortion.plus(otherPerPortion);
    const cutRevenue = portions.mul(sellPrice);
    const cutOtherCost = portions.mul(otherPerPortion);
    const cutGp = cutRevenue.minus(allocatedMeatCost).minus(cutOtherCost);
    const cutGpPct = cutRevenue.gt(0) ? cutGp.div(cutRevenue).mul(100) : null;

    totalRevenue = totalRevenue.plus(cutRevenue);
    totalOtherCost = totalOtherCost.plus(cutOtherCost);

    return {
      cutName: c.cutName,
      usableGrams: cutG.toFixed(2),
      gramsPerPortion: portionG.toFixed(2),
      portionsYielded: portions.toNumber(),
      allocatedMeatCostGhs: roundCurrency(allocatedMeatCost).toFixed(2),
      meatCostPerPortionGhs: roundCurrency(meatCostPerPortion).toFixed(2),
      totalUnitCostGhs: roundCurrency(totalUnitCost).toFixed(2),
      sellingPriceGhs: roundCurrency(sellPrice).toFixed(2),
      cutRevenueGhs: roundCurrency(cutRevenue).toFixed(2),
      cutGpGhs: roundCurrency(cutGp).toFixed(2),
      cutGpPct: cutGpPct ? cutGpPct.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) : null,
    };
  });

  const wholeGp = totalRevenue.minus(totalCarcassCost).minus(totalOtherCost);
  const wholeGpPct = totalRevenue.gt(0) ? wholeGp.div(totalRevenue).mul(100) : null;

  return {
    status: "COSTED" as const,
    animalName: input.animalName,
    usableYieldPct: usableYieldPct.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    lossGrams: lossGrams.toFixed(2),
    costPerUsableGram: costPerUsableGram.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toFixed(6),
    totalCarcassCostGhs: roundCurrency(totalCarcassCost).toFixed(2),
    totalRevenueGhs: roundCurrency(totalRevenue).toFixed(2),
    totalOtherCostGhs: roundCurrency(totalOtherCost).toFixed(2),
    wholeAnimalGpGhs: roundCurrency(wholeGp).toFixed(2),
    wholeAnimalGpPct: wholeGpPct ? wholeGpPct.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) : null,
    cuts: cutResults,
  };
}
