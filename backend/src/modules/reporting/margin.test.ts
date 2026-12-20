import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { updateVariantSellingPrice } from "../recipes/recipes.service.js";
import { computeExecutiveMargins, loadExecutiveMargins } from "./margin.service.js";

describe("Executive recipe margin & breakdown engine", () => {
  it("computes nested batch costs and applies item yield exactly once", () => {
    const rows = computeExecutiveMargins({
      outlets: [
        {
          id: "o-tay",
          code: "TAY",
          name: "Tayiba",
          pricingMethod: "COST_PLUS",
          targetCostPct: "35",
          minCashMargin: "0",
        },
      ],
      items: [
        { id: "i-tomato", code: "TOMATO", name: "Tomatoes", baseUnit: "G", effectiveUnitCost: "0.02", yieldFraction: "0.9" },
        { id: "i-rice", code: "RICE", name: "Long Grain Rice", baseUnit: "G", effectiveUnitCost: "0.026", yieldFraction: "1" },
        { id: "i-chicken", code: "CHICKEN", name: "Chicken", baseUnit: "G", effectiveUnitCost: "0.065", yieldFraction: "0.85" },
        { id: "i-pack", code: "PACK", name: "Takeaway Pack", baseUnit: "PIECE", effectiveUnitCost: "2.00", yieldFraction: "1" },
      ],
      recipes: [
        {
          id: "r-stew",
          code: "SR-STEW",
          name: "Tomato Stew",
          recipeType: "BATCH",
          productId: null,
          status: "DRAFT_SAMPLE",
          notes: null,
          batchYieldQty: "1000",
          saleableUnits: "1000",
          lines: [
            { id: "l1", itemId: "i-tomato", subRecipeId: null, quantity: "900", unit: "g", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false },
          ],
        },
        {
          id: "r-jollof",
          code: "SR-JOLLOF",
          name: "Jollof Base",
          recipeType: "BATCH",
          productId: null,
          status: "DRAFT_SAMPLE",
          notes: null,
          batchYieldQty: "1000",
          saleableUnits: "1000",
          lines: [
            { id: "l2", itemId: null, subRecipeId: "r-stew", quantity: "500", unit: "g", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false },
            { id: "l3", itemId: "i-rice", subRecipeId: null, quantity: "500", unit: "g", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false },
          ],
        },
        {
          id: "r-dish",
          code: "RCP-TAY-01",
          name: "Jollof & Chicken",
          recipeType: "DISH",
          productId: "p-1",
          status: "DRAFT_SAMPLE",
          notes: null,
          batchYieldQty: "1",
          saleableUnits: "1",
          lines: [
            { id: "l4", itemId: null, subRecipeId: "r-jollof", quantity: "400", unit: "g", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false },
            { id: "l5", itemId: "i-chicken", subRecipeId: null, quantity: "300", unit: "g", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false },
            { id: "l6", itemId: "i-pack", subRecipeId: null, quantity: "1", unit: "piece", prepYieldFraction: "1", isPackaging: true, isOptionalGarnish: false },
          ],
        },
      ],
      products: [
        {
          id: "p-1",
          code: "TAY-01",
          outletId: "o-tay",
          name: "Jollof & Chicken",
          category: "Main",
          isSample: true,
          variants: [{ id: "v-1", code: "TAY-01-STD", name: "Standard", netPrice: "100" }],
        },
      ],
    });

    // SR-STEW: 900 * (0.02/0.9) = 20 => 0.02/g
    // SR-JOLLOF: 500 * 0.02 + 500 * 0.026 = 10 + 13 = 23 => 0.023/g
    // Dish ing: 400 * 0.023 + 300 * (0.065/0.85) = 9.2 + 22.941176 = 32.14
    // Pack: 2.00 => Total: 34.14, GP: 65.86, GP%: 65.86%
    expect(rows).toHaveLength(1);
    const r = rows[0]!;
    expect(r.outlet).toBe("TAY");
    expect(r.ingredientCostGhs).toBe("32.14");
    expect(r.packagingCostGhs).toBe("2.00");
    expect(r.totalCostGhs).toBe("34.14");
    expect(r.gpPerUnitGhs).toBe("65.86");
    expect(r.gpPct).toBe("65.86");
    expect(r.status).toBe("OK");
    expect(r.recipeLines[0]?.subLines).toHaveLength(2);
    expect(r.recipeLines[0]?.subLines?.[0]?.subLines).toHaveLength(1);
  });

  it("forces UNCOSTED when a required ingredient has no cost (never fabricates zero)", () => {
    const rows = computeExecutiveMargins({
      outlets: [{ id: "o-h", code: "HOOCH", name: "Hooch", pricingMethod: "COST_PLUS", targetCostPct: "35", minCashMargin: "0" }],
      items: [
        { id: "i-vodka", code: "VODKA", name: "Vodka", baseUnit: "ML", effectiveUnitCost: "0.20", yieldFraction: "1" },
        { id: "i-syrup", code: "SYRUP", name: "Blue Curacao Syrup", baseUnit: "ML", effectiveUnitCost: null, yieldFraction: "1" },
      ],
      recipes: [
        {
          id: "r-c",
          code: "RCP-C1",
          name: "Blue Lagoon",
          recipeType: "BEVERAGE",
          productId: "p-c",
          status: "DRAFT_SAMPLE",
          notes: "Highball",
          batchYieldQty: "1",
          saleableUnits: "1",
          lines: [
            { id: "l1", itemId: "i-vodka", subRecipeId: null, quantity: "50", unit: "ml", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false },
            { id: "l2", itemId: "i-syrup", subRecipeId: null, quantity: "25", unit: "ml", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false },
          ],
        },
      ],
      products: [
        {
          id: "p-c",
          code: "HOO-C015",
          outletId: "o-h",
          name: "Blue Lagoon",
          category: "Cocktail",
          isSample: true,
          variants: [{ id: "v-c", code: "HOO-C015-STD", name: "Standard", netPrice: "80" }],
        },
      ],
    });

    const r = rows[0]!;
    expect(r.status).toBe("UNCOSTED");
    expect(r.ingredientCostGhs).toBeNull();
    expect(r.totalCostGhs).toBeNull();
    expect(r.gpPerUnitGhs).toBeNull();
    expect(r.missingCostItems).toContain("Blue Curacao Syrup");
  });

  it("allows optional uncosted garnish without blocking core cocktail cost or fabricating zero", () => {
    const rows = computeExecutiveMargins({
      outlets: [{ id: "o-h", code: "HOOCH", name: "Hooch", pricingMethod: "COST_PLUS", targetCostPct: "35", minCashMargin: "0" }],
      items: [
        { id: "i-vodka", code: "VODKA", name: "Vodka", baseUnit: "ML", effectiveUnitCost: "0.20", yieldFraction: "1" },
        { id: "i-cherry", code: "CHERRY", name: "Maraschino Cherry", baseUnit: "PIECE", effectiveUnitCost: null, yieldFraction: "1" },
      ],
      recipes: [
        {
          id: "r-c",
          code: "RCP-C2",
          name: "Vodka Neat",
          recipeType: "BEVERAGE",
          productId: "p-c",
          status: "DRAFT_SAMPLE",
          notes: null,
          batchYieldQty: "1",
          saleableUnits: "1",
          lines: [
            { id: "l1", itemId: "i-vodka", subRecipeId: null, quantity: "50", unit: "ml", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false },
            { id: "l2", itemId: "i-cherry", subRecipeId: null, quantity: "1", unit: "piece", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: true },
          ],
        },
      ],
      products: [
        {
          id: "p-c",
          code: "HOO-C2",
          outletId: "o-h",
          name: "Vodka Neat",
          category: "Cocktail",
          isSample: true,
          variants: [{ id: "v-c", code: "HOO-C2-STD", name: "Standard", netPrice: "50" }],
        },
      ],
    });

    const r = rows[0]!;
    expect(r.status).toBe("CHECK"); // 10/50 = 20% < (35% - 10%)
    expect(r.totalCostGhs).toBe("10.00");
    expect(r.gpPerUnitGhs).toBe("40.00");
    expect(r.gpPct).toBe("80.00");
    const garnish = r.recipeLines.find((l) => l.code === "CHERRY");
    expect(garnish?.costStatus).toBe("UNCOSTED");
    expect(garnish?.lineCostGhs).toBeNull();
  });

  it("scales beverage multi-variants (-GLS, -SHOT, -BTL) correctly", () => {
    const rows = computeExecutiveMargins({
      outlets: [{ id: "o-h", code: "HOOCH", name: "Hooch", pricingMethod: "COST_PLUS", targetCostPct: "35", minCashMargin: "0" }],
      items: [
        { id: "i-wine", code: "DR-WINE", name: "House Red 750ml", baseUnit: "PIECE", effectiveUnitCost: "150", yieldFraction: "1" },
        { id: "i-vodka", code: "VODKA", name: "Vodka 750ml", baseUnit: "ML", effectiveUnitCost: "0.20", yieldFraction: "1" },
      ],
      recipes: [
        {
          id: "r-w",
          code: "RCP-W",
          name: "House Red",
          recipeType: "BEVERAGE",
          productId: "p-w",
          status: "DRAFT_SAMPLE",
          notes: null,
          batchYieldQty: "1",
          saleableUnits: "1",
          lines: [{ id: "lw", itemId: "i-wine", subRecipeId: null, quantity: "1", unit: "piece", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false }],
        },
        {
          id: "r-v",
          code: "RCP-V",
          name: "Vodka",
          recipeType: "BEVERAGE",
          productId: "p-v",
          status: "DRAFT_SAMPLE",
          notes: null,
          batchYieldQty: "1",
          saleableUnits: "1",
          lines: [{ id: "lv", itemId: "i-vodka", subRecipeId: null, quantity: "30", unit: "ml", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false }],
        },
      ],
      products: [
        {
          id: "p-w",
          code: "DRK-WINE-01",
          outletId: "o-h",
          name: "House Red",
          category: "Drinks - Wine",
          isSample: true,
          variants: [
            { id: "vw1", code: "DRK-WINE-01-BTL", name: "Bottle (750ml)", netPrice: "400" },
            { id: "vw2", code: "DRK-WINE-01-GLS", name: "Glass (175ml)", netPrice: "100" },
          ],
        },
        {
          id: "p-v",
          code: "DRK-SPR-01",
          outletId: "o-h",
          name: "Vodka",
          category: "Drinks - Spirits",
          isSample: true,
          variants: [
            { id: "vv1", code: "DRK-SPR-01-SHOT", name: "Shot (30ml)", netPrice: "30" },
            { id: "vv2", code: "DRK-SPR-01-BTL", name: "Whole Bottle", netPrice: "450" },
          ],
        },
      ],
    });

    const wineBtl = rows.find((r) => r.code === "DRK-WINE-01-BTL")!;
    const wineGls = rows.find((r) => r.code === "DRK-WINE-01-GLS")!;
    const vodkaShot = rows.find((r) => r.code === "DRK-SPR-01-SHOT")!;
    const vodkaBtl = rows.find((r) => r.code === "DRK-SPR-01-BTL")!;

    expect(wineBtl.totalCostGhs).toBe("150.00");
    expect(wineGls.totalCostGhs).toBe("35.00"); // 150 * 175 / 750
    expect(vodkaShot.totalCostGhs).toBe("6.00"); // 30 * 0.20
    expect(vodkaBtl.totalCostGhs).toBe("150.00"); // 750 * 0.20
  });

  it("shows computed totalCost and suggestedPrice when selling price is 0 while staying UNCOSTED", () => {
    const rows = computeExecutiveMargins({
      outlets: [{ id: "o-h", code: "HOOCH", name: "Hooch", pricingMethod: "COST_PLUS", targetCostPct: "35", minCashMargin: "0" }],
      items: [{ id: "i-rum", code: "RUM", name: "Rum", baseUnit: "ML", effectiveUnitCost: "0.20", yieldFraction: "1" }],
      recipes: [
        {
          id: "r-m",
          code: "RCP-M",
          name: "Mojito",
          recipeType: "BEVERAGE",
          productId: "p-m",
          status: "DRAFT_SAMPLE",
          notes: null,
          batchYieldQty: "1",
          saleableUnits: "1",
          lines: [{ id: "l1", itemId: "i-rum", subRecipeId: null, quantity: "50", unit: "ml", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false }],
        },
      ],
      products: [
        {
          id: "p-m",
          code: "HOO-C001",
          outletId: "o-h",
          name: "Mojito",
          category: "Cocktail",
          isSample: true,
          variants: [{ id: "v-m", code: "HOO-C001-STD", name: "Standard", netPrice: "0" }],
        },
      ],
    });

    const r = rows[0]!;
    expect(r.status).toBe("UNCOSTED");
    expect(r.totalCostGhs).toBe("10.00");
    expect(r.gpPerUnitGhs).toBeNull();
    expect(r.gpPct).toBeNull();
    expect(r.suggestedPriceGhs).toBe("29.00"); // ceil(10 / 0.35)
    expect(r.missingCostItems).toContain("Selling price not set yet");
  });

  it("prefers newer MANUAL_EDIT / MANUAL_ADJUSTMENT CostVersion over older StockBalance.avgUnitCost", async () => {
    const olderBalTime = new Date("2026-12-01T10:00:00.000Z");
    const newerCostTime = new Date("2026-12-19T12:00:00.000Z");

    const mockDb = {
      outlet: {
        findMany: vi.fn().mockResolvedValue([
          { id: "o-h", code: "HOOCH", name: "Hooch", pricingMethod: "COST_PLUS", targetCostPct: "35", minCashMargin: "0" },
        ]),
      },
      product: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "p-1",
            code: "HOO-C1",
            outletId: "o-h",
            name: "Rum Shot",
            category: "Cocktail",
            isSample: false,
            variants: [{ id: "v-1", code: "HOO-C1-STD", name: "Standard", prices: [{ netPrice: "60" }] }],
          },
        ]),
      },
      recipe: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "r-1",
            code: "RCP-HOO-C1",
            name: "Rum Shot",
            recipeType: "BEVERAGE",
            productId: "p-1",
            versions: [
              {
                status: "DRAFT",
                notes: null,
                batchYieldQty: "1",
                saleableUnits: "1",
                lines: [
                  { id: "l-1", itemId: "i-rum", subRecipeId: null, quantity: "50", unit: "ml", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false },
                ],
              },
            ],
          },
        ]),
      },
      item: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "i-rum",
            code: "RUM",
            name: "White Rum",
            baseUnit: "ML",
            stockBalances: [{ bookQty: "750", avgUnitCost: "0.20", lastEventAt: olderBalTime }],
          },
        ]),
      },
      costVersion: {
        findMany: vi.fn().mockResolvedValue([
          { itemId: "i-rum", unitCostPerBase: "0.40", source: "MANUAL_EDIT", createdAt: newerCostTime },
        ]),
      },
      yieldRecord: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      auditEvent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaClient;

    const rows = await loadExecutiveMargins(mockDb);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.ingredientCostGhs).toBe("20.00"); // 50 * 0.40 (new manual unit cost)
    expect(rows[0]!.gpPerUnitGhs).toBe("40.00");
    expect(rows[0]!.gpPct).toBe("66.67");
  });

  it("versions selling price updates via updateVariantSellingPrice and records an audit event", async () => {
    const createPrice = vi.fn().mockResolvedValue({ id: "pv-new" });
    const createAudit = vi.fn().mockResolvedValue({ id: "aud-1" });
    const tx = {
      productVariant: {
        findUnique: vi.fn().mockResolvedValue({
          id: "var-1",
          productId: "prod-1",
          code: "HOO-C001-STD",
          product: { code: "HOO-C001", outletId: "o-h" },
          prices: [{ netPrice: "50.00" }],
        }),
      },
      productPriceVersion: { create: createPrice },
      auditEvent: { create: createAudit },
    };
    const mockDb = {
      $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
    } as unknown as PrismaClient;

    const result = await updateVariantSellingPrice(
      "var-1",
      { sellingPriceGhs: "75.50", reason: "Menu price review" },
      { userId: "u-1", username: "ceo", fullName: "CEO", roles: ["CEO"], permissions: ["*"], outletIds: [], locationIds: [], hasGlobalScope: true },
      mockDb,
    );

    expect(result.sellingPriceGhs).toBe("75.50");
    expect(createPrice).toHaveBeenCalledTimes(1);
    expect(createPrice.mock.calls[0]![0].data.netPrice).toBe("75.5");
    expect(createAudit).toHaveBeenCalledTimes(1);
    expect(createAudit.mock.calls[0]![0].data.action).toBe("PRODUCT_PRICE_UPDATED");
  });

  it("scales -GLS250, -DBL, -150ML, and -HALF pours and prices two outlets independently", () => {
    const rows = computeExecutiveMargins({
      outlets: [
        { id: "o-tay", code: "TAY", name: "Tayiba", pricingMethod: "COST_PLUS", targetCostPct: "35", minCashMargin: "0" },
        { id: "o-hwk", code: "HWK", name: "Hot Wok", pricingMethod: "COST_PLUS", targetCostPct: "35", minCashMargin: "0" },
        { id: "o-hooch", code: "HOOCH", name: "Hooch", pricingMethod: "COST_PLUS", targetCostPct: "35", minCashMargin: "0" },
      ],
      items: [
        { id: "i-water", code: "WATER", name: "Bottled Water", baseUnit: "PIECE", effectiveUnitCost: "5", yieldFraction: "1" },
        { id: "i-wine", code: "WINE", name: "Cabernet 750ml", baseUnit: "PIECE", effectiveUnitCost: "150", yieldFraction: "1" },
        { id: "i-gin", code: "GIN", name: "Gin 750ml", baseUnit: "ML", effectiveUnitCost: "0.20", yieldFraction: "1" },
      ],
      recipes: [
        {
          id: "r-w-tay",
          code: "RCP-WT",
          name: "Water",
          recipeType: "BEVERAGE",
          productId: "p-wt",
          status: "DRAFT",
          notes: null,
          batchYieldQty: "1",
          saleableUnits: "1",
          lines: [{ id: "lw1", itemId: "i-water", subRecipeId: null, quantity: "1", unit: "piece", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false }],
        },
        {
          id: "r-w-hwk",
          code: "RCP-WH",
          name: "Water",
          recipeType: "BEVERAGE",
          productId: "p-wh",
          status: "DRAFT",
          notes: null,
          batchYieldQty: "1",
          saleableUnits: "1",
          lines: [{ id: "lw2", itemId: "i-water", subRecipeId: null, quantity: "1", unit: "piece", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false }],
        },
        {
          id: "r-wine",
          code: "RCP-WN",
          name: "Cabernet",
          recipeType: "BEVERAGE",
          productId: "p-wine",
          status: "DRAFT",
          notes: null,
          batchYieldQty: "1",
          saleableUnits: "1",
          lines: [{ id: "lwn", itemId: "i-wine", subRecipeId: null, quantity: "1", unit: "piece", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false }],
        },
        {
          id: "r-gin",
          code: "RCP-GN",
          name: "Gin",
          recipeType: "BEVERAGE",
          productId: "p-gin",
          status: "DRAFT",
          notes: null,
          batchYieldQty: "1",
          saleableUnits: "1",
          lines: [{ id: "lgn", itemId: "i-gin", subRecipeId: null, quantity: "30", unit: "ml", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false }],
        },
      ],
      products: [
        { id: "p-wt", code: "W-TAY", outletId: "o-tay", name: "Bottled Water", category: "Drinks - Bottled", isSample: false, variants: [{ id: "vw-t", code: "W-TAY-STD", name: "Standard", netPrice: "10" }] },
        { id: "p-wh", code: "W-HWK", outletId: "o-hwk", name: "Bottled Water", category: "Drinks - Bottled", isSample: false, variants: [{ id: "vw-h", code: "W-HWK-STD", name: "Standard", netPrice: "20" }] },
        {
          id: "p-wine",
          code: "WN",
          outletId: "o-hooch",
          name: "Cabernet",
          category: "Drinks - Wine",
          isSample: false,
          variants: [
            { id: "vwn-250", code: "WN-GLS250", name: "Large Glass (250ml)", netPrice: "120" },
            { id: "vwn-150", code: "WN-150ML", name: "Tasting Glass (150ml)", netPrice: "80" },
            { id: "vwn-half", code: "WN-HALF", name: "Half Bottle", netPrice: "200" },
          ],
        },
        {
          id: "p-gin",
          code: "GN",
          outletId: "o-hooch",
          name: "Gin",
          category: "Drinks - Spirits",
          isSample: false,
          variants: [{ id: "vgn-dbl", code: "GN-DBL", name: "Double Shot (60ml)", netPrice: "60" }],
        },
      ],
    });

    const wTay = rows.find((r) => r.code === "W-TAY-STD")!;
    const wHwk = rows.find((r) => r.code === "W-HWK-STD")!;
    const wine250 = rows.find((r) => r.code === "WN-GLS250")!;
    const wine150 = rows.find((r) => r.code === "WN-150ML")!;
    const wineHalf = rows.find((r) => r.code === "WN-HALF")!;
    const ginDbl = rows.find((r) => r.code === "GN-DBL")!;

    expect(wTay.gpPerUnitGhs).toBe("5.00");
    expect(wTay.gpPct).toBe("50.00");
    expect(wHwk.gpPerUnitGhs).toBe("15.00");
    expect(wHwk.gpPct).toBe("75.00");
    expect(wine250.totalCostGhs).toBe("50.00"); // 150 * 250 / 750
    expect(wine150.totalCostGhs).toBe("30.00"); // 150 * 150 / 750
    expect(wineHalf.totalCostGhs).toBe("75.00"); // 150 * 0.5
    expect(ginDbl.totalCostGhs).toBe("12.00"); // 60 * 0.20
    expect(wine250.recipeLines[0]?.quantity).toBe("250");
    expect(ginDbl.recipeLines[0]?.quantity).toBe("60");
  });

  it("marks CHECK/WATCH status as OK when approved for the same price and cost, and re-flags on change", () => {
    const approvedMargins = new Map([
      [
        "vw-check",
        {
          sellingPriceGhs: "10.00",
          totalCostGhs: "2.00",
          originalStatus: "CHECK",
          approvedBy: "Albert Eliason",
          approvedAt: "2026-12-20T15:30:00.000Z",
        },
      ],
    ]);

    const baseInput = {
      outlets: [
        { id: "o-tay", code: "TAY", name: "Tayiba", pricingMethod: "COST_PLUS" as const, targetCostPct: "35", minCashMargin: "0" },
      ],
      items: [
        { id: "i-w", code: "000001", name: "Bottled Water", baseUnit: "PIECE", effectiveUnitCost: "2.00", yieldFraction: "1" },
      ],
      recipes: [
        {
          id: "r-w",
          code: "RCP-W",
          name: "Bottled Water",
          recipeType: "BEVERAGE" as const,
          productId: "p-w",
          status: "PUBLISHED" as const,
          notes: null,
          batchYieldQty: "1",
          saleableUnits: "1",
          lines: [{ id: "lw", itemId: "i-w", subRecipeId: null, quantity: "1", unit: "pc", prepYieldFraction: "1", isPackaging: false, isOptionalGarnish: false }],
        },
      ],
      products: [
        { id: "p-w", code: "W-TAY", outletId: "o-tay", name: "Bottled Water", category: "Drinks - Bottled", isSample: false, variants: [{ id: "vw-check", code: "W-TAY-STD", name: "Standard", netPrice: "10" }] },
      ],
      approvedMargins,
    };

    const verified = computeExecutiveMargins(baseInput);
    expect(verified[0]!.status).toBe("OK");
    expect(verified[0]!.rawStatus).toBe("CHECK");
    expect(verified[0]!.marginVerified).toBe(true);
    expect(verified[0]!.marginVerifiedBy).toBe("Albert Eliason");

    // Price changed -> approval invalidates, reverts to CHECK
    const priceChanged = computeExecutiveMargins({
      ...baseInput,
      products: [
        { id: "p-w", code: "W-TAY", outletId: "o-tay", name: "Bottled Water", category: "Drinks - Bottled", isSample: false, variants: [{ id: "vw-check", code: "W-TAY-STD", name: "Standard", netPrice: "12" }] },
      ],
    });
    expect(priceChanged[0]!.status).toBe("CHECK");
    expect(priceChanged[0]!.marginVerified).toBe(false);

    // Ingredient cost changed -> approval invalidates, reverts to CHECK
    const costChanged = computeExecutiveMargins({
      ...baseInput,
      items: [
        { id: "i-w", code: "000001", name: "Bottled Water", baseUnit: "PIECE", effectiveUnitCost: "2.20", yieldFraction: "1" },
      ],
    });
    expect(costChanged[0]!.status).toBe("CHECK");
    expect(costChanged[0]!.marginVerified).toBe(false);
  });
});
