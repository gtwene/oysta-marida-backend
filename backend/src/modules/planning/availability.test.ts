import { describe, expect, it } from "vitest";
import { computeProductFeasibleServings, computeStockAvailability } from "./availability.service.js";

describe("R1b Slice 3: Stockout Prevention & BOM Availability (T04)", () => {
  it("T04: 30 kg usable, 25 reserved -> free 5; other demand 20 -> shortage 15", () => {
    const res = computeStockAvailability({
      bookQty: "30",
      quarantinedQty: "0",
      reservedQty: "25",
      confirmedInboundQty: "0",
      unreservedDemandQty: "20",
    });
    expect(res.usableQty).toBe("30.000000");
    expect(res.freeQty).toBe("5.000000");
    expect(res.projectedFreeQty).toBe("-15.000000");
    expect(res.shortageQty).toBe("15.000000");
  });

  it("computes feasible servings and identifies limiting ingredient", () => {
    const res = computeProductFeasibleServings([
      { itemId: "i1", itemName: "Rice", qtyPerServing: "150", availableQty: "3000" }, // 20 servings
      { itemId: "i2", itemName: "Chicken", qtyPerServing: "200", availableQty: "1000" }, // 5 servings (limiting)
    ]);
    expect(res.status).toBe("AVAILABLE");
    expect(res.feasibleServings).toBe(5);
    expect(res.limitingItemId).toBe("i2");
    expect(res.limitingItemName).toBe("Chicken");
  });
});
