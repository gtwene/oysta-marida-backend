import { describe, expect, it, vi } from "vitest";
import type { AuthContext } from "../auth/auth.service.js";
import { getMyAnalytics } from "./analytics.service.js";

function makeBaseMockDb() {
  const todayIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Accra",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const today = new Date(`${todayIso}T00:00:00.000Z`);
  const overdue = new Date(today);
  overdue.setUTCDate(overdue.getUTCDate() - 12);

  return {
    location: {
      findMany: vi.fn().mockResolvedValue([
        { id: "loc-1", code: "CENTRAL-STORE", name: "Central Stores", stockStage: "SUB_STORE_1_BULK", outletId: null },
        { id: "loc-3", code: "TAY-KITCHEN", name: "Tayiba Kitchen", stockStage: "SUB_STORE_3_OPERATING", outletId: "out-tay" },
      ]),
      count: vi.fn().mockResolvedValue(2),
    },
    stockBalance: {
      findMany: vi.fn().mockResolvedValue([
        {
          itemId: "item-1",
          locationId: "loc-1",
          bookQty: "10",
          avgUnitCost: "50",
          item: { id: "item-1", code: "000001", name: "Rice 25kg", category: "Dry Foods", baseUnit: "G" },
          location: { id: "loc-1", code: "CENTRAL-STORE", name: "Central Stores", stockStage: "SUB_STORE_1_BULK", outletId: null },
        },
        {
          itemId: "item-2",
          locationId: "loc-3",
          bookQty: "0",
          avgUnitCost: "20",
          item: { id: "item-2", code: "000002", name: "Cooking Oil", category: "Dry Foods", baseUnit: "ML" },
          location: { id: "loc-3", code: "TAY-KITCHEN", name: "Tayiba Kitchen", stockStage: "SUB_STORE_3_OPERATING", outletId: "out-tay" },
        },
      ]),
    },
    itemLocationPolicy: {
      findMany: vi.fn().mockResolvedValue([
        { itemId: "item-1", locationId: "loc-1", reorderLevel: "5" },
      ]),
    },
    costVersion: {
      findMany: vi.fn().mockResolvedValue([
        { itemId: "item-1", unitCostPerBase: "50" },
        { itemId: "item-2", unitCostPerBase: "20" },
      ]),
    },
    ledgerEvent: {
      findMany: vi.fn().mockImplementation(async (args: { where?: { eventType?: string } }) => {
        if (args?.where?.eventType === "WASTE") {
          return [{ refId: "w-1", totalCost: "-40.0000" }];
        }
        return [
          { businessDate: today, eventType: "RECEIPT" },
          { businessDate: today, eventType: "TRANSFER_OUT" },
          { businessDate: today, eventType: "WASTE" },
        ];
      }),
    },
    purchaseRequisition: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: "req-1",
          requisitionNumber: "REQ-001",
          locationId: "loc-3",
          neededByDate: today,
          status: "SUBMITTED",
          lines: [{ id: "rl-1" }, { id: "rl-2" }],
        },
      ]),
    },
    stockoutIncident: {
      findMany: vi.fn().mockResolvedValue([
        {
          outletId: "out-tay",
          status: "OPEN",
          estimatedLostRevenue: "120.5000",
          outlet: { code: "TAY", name: "Tayiba" },
        },
      ]),
    },
    wasteEvent: {
      findMany: vi.fn().mockResolvedValue([
        { id: "w-1", wasteType: "SPOILAGE", baseQty: "2.000000" },
      ]),
    },
    outlet: {
      findMany: vi.fn().mockResolvedValue([
        { id: "out-tay", code: "TAY", name: "Tayiba" },
      ]),
    },
    salesReport: {
      findMany: vi.fn().mockResolvedValue([
        {
          outletId: "out-tay",
          businessDate: today,
          reportedTotal: "1000.0000",
          lines: [
            { frozenTotalCost: "350.0000", isUncosted: false },
            { frozenTotalCost: null, isUncosted: true },
          ],
        },
      ]),
    },
    supplierInvoice: {
      findMany: vi.fn().mockResolvedValue([
        { dueDate: overdue, grossPayable: "500.0000", allocatedPaid: "100.0000", appliedCredit: "50.0000" },
        { dueDate: today, grossPayable: "200.0000", allocatedPaid: "0.0000", appliedCredit: "0.0000" },
      ]),
    },
    approvalRequest: { count: vi.fn().mockResolvedValue(3) },
    purchaseOrder: { count: vi.fn().mockResolvedValue(2) },
    stockCount: { count: vi.fn().mockResolvedValue(1) },
    user: { count: vi.fn().mockResolvedValue(12) },
    item: { count: vi.fn().mockResolvedValue(189) },
    auditEvent: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: "aud-1",
          action: "ITEM_UPDATED",
          entityType: "Item",
          actor: { fullName: "OYSTA Super Admin", username: "superadmin" },
          createdAt: new Date(),
        },
      ]),
    },
  };
}

describe("Role-Aware Analytics Service", () => {
  it("returns full company executive analytics for Super Admin with exact Decimal math", async () => {
    const auth: AuthContext = {
      userId: "u-admin",
      username: "superadmin",
      fullName: "OYSTA Super Admin",
      roles: ["ADMIN"],
      permissions: ["*"],
      outletIds: [],
      locationIds: [],
      hasGlobalScope: true,
    };
    const mockDb = makeBaseMockDb();
    const res = await getMyAnalytics(auth, { days: 30 }, mockDb as unknown as Parameters<typeof getMyAnalytics>[2]);

    expect(res.persona.primaryRole).toBe("ADMIN");
    expect(res.persona.dashboardTitle).toContain("Super Admin");
    expect(res.persona.hasFinancialAccess).toBe(true);
    expect(res.persona.hasAuditAccess).toBe(true);
    expect(res.activityTrend).toHaveLength(14);
    expect(res.stockHealth.totalValueGhs).toBe("500.00");
    expect(res.stockHealth.okCount).toBe(1);
    expect(res.stockHealth.outOfStockCount).toBe(1);
    expect(res.operations.wasteValue30dGhs).toBe("40.00");
    expect(res.executive).not.toBeNull();
    expect(res.executive?.netSalesGhs).toBe("1000.00");
    expect(res.executive?.standardCogsGhs).toBe("350.00");
    expect(res.executive?.standardGpGhs).toBe("650.00");
    expect(res.executive?.standardGpPct).toBe("65.00");
    expect(res.executive?.uncostedSalesLines).toBe(1);
    expect(res.executive?.payables.totalOutstandingGhs).toBe("550.00");
    expect(res.executive?.payables.overdueOutstandingGhs).toBe("350.00");
    expect(res.executive?.payables.overdueInvoiceCount).toBe(1);
    expect(res.executive?.governance.activeItems).toBe(189);
    expect(res.executive?.recentActivity).toHaveLength(1);
  });

  it("returns CEO persona with executive payload for CEO role", async () => {
    const auth: AuthContext = {
      userId: "u-ceo",
      username: "ceo",
      fullName: "Dr. Albert Eliason",
      roles: ["CEO"],
      permissions: ["reports:read", "audit:read", "approvals:read"],
      outletIds: [],
      locationIds: [],
      hasGlobalScope: true,
    };
    const mockDb = makeBaseMockDb();
    const res = await getMyAnalytics(auth, {}, mockDb as unknown as Parameters<typeof getMyAnalytics>[2]);
    expect(res.persona.primaryRole).toBe("CEO");
    expect(res.persona.dashboardTitle).toContain("CEO");
    expect(res.executive).not.toBeNull();
  });

  it("redacts executive and monetary figures for Storekeeper without reports:read", async () => {
    const auth: AuthContext = {
      userId: "u-store",
      username: "store1",
      fullName: "Main Storekeeper",
      roles: ["STOREKEEPER"],
      permissions: ["receipts:create", "transfers:create", "counts:create", "availability:read"],
      outletIds: [],
      locationIds: ["loc-1"],
      hasGlobalScope: false,
    };
    const mockDb = makeBaseMockDb();
    const res = await getMyAnalytics(auth, {}, mockDb as unknown as Parameters<typeof getMyAnalytics>[2]);

    expect(res.persona.primaryRole).toBe("STOREKEEPER");
    expect(res.persona.hasFinancialAccess).toBe(false);
    expect(res.executive).toBeNull();
    expect(res.stockHealth.totalValueGhs).toBeNull();
    expect(res.operations.wasteValue30dGhs).toBeNull();
    expect(res.stockHealth.stageBreakdown.every((s) => s.totalValueGhs === null)).toBe(true);
    expect(res.stockHealth.categoryCounts.every((c) => c.totalValueGhs === null)).toBe(true);
    expect(res.operations.stockoutsByOutlet.every((s) => s.estimatedLostRevenueGhs === null)).toBe(true);
    expect(mockDb.salesReport.findMany).not.toHaveBeenCalled();
    expect(mockDb.supplierInvoice.findMany).not.toHaveBeenCalled();
  });

  it("returns Cashier persona with zero financial data exposed", async () => {
    const auth: AuthContext = {
      userId: "u-cashier",
      username: "cashier1",
      fullName: "Front Cashier",
      roles: ["CASHIER"],
      permissions: ["availability:read", "sales:create"],
      outletIds: [],
      locationIds: [],
      hasGlobalScope: false,
    };
    const mockDb = makeBaseMockDb();
    const res = await getMyAnalytics(auth, {}, mockDb as unknown as Parameters<typeof getMyAnalytics>[2]);

    expect(res.persona.primaryRole).toBe("CASHIER");
    expect(res.persona.dashboardTitle).toContain("Cashier");
    expect(res.executive).toBeNull();
    expect(res.stockHealth.totalValueGhs).toBeNull();
    expect(res.operations.wasteValue30dGhs).toBeNull();
  });
});
