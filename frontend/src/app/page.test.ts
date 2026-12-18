import { describe, expect, it } from "vitest";
import { oystaTheme } from "@oysta/ui";

describe("web theme smoke test", () => {
  it("loads OYSTA brand palette", () => {
    expect(oystaTheme.colors.navy[900]).toBe("#0F213E");
  });
});
