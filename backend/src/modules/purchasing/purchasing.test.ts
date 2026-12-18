import { describe, expect, it, vi } from "vitest";
import type { AuthContext } from "../auth/auth.service.js";
import { computeReorderQuantity, releasePurchaseOrder } from "./purchasing.service.js";

const buyerAuth: AuthContext = {
  userId: "u-buyer",
  username: "buyer",
  fullName: "Buyer",
  roles: ["PROCUREMENT"],
  permissions: ["purchasing:create"],
  outletIds: [],
  locationIds: [],
  hasGlobalScope: true,
};

describe("R1b Slice 2: Purchasing, Reorder & PO Release Gate (T02)", () => {
  it("computes pack-rounded reorder quantity", () => {
    const res = computeReorderQuantity({
      freeQty: "10000",
      confirmedInboundQty: "0",
      forecastDemandQty: "15000",
      targetLevel: "50000",
      packSize: "25000",
    });
    expect(res.projectedFree).toBe("-5000.000000");
    expect(res.recommendedPacks).toBe("3"); // 55,000 / 25,000 = 2.2 -> ceil 3
    expect(res.recommendedBaseQty).toBe("75000.000000");
  });

  it("T02: blocks PO release until both operational approval and Finance funding clearance", async () => {
    const mockDb = {
      purchaseOrder: {
        findUnique: vi.fn().mockResolvedValue({
          id: "po-1",
          poStatus: "APPROVED_PENDING_CLEARANCE",
          fundingStatus: "REQUESTED",
        }),
      },
    } as unknown as Parameters<typeof releasePurchaseOrder>[2];

    await expect(releasePurchaseOrder("po-1", buyerAuth, mockDb)).rejects.toThrow(
      "Finance funding clearance is required",
    );
  });
});
