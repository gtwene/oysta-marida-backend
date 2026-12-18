import { describe, expect, it } from "vitest";
import { generateRequestId } from "./sync";

describe("Slice 8: Tablet Offline Outbox", () => {
  it("generates unique UUIDv7-formatted requestIds for idempotent retries", () => {
    const id1 = generateRequestId();
    const id2 = generateRequestId();
    expect(id1).not.toBe(id2);
    expect(id1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});
