import { Decimal } from "@oysta/shared";
import { describe, expect, it } from "vitest";
import { classifyStockStatus } from "./stockouts.service.js";

describe("Slice 7: Daily Availability Check & Stockout Classification", () => {
  it("classifies OUT, REORDER_NOW, LOW, and OK accurately", () => {
    expect(classifyStockStatus(new Decimal(0), new Decimal(10))).toBe("OUT");
    expect(classifyStockStatus(new Decimal(10), new Decimal(10))).toBe("REORDER_NOW");
    expect(classifyStockStatus(new Decimal(12), new Decimal(10))).toBe("LOW");
    expect(classifyStockStatus(new Decimal(25), new Decimal(10))).toBe("OK");
  });
});
