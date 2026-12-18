import { Decimal } from "@oysta/shared";
import { describe, expect, it, vi } from "vitest";
import type { AuthContext } from "../auth/auth.service.js";
import { postStockBreakdown, postTransfer } from "./inventory.service.js";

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
});
