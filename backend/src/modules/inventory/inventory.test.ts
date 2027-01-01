import { Decimal, ErrorCode } from "@oysta/shared";
import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../lib/errors.js";
import type { AuthContext } from "../auth/auth.service.js";
import {
  adjustItemBalanceAndCost,
  clearAllBookQuantities,
  createRequisition,
  escalateRequisitionShortage,
  fulfillRequisition,
  getBalances,
  getStockChain,
  listRequisitions,
  listStockBreakdowns,
  listTransfers,
  postStockBreakdown,
  postTransfer,
} from "./inventory.service.js";

const adminAuth: AuthContext = {
  userId: "00000000-0000-4000-8000-000000000099",
  username: "storekeeper",
  fullName: "Central Storekeeper",
  roles: ["STOREKEEPER"],
  permissions: ["transfers:create", "receipts:create"],
  outletIds: [],
  locationIds: ["loc-central", "loc-tayiba"],
  hasGlobalScope: true,
};

describe("Slices 4 & 5: Atomic Transfers (T03)", () => {
  it("transfers 15 kg from Central (100 kg) to Tayiba (0 kg) -> 85, 15, consolidated 100", async () => {
    const balances = new Map<string, { id: string; bookQty: string; usableQty: string; avgUnitCost: string }>([
      ["item-rice:loc-central", { id: "bal-c", bookQty: "100.000000", usableQty: "100.000000", avgUnitCost: "18.00000000" }],
    ]);

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      item: { findUnique: vi.fn().mockResolvedValue({ id: "item-rice", code: "RICE", baseUnit: "G", isActive: true }) },
      location: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          code: where.id === "loc-central" ? "CENTRAL" : "TAYIBA",
          isActive: true,
          allowNegativeStock: false,
        })),
      },
      stockBalance: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { itemId_locationId: { itemId: string; locationId: string } } }) => {
          return balances.get(`${where.itemId_locationId.itemId}:${where.itemId_locationId.locationId}`) ?? null;
        }),
        create: vi.fn().mockImplementation(async ({ data }: { data: { id: string; itemId: string; locationId: string; bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          balances.set(`${data.itemId}:${data.locationId}`, data);
          return data;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          for (const [k, v] of balances.entries()) {
            if (v.id === where.id) {
              balances.set(k, { ...v, ...data });
              return balances.get(k);
            }
          }
          return null;
        }),
      },
      transfer: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => data) },
      ledgerEvent: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => ({ ...(data as object), postedAt: new Date() })) },
      auditEvent: { create: vi.fn() },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof postTransfer>[2];

    const res = await postTransfer(
      {
        requestId: "0194-transfer-t03",
        businessDate: "2027-01-05",
        sourceLocationId: "loc-central",
        destinationLocationId: "loc-tayiba",
        transferType: "TRANSFER",
        reason: "Daily kitchen issue",
        lines: [{ itemId: "item-rice", inputQty: "15" }],
      },
      adminAuth,
      mockDb,
    );

    expect(res.statusCode).toBe(201);
    const centralQty = new Decimal(balances.get("item-rice:loc-central")!.bookQty);
    const tayibaQty = new Decimal(balances.get("item-rice:loc-tayiba")!.bookQty);
    expect(centralQty.toNumber()).toBe(85);
    expect(tayibaQty.toNumber()).toBe(15);
    expect(centralQty.plus(tayibaQty).toNumber()).toBe(100);
  });

  it("breaks down 18,000 g whole goat (GHS 900) into portioned cuts and allocates cost accurately", async () => {
    const balances = new Map<string, { id: string; bookQty: string; usableQty: string; avgUnitCost: string }>([
      ["item-goat:loc-central", { id: "bal-goat", bookQty: "18000.000000", usableQty: "18000.000000", avgUnitCost: "0.05000000" }],
    ]);

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      item: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === "item-goat") return { id: "item-goat", code: "GOAT-WHOLE", name: "Whole Goat", baseUnit: "G", isActive: true };
          if (where.id === "item-soup") return { id: "item-soup", code: "GOAT-SOUP-150", name: "Goat Soup Portion 150g", baseUnit: "PIECE", isActive: true };
          if (where.id === "item-stew") return { id: "item-stew", code: "GOAT-STEW-150", name: "Goat Stew Portion 150g", baseUnit: "PIECE", isActive: true };
          return null;
        }),
      },
      location: {
        findUnique: vi.fn().mockResolvedValue({ id: "loc-central", code: "CENTRAL-COLD", isActive: true, allowNegativeStock: false }),
      },
      stockBalance: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { itemId_locationId: { itemId: string; locationId: string } } }) => {
          return balances.get(`${where.itemId_locationId.itemId}:${where.itemId_locationId.locationId}`) ?? null;
        }),
        create: vi.fn().mockImplementation(async ({ data }: { data: { id: string; itemId: string; locationId: string; bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          balances.set(`${data.itemId}:${data.locationId}`, data);
          return data;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          for (const [k, v] of balances.entries()) {
            if (v.id === where.id) {
              balances.set(k, { ...v, ...data });
              return balances.get(k);
            }
          }
          return null;
        }),
      },
      ledgerEvent: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => ({ ...(data as object), postedAt: new Date() })) },
      auditEvent: { create: vi.fn() },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof postStockBreakdown>[2];

    const res = await postStockBreakdown(
      {
        requestId: "0194-breakdown-goat-01",
        businessDate: "2027-01-05",
        locationId: "loc-central",
        sourceItemId: "item-goat",
        sourceQty: "18000",
        reason: "Morning carcass portioning",
        outputs: [
          { outputItemId: "item-soup", portionCount: 40, weightPerPortionBase: "150" }, // 6000 g
          { outputItemId: "item-stew", portionCount: 40, weightPerPortionBase: "150" }, // 6000 g -> 12000 g usable
        ],
      },
      adminAuth,
      mockDb,
    );

    expect(res.statusCode).toBe(201);
    expect(new Decimal(balances.get("item-goat:loc-central")!.bookQty).toNumber()).toBe(0);
    expect(new Decimal(balances.get("item-soup:loc-central")!.bookQty).toNumber()).toBe(40);
    expect(new Decimal(balances.get("item-stew:loc-central")!.bookQty).toNumber()).toBe(40);
    // GHS 900 / 80 total portions = GHS 11.25 per 150g portion
    expect(new Decimal(balances.get("item-soup:loc-central")!.avgUnitCost).toNumber()).toBe(11.25);
  });

  it("conserves value across Sub-store 1 -> Sub-store 2: 2 boxes @ GHS 500 -> 1 box + 20 portions = GHS 1,000 (no double counting)", async () => {
    const balances = new Map<string, { id: string; bookQty: string; usableQty: string; avgUnitCost: string }>([
      ["item-wings:loc-sub1", { id: "bal-w1", bookQty: "2.000000", usableQty: "2.000000", avgUnitCost: "500.00000000" }],
    ]);

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      item: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === "item-wings") return { id: "item-wings", code: "WINGS-BOX", name: "Chicken Wings Box", baseUnit: "PIECE", isActive: true };
          if (where.id === "item-mini-wings") return { id: "item-mini-wings", code: "WINGS-MINI", name: "Mini Wings Portion", baseUnit: "PIECE", isActive: true };
          return null;
        }),
      },
      location: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          code: where.id === "loc-sub1" ? "CENTRAL-STORE" : "CENTRAL-PROCESSED",
          isActive: true,
          allowNegativeStock: false,
        })),
      },
      stockBalance: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { itemId_locationId: { itemId: string; locationId: string } } }) => {
          return balances.get(`${where.itemId_locationId.itemId}:${where.itemId_locationId.locationId}`) ?? null;
        }),
        create: vi.fn().mockImplementation(async ({ data }: { data: { id: string; itemId: string; locationId: string; bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          balances.set(`${data.itemId}:${data.locationId}`, data);
          return data;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          for (const [k, v] of balances.entries()) {
            if (v.id === where.id) {
              balances.set(k, { ...v, ...data });
              return balances.get(k);
            }
          }
          return null;
        }),
      },
      ledgerEvent: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => ({ ...(data as object), postedAt: new Date() })) },
      auditEvent: { create: vi.fn() },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof postStockBreakdown>[2];

    const res = await postStockBreakdown(
      {
        requestId: "0194-wings-chain-01",
        businessDate: "2027-01-06",
        sourceLocationId: "loc-sub1",
        destinationLocationId: "loc-sub2",
        sourceItemId: "item-wings",
        sourceQty: "1",
        reason: "Steam and portion 1 box of wings",
        outputs: [{ outputItemId: "item-mini-wings", portionCount: 20, weightPerPortionBase: "1" }],
      },
      { ...adminAuth, locationIds: ["loc-sub1", "loc-sub2"] },
      mockDb,
    );

    expect(res.statusCode).toBe(201);
    const sub1Bal = balances.get("item-wings:loc-sub1")!;
    const sub2Bal = balances.get("item-mini-wings:loc-sub2")!;
    const sub1Val = new Decimal(sub1Bal.bookQty).mul(sub1Bal.avgUnitCost);
    const sub2Val = new Decimal(sub2Bal.bookQty).mul(sub2Bal.avgUnitCost);
    expect(new Decimal(sub1Bal.bookQty).toNumber()).toBe(1);
    expect(new Decimal(sub2Bal.bookQty).toNumber()).toBe(20);
    expect(new Decimal(sub2Bal.avgUnitCost).toNumber()).toBe(25);
    expect(sub1Val.toNumber()).toBe(500);
    expect(sub2Val.toNumber()).toBe(500);
    expect(sub1Val.plus(sub2Val).toNumber()).toBe(1000);
  });

  it("records processing spoilage/waste loss separately so stock & value reduce and loss is tracked", async () => {
    const balances = new Map<string, { id: string; bookQty: string; usableQty: string; avgUnitCost: string }>([
      ["item-pin:loc-sub1", { id: "bal-p1", bookQty: "10000.000000", usableQty: "10000.000000", avgUnitCost: "0.05000000" }],
    ]);
    const wasteCreated: unknown[] = [];

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      item: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === "item-pin") return { id: "item-pin", code: "PINEAPPLE", name: "Fresh Pineapple", baseUnit: "G", isActive: true };
          if (where.id === "item-pin-btl") return { id: "item-pin-btl", code: "PINE-JUICE-BTL", name: "Pineapple Juice Bottle", baseUnit: "PIECE", isActive: true };
          return null;
        }),
      },
      location: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          code: where.id === "loc-sub1" ? "CENTRAL-STORE" : "CENTRAL-PROCESSED",
          isActive: true,
          allowNegativeStock: false,
        })),
      },
      stockBalance: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { itemId_locationId: { itemId: string; locationId: string } } }) => {
          return balances.get(`${where.itemId_locationId.itemId}:${where.itemId_locationId.locationId}`) ?? null;
        }),
        create: vi.fn().mockImplementation(async ({ data }: { data: { id: string; itemId: string; locationId: string; bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          balances.set(`${data.itemId}:${data.locationId}`, data);
          return data;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          for (const [k, v] of balances.entries()) {
            if (v.id === where.id) {
              balances.set(k, { ...v, ...data });
              return balances.get(k);
            }
          }
          return null;
        }),
      },
      wasteEvent: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => { wasteCreated.push(data); return data; }) },
      ledgerEvent: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => ({ ...(data as object), postedAt: new Date() })) },
      auditEvent: { create: vi.fn() },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof postStockBreakdown>[2];

    const res = await postStockBreakdown(
      {
        requestId: "0194-pineapple-waste-01",
        businessDate: "2027-01-06",
        sourceLocationId: "loc-sub1",
        destinationLocationId: "loc-sub2",
        sourceItemId: "item-pin",
        sourceQty: "10000", // GHS 500
        wasteQtyBase: "1000", // 10% spoiled -> GHS 50 loss
        wasteType: "SPOILAGE",
        wasteReason: "Bruised / rotten pineapples",
        outputs: [{ outputItemId: "item-pin-btl", portionCount: 10, weightPerPortionBase: "900" }],
      },
      { ...adminAuth, locationIds: ["loc-sub1", "loc-sub2"] },
      mockDb,
    );

    expect(res.statusCode).toBe(201);
    expect(wasteCreated).toHaveLength(1);
    const body = res.body as { transferredValueGhs: string; wasteLossValueGhs: string; totalSourceValueGhs: string };
    expect(body.totalSourceValueGhs).toBe("500.00");
    expect(body.wasteLossValueGhs).toBe("50.00");
    expect(body.transferredValueGhs).toBe("450.00");
    expect(new Decimal(balances.get("item-pin:loc-sub1")!.bookQty).toNumber()).toBe(0);
    expect(new Decimal(balances.get("item-pin-btl:loc-sub2")!.bookQty).toNumber()).toBe(10);
    expect(new Decimal(balances.get("item-pin-btl:loc-sub2")!.avgUnitCost).toNumber()).toBe(45);
  });

  it("rejects negative targetBookQty when adjusting item balance", async () => {
    await expect(
      adjustItemBalanceAndCost(
        {
          requestId: "0194-adjust-neg-01",
          itemId: "00000000-0000-4000-8000-000000000001",
          locationId: "loc-central",
          targetBookQty: "-5",
          reason: "Invalid negative test",
        },
        adminAuth,
      ),
    ).rejects.toThrow("Book Qty cannot be negative");
  });

  it("clears all non-zero book quantities via immutable COUNT_ADJUSTMENT events while preserving avgUnitCost", async () => {
    const createManyLedger = vi.fn().mockResolvedValue({ count: 2 });
    const updateManyBalance = vi.fn().mockResolvedValue({ count: 2 });
    const createAudit = vi.fn().mockResolvedValue({ id: "aud-clear" });

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([
          { id: "bal-1", itemId: "item-1", locationId: "loc-central", bookQty: "100.000000", usableQty: "100.000000", avgUnitCost: "5.00000000" },
          { id: "bal-2", itemId: "item-2", locationId: "loc-tayiba", bookQty: "20.000000", usableQty: "20.000000", avgUnitCost: "12.50000000" },
        ]),
        updateMany: updateManyBalance,
      },
      ledgerEvent: { createMany: createManyLedger },
      auditEvent: { create: createAudit },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof clearAllBookQuantities>[2];

    const res = await clearAllBookQuantities(
      {
        requestId: "0194-bulk-clear-01",
        reason: "Resetting book quantities before cutover count",
      },
      adminAuth,
      mockDb,
    );

    expect(res.statusCode).toBe(200);
    const body = res.body as { clearedCount: number; totalValueClearedGhs: string };
    expect(body.clearedCount).toBe(2);
    expect(body.totalValueClearedGhs).toBe("750.00");

    expect(createManyLedger).toHaveBeenCalledTimes(1);
    const ledgerRows = createManyLedger.mock.calls[0]![0].data as Array<{
      eventType: string;
      baseQtyDelta: string;
      refType: string;
    }>;
    expect(ledgerRows).toHaveLength(2);
    expect(ledgerRows[0]!.eventType).toBe("COUNT_ADJUSTMENT");
    expect(ledgerRows[0]!.baseQtyDelta).toBe("-100.000000");
    expect(ledgerRows[1]!.baseQtyDelta).toBe("-20.000000");
    expect(ledgerRows[0]!.refType).toBe("BulkBookQtyReset");

    expect(updateManyBalance).toHaveBeenCalledTimes(1);
    const updateArg = updateManyBalance.mock.calls[0]![0];
    expect(updateArg.data.bookQty).toBe("0");
    expect(updateArg.data.usableQty).toBe("0");
    expect(updateArg.data.avgUnitCost).toBeUndefined(); // avgUnitCost preserved!

    expect(createAudit).toHaveBeenCalledTimes(1);
    expect(createAudit.mock.calls[0]![0].data.action).toBe("BULK_CLEAR_BOOK_QTY");
  });

  it("supports simplified portioning with omitted weightPerPortionBase (4 packs @ GHS 12.50 -> 80 portions @ GHS 0.625)", async () => {
    const balances = new Map<string, { id: string; bookQty: string; usableQty: string; avgUnitCost: string }>([
      ["item-gizzard:loc-sub1", { id: "bal-g1", bookQty: "4.000000", usableQty: "4.000000", avgUnitCost: "12.50000000" }],
    ]);

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      item: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === "item-gizzard") {
            return { id: "item-gizzard", code: "000010", name: "Gizzard", baseUnit: "PIECE", isActive: true };
          }
          if (where.id === "item-gizzard-portion") {
            return { id: "item-gizzard-portion", code: "000011", name: "Gizzard (Portion)", baseUnit: "PIECE", isActive: true };
          }
          return null;
        }),
      },
      location: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          code: where.id === "loc-sub1" ? "CENTRAL-STORE" : "CENTRAL-PROCESSED",
          isActive: true,
          allowNegativeStock: false,
        })),
      },
      stockBalance: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { itemId_locationId: { itemId: string; locationId: string } } }) => {
          return balances.get(`${where.itemId_locationId.itemId}:${where.itemId_locationId.locationId}`) ?? null;
        }),
        create: vi.fn().mockImplementation(async ({ data }: { data: { id: string; itemId: string; locationId: string; bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          balances.set(`${data.itemId}:${data.locationId}`, data);
          return data;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          for (const [k, v] of balances.entries()) {
            if (v.id === where.id) {
              balances.set(k, { ...v, ...data });
              return balances.get(k);
            }
          }
          return null;
        }),
      },
      ledgerEvent: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => ({ ...(data as object), postedAt: new Date() })) },
      auditEvent: { create: vi.fn() },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof postStockBreakdown>[2];

    const res = await postStockBreakdown(
      {
        requestId: "0194-gizzard-simple-01",
        businessDate: "2027-01-08",
        sourceLocationId: "loc-sub1",
        destinationLocationId: "loc-sub2",
        sourceItemId: "item-gizzard",
        sourceQty: "4",
        outputs: [{ outputItemId: "item-gizzard-portion", portionCount: 80 }],
      },
      { ...adminAuth, locationIds: ["loc-sub1", "loc-sub2"] },
      mockDb,
    );

    expect(res.statusCode).toBe(201);
    const body = res.body as { transferredValueGhs: string };
    expect(body.transferredValueGhs).toBe("50.00");
    expect(new Decimal(balances.get("item-gizzard:loc-sub1")!.bookQty).toNumber()).toBe(0);
    expect(new Decimal(balances.get("item-gizzard-portion:loc-sub2")!.bookQty).toNumber()).toBe(80);
    expect(new Decimal(balances.get("item-gizzard-portion:loc-sub2")!.avgUnitCost).toNumber()).toBe(0.625);
  });

  it("groups BREAKDOWN ledger events and optional WASTE events in listStockBreakdowns with exact Decimal values", async () => {
    const findManyLedger = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: "ev-out",
          refId: "bd-1",
          requestId: "req-bd-1",
          businessDate: new Date("2027-01-08T00:00:00.000Z"),
          postedAt: new Date("2027-01-08T10:30:00.000Z"),
          eventType: "PRODUCTION_OUTPUT",
          baseQtyDelta: "80.000000",
          inputQty: "80.000000",
          totalCost: "50.0000",
          reason: "Portioned gizzard",
          postedById: "user-1",
          item: { id: "item-2", code: "000011", name: "Gizzard (Portion)", baseUnit: "PIECE" },
          location: { id: "loc-s2", code: "CENTRAL-PROCESSED", name: "Main Store — Processed & Portioned", stockStage: "SUB_STORE_2_PROCESSED" },
          packConversion: null,
        },
        {
          id: "ev-in",
          refId: "bd-1",
          requestId: "req-bd-1",
          businessDate: new Date("2027-01-08T00:00:00.000Z"),
          postedAt: new Date("2027-01-08T10:30:00.000Z"),
          eventType: "PRODUCTION_CONSUME",
          baseQtyDelta: "-4.000000",
          inputQty: "0.500000",
          totalCost: "-50.0000",
          reason: "Portioned gizzard",
          postedById: "user-1",
          item: { id: "item-1", code: "000010", name: "Gizzard", baseUnit: "PIECE" },
          location: { id: "loc-s1", code: "CENTRAL-STORE", name: "Central Stores", stockStage: "SUB_STORE_1_BULK" },
          packConversion: { id: "pk-1", packName: "Full Box (8 packs)", baseUnitsPerPack: "8.000000" },
        },
      ])
      .mockResolvedValueOnce([
        {
          requestId: "req-bd-1",
          baseQtyDelta: "-1.000000",
          totalCost: "-12.5000",
        },
      ]);

    const findManyUsers = vi.fn().mockResolvedValue([
      { id: "user-1", fullName: "Kwame Mensah", username: "kwame" },
    ]);

    const mockDb = {
      ledgerEvent: { findMany: findManyLedger },
      user: { findMany: findManyUsers },
    } as unknown as Parameters<typeof listStockBreakdowns>[2];

    const res = await listStockBreakdowns({ limit: 20 }, adminAuth, mockDb);

    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({
      id: "bd-1",
      businessDate: "2027-01-08",
      sourceLocationName: "Central Stores",
      destinationLocationName: "Main Store — Processed & Portioned",
      sourceItemName: "Gizzard",
      sourcePackName: "Full Box (8 packs)",
      sourceQty: "0.5",
      sourceBaseQty: "5",
      sourceValueGhs: "62.50",
      wasteQtyBase: "1",
      wasteValueGhs: "12.50",
      postedByName: "Kwame Mensah",
    });
    expect(res.rows[0]!.outputs[0]).toMatchObject({
      itemName: "Gizzard (Portion)",
      portionCount: "80",
      unitCostGhs: "0.63",
      totalValueGhs: "50.00",
    });
  });

  it("supports the 2-step Move-to-Sub-store-2 then Portion-in-Sub-store-2 flow with exact value conservation", async () => {
    const balances = new Map<string, { id: string; itemId: string; locationId: string; bookQty: string; usableQty: string; avgUnitCost: string }>([
      [
        "item-gizzard:loc-sub1",
        {
          id: "bal-g1",
          itemId: "item-gizzard",
          locationId: "loc-sub1",
          bookQty: "4.000000",
          usableQty: "4.000000",
          avgUnitCost: "12.50000000",
        },
      ],
    ]);

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      item: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === "item-gizzard") {
            return { id: "item-gizzard", code: "000010", name: "Gizzard", baseUnit: "PIECE", isActive: true };
          }
          if (where.id === "item-gizzard-portion") {
            return { id: "item-gizzard-portion", code: "000011", name: "Gizzard (Portion)", baseUnit: "PIECE", isActive: true };
          }
          return null;
        }),
      },
      location: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          code: where.id === "loc-sub1" ? "CENTRAL-STORE" : "CENTRAL-PROCESSED",
          isActive: true,
          allowNegativeStock: false,
        })),
      },
      stockBalance: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { itemId_locationId: { itemId: string; locationId: string } } }) => {
          return balances.get(`${where.itemId_locationId.itemId}:${where.itemId_locationId.locationId}`) ?? null;
        }),
        create: vi.fn().mockImplementation(async ({ data }: { data: { id: string; itemId: string; locationId: string; bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          balances.set(`${data.itemId}:${data.locationId}`, data);
          return data;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          for (const [k, v] of balances.entries()) {
            if (v.id === where.id) {
              balances.set(k, { ...v, ...data });
              return balances.get(k);
            }
          }
          return null;
        }),
      },
      transfer: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => data) },
      ledgerEvent: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => ({ ...(data as object), postedAt: new Date() })) },
      auditEvent: { create: vi.fn() },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof postTransfer>[2];

    const scopedAuth = { ...adminAuth, locationIds: ["loc-sub1", "loc-sub2"] };

    // Step 1: Move 4 packs from Main Store (loc-sub1) -> Sub-store 2 (loc-sub2)
    const trf = await postTransfer(
      {
        requestId: "0194-step1-move-sub2",
        businessDate: "2027-01-08",
        sourceLocationId: "loc-sub1",
        destinationLocationId: "loc-sub2",
        transferType: "TRANSFER",
        reason: "Moved to Sub-store 2 for portioning",
        lines: [{ itemId: "item-gizzard", inputQty: "4" }],
      },
      scopedAuth,
      mockDb,
    );
    expect(trf.statusCode).toBe(201);
    expect(new Decimal(balances.get("item-gizzard:loc-sub1")!.bookQty).toNumber()).toBe(0);
    expect(new Decimal(balances.get("item-gizzard:loc-sub2")!.bookQty).toNumber()).toBe(4);
    expect(new Decimal(balances.get("item-gizzard:loc-sub2")!.avgUnitCost).toNumber()).toBe(12.5);

    // Step 2: Portion in-place inside Sub-store 2 (loc-sub2 -> loc-sub2)
    const bd = await postStockBreakdown(
      {
        requestId: "0194-step2-portion-sub2",
        businessDate: "2027-01-08",
        sourceLocationId: "loc-sub2",
        destinationLocationId: "loc-sub2",
        sourceItemId: "item-gizzard",
        sourceQty: "4",
        outputs: [{ outputItemId: "item-gizzard-portion", portionCount: 80 }],
      },
      scopedAuth,
      mockDb as unknown as Parameters<typeof postStockBreakdown>[2],
    );
    expect(bd.statusCode).toBe(201);
    expect((bd.body as { transferredValueGhs: string }).transferredValueGhs).toBe("50.00");
    expect(new Decimal(balances.get("item-gizzard:loc-sub2")!.bookQty).toNumber()).toBe(0);
    expect(new Decimal(balances.get("item-gizzard-portion:loc-sub2")!.bookQty).toNumber()).toBe(80);
    expect(new Decimal(balances.get("item-gizzard-portion:loc-sub2")!.avgUnitCost).toNumber()).toBe(0.625);
  });
});

describe("listTransfers", () => {
  it("computes exact Decimal unitCostPerDisplayUnit, lineTotalGhs, summary totals, and hydrates postedByName", async () => {
    const findManyTransfers = vi.fn().mockResolvedValue([
      {
        id: "trf-1",
        transferNumber: "TRF-1700000001-AAA111",
        requestId: "req-trf-1",
        transferType: "TRANSFER",
        status: "POSTED",
        businessDate: new Date("2027-01-08T00:00:00.000Z"),
        postedAt: new Date("2027-01-08T11:20:00.000Z"),
        createdAt: new Date("2027-01-08T11:20:00.000Z"),
        reason: "Daily kitchen issue",
        requestedById: "user-store-1",
        postedById: "user-store-1",
        sourceLocation: { id: "loc-s2", code: "CENTRAL-PROCESSED", name: "Main Store — Processed & Portioned", stockStage: "SUB_STORE_2_PROCESSED" },
        destinationLocation: { id: "loc-tay", code: "TAY-KITCHEN", name: "Tayiba Kitchen", stockStage: "SUB_STORE_3_OPERATING" },
        lines: [
          {
            id: "tline-1",
            inputQty: "0.500000",
            baseQty: "4.000000",
            unitCost: "12.50000000",
            item: { id: "item-gizzard", code: "000010", name: "Gizzard", baseUnit: "PIECE" },
            packConversion: { id: "pk-8", packName: "Full Box (8 packs)", baseUnitsPerPack: "8.000000" },
          },
          {
            id: "tline-2",
            inputQty: "10.000000",
            baseQty: "10.000000",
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
      transfer: { findMany: findManyTransfers },
      user: { findMany: findManyUsers },
    } as unknown as Parameters<typeof listTransfers>[2];

    const result = await listTransfers({ limit: 50 }, adminAuth, mockDb);

    expect(result.summary).toEqual({
      transferCount: 1,
      lineCount: 2,
      totalValueGhs: "120.00",
    });
    expect(result.rows[0]).toMatchObject({
      id: "tline-1",
      transferNumber: "TRF-1700000001-AAA111",
      businessDate: "2027-01-08",
      sourceLocationName: "Main Store — Processed & Portioned",
      destinationLocationName: "Tayiba Kitchen",
      itemName: "Gizzard",
      packName: "Full Box (8 packs)",
      inputQty: "0.5",
      baseQty: "4",
      unitCostPerBase: "12.5",
      unitCostPerDisplayUnit: "100",
      lineTotalGhs: "50.00",
      postedByName: "Central Storekeeper",
    });
    expect(result.rows[1]).toMatchObject({
      id: "tline-2",
      inputQty: "10",
      baseQty: "10",
      unitCostPerDisplayUnit: "7",
      lineTotalGhs: "70.00",
    });
    expect(findManyUsers).toHaveBeenCalledWith({
      where: { id: { in: ["user-store-1"] } },
      select: { id: true, fullName: true, username: true },
    });
  });

  it("enforces location scope via OR on source/destination and blocks out-of-scope locationId", async () => {
    const scopedAuth: AuthContext = {
      ...adminAuth,
      hasGlobalScope: false,
      locationIds: ["loc-tay"],
    };
    const findManyTransfers = vi.fn().mockResolvedValue([]);
    const mockDb = {
      transfer: { findMany: findManyTransfers },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as Parameters<typeof listTransfers>[2];

    await listTransfers({}, scopedAuth, mockDb);
    expect(findManyTransfers).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              OR: [
                { sourceLocationId: { in: ["loc-tay"] } },
                { destinationLocationId: { in: ["loc-tay"] } },
              ],
            },
          ],
        },
      }),
    );

    await expect(
      listTransfers({ locationId: "loc-central" }, scopedAuth, mockDb),
    ).rejects.toMatchObject({
      statusCode: 403,
    });
  });
});

describe("3-Stage Stock Flow Validation (1 → 2 → 3 vs 1 → 3)", () => {
  function makeFlowDb(
    items: Record<string, { id: string; code: string; name: string; baseUnit: string; handlingMode: string; isActive: boolean }>,
    locations: Record<string, { id: string; code: string; name: string; stockStage: string; isActive: boolean; allowNegativeStock: boolean }>,
    initialBalances: Array<[string, { id: string; bookQty: string; usableQty: string; avgUnitCost: string }]>,
  ) {
    const balances = new Map(initialBalances);
    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      item: { findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => items[where.id] ?? null) },
      location: { findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => locations[where.id] ?? null) },
      stockBalance: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { itemId_locationId: { itemId: string; locationId: string } } }) => {
          return balances.get(`${where.itemId_locationId.itemId}:${where.itemId_locationId.locationId}`) ?? null;
        }),
        create: vi.fn().mockImplementation(async ({ data }: { data: { id: string; itemId: string; locationId: string; bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          balances.set(`${data.itemId}:${data.locationId}`, data);
          return data;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          for (const [k, v] of balances.entries()) {
            if (v.id === where.id) {
              balances.set(k, { ...v, ...data });
              return balances.get(k);
            }
          }
          return null;
        }),
      },
      transfer: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => data) },
      ledgerEvent: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => ({ ...(data as object), postedAt: new Date() })) },
      auditEvent: { create: vi.fn() },
    };
    return {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof postTransfer>[2];
  }

  const flowLocations = {
    "loc-s1": { id: "loc-s1", code: "CENTRAL-STORE", name: "Central Stores", stockStage: "SUB_STORE_1_BULK", isActive: true, allowNegativeStock: false },
    "loc-s2": { id: "loc-s2", code: "CENTRAL-PROCESSED", name: "Main Store — Processed & Portioned", stockStage: "SUB_STORE_2_PROCESSED", isActive: true, allowNegativeStock: false },
    "loc-s3": { id: "loc-s3", code: "TAY-KITCHEN", name: "Tayiba Kitchen", stockStage: "SUB_STORE_3_OPERATING", isActive: true, allowNegativeStock: false },
  };
  const flowItems = {
    "item-proc": { id: "item-proc", code: "000010", name: "Gizzard", baseUnit: "PIECE", handlingMode: "PROCESSED", isActive: true },
    "item-proc-out": { id: "item-proc-out", code: "000011", name: "Gizzard Portion", baseUnit: "PIECE", handlingMode: "PROCESSED", isActive: true },
    "item-pass": { id: "item-pass", code: "000020", name: "Bottled Water", baseUnit: "PIECE", handlingMode: "PASS_THROUGH", isActive: true },
  };
  const flowAuth: AuthContext = {
    ...adminAuth,
    locationIds: ["loc-s1", "loc-s2", "loc-s3"],
  };

  it("blocks transferring a PROCESSED item straight from Sub-store 1 to Sub-store 3", async () => {
    const db = makeFlowDb(flowItems, flowLocations, [
      ["item-proc:loc-s1", { id: "b1", bookQty: "10.000000", usableQty: "10.000000", avgUnitCost: "12.50000000" }],
    ]);

    await expect(
      postTransfer(
        {
          requestId: "req-flow-proc-direct-1",
          businessDate: "2027-01-08",
          sourceLocationId: "loc-s1",
          destinationLocationId: "loc-s3",
          transferType: "TRANSFER",
          lines: [{ itemId: "item-proc", inputQty: "2" }],
        },
        flowAuth,
        db,
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining("requires portioning (1 → 2 → 3)"),
    });
  });

  it("allows PROCESSED items to transfer 1 → 2 and 2 → 3", async () => {
    const db = makeFlowDb(flowItems, flowLocations, [
      ["item-proc:loc-s1", { id: "b1", bookQty: "10.000000", usableQty: "10.000000", avgUnitCost: "12.50000000" }],
      ["item-proc-out:loc-s2", { id: "b2", bookQty: "40.000000", usableQty: "40.000000", avgUnitCost: "0.62500000" }],
    ]);

    const r1 = await postTransfer(
      {
        requestId: "req-flow-proc-1to2",
        businessDate: "2027-01-08",
        sourceLocationId: "loc-s1",
        destinationLocationId: "loc-s2",
        transferType: "TRANSFER",
        lines: [{ itemId: "item-proc", inputQty: "2" }],
      },
      flowAuth,
      db,
    );
    expect(r1.statusCode).toBe(201);

    const r2 = await postTransfer(
      {
        requestId: "req-flow-proc-2to3",
        businessDate: "2027-01-08",
        sourceLocationId: "loc-s2",
        destinationLocationId: "loc-s3",
        transferType: "TRANSFER",
        lines: [{ itemId: "item-proc-out", inputQty: "10" }],
      },
      flowAuth,
      db,
    );
    expect(r2.statusCode).toBe(201);
  });

  it("blocks PASS_THROUGH items entering Sub-store 2 and allows 1 → 3", async () => {
    const db = makeFlowDb(flowItems, flowLocations, [
      ["item-pass:loc-s1", { id: "b3", bookQty: "24.000000", usableQty: "24.000000", avgUnitCost: "2.00000000" }],
    ]);

    await expect(
      postTransfer(
        {
          requestId: "req-flow-pass-to-s2",
          businessDate: "2027-01-08",
          sourceLocationId: "loc-s1",
          destinationLocationId: "loc-s2",
          transferType: "TRANSFER",
          lines: [{ itemId: "item-pass", inputQty: "6" }],
        },
        flowAuth,
        db,
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining("Pass-Through (Sub-store 1 → Sub-store 3)"),
    });

    const ok = await postTransfer(
      {
        requestId: "req-flow-pass-1to3",
        businessDate: "2027-01-08",
        sourceLocationId: "loc-s1",
        destinationLocationId: "loc-s3",
        transferType: "TRANSFER",
        lines: [{ itemId: "item-pass", inputQty: "6" }],
      },
      flowAuth,
      db,
    );
    expect(ok.statusCode).toBe(201);
  });

  it("blocks postStockBreakdown for PASS_THROUGH items in Sub-store 2 and outputs directly into Sub-store 3", async () => {
    const db = makeFlowDb(flowItems, flowLocations, [
      ["item-pass:loc-s2", { id: "b4", bookQty: "10.000000", usableQty: "10.000000", avgUnitCost: "2.00000000" }],
      ["item-proc:loc-s2", { id: "b5", bookQty: "4.000000", usableQty: "4.000000", avgUnitCost: "12.50000000" }],
    ]);

    await expect(
      postStockBreakdown(
        {
          requestId: "req-bd-pass-block",
          businessDate: "2027-01-08",
          sourceLocationId: "loc-s2",
          destinationLocationId: "loc-s2",
          sourceItemId: "item-pass",
          sourceQty: "2",
          outputs: [{ outputItemId: "item-pass", portionCount: 2 }],
        },
        flowAuth,
        db as unknown as Parameters<typeof postStockBreakdown>[2],
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining("Pass-Through (1 → 3)"),
    });

    await expect(
      postStockBreakdown(
        {
          requestId: "req-bd-s3-block",
          businessDate: "2027-01-08",
          sourceLocationId: "loc-s2",
          destinationLocationId: "loc-s3",
          sourceItemId: "item-proc",
          sourceQty: "2",
          outputs: [{ outputItemId: "item-proc-out", portionCount: 40 }],
        },
        flowAuth,
        db as unknown as Parameters<typeof postStockBreakdown>[2],
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining("not directly in Tayiba Kitchen (Sub-store 3)"),
    });
  });
});

describe("Outlet-scoped stock visibility (CHEF)", () => {
  it("shows non-zero Sub-store 3 balances in getStockChain when CHEF has outletIds but empty locationIds", async () => {
    const chefAuth: AuthContext = {
      userId: "user-chef-1",
      username: "chef_tay",
      fullName: "Tayiba Chef",
      roles: ["CHEF"],
      permissions: ["recipes:write", "transfers:create", "waste:create", "stockouts:create", "availability:read"],
      outletIds: ["outlet-tayiba"],
      locationIds: [],
      hasGlobalScope: false,
    };

    const tayLoc = {
      id: "loc-tay-kitchen",
      code: "TAY-KITCHEN",
      name: "Tayiba Kitchen",
      outletId: "outlet-tayiba",
      stockStage: "SUB_STORE_3_OPERATING",
      isActive: true,
    };

    const mockDb = {
      location: {
        findMany: vi.fn().mockResolvedValue([tayLoc]),
      },
      item: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "item-akyeke",
            code: "000001",
            name: "Akyeke",
            category: "Dry Foods",
            baseUnit: "PIECE",
            handlingMode: "PASS_THROUGH",
            isActive: true,
            packConversions: [],
          },
        ]),
      },
      stockBalance: {
        findMany: vi.fn().mockImplementation(async ({ where }: { where: { locationId?: { in: string[] } } }) => {
          const allowed = where.locationId?.in ?? [];
          if (allowed.includes("loc-tay-kitchen")) {
            return [
              {
                itemId: "item-akyeke",
                locationId: "loc-tay-kitchen",
                bookQty: "10.000000",
                usableQty: "10.000000",
                avgUnitCost: "7.00000000",
              },
            ];
          }
          return [];
        }),
      },
    } as unknown as Parameters<typeof getStockChain>[2];

    const chain = await getStockChain(chefAuth, {}, mockDb);
    expect(chain.summary.stage3ValueGhs).toBe("70.00");
    expect(chain.summary.totalValueGhs).toBe("70.00");
    expect(chain.rows[0]?.stage3.qty).toBe("10.00");
    expect(chain.rows[0]?.totalQty).toBe("10.00");
  });

  it("queries balances by OR(locationId, location.outletId) in getBalances for outlet-scoped users", async () => {
    const chefAuth: AuthContext = {
      userId: "user-chef-1",
      username: "chef_tay",
      fullName: "Tayiba Chef",
      roles: ["CHEF"],
      permissions: ["availability:read"],
      outletIds: ["outlet-tayiba"],
      locationIds: [],
      hasGlobalScope: false,
    };

    const findManyBalances = vi.fn().mockResolvedValue([
      {
        itemId: "item-akyeke",
        locationId: "loc-tay-kitchen",
        bookQty: "10.000000",
        usableQty: "10.000000",
        reservedQty: "0.000000",
        avgUnitCost: "7.00000000",
        lastEventAt: new Date("2027-01-08T12:00:00.000Z"),
        item: { code: "000001", name: "Akyeke", category: "Dry Foods", baseUnit: "PIECE" },
        location: { code: "TAY-KITCHEN", stockStage: "SUB_STORE_3_OPERATING" },
      },
    ]);

    const mockDb = {
      location: {
        findMany: vi.fn().mockResolvedValue([{ id: "loc-tay-kitchen" }]),
      },
      stockBalance: {
        findMany: findManyBalances,
      },
    } as unknown as Parameters<typeof getBalances>[2];

    const balances = await getBalances(chefAuth, {}, mockDb);
    expect(balances).toHaveLength(1);
    expect(balances[0]?.bookQty).toBe("10.000000");
    expect(findManyBalances).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { locationId: { in: ["loc-tay-kitchen"] } },
            { location: { outletId: { in: ["outlet-tayiba"] } } },
          ],
        }),
      }),
    );
  });
});

describe("Storekeeper Stock Request Notifications & Fulfillment", () => {
  it("createRequisition creates a STOCK_REQUESTED AlertEvent referencing the requisition and location", async () => {
    const chefAuth: AuthContext = {
      userId: "chef-user-1",
      username: "chef",
      fullName: "Head Chef",
      roles: ["CHEF"],
      permissions: ["stockouts:create"],
      outletIds: ["outlet-tay"],
      locationIds: ["loc-tay-kitchen"],
      hasGlobalScope: false,
    };
    const createAlert = vi.fn().mockResolvedValue({ id: "alert-1" });
    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      location: {
        findUnique: vi.fn().mockResolvedValue({
          id: "loc-tay-kitchen",
          code: "TAY-KITCHEN",
          name: "Tayiba Kitchen",
          outletId: "outlet-tay",
          isActive: true,
        }),
      },
      item: {
        findMany: vi.fn().mockResolvedValue([{ id: "item-rice", code: "RICE", name: "Jasmine Rice" }]),
      },
      purchaseRequisition: {
        create: vi.fn().mockImplementation(async ({ data }: { data: { id: string; requisitionNumber: string; status: string; lines: { create: unknown[] } } }) => ({
          ...data,
          lines: data.lines.create,
        })),
      },
      alertEvent: { create: createAlert },
      auditEvent: { create: vi.fn() },
    };
    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
      user: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as Parameters<typeof createRequisition>[2];

    const res = await createRequisition(
      {
        requestId: "req-notify-001",
        locationId: "loc-tay-kitchen",
        neededByDate: "2027-01-09",
        reason: "Urgent lunch prep",
        lines: [{ itemId: "item-rice", requestedQty: "5000", unit: "G" }],
      },
      chefAuth,
      mockDb,
    );

    expect(res.statusCode).toBe(201);
    expect(createAlert).toHaveBeenCalledTimes(1);
    expect(createAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          alertType: "STOCK_REQUESTED",
          severity: "WARNING",
          outletId: "outlet-tay",
          entityType: "PurchaseRequisition",
          entityId: (res.body as { requisitionId: string }).requisitionId,
          title: expect.stringContaining("Tayiba Kitchen"),
          message: expect.stringContaining("Jasmine Rice"),
        }),
      }),
    );
  });

  it("listRequisitions lets a Central-Stores-scoped STOREKEEPER see incoming Sub-store 3 requests with live sub1/sub2/dest balances", async () => {
    const skAuth: AuthContext = {
      userId: "sk-1",
      username: "storekeeper",
      fullName: "Storekeeper",
      roles: ["STOREKEEPER"],
      permissions: ["transfers:create", "receipts:create"],
      outletIds: [],
      locationIds: ["loc-central"],
      hasGlobalScope: false,
    };

    const findManyReq = vi.fn().mockResolvedValue([
      {
        id: "pr-1",
        requisitionNumber: "REQ-1001",
        locationId: "loc-tay-kitchen",
        neededByDate: new Date("2027-01-09T00:00:00.000Z"),
        status: "SUBMITTED",
        reason: "Dinner service",
        requestedById: "chef-1",
        createdAt: new Date("2027-01-09T09:00:00.000Z"),
        lines: [{ id: "prl-1", itemId: "item-wings", requestedQty: "10", unit: "PIECE" }],
      },
    ]);

    const mockDb = {
      purchaseRequisition: { findMany: findManyReq },
      location: {
        findMany: vi.fn().mockResolvedValue([
          { id: "loc-central", code: "CENTRAL-STORE", name: "Central Stores", stockStage: "SUB_STORE_1_BULK", outletId: null },
          { id: "loc-sub2", code: "CENTRAL-PROCESSED", name: "Sub-store 2", stockStage: "SUB_STORE_2_PROCESSED", outletId: null },
          { id: "loc-tay-kitchen", code: "TAY-KITCHEN", name: "Tayiba Kitchen", stockStage: "SUB_STORE_3_OPERATING", outletId: "outlet-tay" },
        ]),
      },
      item: {
        findMany: vi.fn().mockResolvedValue([
          { id: "item-wings", code: "00010", name: "Chicken Wings", baseUnit: "PIECE", handlingMode: "PROCESSED" },
        ]),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([{ id: "chef-1", fullName: "Head Chef" }]),
      },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([
          { itemId: "item-wings", locationId: "loc-central", usableQty: "40.000000" },
          { itemId: "item-wings", locationId: "loc-sub2", usableQty: "15.000000" },
          { itemId: "item-wings", locationId: "loc-tay-kitchen", usableQty: "2.000000" },
        ]),
      },
      costVersion: {
        findMany: vi.fn().mockResolvedValue([{ itemId: "item-wings", unitCostPerBase: "12.50000000" }]),
      },
    } as unknown as Parameters<typeof listRequisitions>[1];

    const list = await listRequisitions(skAuth, mockDb);
    expect(findManyReq).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    expect(list).toHaveLength(1);
    expect(list[0]?.requestedByName).toBe("Head Chef");
    expect(list[0]?.lines[0]).toMatchObject({
      itemCode: "00010",
      handlingMode: "PROCESSED",
      unitCostGhs: "12.50000000",
      sub1Qty: "40",
      sub2Qty: "15",
      destQty: "2",
    });
  });

  it("fulfillRequisition posts transfer, marks requisition CONVERTED, and resolves matching STOCK_REQUESTED alerts", async () => {
    const skAuth: AuthContext = {
      userId: "sk-1",
      username: "storekeeper",
      fullName: "Storekeeper",
      roles: ["STOREKEEPER"],
      permissions: ["transfers:create", "receipts:create"],
      outletIds: [],
      locationIds: ["loc-central"],
      hasGlobalScope: true,
    };

    const balances = new Map<string, { id: string; bookQty: string; usableQty: string; avgUnitCost: string }>([
      ["item-rice:loc-central", { id: "bal-c", bookQty: "50.000000", usableQty: "50.000000", avgUnitCost: "10.00000000" }],
    ]);

    const updateReq = vi.fn().mockResolvedValue({ id: "pr-99", status: "CONVERTED" });
    const updateManyAlerts = vi.fn().mockResolvedValue({ count: 1 });

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      item: { findUnique: vi.fn().mockResolvedValue({ id: "item-rice", code: "RICE", name: "Rice", baseUnit: "G", handlingMode: "PASS_THROUGH", isActive: true }) },
      location: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          code: where.id === "loc-central" ? "CENTRAL-STORE" : "TAY-KITCHEN",
          name: where.id === "loc-central" ? "Central Stores" : "Tayiba Kitchen",
          stockStage: where.id === "loc-central" ? "SUB_STORE_1_BULK" : "SUB_STORE_3_OPERATING",
          isActive: true,
          allowNegativeStock: false,
        })),
      },
      stockBalance: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { itemId_locationId: { itemId: string; locationId: string } } }) => {
          return balances.get(`${where.itemId_locationId.itemId}:${where.itemId_locationId.locationId}`) ?? null;
        }),
        create: vi.fn().mockImplementation(async ({ data }: { data: { itemId: string; locationId: string; bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          const row = { id: "bal-dest", ...data };
          balances.set(`${data.itemId}:${data.locationId}`, row);
          return row;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { bookQty: string; usableQty: string; avgUnitCost: string } }) => {
          for (const [k, v] of balances.entries()) {
            if (v.id === where.id) {
              balances.set(k, { ...v, ...data });
              return balances.get(k);
            }
          }
          return null;
        }),
      },
      transfer: { create: vi.fn().mockImplementation(async ({ data }: { data: { id: string; transferNumber: string; status: string } }) => data) },
      ledgerEvent: { create: vi.fn().mockImplementation(async ({ data }: { data: unknown }) => ({ id: "ev-1", ...(data as object), postedAt: new Date() })) },
      auditEvent: { create: vi.fn() },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
      purchaseRequisition: {
        findUnique: vi.fn().mockResolvedValue({
          id: "pr-99",
          requisitionNumber: "REQ-99",
          locationId: "loc-tay-kitchen",
          status: "SUBMITTED",
          lines: [{ itemId: "item-rice", requestedQty: "10" }],
        }),
        update: updateReq,
      },
      location: {
        findUnique: vi.fn().mockResolvedValue({ id: "loc-central", stockStage: "SUB_STORE_1_BULK" }),
      },
      item: {
        findMany: vi.fn().mockResolvedValue([{ id: "item-rice", handlingMode: "PASS_THROUGH" }]),
      },
      alertEvent: { updateMany: updateManyAlerts },
      auditEvent: { create: vi.fn() },
    } as unknown as Parameters<typeof fulfillRequisition>[3];

    const res = await fulfillRequisition(
      "pr-99",
      {
        requestId: "fulfill-req-99",
        sourceLocationId: "loc-central",
        businessDate: "2027-01-09",
      },
      skAuth,
      mockDb,
    );

    expect(res.statusCode).toBe(201);
    expect(updateReq).toHaveBeenCalledWith({
      where: { id: "pr-99" },
      data: { status: "CONVERTED", approvedById: "sk-1" },
    });
    expect(updateManyAlerts).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          entityType: "PurchaseRequisition",
          entityId: "pr-99",
          resolvedAt: null,
        },
        data: expect.objectContaining({
          isRead: true,
        }),
      }),
    );
    expect(new Decimal(balances.get("item-rice:loc-central")!.bookQty).toNumber()).toBe(40);
    expect(new Decimal(balances.get("item-rice:loc-tay-kitchen")!.bookQty).toNumber()).toBe(10);
  });

  it("createRequisition blocks a pure STOREKEEPER with 403 FORBIDDEN", async () => {
    const pureSkAuth: AuthContext = {
      userId: "sk-pure",
      username: "storekeeper",
      fullName: "Main Store Storekeeper",
      roles: ["STOREKEEPER"],
      permissions: ["transfers:create", "receipts:create", "stockouts:create"],
      outletIds: [],
      locationIds: ["loc-central"],
      hasGlobalScope: false,
    };

    let thrown: unknown = null;
    try {
      await createRequisition(
        {
          requestId: "req-sk-blocked-01",
          locationId: "loc-central",
          neededByDate: "2027-01-10",
          lines: [{ itemId: "item-rice", requestedQty: "5", unit: "G" }],
        },
        pureSkAuth,
        {} as Parameters<typeof createRequisition>[2],
      );
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(AppError);
    expect((thrown as AppError).statusCode).toBe(403);
    expect((thrown as AppError).code).toBe(ErrorCode.FORBIDDEN);
  });

  it("escalateRequisitionShortage creates CRITICAL PROCUREMENT_ESCALATION alert for configured roles", async () => {
    const skAuth: AuthContext = {
      userId: "sk-1",
      username: "storekeeper",
      fullName: "Main Storekeeper",
      roles: ["STOREKEEPER"],
      permissions: ["transfers:create", "receipts:create"],
      outletIds: [],
      locationIds: ["loc-central"],
      hasGlobalScope: false,
    };

    const createAlert = vi.fn().mockResolvedValue({ id: "esc-alert-1" });
    const createAudit = vi.fn().mockResolvedValue({ id: "aud-esc-1" });

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      purchaseRequisition: {
        findUnique: vi.fn().mockResolvedValue({
          id: "pr-short-1",
          requisitionNumber: "REQ-777",
          locationId: "loc-tay-kitchen",
          status: "SUBMITTED",
          lines: [
            { itemId: "item-gin", requestedQty: "750", unit: "ML" },
            { itemId: "item-lime", requestedQty: "200", unit: "G" },
          ],
        }),
      },
      location: {
        findUnique: vi.fn().mockResolvedValue({
          id: "loc-tay-kitchen",
          name: "Tayiba Kitchen",
          outletId: "outlet-tay",
        }),
      },
      item: {
        findMany: vi.fn().mockResolvedValue([
          { id: "item-gin", name: "Gin - Strettons", code: "GIN-1", baseUnit: "ML" },
          { id: "item-lime", name: "Limes", code: "LIME-1", baseUnit: "G" },
        ]),
      },
      alertEvent: { create: createAlert },
      auditEvent: { create: createAudit },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
      role: {
        findMany: vi.fn().mockResolvedValue([
          { id: "r-ceo", code: "CEO", name: "CEO / MD" },
          { id: "r-coo", code: "COO", name: "COO / GM" },
        ]),
      },
      auditEvent: { findFirst: vi.fn().mockResolvedValue(null) },
      userRole: { groupBy: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as Parameters<typeof escalateRequisitionShortage>[3];

    const res = await escalateRequisitionShortage(
      "pr-short-1",
      {
        requestId: "esc-req-777",
        itemIds: ["item-gin"],
        note: "Supplier out of stock today",
      },
      skAuth,
      mockDb,
    );

    expect(res.statusCode).toBe(201);
    expect(res.body).toMatchObject({
      requisitionNumber: "REQ-777",
      recipientRoleCodes: ["CEO", "COO"],
      recipientRoleNames: ["CEO / MD", "COO / GM"],
      reportedItemCount: 1,
    });
    expect(createAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          alertType: "PROCUREMENT_ESCALATION",
          severity: "CRITICAL",
          entityType: "PurchaseRequisition",
          entityId: "pr-short-1",
          message: expect.stringContaining("Gin - Strettons"),
        }),
      }),
    );
    expect(createAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "REQUISITION_ESCALATED_TO_MANAGEMENT",
        }),
      }),
    );
  });
});
