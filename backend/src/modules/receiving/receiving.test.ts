import { Decimal } from "@oysta/shared";
import { describe, expect, it, vi } from "vitest";
import type { AuthContext } from "../auth/auth.service.js";
import { postGoodsReceipt } from "./receiving.service.js";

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
