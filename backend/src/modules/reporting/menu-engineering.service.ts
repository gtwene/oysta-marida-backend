import { Decimal, roundCurrency } from "@oysta/shared";
import type { MenuClass } from "@prisma/client";

export interface MenuEngineeringItemInput {
  productId: string;
  productName: string;
  unitsSold: number;
  netPrice: Decimal.Value;
  unitCost: Decimal.Value;
  stockoutHours?: number;
}

export function classifyMenuEngineering(items: MenuEngineeringItemInput[]) {
  if (items.length === 0) return [];

  const totalUnits = items.reduce((acc, i) => acc + i.unitsSold, 0);
  const popThreshold = new Decimal("0.7").div(items.length);

  let totalMargin = new Decimal(0);
  for (const item of items) {
    const margin = new Decimal(item.netPrice).minus(item.unitCost);
    totalMargin = totalMargin.plus(margin.mul(item.unitsSold));
  }
  const avgMargin = totalUnits > 0 ? totalMargin.div(totalUnits) : new Decimal(0);

  return items.map((item) => {
    const mixShare = totalUnits > 0 ? new Decimal(item.unitsSold).div(totalUnits) : new Decimal(0);
    const unitMargin = new Decimal(item.netPrice).minus(item.unitCost);
    const highPop = mixShare.gte(popThreshold);
    const highMargin = unitMargin.gte(avgMargin);

    let menuClass: MenuClass;
    if (highPop && highMargin) menuClass = "STAR";
    else if (highPop && !highMargin) menuClass = "PLOWHORSE";
    else if (!highPop && highMargin) menuClass = "PUZZLE";
    else menuClass = "DOG";

    return {
      productId: item.productId,
      productName: item.productName,
      unitsSold: item.unitsSold,
      mixPct: mixShare.mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      unitMargin: roundCurrency(unitMargin).toFixed(2),
      menuClass,
      stockoutConstrained: (item.stockoutHours ?? 0) > 0,
    };
  });
}
