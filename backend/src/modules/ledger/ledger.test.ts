import { Decimal } from "@oysta/shared";
import { describe, expect, it, vi } from "vitest";
import { executeIdempotent, hashPayload } from "./idempotency.service.js";
import { computeNewAverageCost, postLedgerEntries } from "./ledger.service.js";

describe("Slice 3: Immutable Ledger, MWAC Valuation & Idempotency", () => {
  it("computes Moving Weighted Average Cost (MWAC) accurately", () => {
    // 100 kg @ GHS 10/kg + 100 kg @ GHS 14/kg => 200 kg @ GHS 12/kg
    const avg = computeNewAverageCost(
      new Decimal(100),
      new Decimal(10),
      new Decimal(100),
      new Decimal(14),
      "MWAC",
    );
    expect(avg.toString()).toBe("12");
  });

  it("blocks negative stock by default when posting outbound ledger events", async () => {
    const mockTx = {
      item: { findUnique: vi.fn().mockResolvedValue({ id: "i1", code: "RICE", isActive: true }) },
      location: { findUnique: vi.fn().mockResolvedValue({ id: "l1", code: "CENTRAL", isActive: true, allowNegativeStock: false }) },
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue({ id: "b1", bookQty: "5.000000", usableQty: "5.000000", avgUnitCost: "10.00000000" }),
      },
    } as unknown as Parameters<typeof postLedgerEntries>[0];

    await expect(
      postLedgerEntries(
        mockTx,
        [
          {
            eventType: "TRANSFER_OUT",
            itemId: "i1",
            locationId: "l1",
            baseQtyDelta: "-10",
            refType: "Transfer",
            refId: "t1",
          },
        ],
        { requestId: "req-1", businessDate: new Date("2027-01-05"), postedById: "u1" },
      ),
    ).rejects.toThrow("Insufficient stock");
  });

  it("enforces idempotency: replays exact match and rejects different payload with 409", async () => {
    const payload = { locationId: "l1", qty: "10" };
    const storedHash = hashPayload(payload);

    const mockTx = {
      idempotencyRecord: {
        findUnique: vi.fn().mockResolvedValue({
          requestId: "req-123",
          payloadHash: storedHash,
          responseStatus: 201,
          responseBody: { receiptId: "r-1" },
        }),
      },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as NonNullable<Parameters<typeof executeIdempotent>[0]["db"]>;

    // Same requestId + same payload => replays cached result without running fn
    const fn = vi.fn();
    const replay = await executeIdempotent(
      { requestId: "req-123", endpoint: "/api/v1/receipts", payload, db: mockDb },
      fn,
    );
    expect(replay.replayed).toBe(true);
    expect(replay.body).toEqual({ receiptId: "r-1" });
    expect(fn).not.toHaveBeenCalled();

    // Same requestId + different payload => 409 IDEMPOTENCY_CONFLICT
    await expect(
      executeIdempotent(
        { requestId: "req-123", endpoint: "/api/v1/receipts", payload: { locationId: "l1", qty: "99" }, db: mockDb },
        fn,
      ),
    ).rejects.toThrow("different payload");
  });
});
