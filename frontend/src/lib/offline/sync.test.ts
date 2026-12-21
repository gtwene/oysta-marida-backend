import { describe, expect, it } from "vitest";
import { generateRequestId, inferActionLabel } from "./sync";

describe("Slice 8: Tablet Offline Outbox", () => {
  it("generates unique UUIDv7-formatted requestIds for idempotent retries", () => {
    const id1 = generateRequestId();
    const id2 = generateRequestId();
    expect(id1).not.toBe(id2);
    expect(id1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("maps API mutation paths to human-readable offline queue labels", () => {
    expect(inferActionLabel("POST", "https://api.example.com/api/v1/sales")).toBe("Daily Sales Close");
    expect(inferActionLabel("POST", "https://api.example.com/api/v1/waste")).toBe("Record Wastage");
    expect(inferActionLabel("PATCH", "https://api.example.com/api/v1/masters/items/123")).toBe("Update Stock Item");
    expect(inferActionLabel("POST", "https://api.example.com/api/v1/masters/items")).toBe("Create Stock Item");
    expect(inferActionLabel("POST", "https://api.example.com/api/v1/inventory/portioning")).toBe("Portion / Break Down");
    expect(inferActionLabel("POST", "https://api.example.com/api/v1/counts/123/submit")).toBe("Stock Count");
  });
});
