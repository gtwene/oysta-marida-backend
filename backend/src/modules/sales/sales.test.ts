import { describe, expect, it } from "vitest";
import { computeMagajiaPack, evaluatePotControl } from "../magajia/magajia.service.js";
import { evaluateCostGap } from "../reconciliation/reconciliation.service.js";
import { classifyMenuEngineering } from "../reporting/menu-engineering.service.js";
import { computeSaleLineSnapshot } from "./sales.service.js";

describe("R2: Sales Close (T05), Magajia (T06), Reconciliation & Menu Engineering", () => {
  it("T05: 10 sold at GHS 75 net with frozen cost GHS 30 -> standard GP GHS 450; uncosted flagged", () => {
    const snap = computeSaleLineSnapshot({
      variantId: "v-1",
      quantitySold: "10",
      netRevenue: "750.00",
      unitStandardCost: "30.00",
    });
    expect(snap.isUncosted).toBe(false);
    expect(snap.frozenTotalCost).toBe("300.00");
    expect(snap.standardGp).toBe("450.00");

    const uncosted = computeSaleLineSnapshot({
      variantId: "v-2",
      quantitySold: "5",
      netRevenue: "250.00",
      unitStandardCost: null,
    });
    expect(uncosted.isUncosted).toBe(true);
    expect(uncosted.standardGp).toBeNull();
  });

  it("T06: Magajia pack math (5.60 + 2.50 + 7.00 + 1.50 = 16.60, net 24 -> GP 7.40, 30.83%)", () => {
    const pack = computeMagajiaPack({
      components: [
        { name: "Waakye", cost: "5.60", price: "10.00" },
        { name: "Egg", cost: "2.50", price: "4.00" },
        { name: "Chicken", cost: "7.00", price: "10.00" },
      ],
      packagingCost: "1.50",
    });
    expect(pack.totalCost).toBe("16.60");
    expect(pack.netPrice).toBe("24.00");
    expect(pack.gp).toBe("7.40");
    expect(pack.gpPct).toBe("30.83");
    expect(pack.belowMinMargin).toBe(true); // 7.40 < 12.00
  });

  it("flags pot control below 95% and cost gap above 1.5 / 3.0 points", () => {
    const pot = evaluatePotControl({
      batchesCooked: "2",
      batchYield: "15000",
      portionSize: "300",
      actualPortionsSold: "90", // expected 100 -> 90%
    });
    expect(pot.yieldPct).toBe("90.00");
    expect(pot.isFlagged).toBe(true);

    const gap = evaluateCostGap({
      netSales: "1000",
      actualCost: "590",
      theoreticalCost: "550",
    });
    expect(gap.gapPctPoints).toBe("4.00");
    expect(gap.status).toBe("INVESTIGATE");
  });

  it("classifies Menu Engineering STAR, PLOWHORSE, PUZZLE, DOG", () => {
    const res = classifyMenuEngineering([
      { productId: "1", productName: "Star Dish", unitsSold: 60, netPrice: 50, unitCost: 20 },
      { productId: "2", productName: "Dog Dish", unitsSold: 5, netPrice: 30, unitCost: 25, stockoutHours: 4 },
    ]);
    expect(res[0]?.menuClass).toBe("STAR");
    expect(res[1]?.menuClass).toBe("DOG");
    expect(res[1]?.stockoutConstrained).toBe(true);
  });
});
