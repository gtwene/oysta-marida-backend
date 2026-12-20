import { describe, expect, it, vi } from "vitest";
import {
  getCompatibleInputUnits,
  inferMeasurementUnit,
  toBaseQuantity,
  toBaseUnitCost,
} from "@oysta/shared";
import { createItemWithPacks, deactivateItem, updateItemWithPacks } from "./masters.service.js";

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

  it("clears previous default purchase pack before upserting renamed default pack on update", async () => {
    const existingItem = {
      id: "item-1",
      code: "WATER-500",
      name: "Bottled water 500ml",
      category: "Bottled Water",
      baseUnit: "PIECE",
      handlingMode: "PASS_THROUGH",
      isActive: true,
    };
    const updatedItem = {
      ...existingItem,
      packConversions: [
        { id: "pack-2", packName: "pack of 27", baseUnitsPerPack: "27", isDefaultPurchase: true, isActive: true },
        { id: "pack-1", packName: "pack of 24", baseUnitsPerPack: "24", isDefaultPurchase: false, isActive: true },
      ],
    };

    const mockTx = {
      item: {
        findUnique: vi.fn().mockResolvedValueOnce(existingItem).mockResolvedValueOnce(updatedItem),
        update: vi.fn().mockResolvedValue(existingItem),
      },
      packConversion: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        upsert: vi.fn().mockResolvedValue({ id: "pack-2" }),
        delete: vi.fn(),
        deleteMany: vi.fn(),
      },
      auditEvent: {
        create: vi.fn().mockResolvedValue({ id: "aud-1" }),
      },
    };
    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof updateItemWithPacks>[3];

    const result = await updateItemWithPacks(
      "item-1",
      {
        packs: [{ packName: "pack of 27", baseUnitsPerPack: "27", isDefaultPurchase: true }],
      },
      "user-1",
      mockDb,
    );

    expect(mockTx.packConversion.updateMany).toHaveBeenCalledWith({
      where: { itemId: "item-1", isDefaultPurchase: true },
      data: { isDefaultPurchase: false },
    });
    expect(mockTx.packConversion.upsert).toHaveBeenCalledWith({
      where: { itemId_packName: { itemId: "item-1", packName: "pack of 27" } },
      update: {
        baseUnitsPerPack: "27",
        isDefaultPurchase: true,
        isActive: true,
      },
      create: expect.objectContaining({
        itemId: "item-1",
        packName: "pack of 27",
        baseUnitsPerPack: "27",
        isDefaultPurchase: true,
        isActive: true,
        createdById: "user-1",
      }),
    });
    expect(mockTx.packConversion.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      mockTx.packConversion.upsert.mock.invocationCallOrder[0]!,
    );
    expect(mockTx.packConversion.delete).not.toHaveBeenCalled();
    expect(mockTx.packConversion.deleteMany).not.toHaveBeenCalled();
    expect(result).toEqual(updatedItem);
  });

  it("does not clear existing default pack when updating with only non-default packs", async () => {
    const existingItem = {
      id: "item-1",
      code: "WATER-500",
      name: "Bottled water 500ml",
      category: "Bottled Water",
      baseUnit: "PIECE",
      handlingMode: "PASS_THROUGH",
      isActive: true,
    };

    const mockTx = {
      item: {
        findUnique: vi.fn().mockResolvedValue(existingItem),
        update: vi.fn().mockResolvedValue(existingItem),
      },
      packConversion: {
        updateMany: vi.fn(),
        upsert: vi.fn().mockResolvedValue({ id: "pack-3" }),
      },
      auditEvent: {
        create: vi.fn().mockResolvedValue({ id: "aud-2" }),
      },
    };
    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof updateItemWithPacks>[3];

    await updateItemWithPacks(
      "item-1",
      {
        packs: [{ packName: "loose 6-pack", baseUnitsPerPack: "6", isDefaultPurchase: false }],
      },
      "user-1",
      mockDb,
    );

    expect(mockTx.packConversion.updateMany).not.toHaveBeenCalled();
    expect(mockTx.packConversion.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { itemId_packName: { itemId: "item-1", packName: "loose 6-pack" } },
        update: expect.objectContaining({
          isDefaultPurchase: false,
          isActive: true,
        }),
      }),
    );
  });
});
