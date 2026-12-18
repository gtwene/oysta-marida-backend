import { describe, expect, it } from "vitest";
import { computeButcheryYieldAndMargin } from "./butchery.service.js";

describe("Whole-Goat / Butchery Yield & Multi-Cut Margin", () => {
  it("computes per-cut cost, portions, and whole-goat consolidated GP & GP%", () => {
    // 14,000 g goat @ GHS 1,200 -> 10,500 g usable across Soup, Stew, Suya (75% yield)
    const res = computeButcheryYieldAndMargin({
      animalName: "Whole Local Goat",
      purchasedGrams: "14000",
      purchaseCostGhs: "1200",
      cuts: [
        { cutName: "Goat Light Soup", usableGrams: "4500", gramsPerPortion: "150", netSellingPricePerPortion: "65", otherCostPerPortion: "10" },
        { cutName: "Goat Stew", usableGrams: "3600", gramsPerPortion: "150", netSellingPricePerPortion: "75", otherCostPerPortion: "12" },
        { cutName: "Suya Skewers", usableGrams: "2400", gramsPerPortion: "120", netSellingPricePerPortion: "45", otherCostPerPortion: "5" },
      ],
    });

    expect(res.status).toBe("COSTED");
    expect(res.usableYieldPct).toBe("75.00");
    expect(res.lossGrams).toBe("3500.00");
    expect(res.cuts[0]?.portionsYielded).toBe(30); // 4500 / 150
    expect(res.cuts[1]?.portionsYielded).toBe(24); // 3600 / 150
    expect(res.cuts[2]?.portionsYielded).toBe(20); // 2400 / 120
    // Total rev = 30*65 + 24*75 + 20*45 = 1950 + 1800 + 900 = 4650
    expect(res.totalRevenueGhs).toBe("4650.00");
    // Other cost = 30*10 + 24*12 + 20*5 = 300 + 288 + 100 = 688
    // Whole GP = 4650 - 1200 - 688 = 2762 (59.40%)
    expect(res.wholeAnimalGpGhs).toBe("2762.00");
    expect(res.wholeAnimalGpPct).toBe("59.40");
  });
});
