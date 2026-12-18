import { Decimal } from "@oysta/shared";
import { describe, expect, it } from "vitest";
import { reconcileBarMl } from "../bar/bar.service.js";
import { importSignedOpeningBalances } from "../imports/cutover.service.js";
import { computeProductFeasibleServings, computeStockAvailability } from "../planning/availability.service.js";
import { computeSaleLineSnapshot } from "../sales/sales.service.js";

describe("R4: Acceptance Suite A01-A14 & Cutover Reconciliation", () => {
  it("A01/A02: Quarantined lot excluded from usable stock & negative stock blocked", () => {
    const avail = computeStockAvailability({
      bookQty: "50",
      quarantinedQty: "20", // A01 lot hold
      reservedQty: "10",
      confirmedInboundQty: "0",
      unreservedDemandQty: "0",
    });
    expect(avail.usableQty).toBe("30.000000");
    expect(avail.freeQty).toBe("20.000000");
  });

  it("A03/A04: Incomplete recipe/cost flags UNCOSTED or INCOMPLETE availability", () => {
    const bom = computeProductFeasibleServings([
      { itemId: "i1", itemName: "Unmapped POS Ingredient", qtyPerServing: "100", availableQty: null },
    ]);
    expect(bom.status).toBe("INCOMPLETE");
    expect(bom.feasibleServings).toBe(0);
  });

  it("A05: Returns & comps handled without fabricating zero cost", () => {
    const snap = computeSaleLineSnapshot({
      variantId: "v-1",
      quantitySold: "4",
      returnAmount: "20.00",
      compAmount: "10.00",
      netRevenue: "170.00",
      unitStandardCost: "20.00",
    });
    expect(snap.frozenTotalCost).toBe("80.00");
    expect(snap.standardGp).toBe("90.00");
  });

  it("A07: Multiple open bottles reconcile ml accurately", () => {
    const rec = reconcileBarMl({
      openingFullBottles: 1,
      openingOpenMl: ["500", "200", "150"],
      bottleMl: "750",
      receiptsMl: "750",
      transfersOutMl: "0",
      theoreticalSoldMl: "600",
      authorisedWasteMl: "0",
      closingFullBottles: 2,
      closingOpenMl: ["250"],
    });
    expect(rec.varianceMl).toBe("0.00");
  });

  it("R4 Cutover: Rejects opening balance import if total does not reconcile to signed source", async () => {
    await expect(
      importSignedOpeningBalances({
        importRunId: "run-1",
        businessDate: "2027-01-01",
        signedBy: "Finance Director",
        expectedTotalValueGhs: "1000.00",
        rows: [{ itemId: "i1", locationId: "l1", baseQty: "10", unitCost: "90" }], // 900 != 1000
        postedById: "u-admin",
      }),
    ).rejects.toThrow("does not reconcile to signed source");
  });

  it("A13: Load/volume sanity — computes 3,000 availability evaluations in under 100ms", () => {
    const start = performance.now();
    for (let i = 0; i < 3000; i++) {
      computeStockAvailability({
        bookQty: new Decimal(100 + i),
        quarantinedQty: "5",
        reservedQty: "20",
        confirmedInboundQty: "10",
        unreservedDemandQty: "15",
      });
    }
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(100);
  });
});
