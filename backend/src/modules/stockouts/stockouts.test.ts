import { Decimal } from "@oysta/shared";
import { describe, expect, it } from "vitest";
import { classifyStockStatus, evaluateDishAvailability } from "./stockouts.service.js";

describe("Slice 7: Daily Availability Check & Stockout Classification", () => {
  it("classifies OUT, REORDER_NOW, LOW, and OK accurately", () => {
    expect(classifyStockStatus(new Decimal(0), new Decimal(10))).toBe("OUT");
    expect(classifyStockStatus(new Decimal(10), new Decimal(10))).toBe("REORDER_NOW");
    expect(classifyStockStatus(new Decimal(12), new Decimal(10))).toBe("LOW");
    expect(classifyStockStatus(new Decimal(25), new Decimal(10))).toBe("OK");
  });

  it("evaluates AVAILABLE_IN_UNIT when kitchen/bar Sub-store 3 has sufficient ingredients", () => {
    const res = evaluateDishAvailability({
      lines: [
        {
          itemId: "i-rice",
          itemCode: "RICE-LG",
          itemName: "Long Grain Rice",
          category: "Dry Foods",
          baseUnit: "G",
          qtyPerServing: "200",
          subStore3Qty: "2000",
          subStore2Qty: "0",
          subStore1Qty: "5000",
        },
        {
          itemId: "i-chicken",
          itemCode: "CHICKEN",
          itemName: "Chicken",
          category: "Frozen Foods",
          baseUnit: "G",
          qtyPerServing: "300",
          subStore3Qty: "1500",
          subStore2Qty: "3000",
          subStore1Qty: "10000",
        },
      ],
    });
    expect(res.verdict).toBe("AVAILABLE_IN_UNIT");
    expect(res.unitServings).toBe(5);
    expect(res.limitingItemId).toBe("i-chicken");
    expect(res.ingredients.find((i) => i.itemId === "i-chicken")?.isLimiting).toBe(true);
  });

  it("evaluates IN_MAIN_STORE_READY when Sub-store 3 is out but Sub-store 2 has portioned stock", () => {
    const res = evaluateDishAvailability({
      lines: [
        {
          itemId: "i-chicken",
          itemCode: "CHICKEN",
          itemName: "Chicken",
          category: "Frozen Foods",
          baseUnit: "G",
          qtyPerServing: "250",
          subStore3Qty: "0",
          subStore2Qty: "750",
          subStore1Qty: "5000",
        },
      ],
    });
    expect(res.verdict).toBe("IN_MAIN_STORE_READY");
    expect(res.unitServings).toBe(0);
    expect(res.readyStoreServings).toBe(3);
    expect(res.limitingItemName).toBe("Chicken");
  });

  it("evaluates IN_MAIN_STORE_BULK when Sub-store 3 & 2 are out but Sub-store 1 has bulk stock", () => {
    const res = evaluateDishAvailability({
      lines: [
        {
          itemId: "i-goat",
          itemCode: "GOAT",
          itemName: "Goat Meat",
          category: "Frozen Foods",
          baseUnit: "G",
          qtyPerServing: "200",
          subStore3Qty: "0",
          subStore2Qty: "0",
          subStore1Qty: "10000",
        },
      ],
    });
    expect(res.verdict).toBe("IN_MAIN_STORE_BULK");
    expect(res.unitServings).toBe(0);
    expect(res.readyStoreServings).toBe(0);
    expect(res.allStoreServings).toBe(50);
    expect(res.limitingItemId).toBe("i-goat");
  });

  it("evaluates OUT_OF_STOCK when all 3 stores have zero stock of a required ingredient", () => {
    const res = evaluateDishAvailability({
      lines: [
        {
          itemId: "i-rice",
          itemCode: "RICE-LG",
          itemName: "Long Grain Rice",
          category: "Dry Foods",
          baseUnit: "G",
          qtyPerServing: "200",
          subStore3Qty: "4000",
          subStore2Qty: "0",
          subStore1Qty: "10000",
        },
        {
          itemId: "i-goat",
          itemCode: "GOAT",
          itemName: "Goat Meat",
          category: "Frozen Foods",
          baseUnit: "G",
          qtyPerServing: "250",
          subStore3Qty: "0",
          subStore2Qty: "0",
          subStore1Qty: "0",
        },
      ],
    });
    expect(res.verdict).toBe("OUT_OF_STOCK");
    expect(res.allStoreServings).toBe(0);
    expect(res.limitingItemId).toBe("i-goat");
    expect(res.limitingItemName).toBe("Goat Meat");
  });

  it("evaluates UNMAPPED when a product has no recipe or linked item", () => {
    const res = evaluateDishAvailability({ lines: [] });
    expect(res.verdict).toBe("UNMAPPED");
    expect(res.unitServings).toBe(0);
    expect(res.allStoreServings).toBe(0);
    expect(res.ingredients).toEqual([]);
  });
});
