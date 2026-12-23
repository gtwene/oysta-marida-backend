import { describe, expect, it, vi } from "vitest";
import {
  getCompatibleInputUnits,
  inferMeasurementUnit,
  toBaseQuantity,
  toBaseUnitCost,
} from "@oysta/shared";
import {
  createItemWithPacks,
  deactivateItem,
  extractItemSequence,
  formatItemCode,
  renumberLegacyItemCodes,
  searchItems,
  updateItemWithPacks,
} from "./masters.service.js";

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

  it("auto-generates sequential 6-digit numeric item codes (000001, 000002) on create", async () => {
    expect(formatItemCode(1)).toBe("000001");
    expect(formatItemCode(99)).toBe("000099");
    expect(formatItemCode(100)).toBe("000100");
    expect(formatItemCode(1000)).toBe("001000");
    expect(extractItemSequence("000014")).toBe(14);
    expect(extractItemSequence("OYST-000014")).toBeNull();
    expect(extractItemSequence("RICE-LG")).toBeNull();

    const makeMockDb = (existingCodes: Array<{ code: string }>) => {
      const mockTx = {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        item: {
          findMany: vi.fn().mockResolvedValue(existingCodes),
          create: vi.fn().mockImplementation(async (args: { data: { code: string; id: string } }) => ({
            ...args.data,
            packConversions: [],
          })),
        },
        auditEvent: {
          create: vi.fn().mockResolvedValue({ id: "aud-1" }),
        },
      };
      const db = {
        $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
      } as unknown as Parameters<typeof createItemWithPacks>[2];
      return { db, mockTx };
    };

    const first = makeMockDb([]);
    const createdFirst = await createItemWithPacks(
      {
        code: "MANUAL-IGNORED",
        name: "First Item",
        category: "Dry Foods",
        baseUnit: "G",
        packs: [],
      },
      "user-1",
      first.db,
    );
    expect(createdFirst.code).toBe("000001");
    expect(first.mockTx.$executeRawUnsafe).toHaveBeenCalledTimes(1);

    const next = makeMockDb([{ code: "000001" }, { code: "000014" }]);
    const createdNext = await createItemWithPacks(
      {
        name: "Next Item",
        category: "Dry Foods",
        baseUnit: "PIECE",
        packs: [],
      },
      "user-1",
      next.db,
    );
    expect(createdNext.code).toBe("000015");
  });

  it("strips OYST- prefix and renumbers legacy codes into 6-digit numeric sequence idempotently", async () => {
    const items = [
      { id: "id-a", code: "OYST-000001", name: "Bottled water" },
      { id: "id-b", code: "000003", name: "Already numbered" },
      { id: "id-c", code: "RICE-LG", name: "Long grain rice" },
    ];
    const mockTx = {
      $executeRawUnsafe: vi.fn().mockResolvedValue(0),
      item: {
        findMany: vi.fn().mockResolvedValue(items),
        update: vi.fn().mockResolvedValue({}),
      },
      auditEvent: {
        create: vi.fn().mockResolvedValue({ id: "aud-renum" }),
      },
    };
    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof renumberLegacyItemCodes>[1];

    const res = await renumberLegacyItemCodes(null, mockDb);
    expect(res.updatedCount).toBe(2);
    expect(res.totalItems).toBe(3);
    expect(res.nextCode).toBe("000005");
    expect(mockTx.item.update).toHaveBeenCalledWith({
      where: { id: "id-a" },
      data: { code: "000001" },
    });
    expect(mockTx.item.update).toHaveBeenCalledWith({
      where: { id: "id-c" },
      data: { code: "000004" },
    });
    expect(mockTx.auditEvent.create).toHaveBeenCalledTimes(1);

    // Second run when all items already follow pure 6-digit sequence
    mockTx.item.findMany.mockResolvedValueOnce([
      { id: "id-a", code: "000001", name: "Bottled water" },
      { id: "id-b", code: "000003", name: "Already numbered" },
      { id: "id-c", code: "000004", name: "Long grain rice" },
    ]);
    mockTx.item.update.mockClear();
    const second = await renumberLegacyItemCodes(null, mockDb);
    expect(second.updatedCount).toBe(0);
    expect(second.nextCode).toBe("000005");
    expect(mockTx.item.update).not.toHaveBeenCalled();
  });

  it("allows changing baseUnit when ledger history exists but all balances, lots, and reservations are 0 and new cost is supplied", async () => {
    const existingItem = {
      id: "item-jw",
      code: "000089",
      name: "Johnnie Walker Black 750ml",
      category: "Spirits & Liquers",
      baseUnit: "PIECE",
      handlingMode: "PASS_THROUGH",
      storageType: "DRY",
      isCritical: false,
      isActive: true,
      packConversions: [],
    };
    const updatedItem = { ...existingItem, baseUnit: "ML" };

    const mockTx = {
      item: {
        findUnique: vi.fn().mockResolvedValueOnce(existingItem).mockResolvedValueOnce(updatedItem),
        update: vi.fn().mockResolvedValue(updatedItem),
      },
      costVersion: {
        findFirst: vi.fn().mockResolvedValue({ unitCostPerBase: "460" }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue({ id: "cv-new" }),
      },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "bal-1",
            itemId: "item-jw",
            locationId: "loc-1",
            bookQty: "0",
            usableQty: "0",
            reservedQty: "0",
            avgUnitCost: "460",
            location: { code: "MAIN", name: "Main Store" },
          },
        ]),
        updateMany: vi.fn(),
      },
      stockLot: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn(),
      },
      reservation: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn(),
      },
      ledgerEvent: {
        createMany: vi.fn(),
      },
      auditEvent: {
        create: vi.fn().mockResolvedValue({ id: "aud-1" }),
      },
    };
    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof updateItemWithPacks>[3];

    const res = await updateItemWithPacks(
      "item-jw",
      { baseUnit: "ML", newUnitCostPerBase: "0.613333" },
      "user-1",
      mockDb,
    );

    expect(res.baseUnit).toBe("ML");
    expect(mockTx.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "item-jw" },
        data: expect.objectContaining({ baseUnit: "ML" }),
      }),
    );
    expect(mockTx.ledgerEvent.createMany).not.toHaveBeenCalled();
    expect(mockTx.stockBalance.updateMany).not.toHaveBeenCalled();
    expect(mockTx.costVersion.create).toHaveBeenCalledTimes(1);
    expect(mockTx.auditEvent.create).toHaveBeenCalledTimes(1);
  });

  it("rejects changing baseUnit with HTTP 400 when previous cost exists and newUnitCostPerBase is missing", async () => {
    const existingItem = {
      id: "item-jw",
      code: "000089",
      name: "Johnnie Walker Black 750ml",
      category: "Spirits & Liquers",
      baseUnit: "PIECE",
      handlingMode: "PASS_THROUGH",
      storageType: "DRY",
      isCritical: false,
      isActive: true,
      packConversions: [],
    };
    const mockTx = {
      item: { findUnique: vi.fn().mockResolvedValue(existingItem), update: vi.fn() },
      costVersion: { findFirst: vi.fn().mockResolvedValue({ unitCostPerBase: "460" }) },
    };
    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof updateItemWithPacks>[3];

    await expect(
      updateItemWithPacks("item-jw", { baseUnit: "ML" }, "user-1", mockDb),
    ).rejects.toThrow("Please enter a New Cost per Unit in ML");
    expect(mockTx.item.update).not.toHaveBeenCalled();
  });

  it("rejects changing baseUnit with HTTP 409 NON_ZERO_BALANCES when live stock or reservations exist without force-zero", async () => {
    const existingItem = {
      id: "item-jw",
      code: "000089",
      name: "Johnnie Walker Black 750ml",
      category: "Spirits & Liquers",
      baseUnit: "PIECE",
      handlingMode: "PASS_THROUGH",
      storageType: "DRY",
      isCritical: false,
      isActive: true,
      packConversions: [],
    };
    const mockTx = {
      item: { findUnique: vi.fn().mockResolvedValue(existingItem), update: vi.fn() },
      costVersion: { findFirst: vi.fn().mockResolvedValue({ unitCostPerBase: "460" }) },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "bal-1",
            itemId: "item-jw",
            locationId: "loc-1",
            bookQty: "3",
            usableQty: "2",
            reservedQty: "1",
            avgUnitCost: "460",
            location: { code: "MAIN", name: "Main Store" },
          },
        ]),
      },
      stockLot: { findMany: vi.fn().mockResolvedValue([]) },
      reservation: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof updateItemWithPacks>[3];

    await expect(
      updateItemWithPacks(
        "item-jw",
        { baseUnit: "ML", newUnitCostPerBase: "0.613333" },
        "user-1",
        mockDb,
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      details: expect.objectContaining({
        code: "NON_ZERO_BALANCES",
        totalBookQty: "3",
        totalUsableQty: "2",
        totalReservedQty: "1",
      }),
    });
    expect(mockTx.item.update).not.toHaveBeenCalled();
  });

  it("force-zeros balances, lots, and active reservations via immutable COUNT_ADJUSTMENT events before changing baseUnit", async () => {
    const existingItem = {
      id: "item-jw",
      code: "000089",
      name: "Johnnie Walker Black 750ml",
      category: "Spirits & Liquers",
      baseUnit: "PIECE",
      handlingMode: "PASS_THROUGH",
      storageType: "DRY",
      isCritical: false,
      isActive: true,
      packConversions: [],
    };
    const updatedItem = { ...existingItem, baseUnit: "ML" };

    const mockTx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      item: {
        findUnique: vi.fn().mockResolvedValueOnce(existingItem).mockResolvedValueOnce(updatedItem),
        update: vi.fn().mockResolvedValue(updatedItem),
      },
      costVersion: {
        findFirst: vi.fn().mockResolvedValue({ unitCostPerBase: "460" }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue({ id: "cv-new" }),
      },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "bal-1",
            itemId: "item-jw",
            locationId: "loc-1",
            bookQty: "3",
            usableQty: "2",
            reservedQty: "1",
            avgUnitCost: "460",
            location: { code: "MAIN", name: "Main Store" },
          },
        ]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      stockLot: {
        findMany: vi.fn().mockResolvedValue([{ id: "lot-1", remainingQty: "3" }]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      reservation: {
        findMany: vi.fn().mockResolvedValue([{ id: "res-1" }]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      ledgerEvent: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      auditEvent: {
        create: vi.fn().mockResolvedValue({ id: "aud-1" }),
      },
    };
    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof updateItemWithPacks>[3];

    const res = await updateItemWithPacks(
      "item-jw",
      {
        baseUnit: "ML",
        newUnitCostPerBase: "0.613333",
        forceZeroBalancesForBaseUnitChange: true,
        baseUnitChangeReason: "Converting whisky to ml",
      },
      "user-1",
      mockDb,
    );

    expect(res.baseUnit).toBe("ML");
    expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mockTx.ledgerEvent.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          eventType: "COUNT_ADJUSTMENT",
          itemId: "item-jw",
          locationId: "loc-1",
          baseQtyDelta: "-3.000000",
          unitCost: "460.00000000",
          totalCost: "-1380.0000",
          inputUnit: "PIECE",
          refType: "BaseUnitChangeReset",
          reason: "Converting whisky to ml",
          postedById: "user-1",
        }),
      ],
    });
    expect(mockTx.stockBalance.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["bal-1"] } },
      data: expect.objectContaining({
        bookQty: "0",
        usableQty: "0",
        reservedQty: "0",
      }),
    });
    expect(mockTx.stockLot.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["lot-1"] } },
      data: { remainingQty: "0" },
    });
    expect(mockTx.reservation.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["res-1"] } },
      data: { status: "CANCELLED" },
    });
    expect(mockTx.costVersion.create).toHaveBeenCalledTimes(1);
    expect(mockTx.auditEvent.create).toHaveBeenCalledTimes(2);
    expect(mockTx.auditEvent.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          action: "ITEM_FORCE_ZEROED_FOR_BASE_UNIT_CHANGE",
          entityType: "Item",
          entityId: "item-jw",
        }),
      }),
    );
  });

  it("enriches inactive items with deactivation history metadata in searchItems", async () => {
    const deactivatedDate = new Date("2026-12-20T14:30:00.000Z");
    const auditFindMany = vi.fn().mockResolvedValue([
      {
        entityId: "item-old",
        createdAt: deactivatedDate,
        reason: "Supplier discontinued SKU",
        actor: { fullName: "OYSTA Super Admin", username: "superadmin" },
      },
      {
        entityId: "item-old",
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
        reason: "Earlier deactivation",
        actor: { fullName: "Earlier User", username: "earlier" },
      },
    ]);
    const mockDb = {
      item: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "item-active",
            code: "000001",
            name: "Active Sugar",
            category: "Dry Foods",
            baseUnit: "G",
            isActive: true,
            updatedAt: new Date("2026-12-01T00:00:00.000Z"),
            packConversions: [],
          },
          {
            id: "item-old",
            code: "000002",
            name: "Old Discontinued Syrup",
            category: "Cocktail Mixers",
            baseUnit: "ML",
            isActive: false,
            updatedAt: deactivatedDate,
            packConversions: [],
          },
        ]),
      },
      costVersion: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      auditEvent: {
        findMany: auditFindMany,
      },
    } as unknown as Parameters<typeof searchItems>[1];

    const res = await searchItems({ includeInactive: true }, mockDb);
    expect(res).toHaveLength(2);
    expect(res[0]).toMatchObject({
      id: "item-active",
      deactivatedAt: null,
      deactivatedBy: null,
      deactivationReason: null,
    });
    expect(res[1]).toMatchObject({
      id: "item-old",
      deactivatedAt: deactivatedDate.toISOString(),
      deactivatedBy: "OYSTA Super Admin",
      deactivationReason: "Supplier discontinued SKU",
    });
    expect(auditFindMany).toHaveBeenCalledTimes(1);
  });
});
