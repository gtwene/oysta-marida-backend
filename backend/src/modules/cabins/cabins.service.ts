import { Decimal, roundCurrency } from "@oysta/shared";

/**
 * Premier Cabins: amenity & breakfast cost per occupied room-night and per guest.
 */
export function computeCabinsDailyMetrics(input: {
  occupiedNights: number;
  breakfastGuests: number;
  actualAmenityCost: Decimal.Value;
  actualBreakfastCost: Decimal.Value;
  standardAmenityCost: Decimal.Value;
}) {
  const amenity = new Decimal(input.actualAmenityCost);
  const breakfast = new Decimal(input.actualBreakfastCost);
  const totalActual = amenity.plus(breakfast);
  const variance = amenity.minus(input.standardAmenityCost);

  return {
    totalActualCost: roundCurrency(totalActual).toFixed(2),
    amenityVariance: roundCurrency(variance).toFixed(2),
    costPerOccupiedNight:
      input.occupiedNights > 0 ? roundCurrency(totalActual.div(input.occupiedNights)).toFixed(2) : null,
    breakfastCostPerGuest:
      input.breakfastGuests > 0 ? roundCurrency(breakfast.div(input.breakfastGuests)).toFixed(2) : null,
  };
}
