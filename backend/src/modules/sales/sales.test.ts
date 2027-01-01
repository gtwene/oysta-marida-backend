import { Decimal, ErrorCode } from "@oysta/shared";
import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../lib/errors.js";
import type { AuthContext } from "../auth/auth.service.js";
import { computeMagajiaPack, evaluatePotControl } from "../magajia/magajia.service.js";
import { evaluateCostGap } from "../reconciliation/reconciliation.service.js";
import { classifyMenuEngineering } from "../reporting/menu-engineering.service.js";
import { computeSaleLineSnapshot, listSalesCatalog, submitDailySalesReport } from "./sales.service.js";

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

  it("resolves default HOOCH/HOOCH-BAR scope for unscoped BAR_ATTENDANT and merges parent TAY bottled drinks without duplicates", async () => {
    const barAuth: AuthContext = {
      userId: "bar-user-1",
      username: "bar.attendant",
      fullName: "Godfrey Kwame Twene",
      roles: ["BAR_ATTENDANT"],
      permissions: ["sales:create", "counts:create", "availability:read"],
      outletIds: [],
      locationIds: [],
      hasGlobalScope: false,
    };

    const mockDb = {
      outlet: {
        findFirst: vi.fn().mockResolvedValue({ id: "outlet-hooch" }),
        findMany: vi.fn().mockResolvedValue([
          { id: "outlet-tay", code: "TAY", name: "Tayiba", parentOutletId: null },
          { id: "outlet-hooch", code: "HOOCH", name: "Hooch Bar & Cocktails", parentOutletId: "outlet-tay" },
        ]),
      },
      location: {
        findMany: vi.fn().mockResolvedValue([{ id: "loc-hooch-bar", outletId: "outlet-hooch" }]),
      },
      product: {
        findMany: vi.fn().mockImplementation(async ({ where }: { where: { outletId?: { in?: string[] } } }) => {
          const ids = where.outletId?.in ?? [];
          if (ids.includes("outlet-hooch")) {
            return [
              {
                id: "p-mojito",
                code: "HOO-C01",
                name: "Mojito",
                category: "Cocktail",
                outletId: "outlet-hooch",
                saleUnit: "glass",
                stockMode: "RAW_CONSUMPTION",
                variants: [{ id: "v-mojito", code: "HOO-C01-STD", name: "Standard", prices: [{ netPrice: "65.00", grossPrice: "65.00" }] }],
                recipes: [
                  {
                    recipeType: "BEVERAGE",
                    versions: [{ id: "rv-mojito", lines: [{ itemId: "item-rum", quantity: "50", unit: "ml", isOptionalGarnish: false }] }],
                  },
                ],
              },
              {
                id: "p-water-hooch",
                code: "HOOCH-WATER",
                name: "Bottled water 500ml",
                category: "Drinks - Bottled",
                outletId: "outlet-hooch",
                saleUnit: "bottle",
                stockMode: "STOCKED_FINISHED",
                variants: [{ id: "v-water-hooch", code: "HOOCH-WATER-STD", name: "Bottle", prices: [{ netPrice: "15.00", grossPrice: "15.00" }] }],
                recipes: [],
              },
            ];
          }
          if (ids.includes("outlet-tay")) {
            return [
              {
                id: "p-water-tay",
                code: "DRK-BTL-05",
                name: "Bottled water 500ml",
                category: "Drinks - Bottled",
                outletId: "outlet-tay",
                saleUnit: "bottle",
                stockMode: "STOCKED_FINISHED",
                variants: [{ id: "v-water-tay", code: "DRK-BTL-05-STD", name: "Bottle", prices: [{ netPrice: "10.00", grossPrice: "10.00" }] }],
                recipes: [],
              },
              {
                id: "p-club-tay",
                code: "DRK-BTL-03",
                name: "Club beer 625ml",
                category: "Drinks - Bottled",
                outletId: "outlet-tay",
                saleUnit: "bottle",
                stockMode: "STOCKED_FINISHED",
                variants: [{ id: "v-club-tay", code: "DRK-BTL-03-STD", name: "Bottle", prices: [{ netPrice: "25.00", grossPrice: "25.00" }] }],
                recipes: [],
              },
              {
                id: "p-jollof-tay",
                code: "TAY-01",
                name: "Chicken Jollof",
                category: "Main Dish",
                outletId: "outlet-tay",
                saleUnit: "plate",
                stockMode: "RAW_CONSUMPTION",
                variants: [{ id: "v-jollof", code: "TAY-01-STD", name: "Standard", prices: [{ netPrice: "80.00", grossPrice: "80.00" }] }],
                recipes: [],
              },
            ];
          }
          return [];
        }),
      },
      item: {
        findMany: vi.fn().mockResolvedValue([{ id: "item-rum", name: "White Rum", baseUnit: "ML" }]),
      },
    } as unknown as Parameters<typeof listSalesCatalog>[2];

    const catalog = await listSalesCatalog(undefined, barAuth, mockDb);
    const names = catalog.map((p) => p.name);
    expect(names).toContain("Mojito");
    expect(names).toContain("Club beer 625ml");
    expect(names).not.toContain("Chicken Jollof");
    // No duplicate Bottled water 500ml — Hooch price (15.00) wins over Tayiba (10.00)
    const waters = catalog.filter((p) => p.name === "Bottled water 500ml");
    expect(waters).toHaveLength(1);
    expect(waters[0]?.variants[0]?.netPrice).toBe("15.00");
    expect(catalog.find((p) => p.name === "Club beer 625ml")?.inheritedFromParent).toBe(true);
    expect(catalog.find((p) => p.name === "Mojito")?.recipeIngredients[0]?.itemName).toBe("White Rum");
  });

  it("computes and freezes server-side standard cost and scales GLS175 / SHOT30 beverage deductions", async () => {
    const auth: AuthContext = {
      userId: "bar-user-2",
      username: "bar",
      fullName: "Bar Attendant",
      roles: ["BAR_ATTENDANT"],
      permissions: ["sales:create"],
      outletIds: ["outlet-hooch"],
      locationIds: ["loc-hooch-bar"],
      hasGlobalScope: false,
    };
    const balances = new Map<string, { id: string; bookQty: string; usableQty: string; avgUnitCost: string }>([
      ["item-wine:loc-hooch-bar", { id: "bal-wine", bookQty: "10.000000", usableQty: "10.000000", avgUnitCost: "120.00000000" }],
      ["item-vodka:loc-hooch-bar", { id: "bal-vodka", bookQty: "750.000000", usableQty: "750.000000", avgUnitCost: "0.40000000" }],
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
            id: "v-wine-gls",
            code: "DRK-WINE-01-GLS175",
            product: {
              id: "p-wine",
              code: "DRK-WINE-01",
              name: "House Red Wine",
              recipes: [
                {
                  recipeType: "BEVERAGE",
                  versions: [
                    {
                      id: "rv-wine",
                      batchYieldQty: "1",
                      saleableUnits: "1",
                      lines: [{ itemId: "item-wine", subRecipeId: null, quantity: "1", unit: "piece", isOptionalGarnish: false }],
                    },
                  ],
                },
              ],
            },
          },
          {
            id: "v-vodka-shot",
            code: "DRK-SPR-01-SHOT30",
            product: {
              id: "p-vodka",
              code: "DRK-SPR-01",
              name: "Vodka",
              recipes: [
                {
                  recipeType: "BEVERAGE",
                  versions: [
                    {
                      id: "rv-vodka",
                      batchYieldQty: "1",
                      saleableUnits: "1",
                      lines: [{ itemId: "item-vodka", subRecipeId: null, quantity: "750", unit: "ml", isOptionalGarnish: false }],
                    },
                  ],
                },
              ],
            },
          },
        ]),
      },
      recipe: { findMany: vi.fn().mockResolvedValue([]) },
      costVersion: {
        findMany: vi.fn().mockResolvedValue([
          { itemId: "item-wine", unitCostPerBase: "120.00000000" },
          { itemId: "item-vodka", unitCostPerBase: "0.40000000" },
        ]),
      },
      item: {
        findMany: vi.fn().mockResolvedValue([
          { id: "item-wine", code: "DR-WINE", name: "House Red Wine" },
          { id: "item-vodka", code: "VODKA", name: "Vodka" },
        ]),
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          code: where.id === "item-wine" ? "DR-WINE" : "VODKA",
          baseUnit: where.id === "item-wine" ? "PIECE" : "ML",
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
        requestId: "0194-sales-bar-cost-02",
        outletId: "outlet-hooch",
        locationId: "loc-hooch-bar",
        businessDate: "2027-01-07",
        shift: "PM",
        channel: "BAR",
        reportRef: "BAR-TEST-002",
        reportedTotal: "180.00",
        lines: [
          { variantId: "v-wine-gls", quantitySold: "2", netRevenue: "120.00", unitStandardCost: null },
          { variantId: "v-vodka-shot", quantitySold: "2", netRevenue: "60.00", unitStandardCost: null },
        ],
      },
      auth,
      mockDb,
    );

    expect(res.statusCode).toBe(201);
    const body = res.body as {
      uncostedLines: number;
      report: {
        lines: Array<{
          variantId: string;
          recipeVersionId: string | null;
          isUncosted: boolean;
          frozenUnitCost: string | null;
          frozenTotalCost: string | null;
        }>;
      };
    };
    expect(body.uncostedLines).toBe(0);
    const wineLine = body.report.lines.find((l) => l.variantId === "v-wine-gls")!;
    // 175/750 * 120 = 28.00 per glass; 2 glasses = 56.00
    expect(wineLine.isUncosted).toBe(false);
    expect(wineLine.recipeVersionId).toBe("rv-wine");
    expect(Number(wineLine.frozenUnitCost)).toBeCloseTo(28, 5);
    expect(wineLine.frozenTotalCost).toBe("56.00");

    const vodkaLine = body.report.lines.find((l) => l.variantId === "v-vodka-shot")!;
    // 30ml * 0.40 = 12.00 per shot; 2 shots = 24.00
    expect(vodkaLine.isUncosted).toBe(false);
    expect(vodkaLine.recipeVersionId).toBe("rv-vodka");
    expect(Number(vodkaLine.frozenUnitCost)).toBeCloseTo(12, 5);
    expect(vodkaLine.frozenTotalCost).toBe("24.00");

    // 10 - (2 * 175/750) = 9.533333 bottles remaining
    expect(new Decimal(balances.get("item-wine:loc-hooch-bar")!.bookQty).toNumber()).toBeCloseTo(9.533333, 5);
    // 750 - (2 * 30ml) = 690 ml vodka remaining
    expect(new Decimal(balances.get("item-vodka:loc-hooch-bar")!.bookQty).toNumber()).toBe(690);
  });

  it("listSalesCatalog marks variants out of stock with missingIngredients, ignores optional garnish at 0, and calculates availableServings", async () => {
    const auth: AuthContext = {
      userId: "admin-1",
      username: "admin",
      fullName: "Admin",
      roles: ["ADMIN"],
      permissions: ["sales:create"],
      outletIds: [],
      locationIds: [],
      hasGlobalScope: true,
    };

    const mockDb = {
      outlet: {
        findMany: vi.fn().mockResolvedValue([
          { id: "outlet-tay", code: "TAY", name: "Tayiba", parentOutletId: null },
        ]),
      },
      location: {
        findMany: vi.fn().mockResolvedValue([
          { id: "loc-tay-k", code: "TAY-KITCHEN", name: "Tayiba Kitchen", outletId: "outlet-tay", stockStage: "SUB_STORE_3_OPERATING" },
        ]),
      },
      product: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "p-jollof",
            code: "TAY-01",
            name: "Chicken Jollof",
            category: "Main",
            outletId: "outlet-tay",
            saleUnit: "plate",
            stockMode: "RAW_CONSUMPTION",
            variants: [{ id: "v-jollof", code: "TAY-01-STD", name: "Standard", prices: [{ netPrice: "80.00", grossPrice: "80.00" }] }],
            recipes: [
              {
                recipeType: "DISH",
                versions: [
                  {
                    id: "rv-jollof",
                    batchYieldQty: "1",
                    lines: [
                      { itemId: "item-rice", subRecipeId: null, quantity: "200", unit: "g", isOptionalGarnish: false },
                      { itemId: "item-chicken", subRecipeId: null, quantity: "150", unit: "g", isOptionalGarnish: false },
                      { itemId: "item-parsley", subRecipeId: null, quantity: "5", unit: "g", isOptionalGarnish: true },
                    ],
                  },
                ],
              },
            ],
          },
          {
            id: "p-fried-rice",
            code: "TAY-02",
            name: "Plain Rice",
            category: "Main",
            outletId: "outlet-tay",
            saleUnit: "plate",
            stockMode: "RAW_CONSUMPTION",
            variants: [{ id: "v-plain", code: "TAY-02-STD", name: "Standard", prices: [{ netPrice: "40.00", grossPrice: "40.00" }] }],
            recipes: [
              {
                recipeType: "DISH",
                versions: [
                  {
                    id: "rv-plain",
                    batchYieldQty: "1",
                    lines: [
                      { itemId: "item-rice", subRecipeId: null, quantity: "200", unit: "g", isOptionalGarnish: false },
                      { itemId: "item-parsley", subRecipeId: null, quantity: "5", unit: "g", isOptionalGarnish: true },
                    ],
                  },
                ],
              },
            ],
          },
        ]),
      },
      recipe: { findMany: vi.fn().mockResolvedValue([]) },
      item: {
        findMany: vi.fn().mockResolvedValue([
          { id: "item-rice", code: "RICE", name: "Jasmine Rice", baseUnit: "G" },
          { id: "item-chicken", code: "CHKN", name: "Chicken", baseUnit: "G" },
          { id: "item-parsley", code: "PRSLY", name: "Parsley", baseUnit: "G" },
        ]),
      },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([
          { itemId: "item-rice", locationId: "loc-tay-k", usableQty: "1050.000000" }, // 5 servings of 200g
          { itemId: "item-chicken", locationId: "loc-tay-k", usableQty: "0.000000" }, // out of stock!
          { itemId: "item-parsley", locationId: "loc-tay-k", usableQty: "0.000000" }, // optional garnish -> ignored
        ]),
      },
    } as unknown as Parameters<typeof listSalesCatalog>[2];

    const catalog = await listSalesCatalog("outlet-tay", auth, mockDb, "loc-tay-k");
    const jollof = catalog.find((p) => p.id === "p-jollof")!.variants[0]!;
    expect(jollof.isOutOfStock).toBe(true);
    expect(jollof.availableServings).toBe(0);
    expect(jollof.stockLocationId).toBe("loc-tay-k");
    expect(jollof.missingIngredients).toHaveLength(1);
    expect(jollof.missingIngredients[0]).toMatchObject({
      itemId: "item-chicken",
      itemName: "Chicken",
      baseUnit: "G",
      requiredPerServing: "150",
      availableQty: "0",
      shortageQty: "150",
    });

    const plainRice = catalog.find((p) => p.id === "p-fried-rice")!.variants[0]!;
    expect(plainRice.isOutOfStock).toBe(false);
    expect(plainRice.availableServings).toBe(5);
    expect(plainRice.missingIngredients).toHaveLength(0);
  });

  it("submitDailySalesReport rejects with 400 INSUFFICIENT_STOCK listing all missing ingredients and writes no report or ledger rows", async () => {
    const auth: AuthContext = {
      userId: "cashier-1",
      username: "cashier",
      fullName: "Cashier",
      roles: ["CASHIER"],
      permissions: ["sales:create"],
      outletIds: ["outlet-tay"],
      locationIds: ["loc-tay-k"],
      hasGlobalScope: false,
    };

    const salesReportCreate = vi.fn();
    const ledgerEventCreate = vi.fn();

    const mockTx = {
      idempotencyRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      salesReport: { findUnique: vi.fn().mockResolvedValue(null), create: salesReportCreate },
      productVariant: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "v-jollof",
            code: "TAY-01-STD",
            product: {
              id: "p-jollof",
              code: "TAY-01",
              name: "Chicken Jollof",
              recipes: [
                {
                  recipeType: "DISH",
                  versions: [
                    {
                      id: "rv-jollof",
                      batchYieldQty: "1",
                      lines: [
                        { itemId: "item-ginger", subRecipeId: null, quantity: "20", unit: "g", isOptionalGarnish: false },
                        { itemId: "item-chicken", subRecipeId: null, quantity: "150", unit: "g", isOptionalGarnish: false },
                        { itemId: "item-rice", subRecipeId: null, quantity: "200", unit: "g", isOptionalGarnish: false },
                      ],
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
          { id: "item-ginger", code: "GNG", name: "Ginger", baseUnit: "G" },
          { id: "item-chicken", code: "CHKN", name: "Chicken", baseUnit: "G" },
          { id: "item-rice", code: "RICE", name: "Jasmine Rice", baseUnit: "G" },
        ]),
      },
      location: {
        findUnique: vi.fn().mockResolvedValue({
          id: "loc-tay-k",
          code: "TAY-KITCHEN",
          isActive: true,
          allowNegativeStock: false,
        }),
      },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([
          { itemId: "item-ginger", usableQty: "0.000000" },
          { itemId: "item-chicken", usableQty: "100.000000" }, // need 300g for 2 plates
          { itemId: "item-rice", usableQty: "1000.000000" },
        ]),
      },
      ledgerEvent: { create: ledgerEventCreate },
      auditEvent: { create: vi.fn() },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof submitDailySalesReport>[2];

    let thrown: unknown = null;
    try {
      await submitDailySalesReport(
        {
          requestId: "0194-sales-oos-block-01",
          outletId: "outlet-tay",
          locationId: "loc-tay-k",
          deductStock: false, // Even if client sends false, locationId enforces stock check!
          businessDate: "2027-01-08",
          shift: "AM",
          channel: "DINE_IN",
          reportRef: "POS-OOS-001",
          reportedTotal: "160.00",
          lines: [
            { variantId: "v-jollof", quantitySold: "2", netRevenue: "160.00", unitStandardCost: "30.00" },
          ],
        },
        auth,
        mockDb,
      );
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(AppError);
    const appErr = thrown as AppError;
    expect(appErr.statusCode).toBe(400);
    expect(appErr.code).toBe(ErrorCode.INSUFFICIENT_STOCK);
    const details = appErr.details as {
      locationId: string;
      missingIngredients: Array<{ itemId: string; itemName: string; shortageQty: string }>;
    };
    expect(details.locationId).toBe("loc-tay-k");
    expect(details.missingIngredients).toHaveLength(2);
    expect(details.missingIngredients.map((m) => m.itemId).sort()).toEqual(["item-chicken", "item-ginger"]);
    expect(details.missingIngredients.find((m) => m.itemId === "item-chicken")?.shortageQty).toBe("200");
    expect(details.missingIngredients.find((m) => m.itemId === "item-ginger")?.shortageQty).toBe("40");
    expect(salesReportCreate).not.toHaveBeenCalled();
    expect(ledgerEventCreate).not.toHaveBeenCalled();
  });
});
