export interface MyAnalyticsResponse {
  asOf: string;
  windowDays: number;
  persona: {
    primaryRole: string;
    dashboardTitle: string;
    dashboardSubtitle: string;
    isExecutive: boolean;
    hasFinancialAccess: boolean;
    hasAuditAccess: boolean;
  };
  stockHealth: {
    totalLines: number;
    okCount: number;
    reorderCount: number;
    outOfStockCount: number;
    totalValueGhs: string | null;
    stageBreakdown: Array<{
      stage: string;
      label: string;
      itemCount: number;
      totalValueGhs: string | null;
    }>;
    lowStockWatchlist: Array<{
      itemId: string;
      itemCode: string;
      itemName: string;
      category: string;
      baseUnit: string;
      locationId: string;
      locationCode: string;
      locationName: string;
      bookQty: string;
      reorderLevel: string;
      status: "OUT" | "REORDER_NOW";
    }>;
    categoryCounts: Array<{
      category: string;
      okCount: number;
      lowOrOutCount: number;
      totalValueGhs: string | null;
    }>;
  };
  activityTrend: Array<{
    date: string;
    receipts: number;
    transfers: number;
    production: number;
    waste: number;
    adjustments: number;
  }>;
  operations: {
    pendingRequisitions: number;
    recentRequisitions: Array<{
      id: string;
      requisitionNumber: string;
      locationName: string;
      lineCount: number;
      neededByDate: string;
      status: string;
    }>;
    openStockouts: number;
    stockoutsByOutlet: Array<{
      outletCode: string;
      outletName: string;
      incidentCount: number;
      openCount: number;
      estimatedLostRevenueGhs: string | null;
    }>;
    wasteEvents30d: number;
    wasteValue30dGhs: string | null;
    wasteByType: Array<{
      wasteType: string;
      eventCount: number;
      totalQty: string;
      valueGhs: string | null;
    }>;
  };
  executive: null | {
    netSalesGhs: string;
    standardCogsGhs: string;
    standardGpGhs: string;
    standardGpPct: string | null;
    salesReportCount: number;
    uncostedSalesLines: number;
    salesTrend: Array<{
      date: string;
      netSalesGhs: string;
      standardGpGhs: string;
      reportCount: number;
    }>;
    outletPerformance: Array<{
      outletId: string;
      outletCode: string;
      outletName: string;
      netSalesGhs: string;
      standardCogsGhs: string;
      standardGpGhs: string;
      standardGpPct: string | null;
      reportCount: number;
      openStockouts: number;
    }>;
    payables: {
      openInvoiceCount: number;
      overdueInvoiceCount: number;
      totalOutstandingGhs: string;
      overdueOutstandingGhs: string;
      ageingBuckets: Array<{
        bucket: string;
        count: number;
        amountGhs: string;
      }>;
    };
    governance: {
      pendingApprovals: number;
      pendingPasswordResets: number;
      pendingPos: number;
      submittedCounts: number;
      activeUsers: number;
      activeOutlets: number;
      activeLocations: number;
      activeItems: number;
    };
    recentActivity: Array<{
      id: string;
      action: string;
      entityType: string;
      actorName: string;
      createdAt: string;
    }>;
  };
}
