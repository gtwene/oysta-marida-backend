import { Decimal } from "@oysta/shared";
import { describe, expect, it } from "vitest";
import { detectRecipeCycle } from "../recipes/recipes.service.js";
import { computeRecipeCost, evaluateMenuPricing } from "./costing.service.js";

describe("R1b Slice 1: Recipes & Costing Engine (T01)", () => {
  it("T01: 10 kg raw goat at GHS 900 yielding 6.5 kg cooked gives GHS 20.77 per 150 g", () => {
    // 10,000 g raw @ GHS 0.09/g = GHS 900.00 batch -> 6,500 g cooked -> 43.333333 portions of 150 g
    const result = computeRecipeCost(
      [
        {
          itemName: "Raw Goat Meat",
          unitCostPerBase: new Decimal("0.09"),
          quantity: "10000",
        },
      ],
      new Decimal(6500).div(150),
    );
    expect(result.status).toBe("COSTED");
    expect(result.batchCost).toBe("900.00");
    expect(result.unitCost).toBe("20.77");
  });

  it("returns UNCOSTED when any ingredient cost is missing (never fabricates zero)", () => {
    const result = computeRecipeCost(
      [
        { itemName: "Basmati Rice", unitCostPerBase: new Decimal("0.018"), quantity: "150" },
        { itemName: "Saffron", unitCostPerBase: null, quantity: "2" },
      ],
      "1",
    );
    expect(result.status).toBe("UNCOSTED");
    expect(result.unitCost).toBeNull();
    expect(result.missingInputs[0]).toContain("Saffron");
  });

  it("detects cyclic sub-recipe graphs", () => {
    const adj = new Map<string, string[]>([
      ["R1", ["R2"]],
      ["R2", ["R3"]],
      ["R3", ["R1"]],
    ]);
    expect(detectRecipeCycle("R1", adj)).toBe(true);
    expect(detectRecipeCycle("R4", new Map([["R4", ["R5"]]]))).toBe(false);
  });

  it("evaluates COST_PLUS and PRICE_LED menu statuses accurately", () => {
    const reprice = evaluateMenuPricing({
      unitCost: "32.00",
      netSellingPrice: "50.00", // 64% > 55% + 2%
      pricingMethod: "COST_PLUS",
      targetCostPct: "55",
    });
    expect(reprice.status).toBe("REPRICE");
    expect(reprice.standardGp).toBe("18.00");

    const reEngineer = evaluateMenuPricing({
      unitCost: "16.60",
      netSellingPrice: "24.00", // GP 7.40 < min 12
      pricingMethod: "PRICE_LED",
      targetCostPct: "35",
      minCashMargin: "12",
    });
    expect(reEngineer.status).toBe("RE_ENGINEER_PORTION");
  });
});
