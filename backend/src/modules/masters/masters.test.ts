import { describe, expect, it, vi } from "vitest";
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
});
