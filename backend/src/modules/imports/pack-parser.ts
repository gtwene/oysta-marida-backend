import type { BaseUnit } from "@prisma/client";

export type PackParseResult =
  | {
      status: "VALID";
      baseUnit: BaseUnit;
      baseUnitsPerPack: string;
      packName: string;
    }
  | {
      status: "REVIEW_NEEDED";
      reason: "AMBIGUOUS_PACK" | "EMPTY_PACK";
      raw: string;
    };

/**
 * Deterministic pack-description parser per docs/SEED-MAPPING.md.
 * Never guesses ambiguous local measures (e.g. "olonka", "bucket", "tin").
 */
export function parsePackDescription(rawInput: string | null | undefined): PackParseResult {
  const raw = (rawInput ?? "").trim();
  if (!raw) {
    return { status: "REVIEW_NEEDED", reason: "EMPTY_PACK", raw };
  }

  const lower = raw.toLowerCase();

  // kg -> G
  const kgMatch = lower.match(/^(\d+(?:\.\d+)?)\s*kg\b/);
  if (kgMatch?.[1]) {
    const val = Number(kgMatch[1]) * 1000;
    return { status: "VALID", baseUnit: "G", baseUnitsPerPack: val.toFixed(6), packName: raw };
  }

  // g -> G
  const gMatch = lower.match(/^(\d+(?:\.\d+)?)\s*g(?:m|rams?)?\b/);
  if (gMatch?.[1]) {
    const val = Number(gMatch[1]);
    return { status: "VALID", baseUnit: "G", baseUnitsPerPack: val.toFixed(6), packName: raw };
  }

  // L / litre -> ML
  const lMatch = lower.match(/^(\d+(?:\.\d+)?)\s*(?:l|ltr|litre|liter)s?\b/);
  if (lMatch?.[1]) {
    const val = Number(lMatch[1]) * 1000;
    return { status: "VALID", baseUnit: "ML", baseUnitsPerPack: val.toFixed(6), packName: raw };
  }

  // ml -> ML
  const mlMatch = lower.match(/^(\d+(?:\.\d+)?)\s*ml\b/);
  if (mlMatch?.[1]) {
    const val = Number(mlMatch[1]);
    return { status: "VALID", baseUnit: "ML", baseUnitsPerPack: val.toFixed(6), packName: raw };
  }

  // crate/pack/box/carton/case/tray of N -> PIECE
  const countMatch = lower.match(/(?:crate|pack|box|carton|case|tray)\s*(?:of\s*)?(\d+)/);
  if (countMatch?.[1]) {
    return {
      status: "VALID",
      baseUnit: "PIECE",
      baseUnitsPerPack: Number(countMatch[1]).toFixed(6),
      packName: raw,
    };
  }

  if (/\bdozen\b/.test(lower)) {
    return { status: "VALID", baseUnit: "PIECE", baseUnitsPerPack: "12.000000", packName: raw };
  }

  if (/^(?:piece|pc|pcs|unit|bottle|can|roll|loaf)$/.test(lower)) {
    return { status: "VALID", baseUnit: "PIECE", baseUnitsPerPack: "1.000000", packName: raw };
  }

  return { status: "REVIEW_NEEDED", reason: "AMBIGUOUS_PACK", raw };
}
