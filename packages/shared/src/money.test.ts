import { describe, expect, it } from "vitest";
import { convertPackToBase, Decimal, formatGhs, roundCurrency } from "./money.js";

describe("money and unit helpers", () => {
  it("converts 25 kg bag at GHS 450 to GHS 0.018/g and 150g to GHS 2.70", () => {
    const bagGrams = convertPackToBase(1, 25000);
    const costPerGram = new Decimal(450).div(bagGrams);
    const portionCost = roundCurrency(costPerGram.mul(150));

    expect(bagGrams.toString()).toBe("25000");
    expect(costPerGram.toString()).toBe("0.018");
    expect(formatGhs(portionCost)).toBe("2.70");
  });

  it("computes cooked yield cost accurately (10kg raw goat @ GHS 900, 6.5kg cooked -> GHS 20.77 per 150g)", () => {
    const costPerCookedGram = new Decimal(900).div(6500);
    const portionCost = roundCurrency(costPerCookedGram.mul(150));
    expect(formatGhs(portionCost)).toBe("20.77");
  });
});
