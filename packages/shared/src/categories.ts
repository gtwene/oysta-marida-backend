export const FOOD_STORE_CATEGORIES = [
  "Dry Foods",
  "Fresh Produce",
  "Frozen Foods",
  "Packaging",
  "Fuels",
] as const;

export const BEVERAGE_BAR_CATEGORIES = [
  "Lagers & Beers",
  "Ciders",
  "Malts & Sodas",
  "Fresh Juices (PET)",
  "Box & Bottle Juices",
  "Gallon Juices",
  "Cocktail Mixers",
  "Ice Bags",
  "Spirits & Liquers",
  "Wines",
  "Garnishers",
  "Bottled Water",
  "Fruits & Spice",
] as const;

export const STANDARD_STORE_CATEGORIES = [
  ...FOOD_STORE_CATEGORIES,
  ...BEVERAGE_BAR_CATEGORIES,
] as const;

export const ALL_ITEM_CATEGORIES = [
  ...STANDARD_STORE_CATEGORIES,
  "Amenities",
  "Portions",
  "Other",
] as const;

export type CategoryGroup = "FOOD_STORE" | "BEVERAGE_BAR" | "OTHER";

export function getCategoryGroup(category: string): CategoryGroup {
  if ((FOOD_STORE_CATEGORIES as readonly string[]).includes(category)) return "FOOD_STORE";
  if ((BEVERAGE_BAR_CATEGORIES as readonly string[]).includes(category)) return "BEVERAGE_BAR";
  return "OTHER";
}
