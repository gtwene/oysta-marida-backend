import { describe, expect, it } from "vitest";
import { parsePackDescription } from "./pack-parser.js";

describe("Slice 9: Workbook Pack Parser", () => {
  it("parses explicit weights, volumes, and counts into base units", () => {
    expect(parsePackDescription("25kg bag")).toEqual({
      status: "VALID",
      baseUnit: "G",
      baseUnitsPerPack: "25000.000000",
      packName: "25kg bag",
    });
    expect(parsePackDescription("crate of 30")).toEqual({
      status: "VALID",
      baseUnit: "PIECE",
      baseUnitsPerPack: "30.000000",
      packName: "crate of 30",
    });
    expect(parsePackDescription("750ml bottle")).toEqual({
      status: "VALID",
      baseUnit: "ML",
      baseUnitsPerPack: "750.000000",
      packName: "750ml bottle",
    });
  });

  it("sends ambiguous local measures to REVIEW_NEEDED without guessing", () => {
    expect(parsePackDescription("olonka")).toEqual({
      status: "REVIEW_NEEDED",
      reason: "AMBIGUOUS_PACK",
      raw: "olonka",
    });
    expect(parsePackDescription("paint bucket")).toEqual({
      status: "REVIEW_NEEDED",
      reason: "AMBIGUOUS_PACK",
      raw: "paint bucket",
    });
  });
});
