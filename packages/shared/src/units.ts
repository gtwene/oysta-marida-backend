import { Decimal } from "./money.js";

export type CanonicalBaseUnit = "G" | "ML" | "PIECE";

export type MeasurementUnitCode =
  | "KG"
  | "G"
  | "L"
  | "ML"
  | "CL"
  | "PIECE"
  | "BOTTLE"
  | "BAG"
  | "BOX"
  | "CRATE"
  | "PACK"
  | "TIN";

export interface MeasurementUnitDef {
  code: MeasurementUnitCode;
  label: string;
  shortLabel: string;
  baseUnit: CanonicalBaseUnit;
  factorToBase: string;
  defaultPackName: string | null;
}

export const MEASUREMENT_UNITS: readonly MeasurementUnitDef[] = [
  { code: "KG", label: "Kilograms (kg) — weight", shortLabel: "kg", baseUnit: "G", factorToBase: "1000", defaultPackName: "1 kg" },
  { code: "G", label: "Grams (g) — weight", shortLabel: "g", baseUnit: "G", factorToBase: "1", defaultPackName: null },
  { code: "L", label: "Litres (L) — volume", shortLabel: "L", baseUnit: "ML", factorToBase: "1000", defaultPackName: "1 Litre" },
  { code: "ML", label: "Millilitres (ml) — volume", shortLabel: "ml", baseUnit: "ML", factorToBase: "1", defaultPackName: null },
  { code: "CL", label: "Centilitres (cl) — bar pours", shortLabel: "cl", baseUnit: "ML", factorToBase: "10", defaultPackName: "1 cl" },
  { code: "PIECE", label: "Pieces / Portions (pc)", shortLabel: "pc", baseUnit: "PIECE", factorToBase: "1", defaultPackName: null },
  { code: "BOTTLE", label: "Bottles (btl)", shortLabel: "btl", baseUnit: "PIECE", factorToBase: "1", defaultPackName: "1 Bottle" },
  { code: "BAG", label: "Bags (bag)", shortLabel: "bag", baseUnit: "PIECE", factorToBase: "1", defaultPackName: "1 Bag" },
  { code: "BOX", label: "Boxes / Cartons (box)", shortLabel: "box", baseUnit: "PIECE", factorToBase: "1", defaultPackName: "1 Box" },
  { code: "CRATE", label: "Crates (crate)", shortLabel: "crate", baseUnit: "PIECE", factorToBase: "1", defaultPackName: "1 Crate" },
  { code: "PACK", label: "Packs (pack)", shortLabel: "pack", baseUnit: "PIECE", factorToBase: "1", defaultPackName: "1 Pack" },
  { code: "TIN", label: "Tins / Cans (tin)", shortLabel: "tin", baseUnit: "PIECE", factorToBase: "1", defaultPackName: "1 Tin" },
] as const;

export function getMeasurementUnit(code: string): MeasurementUnitDef {
  return MEASUREMENT_UNITS.find((u) => u.code === code) ?? MEASUREMENT_UNITS[1]!;
}

export function inferMeasurementUnit(
  baseUnit: CanonicalBaseUnit,
  defaultPackName?: string | null,
  defaultPackBaseUnits?: string | null,
): MeasurementUnitCode {
  const packName = (defaultPackName ?? "").trim().toLowerCase();
  const packUnits = defaultPackBaseUnits ? new Decimal(defaultPackBaseUnits) : null;

  if (baseUnit === "G") {
    if (packUnits && packUnits.eq(1000) && (packName === "1 kg" || packName === "kg" || packName === "kilogram")) {
      return "KG";
    }
    if (/\bkg\b|kilo/i.test(packName)) return "KG";
    return "G";
  }

  if (baseUnit === "ML") {
    if (packUnits && packUnits.eq(1000) && (packName === "1 litre" || packName === "1 l" || packName === "litre" || packName === "liter")) {
      return "L";
    }
    if (packUnits && packUnits.eq(10) && (packName === "1 cl" || packName === "cl")) {
      return "CL";
    }
    if (/\blitre|\bliter|\d+\s*l\b/i.test(packName)) return "L";
    return "ML";
  }

  if (/bottle|btl/i.test(packName)) return "BOTTLE";
  if (/bag|sack/i.test(packName)) return "BAG";
  if (/box|carton|ctn/i.test(packName)) return "BOX";
  if (/crate/i.test(packName)) return "CRATE";
  if (/tin|can/i.test(packName)) return "TIN";
  if (/pack/i.test(packName)) return "PACK";
  return "PIECE";
}

export interface CompatibleInputUnit {
  value: string;
  label: string;
  shortLabel: string;
  factorToBase: string;
}

export function getCompatibleInputUnits(baseUnit: string): CompatibleInputUnit[] {
  const norm = baseUnit.toUpperCase();
  if (norm === "G") {
    return [
      { value: "__UNIT_KG__", label: "Kilograms (kg) — 1,000 G", shortLabel: "kg", factorToBase: "1000" },
      { value: "__UNIT_G__", label: "Grams (G)", shortLabel: "g", factorToBase: "1" },
    ];
  }
  if (norm === "ML") {
    return [
      { value: "__UNIT_L__", label: "Litres (L) — 1,000 ML", shortLabel: "L", factorToBase: "1000" },
      { value: "__UNIT_ML__", label: "Millilitres (ML)", shortLabel: "ml", factorToBase: "1" },
      { value: "__UNIT_CL__", label: "Centilitres (cl) — 10 ML", shortLabel: "cl", factorToBase: "10" },
    ];
  }
  return [
    { value: "__UNIT_PIECE__", label: "Pieces / Portions (PIECE)", shortLabel: "pc", factorToBase: "1" },
  ];
}

export function getDefaultInputUnitValue(baseUnit: string): string {
  const norm = baseUnit.toUpperCase();
  if (norm === "G") return "__UNIT_KG__";
  if (norm === "ML") return "__UNIT_L__";
  return "__UNIT_PIECE__";
}

export function isVirtualUnitValue(value: string): boolean {
  return value.startsWith("__UNIT_");
}

export function toBaseQuantity(qty: Decimal.Value, factorToBase: Decimal.Value): string {
  const raw = new Decimal(qty).mul(new Decimal(factorToBase)).toFixed(6);
  return raw.replace(/\.?0+$/, "") || "0";
}

export function toBaseUnitCost(costPerSelectedUnit: Decimal.Value, factorToBase: Decimal.Value): string {
  const raw = new Decimal(costPerSelectedUnit).div(new Decimal(factorToBase)).toFixed(8);
  return raw.replace(/\.?0+$/, "") || "0";
}
