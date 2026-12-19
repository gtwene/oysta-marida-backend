import { describe, expect, it, vi } from "vitest";
import {
  getCompatibleInputUnits,
  inferMeasurementUnit,
  toBaseQuantity,
  toBaseUnitCost,
} from "@oysta/shared";
import { createItemWithPacks, deactivateItem } from "./masters.service.js";

describe("Slice 2: Masters & Pack Conversions", () => {
  it("rejects non-positive pack conversion factors", async () => {
    await expect(
      createItemWithPacks(
        {
          code: "RICE-LG",
          name: "Long Grain Rice",
          category: "Grains",
          baseUnit: "G",
          packs: [{ packName: "Bad Bag", baseUnitsPerPack: "0" }],
        },
        "user-1",
      ),
    ).rejects.toThrow("must have positive baseUnitsPerPack");
  });

  it("soft-deactivates an item and writes an AuditEvent", async () => {
    const mockTx = {
      item: {
        findUnique: vi.fn().mockResolvedValue({ id: "item-1", isActive: true }),
        update: vi.fn().mockResolvedValue({ id: "item-1", isActive: false }),
      },
      auditEvent: {
        create: vi.fn().mockResolvedValue({ id: "aud-1" }),
      },
    };
    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof deactivateItem>[3];

    const updated = await deactivateItem("item-1", "Discontinued supplier SKU", "user-1", mockDb);
    expect(updated.isActive).toBe(false);
    expect(mockTx.auditEvent.create).toHaveBeenCalledTimes(1);
  });

  it("converts kg, L, and cl exactly to canonical base units without mixing G and ML", () => {
    expect(toBaseQuantity("2.5", "1000")).toBe("2500");
    expect(toBaseQuantity("3", "10")).toBe("30");
    expect(toBaseUnitCost("25", "1000")).toBe("0.025");
    expect(toBaseUnitCost("36", "1000")).toBe("0.036");

    const gUnits = getCompatibleInputUnits("G").map((u) => u.shortLabel);
    expect(gUnits).toEqual(["kg", "g"]);
    expect(gUnits).not.toContain("L");
    expect(gUnits).not.toContain("ml");

    const mlUnits = getCompatibleInputUnits("ML").map((u) => u.shortLabel);
    expect(mlUnits).toEqual(["L", "ml", "cl"]);
    expect(mlUnits).not.toContain("kg");
    expect(mlUnits).not.toContain("g");

    const pcUnits = getCompatibleInputUnits("PIECE").map((u) => u.shortLabel);
    expect(pcUnits).toEqual(["pc"]);

    expect(inferMeasurementUnit("G", "1 kg", "1000")).toBe("KG");
    expect(inferMeasurementUnit("ML", "1 Litre", "1000")).toBe("L");
    expect(inferMeasurementUnit("ML", "1 cl", "10")).toBe("CL");
    expect(inferMeasurementUnit("PIECE", "1 Bottle", "1")).toBe("BOTTLE");
    expect(inferMeasurementUnit("PIECE", "1 Box", "24")).toBe("BOX");
  });
});
