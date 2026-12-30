import { Decimal } from "@oysta/shared";
import { describe, expect, it, vi } from "vitest";
import type { AuthContext } from "../auth/auth.service.js";
import { listGoodsReceipts, postGoodsReceipt } from "./receiving.service.js";

const storeAuth: AuthContext = {
  userId: "user-store-1",
  username: "storekeeper",
  fullName: "Central Storekeeper",
  roles: ["STOREKEEPER"],
  permissions: ["receipts:create"],
  outletIds: [],
  locationIds: ["loc-central"],
  hasGlobalScope: true,
};

describe("postGoodsReceipt server-side CostVersion lookup", () => {
  it("resolves unitCostPerBase automatically from latest CostVersion when unitCost is omitted (including pack conversion)", async () => {
    const ledgerCreate = vi.fn().mockImplementation(async ({ data }: { data: unknown }) => ({
      id: "ev-1",
      ...(data as object),
      postedAt: new Date(),
    }));
    const receiptCreate = vi.fn().mockImplementation(async ({ data }: { data: { id: string; receiptNumber: string; status: string } }) => data);

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      item: {
        findUnique: vi.fn().mockResolvedValue({
          id: "item-gizzard",
          code: "000010",
          name: "Gizzard (Bulk Pack)",
          baseUnit: "PIECE",
          trackLots: false,
          isActive: true,
        }),
      },
      packConversion: {
        findUnique: vi.fn().mockResolvedValue({
          id: "pack-box8",
          itemId: "item-gizzard",
          packName: "Full Box (8 packs)",
          baseUnitsPerPack: "8.000000",
          isActive: true,
        }),
      },
      costVersion: {
        findFirst: vi.fn().mockResolvedValue({
          id: "cv-1",
          itemId: "item-gizzard",
          unitCostPerBase: "12.50000000",
          status: "UNVERIFIED",
        }),
      },
      location: {
        findUnique: vi.fn().mockResolvedValue({
          id: "loc-central",
          code: "CENTRAL-STORE",
          isActive: true,
          allowNegativeStock: false,
        }),
      },
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "bal-1" }),
        update: vi.fn(),
      },
      goodsReceipt: { create: receiptCreate },
      ledgerEvent: { create: ledgerCreate },
      auditEvent: { create: vi.fn() },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof postGoodsReceipt>[2];

    const res = await postGoodsReceipt(
      {
        requestId: "req-grn-autocost-01",
        businessDate: "2027-01-08",
        locationId: "loc-central",
        lines: [
          {
            itemId: "item-gizzard",
            packConversionId: "pack-box8",
            acceptedQty: "0.5", // half box = 4 packs
          },
        ],
      },
      storeAuth,
      mockDb,
    );

    expect(res.statusCode).toBe(201);
    expect(ledgerCreate).toHaveBeenCalledTimes(1);
    const evData = ledgerCreate.mock.calls[0]![0].data as {
      baseQtyDelta: string;
      unitCost: string;
      totalCost: string;
    };
    // 0.5 box * 8 = 4 packs @ 12.50 per pack = GHS 50.00 (NOT divided by 8 again!)
    expect(new Decimal(evData.baseQtyDelta).toNumber()).toBe(4);
    expect(new Decimal(evData.unitCost).toNumber()).toBe(12.5);
    expect(new Decimal(evData.totalCost).toNumber()).toBe(50);
  });

  it("rejects omitted unitCost with 400 VALIDATION_ERROR when the item is UNCOSTED (never fabricates zero)", async () => {
    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      item: {
        findUnique: vi.fn().mockResolvedValue({
          id: "item-akyeke",
          code: "000001",
          name: "Akyeke",
          baseUnit: "PIECE",
          trackLots: false,
          isActive: true,
        }),
      },
      costVersion: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      goodsReceipt: { create: vi.fn() },
      ledgerEvent: { create: vi.fn() },
      auditEvent: { create: vi.fn() },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof postGoodsReceipt>[2];

    await expect(
      postGoodsReceipt(
        {
          requestId: "req-grn-uncosted-02",
          businessDate: "2027-01-08",
          locationId: "loc-central",
          lines: [
            {
              itemId: "item-akyeke",
              acceptedQty: "10",
            },
          ],
        },
        storeAuth,
        mockDb,
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining("Akyeke (000001) has no unit cost set in Stock Items yet"),
    });
  });
});

describe("listGoodsReceipts", () => {
  it("computes exact Decimal line totals, pack-scaled display unit costs, summary totals, and hydrates receiver names", async () => {
    const findManyReceipts = vi.fn().mockResolvedValue([
      {
        id: "grn-1",
        receiptNumber: "GRN-1700000001-AAA111",
        requestId: "req-1",
        businessDate: new Date("2027-01-08T00:00:00.000Z"),
        postedAt: new Date("2027-01-08T09:15:00.000Z"),
        createdAt: new Date("2027-01-08T09:15:00.000Z"),
        status: "POSTED",
        receivedById: "user-store-1",
        isSample: false,
        location: { id: "loc-central", code: "CENTRAL-STORE", name: "Central Stores", stockStage: "SUB_STORE_1_BULK" },
        supplier: { id: "sup-1", name: "Accra Poultry" },
        lines: [
          {
            id: "line-1",
            acceptedQty: "0.500000",
            unitCost: "12.50000000",
            item: { id: "item-gizzard", code: "000010", name: "Gizzard (Bulk Pack)", baseUnit: "PIECE" },
            packConversion: { id: "pack-box8", packName: "Full Box (8 packs)", baseUnitsPerPack: "8.000000" },
          },
          {
            id: "line-2",
            acceptedQty: "10.000000",
            unitCost: "7.00000000",
            item: { id: "item-akyeke", code: "000001", name: "Akyeke", baseUnit: "PIECE" },
            packConversion: null,
          },
        ],
      },
    ]);
    const findManyUsers = vi.fn().mockResolvedValue([
      { id: "user-store-1", fullName: "Central Storekeeper", username: "storekeeper" },
    ]);

    const mockDb = {
      goodsReceipt: { findMany: findManyReceipts },
      user: { findMany: findManyUsers },
    } as unknown as Parameters<typeof listGoodsReceipts>[2];

    const result = await listGoodsReceipts({ limit: 50 }, storeAuth, mockDb);

    expect(result.summary).toEqual({
      receiptCount: 1,
      lineCount: 2,
      totalValueGhs: "120.00",
    });
    expect(result.rows[0]).toMatchObject({
      id: "line-1",
      receiptNumber: "GRN-1700000001-AAA111",
      businessDate: "2027-01-08",
      locationName: "Central Stores",
      itemName: "Gizzard (Bulk Pack)",
      packName: "Full Box (8 packs)",
      acceptedQty: "0.5",
      baseQty: "4",
      unitCostPerBase: "12.5",
      unitCostPerDisplayUnit: "100",
      lineTotalGhs: "50.00",
      receivedByName: "Central Storekeeper",
      supplierName: "Accra Poultry",
    });
    expect(result.rows[1]).toMatchObject({
      id: "line-2",
      acceptedQty: "10",
      baseQty: "10",
      unitCostPerDisplayUnit: "7",
      lineTotalGhs: "70.00",
    });
    expect(findManyUsers).toHaveBeenCalledWith({
      where: { id: { in: ["user-store-1"] } },
      select: { id: true, fullName: true, username: true },
    });
  });

  it("enforces location scope when user lacks global scope", async () => {
    const scopedAuth: AuthContext = {
      ...storeAuth,
      hasGlobalScope: false,
      locationIds: ["loc-tayiba"],
    };
    const findManyReceipts = vi.fn().mockResolvedValue([]);
    const mockDb = {
      goodsReceipt: { findMany: findManyReceipts },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as Parameters<typeof listGoodsReceipts>[2];

    await listGoodsReceipts({}, scopedAuth, mockDb);
    expect(findManyReceipts).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { locationId: { in: ["loc-tayiba"] } },
      }),
    );

    await expect(
      listGoodsReceipts({ locationId: "loc-central" }, scopedAuth, mockDb),
    ).rejects.toMatchObject({
      statusCode: 403,
    });
  });
});
