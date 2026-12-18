import { Decimal, roundCurrency } from "@oysta/shared";
import type { PricingMethod } from "@prisma/client";

export interface CostingLineInput {
  itemId?: string;
  itemName?: string;
  subRecipeUnitCost?: Decimal | null; // null => UNCOSTED
  unitCostPerBase?: Decimal | null;   // null => UNCOSTED
  quantity: Decimal.Value;
  isEdibleQty?: boolean;
  prepYieldFraction?: Decimal.Value;
  isPackaging?: boolean;
}

export interface RecipeCostResult {
  status: "COSTED" | "UNCOSTED";
  missingInputs: string[];
  batchCost: string | null;
  unitCost: string | null;
  packagingCost: string | null;
}

export function computeRecipeCost(
  lines: CostingLineInput[],
  saleableUnits: Decimal.Value,
): RecipeCostResult {
  const units = new Decimal(saleableUnits);
  if (units.lte(0)) {
    return {
      status: "UNCOSTED",
      missingInputs: ["saleableUnits must be > 0"],
      batchCost: null,
      unitCost: null,
      packagingCost: null,
    };
  }

  const missingInputs: string[] = [];
  let ingredientTotal = new Decimal(0);
  let packagingTotal = new Decimal(0);

  for (const line of lines) {
    const qty = new Decimal(line.quantity);
    const yieldFrac = new Decimal(line.prepYieldFraction ?? 1);
    if (yieldFrac.lte(0) || yieldFrac.gt(1)) {
      missingInputs.push(`${line.itemName ?? line.itemId ?? "line"}: invalid prepYieldFraction`);
      continue;
    }

    const rawEquivalent = line.isEdibleQty ? qty.div(yieldFrac) : qty;
    const unitCost = line.subRecipeUnitCost !== undefined ? line.subRecipeUnitCost : line.unitCostPerBase;

    if (unitCost === null || unitCost === undefined) {
      missingInputs.push(`${line.itemName ?? line.itemId ?? "line"}: missing approved cost`);
      continue;
    }

    const lineCost = rawEquivalent.mul(unitCost);
    if (line.isPackaging) {
      packagingTotal = packagingTotal.plus(lineCost);
    } else {
      ingredientTotal = ingredientTotal.plus(lineCost);
    }
  }

  if (missingInputs.length > 0) {
    return {
      status: "UNCOSTED",
      missingInputs,
      batchCost: null,
      unitCost: null,
      packagingCost: null,
    };
  }

  const batchCost = ingredientTotal.plus(packagingTotal);
  const unitCost = batchCost.div(units);

  return {
    status: "COSTED",
    missingInputs: [],
    batchCost: roundCurrency(batchCost).toFixed(2),
    unitCost: roundCurrency(unitCost).toFixed(2),
    packagingCost: roundCurrency(packagingTotal).toFixed(2),
  };
}

export type MenuCostStatus = "OK" | "REPRICE" | "CHECK" | "RE_ENGINEER_PORTION" | "WATCH" | "UNCOSTED";

export function evaluateMenuPricing(input: {
  unitCost: Decimal.Value | null;
  netSellingPrice: Decimal.Value;
  pricingMethod: PricingMethod;
  targetCostPct: Decimal.Value;
  minCashMargin?: Decimal.Value;
}) {
  if (input.unitCost === null) {
    return {
      status: "UNCOSTED" as MenuCostStatus,
      standardGp: null,
      gpPct: null,
      foodCostPct: null,
      suggestedNetPrice: null,
    };
  }

  const cost = new Decimal(input.unitCost);
  const price = new Decimal(input.netSellingPrice);
  const targetCostPct = new Decimal(input.targetCostPct);
  const minMargin = new Decimal(input.minCashMargin ?? 0);

  if (price.lte(0)) {
    return {
      status: "UNCOSTED" as MenuCostStatus,
      standardGp: null,
      gpPct: null,
      foodCostPct: null,
      suggestedNetPrice: null,
    };
  }

  const gp = price.minus(cost);
  const gpPct = gp.div(price).mul(100);
  const foodCostPct = cost.div(price).mul(100);
  const suggestedNetPrice = targetCostPct.gt(0)
    ? cost.div(targetCostPct.div(100)).ceil()
    : null;

  let status: MenuCostStatus = "OK";
  if (input.pricingMethod === "COST_PLUS") {
    if (foodCostPct.gt(targetCostPct.plus(2))) status = "REPRICE";
    else if (foodCostPct.lt(targetCostPct.minus(10))) status = "CHECK";
  } else if (input.pricingMethod === "PRICE_LED") {
    if (gp.lt(minMargin)) status = "RE_ENGINEER_PORTION";
    else if (foodCostPct.gt(targetCostPct.plus(2))) status = "WATCH";
  }

  return {
    status,
    standardGp: roundCurrency(gp).toFixed(2),
    gpPct: gpPct.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    foodCostPct: foodCostPct.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    suggestedNetPrice: suggestedNetPrice ? roundCurrency(suggestedNetPrice).toFixed(2) : null,
  };
}
