import { describe, expect, it } from "vitest";
import { oystaTheme } from "./theme.js";

describe("oystaTheme", () => {
  it("defines navy, gold, and orange brand tokens", () => {
    expect(oystaTheme.colors.navy[900]).toBe("#282050");
    expect(oystaTheme.colors.gold[500]).toBe("#DFC16B");
    expect(oystaTheme.colors.orange[500]).toBe("#D89040");
  });
});
