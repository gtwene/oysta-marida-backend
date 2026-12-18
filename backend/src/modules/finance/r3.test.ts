import { describe, expect, it } from "vitest";
import { computePourYieldAndCost, reconcileBarMl } from "../bar/bar.service.js";
import { computeCabinsDailyMetrics } from "../cabins/cabins.service.js";
import { computeCateringContribution } from "../catering/catering.service.js";
import { assertPeriodNotLocked, computePeriodActualCogsAndGp } from "../periods/periods.service.js";
import { classifyAgeingBucket, computeInvoiceOutstanding } from "./finance.service.js";

describe("R3: Hooch Bar (T06), Catering/Cabins (T09), Actual COGS (T07) & Payables (CR1)", () => {
  it("T06: 750ml bottle @ GHS 460, 30ml pour -> 25 shots @ GHS 18.40; 4% loss -> 24 shots @ GHS 19.17", () => {
    const noLoss = computePourYieldAndCost({
      bottleCost: "460",
      bottleMl: "750",
      pourMl: "30",
      expectedLossPct: "0",
    });
    expect(noLoss.poursPerBottle).toBe(25);
    expect(noLoss.costPerPour).toBe("18.40");

    const withLoss = computePourYieldAndCost({
      bottleCost: "460",
      bottleMl: "750",
      pourMl: "30",
      expectedLossPct: "4",
    });
    expect(withLoss.poursPerBottle).toBe(24);
    expect(withLoss.costPerPour).toBe("19.17");

    // Multiple open bottles supported
    const barRec = reconcileBarMl({
      openingFullBottles: 2,
      openingOpenMl: ["400", "250"],
      bottleMl: "750",
      receiptsMl: "0",
      transfersOutMl: "0",
      theoreticalSoldMl: "300",
      authorisedWasteMl: "50",
      closingFullBottles: 2,
      closingOpenMl: ["300"],
    });
    expect(barRec.varianceMl).toBe("0.00");
  });

  it("T09: Catering order contribution (250 heads @ 50, cost 30, direct 600 -> 4400 / 35.20%) & Cabins metrics", () => {
    const cat = computeCateringContribution({
      confirmedHeads: 250,
      perHeadNetPrice: "50",
      unitInventoryCost: "30",
      directServiceCost: "600",
    });
    expect(cat.netRevenue).toBe("12500.00");
    expect(cat.standardGp).toBe("5000.00");
    expect(cat.contribution).toBe("4400.00");
    expect(cat.contributionPct).toBe("35.20");

    const cabins = computeCabinsDailyMetrics({
      occupiedNights: 10,
      breakfastGuests: 12,
      actualAmenityCost: "48",
      actualBreakfastCost: "180",
      standardAmenityCost: "40",
    });
    expect(cabins.amenityVariance).toBe("8.00");
    expect(cabins.costPerOccupiedNight).toBe("22.80");
    expect(cabins.breakfastCostPerGuest).toBe("15.00");
  });

  it("T07: Actual COGS 1,000, GP 600 (37.50%), adverse variance 100; locked period rejects edits", () => {
    const res = computePeriodActualCogsAndGp({
      openingValue: "1000",
      receiptsValue: "800",
      transfersInValue: "100",
      transfersOutValue: "200",
      closingValue: "700",
      netSales: "1600",
      standardCogs: "900",
    });
    expect(res.actualCogs).toBe("1000.00");
    expect(res.actualGp).toBe("600.00");
    expect(res.actualGpPct).toBe("37.50");
    expect(res.standardGpPct).toBe("43.75");
    expect(res.costVariance).toBe("100.00");

    expect(() => assertPeriodNotLocked("CERTIFIED_LOCKED")).toThrow("CERTIFIED_LOCKED");
  });

  it("CR1: GHS 1,000 invoice due 31 Jan, GHS 400 paid -> GHS 600 outstanding; ageing updates after due date", () => {
    const outstanding = computeInvoiceOutstanding({
      grossPayable: "1000",
      allocatedPaid: "400",
      appliedCredit: "0",
    });
    expect(outstanding).toBe("600.00");

    const due = new Date("2027-01-31");
    expect(classifyAgeingBucket(due, new Date("2027-01-31"))).toBe("CURRENT");
    expect(classifyAgeingBucket(due, new Date("2027-02-15"))).toBe("DAYS_1_30");
    expect(classifyAgeingBucket(due, new Date("2027-03-10"))).toBe("DAYS_31_60");
  });
});
