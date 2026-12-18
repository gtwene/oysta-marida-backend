import { describe, expect, it, vi } from "vitest";
import type { AuthContext } from "../auth/auth.service.js";
import { getCountSession, submitCountSession } from "./counts.service.js";

const storekeeper: AuthContext = {
  userId: "u-store",
  username: "store",
  fullName: "Storekeeper",
  roles: ["STOREKEEPER"],
  permissions: ["counts:create"],
  outletIds: [],
  locationIds: ["loc-1"],
  hasGlobalScope: true,
};

describe("Slice 6: Blinded Stock Counts (T03)", () => {
  it("hides expectedBaseQty while count is OPEN (blinded entry)", async () => {
    const mockDb = {
      stockCount: {
        findUnique: vi.fn().mockResolvedValue({
          id: "cnt-1",
          locationId: "loc-1",
          status: "OPEN",
          lines: [{ id: "cl-1", itemId: "i-1", expectedBaseQty: "78.000000", varianceQty: "-3.000000", varianceValue: "-54.00" }],
        }),
      },
    } as unknown as Parameters<typeof getCountSession>[2];

    const blinded = await getCountSession("cnt-1", storekeeper, mockDb);
    expect(blinded.lines[0]?.expectedBaseQty).toBeNull();
    expect(blinded.lines[0]?.varianceQty).toBeNull();
    expect(blinded.lines[0]?.varianceValue).toBeNull();
  });

  it("computes T03 variance: book 78 kg vs counted 75 kg at GHS 18/kg -> -3 kg and -GHS 54.00", async () => {
    let savedVarianceQty = "";
    let savedVarianceValue = "";

    const mockTx = {
      stockCount: {
        findUnique: vi.fn().mockResolvedValue({
          id: "cnt-1",
          locationId: "loc-1",
          status: "OPEN",
          lines: [{ id: "cl-1", itemId: "i-rice", countedBaseQty: "75.000000" }],
        }),
        update: vi.fn().mockResolvedValue({ id: "cnt-1", status: "SUBMITTED" }),
      },
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue({ bookQty: "78.000000", avgUnitCost: "18.00000000" }),
      },
      stockCountLine: {
        update: vi.fn().mockImplementation(async ({ data }: { data: { varianceQty: string; varianceValue: string } }) => {
          savedVarianceQty = data.varianceQty;
          savedVarianceValue = data.varianceValue;
          return data;
        }),
      },
    };

    const mockDb = {
      $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    } as unknown as Parameters<typeof submitCountSession>[2];

    await submitCountSession("cnt-1", storekeeper, mockDb);
    expect(savedVarianceQty).toBe("-3");
    expect(savedVarianceValue).toBe("-54");
  });
});
