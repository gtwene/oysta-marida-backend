import fs from "node:fs";
import path from "node:path";
import { Decimal } from "@oysta/shared";
import { describe, expect, it } from "vitest";
import { computeRecipeCost, evaluateMenuPricing } from "./costing.service.js";

interface MenuOracleRow {
  code: string;
  unit: string;
  item: string;
  sellingPrice: number;
  ingredientCost: number;
  packagingCost: number;
  totalCost: number;
  gpPerPortion: number;
  status: string;
}

describe("R1b Slice 5: Excel Oracle Verification (Menu Costing, 51 items)", () => {
  const fixturePath = path.resolve(process.cwd(), "tests/fixtures/excel-oracle/menu-costing.json");
  const rows = JSON.parse(fs.readFileSync(fixturePath, "utf-8")) as MenuOracleRow[];

  it("matches Excel Menu Costing totalCost and gpPerPortion to GHS 0.01 for all 51 items", () => {
    expect(rows.length).toBe(51);

    for (const row of rows) {
      const costRes = computeRecipeCost(
        [
          {
            itemName: row.item,
            unitCostPerBase: new Decimal(row.ingredientCost),
            quantity: "1",
            isPackaging: false,
          },
          {
            itemName: "Packaging",
            unitCostPerBase: new Decimal(row.packagingCost),
            quantity: "1",
            isPackaging: true,
          },
        ],
        "1",
      );

      expect(costRes.status).toBe("COSTED");
      const diffCost = new Decimal(costRes.unitCost!).minus(row.totalCost).abs();
      expect(diffCost.lte("0.01")).toBe(true);

      const pricingRes = evaluateMenuPricing({
        unitCost: costRes.unitCost!,
        netSellingPrice: row.sellingPrice,
        pricingMethod: "COST_PLUS",
        targetCostPct: "55",
      });

      const diffGp = new Decimal(pricingRes.standardGp!).minus(row.gpPerPortion).abs();
      expect(diffGp.lte("0.01")).toBe(true);
    }
  });
});
