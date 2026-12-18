import { Decimal } from "@oysta/shared";

export interface StockAvailabilityInput {
  bookQty: Decimal.Value;
  quarantinedQty: Decimal.Value;
  reservedQty: Decimal.Value;
  confirmedInboundQty: Decimal.Value;
  unreservedDemandQty: Decimal.Value;
}

export function computeStockAvailability(input: StockAvailabilityInput) {
  const book = new Decimal(input.bookQty);
  const quarantined = new Decimal(input.quarantinedQty);
  const reserved = new Decimal(input.reservedQty);
  const inbound = new Decimal(input.confirmedInboundQty);
  const demand = new Decimal(input.unreservedDemandQty);

  const usable = Decimal.max(0, book.minus(quarantined));
  const free = usable.minus(reserved);
  const projectedFree = free.plus(inbound).minus(demand);
  const shortage = projectedFree.lt(0) ? projectedFree.abs() : new Decimal(0);

  return {
    usableQty: usable.toFixed(6),
    freeQty: free.toFixed(6),
    projectedFreeQty: projectedFree.toFixed(6),
    shortageQty: shortage.toFixed(6),
  };
}

export interface BomAvailabilityLine {
  itemId: string;
  itemName: string;
  qtyPerServing: Decimal.Value;
  availableQty: Decimal.Value | null; // null => missing input/stock
}

export function computeProductFeasibleServings(lines: BomAvailabilityLine[]) {
  if (lines.length === 0) {
    return {
      status: "INCOMPLETE" as const,
      feasibleServings: 0,
      limitingItemId: null,
      limitingItemName: null,
    };
  }

  let minServings = Infinity;
  let limitingItemId: string | null = null;
  let limitingItemName: string | null = null;

  for (const line of lines) {
    const perServing = new Decimal(line.qtyPerServing);
    if (perServing.lte(0) || line.availableQty === null) {
      return {
        status: "INCOMPLETE" as const,
        feasibleServings: 0,
        limitingItemId: line.itemId,
        limitingItemName: line.itemName,
      };
    }

    const avail = Decimal.max(0, new Decimal(line.availableQty));
    const servings = avail.div(perServing).floor().toNumber();
    if (servings < minServings) {
      minServings = servings;
      limitingItemId = line.itemId;
      limitingItemName = line.itemName;
    }
  }

  return {
    status: "AVAILABLE" as const,
    feasibleServings: minServings === Infinity ? 0 : minServings,
    limitingItemId,
    limitingItemName,
  };
}
