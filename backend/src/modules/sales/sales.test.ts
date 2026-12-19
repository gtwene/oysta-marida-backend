import { Decimal } from "@oysta/shared";
import { describe, expect, it, vi } from "vitest";
import type { AuthContext } from "../auth/auth.service.js";
import { computeMagajiaPack, evaluatePotControl } from "../magajia/magajia.service.js";
import { evaluateCostGap } from "../reconciliation/reconciliation.service.js";
import { classifyMenuEngineering } from "../reporting/menu-engineering.service.js";
import { computeSaleLineSnapshot, submitDailySalesReport } from "./sales.service.js";

describe("R2: Sales Close (T05), Magajia (T06), Reconciliation & Menu Engineering", () => {
  it("T05: 10 sold at GHS 75 net with frozen cost GHS 30 -> standard GP GHS 450; uncosted flagged", () => {
    const snap = computeSaleLineSnapshot({
      variantId: "v-1",
      quantitySold: "10",
      netRevenue: "750.00",
      unitStandardCost: "30.00",
    });
    expect(snap.isUncosted).toBe(false);
    expect(snap.frozenTotalCost).toBe("300.00");
    expect(snap.standardGp).toBe("450.00");

    const uncosted = computeSaleLineSnapshot({
      variantId: "v-2",
      quantitySold: "5",
      netRevenue: "250.00",
      unitStandardCost: null,
    });
    expect(uncosted.isUncosted).toBe(true);
    expect(uncosted.standardGp).toBeNull();
  });

  it("T06: Magajia pack math (5.60 + 2.50 + 7.00 + 1.50 = 16.60, net 24 -> GP 7.40, 30.83%)", () => {
    const pack = computeMagajiaPack({
      components: [
        { name: "Waakye", cost: "5.60", price: "10.00" },
        { name: "Egg", cost: "2.50", price: "4.00" },
        { name: "Chicken", cost: "7.00", price: "10.00" },
      ],
      packagingCost: "1.50",
    });
    expect(pack.totalCost).toBe("16.60");
    expect(pack.netPrice).toBe("24.00");
    expect(pack.gp).toBe("7.40");
    expect(pack.gpPct).toBe("30.83");
    expect(pack.belowMinMargin).toBe(true); // 7.40 < 12.00
  });

  it("flags pot control below 95% and cost gap above 1.5 / 3.0 points", () => {
    const pot = evaluatePotControl({
      batchesCooked: "2",
      batchYield: "15000",
      portionSize: "300",
      actualPortionsSold: "90", // expected 100 -> 90%
    });
    expect(pot.yieldPct).toBe("90.00");
    expect(pot.isFlagged).toBe(true);

    const gap = evaluateCostGap({
      netSales: "1000",
      actualCost: "590",
      theoreticalCost: "550",
    });
    expect(gap.gapPctPoints).toBe("4.00");
    expect(gap.status).toBe("INVESTIGATE");
  });

  it("classifies Menu Engineering STAR, PLOWHORSE, PUZZLE, DOG", () => {
    const res = classifyMenuEngineering([
      { productId: "1", productName: "Star Dish", unitsSold: 60, netPrice: 50, unitCost: 20 },
      { productId: "2", productName: "Dog Dish", unitsSold: 5, netPrice: 30, unitCost: 25, stockoutHours: 4 },
    ]);
    expect(res[0]?.menuClass).toBe("STAR");
    expect(res[1]?.menuClass).toBe("DOG");
    expect(res[1]?.stockoutConstrained).toBe(true);
  });

  it("deducts Sub-store 3 bar stock automatically for direct bottle sales and recipe cocktails", async () => {
    const auth: AuthContext = {
      userId: "00000000-0000-4000-8000-000000000099",
      username: "bar",
      fullName: "Bar Attendant",
      roles: ["BAR_ATTENDANT"],
      permissions: ["sales:create"],
      outletIds: ["outlet-hooch"],
      locationIds: ["loc-hooch-bar"],
      hasGlobalScope: false,
    };
    const balances = new Map<string, { id: string; bookQty: string; usableQty: string; avgUnitCost: string }>([
      ["item-beer:loc-hooch-bar", { id: "bal-beer", bookQty: "24.000000", usableQty: "24.000000", avgUnitCost: "10.00000000" }],
      ["item-gin:loc-hooch-bar", { id: "bal-gin", bookQty: "750.000000", usableQty: "750.000000", avgUnitCost: "0.20000000" }],
    ]);

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      salesReport: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async ({ data }: { data: { id: string; lines: { create: unknown[] } } }) => ({
          ...data,
          lines: data.lines.create,
        })),
      },
      productVariant: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "var-beer",
            product: { id: "prod-beer", code: "DR-CLUB", name: "Club beer 625ml", stockMode: "STOCKED_FINISHED", recipes: [] },
          },
          {
            id: "var-cocktail",
            product: {
              id: "prod-gt",
              code: "C-GT",
              name: "Gin & Tonic",
              stockMode: "RAW_CONSUMPTION",
              recipes: [
                {
                  versions: [
                    {
                      batchYieldQty: "1",
                      lines: [{ itemId: "item-gin", subRecipeId: null, quantity: "50" }],
                    },
                  ],
                },
              ],
            },
          },
        ]),
      },
      recipe: { findMany: vi.fn().mockResolvedValue([]) },
      item: {
        findMany: vi.fn().mockResolvedValue([
          { id: "item-beer", code: "DR-CLUB", name: "Club beer 625ml" },
          { id: "item-gin", code: "GIN-STD", name: "Gin" },
        ]),
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          code: where.id === "item-beer" ? "DR-CLUB" : "GIN-STD",
          baseUnit: where.id === "item-beer" ? "PIECE" : "ML",
          isActive: true,
        })),
      },
      location: {
        findUnique: vi.fn().mockResolvedValue({ id: "loc-hooch-bar", code: "HOOCH-BAR", isActive: true, allowNegativeStock: false }),
      },
      stockBalance: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { itemId_locationId: { itemId: string; locationId: string } } }) => {
          return balances.get(`${where.itemId_locationId.itemId}:${where.itemId_locationId.locationId}`) ?? null;
        }),
        create: vi.fn(),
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
    } as unknown as Parameters<typeof submitDailySalesReport>[2];

    const res = await submitDailySalesReport(
      {
        requestId: "0194-sales-bar-deduct-01",
        outletId: "outlet-hooch",
        locationId: "loc-hooch-bar",
        businessDate: "2027-01-06",
        shift: "PM",
        channel: "BAR",
        reportRef: "POS-BAR-001",
        reportedTotal: "240.00",
        lines: [
          { variantId: "var-beer", quantitySold: "3", netRevenue: "90.00", unitStandardCost: "10.00" },
          { variantId: "var-cocktail", quantitySold: "2", netRevenue: "150.00", unitStandardCost: "20.00" },
        ],
      },
      auth,
      mockDb,
    );

    expect(res.statusCode).toBe(201);
    const body = res.body as { deductedItemsCount: number; unmappedProducts: string[] };
    expect(body.deductedItemsCount).toBe(2);
    expect(body.unmappedProducts).toHaveLength(0);
    // 24 - 3 beers = 21 bottles
    expect(new Decimal(balances.get("item-beer:loc-hooch-bar")!.bookQty).toNumber()).toBe(21);
    // 750 - (2 * 50ml) = 650 ml gin
    expect(new Decimal(balances.get("item-gin:loc-hooch-bar")!.bookQty).toNumber()).toBe(650);
  });
});
