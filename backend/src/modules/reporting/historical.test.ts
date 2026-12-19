import { describe, expect, it } from "vitest";
import {
  buildMonthlySnapshotFromEvents,
  getMonthBounds,
  getTrailingMonths,
} from "./historical.service.js";

describe("Historical Monthly Snapshot Reporting", () => {
  it("computes month bounds (including leap year) and trailing 6 months across year boundaries", () => {
    const feb2024 = getMonthBounds("2024-02");
    expect(feb2024.startIso).toBe("2024-02-01");
    expect(feb2024.endIso).toBe("2024-02-29");
    expect(feb2024.label).toBe("February 2024");

    expect(getTrailingMonths("2027-02", 6)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
  });

  it("reconstructs exact historical MWAC snapshot unaffected by later price changes", () => {
    const items = [
      { id: "i-rice", code: "RICE-LG", name: "Rice", category: "Dry Foods", baseUnit: "G" },
    ];
    const locations = [
      { id: "l-s1", code: "CENTRAL-STORE", name: "Central", outletId: null, stockStage: "SUB_STORE_1_BULK" as const },
      { id: "l-s2", code: "CENTRAL-PROCESSED", name: "Processed", outletId: null, stockStage: "SUB_STORE_2_PROCESSED" as const },
      { id: "l-s3", code: "TAY-KITCHEN", name: "Tayiba", outletId: "o-tay", stockStage: "SUB_STORE_3_OPERATING" as const },
    ];

    const events = [
      // Nov 2026: receive 1000g @ 0.02 = 20.00 in Sub-store 1
      {
        businessDate: new Date("2026-11-15T00:00:00.000Z"),
        createdAt: new Date("2026-11-15T10:00:00.000Z"),
        eventType: "RECEIPT" as const,
        itemId: "i-rice",
        locationId: "l-s1",
        baseQtyDelta: "1000",
        unitCost: "0.02",
        totalCost: "20.00",
      },
      // Dec 2026: receive 1000g @ 0.04 = 40.00 in Sub-store 1 -> new avg = 0.03
      {
        businessDate: new Date("2026-12-05T00:00:00.000Z"),
        createdAt: new Date("2026-12-05T10:00:00.000Z"),
        eventType: "RECEIPT" as const,
        itemId: "i-rice",
        locationId: "l-s1",
        baseQtyDelta: "1000",
        unitCost: "0.04",
        totalCost: "40.00",
      },
      // Dec 2026: transfer 500g from Sub-store 1 to Sub-store 2 @ 0.03 = 15.00
      {
        businessDate: new Date("2026-12-06T00:00:00.000Z"),
        createdAt: new Date("2026-12-06T10:00:00.000Z"),
        eventType: "TRANSFER_OUT" as const,
        itemId: "i-rice",
        locationId: "l-s1",
        baseQtyDelta: "-500",
        unitCost: "0.03",
        totalCost: "15.00",
      },
      {
        businessDate: new Date("2026-12-06T00:00:00.000Z"),
        createdAt: new Date("2026-12-06T10:00:01.000Z"),
        eventType: "TRANSFER_IN" as const,
        itemId: "i-rice",
        locationId: "l-s2",
        baseQtyDelta: "500",
        unitCost: "0.03",
        totalCost: "15.00",
      },
      // Dec 2026: consume 200g from Sub-store 2 @ 0.03 = 6.00
      {
        businessDate: new Date("2026-12-10T00:00:00.000Z"),
        createdAt: new Date("2026-12-10T10:00:00.000Z"),
        eventType: "PRODUCTION_CONSUME" as const,
        itemId: "i-rice",
        locationId: "l-s2",
        baseQtyDelta: "-200",
        unitCost: "0.03",
        totalCost: "6.00",
      },
      // Jan 2027 (FUTURE relative to Dec 2026): huge price spike MUST NOT affect Nov or Dec snapshots
      {
        businessDate: new Date("2027-01-05T00:00:00.000Z"),
        createdAt: new Date("2027-01-05T10:00:00.000Z"),
        eventType: "RECEIPT" as const,
        itemId: "i-rice",
        locationId: "l-s1",
        baseQtyDelta: "1000",
        unitCost: "0.50",
        totalCost: "500.00",
      },
    ];

    const sales = [
      {
        id: "sr-1",
        businessDate: new Date("2026-12-10T00:00:00.000Z"),
        outletId: "o-tay",
        shift: "ALL",
        channel: "DINE_IN",
        reportRef: "POS-DEC-01",
        reportedTotal: "50.00",
        status: "POSTED",
        lines: [{ frozenTotalCost: "5.00", isUncosted: false }],
      },
    ];

    // Nov 2026 snapshot: zero sales => GP% must be null (no divide-by-zero)
    const nov = buildMonthlySnapshotFromEvents({
      month: "2026-11",
      events,
      items,
      locations,
      salesReports: sales,
    });
    expect(nov.summary.openingTotalGhs).toBe("0.00");
    expect(nov.summary.receiptsValueGhs).toBe("20.00");
    expect(nov.summary.closingValueGhs).toBe("20.00");
    expect(nov.summary.actualGpPct).toBeNull();
    expect(nov.stageBreakdown.stage1ValueGhs).toBe("20.00");

    // Dec 2026 snapshot: opening=20, receipts=40, closing=45+9=54 => actual COGS = 6.00
    const dec = buildMonthlySnapshotFromEvents({
      month: "2026-12",
      events,
      items,
      locations,
      salesReports: sales,
    });
    expect(dec.summary.openingCarriedForwardGhs).toBe("20.00");
    expect(dec.summary.receiptsValueGhs).toBe("40.00");
    expect(dec.stageBreakdown.stage1ValueGhs).toBe("45.00");
    expect(dec.stageBreakdown.stage2ValueGhs).toBe("9.00");
    expect(dec.stageBreakdown.stage3ValueGhs).toBe("0.00");
    expect(dec.stageBreakdown.combinedClosingValueGhs).toBe("54.00");
    expect(dec.summary.actualCogsGhs).toBe("6.00");
    expect(dec.summary.standardCogsGhs).toBe("5.00");
    expect(dec.summary.costVarianceGhs).toBe("1.00"); // adverse
    expect(dec.summary.actualGpGhs).toBe("44.00");
    expect(dec.summary.actualGpPct).toBe("88.00");
    expect(dec.byCategory.length).toBe(18);
  });
});
