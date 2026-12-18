import { describe, expect, it } from "vitest";
import { oystaTheme } from "./theme.js";

describe("oystaTheme", () => {
  it("defines navy, gold, and orange brand tokens", () => {
    expect(oystaTheme.colors.navy[900]).toBe("#0F213E");
    expect(oystaTheme.colors.gold[500]).toBe("#D4A017");
    expect(oystaTheme.colors.orange[500]).toBe("#F06D22");
  });
});
