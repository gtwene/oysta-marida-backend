import { Decimal } from "decimal.js";

// Configure Decimal.js for exact financial & inventory arithmetic (half-up rounding)
Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

export { Decimal };

export type BaseUnit = "G" | "ML" | "PIECE";

/**
 * Round a monetary amount to 2 decimal places (GHS) using half-up rounding.
 */
export function roundCurrency(value: Decimal.Value): Decimal {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/**
 * Format a Decimal currency value as a 2-dp string (e.g. "12.50").
 */
export function formatGhs(value: Decimal.Value): string {
  return roundCurrency(value).toFixed(2);
}

/**
 * Convert pack quantity to base units using an explicit conversion factor.
 */
export function convertPackToBase(packQty: Decimal.Value, baseUnitsPerPack: Decimal.Value): Decimal {
  const qty = new Decimal(packQty);
  const factor = new Decimal(baseUnitsPerPack);
  if (factor.lte(0)) {
    throw new Error("Conversion factor must be positive");
  }
  return qty.mul(factor).toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
}
