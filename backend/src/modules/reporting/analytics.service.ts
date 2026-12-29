import { Decimal, roundCurrency } from "@oysta/shared";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { assertOutletScope } from "../auth/auth.middleware.js";
import { resolveEffectiveAuthScope, type AuthContext } from "../auth/auth.service.js";

const ROLE_PRIORITY = [
  "ADMIN",
  "CEO",
  "COO",
  "FINANCE",
  "COSTING_ADMIN",
  "PROCUREMENT",
  "AUDITOR",
  "STOREKEEPER",
  "OUTLET_SUPERVISOR",
  "CHEF",
  "BAR_ATTENDANT",
  "CASHIER",
  "HOUSEKEEPING",
] as const;

const ROLE_PERSONAS: Record<string, { title: string; subtitle: string }> = {
  ADMIN: {
    title: "Super Admin — Company Analytics & Command Center",
    subtitle: "Full executive visibility across sales, margins, inventory chain, payables, exceptions, and governance.",
  },
  CEO: {
    title: "CEO & Managing Director Command Center",
    subtitle: "Company-wide revenue, gross profit margins, stockout risk, payables, and outlet performance.",
  },
  COO: {
    title: "COO / Operations Command Center",
    subtitle: "Operational health, stock chain flow, wastage, pending approvals, and outlet performance.",
  },
  FINANCE: {
    title: "Finance & Margin Control Dashboard",
    subtitle: "Net sales, standard gross profit, inventory valuation, supplier payables ageing, and approvals.",
  },
  COSTING_ADMIN: {
    title: "Costing & Recipe Analytics Dashboard",
    subtitle: "Live ingredient costs, menu margins, uncosted items, and 3-stage stock valuation.",
  },
  PROCUREMENT: {
    title: "Procurement & Supply Chain Dashboard",
    subtitle: "Reorder alerts, stockout pressure, goods receipts activity, and supplier payables snapshot.",
  },
  AUDITOR: {
    title: "Audit & Assurance Dashboard",
    subtitle: "Read-only company analytics, governance counts, inventory valuation, and latest audit trail.",
  },
  STOREKEEPER: {
    title: "Storekeeper Operations Dashboard",
    subtitle: "Live stock levels, reorder alerts, pending store requests, receipts, and daily movement activity.",
  },
  OUTLET_SUPERVISOR: {
    title: "Outlet Supervisor Operations Dashboard",
    subtitle: "Outlet stock health, pending requests, open stockouts, waste tracking, and shift activity.",
  },
  CHEF: {
    title: "Head Chef Kitchen Dashboard",
    subtitle: "Kitchen stock readiness, low-stock alerts, wastage breakdown, and daily production activity.",
  },
  BAR_ATTENDANT: {
    title: "Hooch Bar Operations Dashboard",
    subtitle: "Bar stock levels, reorder alerts, wastage, stockouts, and daily shift movement trend.",
  },
  CASHIER: {
    title: "Cashier & Front-of-House Dashboard",
    subtitle: "Live availability alerts, low/out-of-stock watchlist, and open stockout incidents.",
  },
  HOUSEKEEPING: {
    title: "Housekeeping Operations Dashboard",
    subtitle: "Amenities stock levels, low-stock alerts, pending requests, and daily stock activity.",
  },
};

const STAGE_META = [
  { key: "SUB_STORE_1_BULK", label: "Sub-store 1: Main Bulk" },
  { key: "SUB_STORE_2_PROCESSED", label: "Sub-store 2: Processed & Portioned" },
  { key: "SUB_STORE_3_OPERATING", label: "Sub-store 3: Operating Units" },
] as const;

function getAccraDateIso(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Accra",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function buildRecentDateKeys(days: number, endDateIso: string): string[] {
  const end = new Date(`${endDateIso}T00:00:00.000Z`);
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(end);
    d.setUTCDate(end.getUTCDate() - i);
    keys.push(d.toISOString().slice(0, 10));
  }
  return keys;
}

function resolvePrimaryRole(roles: string[]): string {
  for (const r of ROLE_PRIORITY) {
    if (roles.includes(r)) return r;
  }
  return roles[0] ?? "STAFF";
}

function getPersona(primaryRole: string): { title: string; subtitle: string } {
  return (
    ROLE_PERSONAS[primaryRole] ?? {
      title: "Operations Analytics Dashboard",
      subtitle: "Live stock health, movement trends, and pending requests for your assigned scope.",
    }
  );
}

export interface MyAnalyticsOptions {
  days?: number;
  outletId?: string;
}

export interface MyAnalyticsResult {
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

export async function getMyAnalytics(
  auth: AuthContext,
  options: MyAnalyticsOptions = {},
  db: PrismaClient = prisma,
): Promise<MyAnalyticsResult> {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  const windowDays = Math.min(Math.max(options.days ?? 30, 7), 90);
  if (options.outletId) {
    assertOutletScope(effectiveAuth, options.outletId);
  }

  const isAdmin = effectiveAuth.roles.includes("ADMIN") || effectiveAuth.permissions.includes("*");
  const hasFinancialAccess = isAdmin || effectiveAuth.permissions.includes("reports:read");
  const hasAuditAccess = isAdmin || effectiveAuth.permissions.includes("audit:read");
  const primaryRole = resolvePrimaryRole(effectiveAuth.roles);
  const personaMeta = getPersona(primaryRole);

  const todayIso = getAccraDateIso();
  const trendDates = buildRecentDateKeys(14, todayIso);
  const trendStart = new Date(`${trendDates[0]!}T00:00:00.000Z`);
  const windowStartIso = buildRecentDateKeys(windowDays, todayIso)[0]!;
  const windowStart = new Date(`${windowStartIso}T00:00:00.000Z`);
  const todayDate = new Date(`${todayIso}T00:00:00.000Z`);

  const isUnscopedCashier =
    effectiveAuth.roles.includes("CASHIER") &&
    effectiveAuth.outletIds.length === 0 &&
    effectiveAuth.locationIds.length === 0 &&
    !effectiveAuth.hasGlobalScope;

  const locationWhere = options.outletId
    ? { isActive: true, outletId: options.outletId }
    : effectiveAuth.hasGlobalScope
      ? { isActive: true }
      : isUnscopedCashier
        ? { isActive: true, stockStage: "SUB_STORE_3_OPERATING" as const }
        : {
            isActive: true,
            OR: [
              ...(effectiveAuth.locationIds.length > 0 ? [{ id: { in: effectiveAuth.locationIds } }] : []),
              ...(effectiveAuth.outletIds.length > 0 ? [{ outletId: { in: effectiveAuth.outletIds } }] : []),
            ],
          };

  const hasEmptyScope =
    !options.outletId &&
    !effectiveAuth.hasGlobalScope &&
    !isUnscopedCashier &&
    effectiveAuth.locationIds.length === 0 &&
    effectiveAuth.outletIds.length === 0;

  const scopedLocations = hasEmptyScope
    ? []
    : await db.location.findMany({
        where: locationWhere,
        select: { id: true, code: true, name: true, stockStage: true, outletId: true },
        orderBy: { code: "asc" },
      });

  const scopedLocationIds = scopedLocations.map((l) => l.id);
  const locationById = new Map(scopedLocations.map((l) => [l.id, l]));

  const outletWhere = options.outletId
    ? { outletId: options.outletId }
    : effectiveAuth.hasGlobalScope || isUnscopedCashier
      ? {}
      : { outletId: { in: effectiveAuth.outletIds } };

  const [
    balances,
    policies,
    costVersions,
    ledgerEvents14d,
    pendingReqs,
    stockoutRows,
    wasteRows,
    wasteLedgerRows,
  ] = await Promise.all([
    scopedLocationIds.length === 0
      ? Promise.resolve([])
      : db.stockBalance.findMany({
          where: {
            locationId: { in: scopedLocationIds },
            item: { isActive: true },
            location: { isActive: true },
          },
          include: {
            item: { select: { id: true, code: true, name: true, category: true, baseUnit: true } },
            location: { select: { id: true, code: true, name: true, stockStage: true, outletId: true } },
          },
        }),
    scopedLocationIds.length === 0
      ? Promise.resolve([])
      : db.itemLocationPolicy.findMany({
          where: { locationId: { in: scopedLocationIds } },
          select: { itemId: true, locationId: true, reorderLevel: true },
        }),
    hasFinancialAccess
      ? db.costVersion.findMany({
          where: { status: { not: "SUPERSEDED" } },
          orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
          select: { itemId: true, unitCostPerBase: true },
        })
      : Promise.resolve([]),
    scopedLocationIds.length === 0
      ? Promise.resolve([])
      : db.ledgerEvent.findMany({
          where: {
            locationId: { in: scopedLocationIds },
            businessDate: { gte: trendStart },
          },
          select: { businessDate: true, eventType: true },
        }),
    scopedLocationIds.length === 0
      ? Promise.resolve([])
      : db.purchaseRequisition.findMany({
          where: {
            locationId: { in: scopedLocationIds },
            status: "SUBMITTED",
          },
          include: { lines: { select: { id: true } } },
          orderBy: { createdAt: "desc" },
          take: 25,
        }),
    hasEmptyScope && !options.outletId
      ? Promise.resolve([])
      : db.stockoutIncident.findMany({
          where: {
            ...outletWhere,
            OR: [{ status: "OPEN" }, { startedAt: { gte: windowStart } }],
          },
          include: { outlet: { select: { code: true, name: true } } },
        }),
    scopedLocationIds.length === 0
      ? Promise.resolve([])
      : db.wasteEvent.findMany({
          where: {
            locationId: { in: scopedLocationIds },
            businessDate: { gte: windowStart },
          },
          select: { id: true, wasteType: true, baseQty: true },
        }),
    hasFinancialAccess && scopedLocationIds.length > 0
      ? db.ledgerEvent.findMany({
          where: {
            locationId: { in: scopedLocationIds },
            businessDate: { gte: windowStart },
            eventType: "WASTE",
          },
          select: { refId: true, totalCost: true },
        })
      : Promise.resolve([]),
  ]);

  const policyMap = new Map<string, Decimal>();
  for (const p of policies) {
    policyMap.set(`${p.itemId}::${p.locationId}`, new Decimal(p.reorderLevel.toString()));
  }

  const latestCostByItem = new Map<string, Decimal>();
  for (const cv of costVersions) {
    if (!latestCostByItem.has(cv.itemId)) {
      latestCostByItem.set(cv.itemId, new Decimal(cv.unitCostPerBase.toString()));
    }
  }

  let okCount = 0;
  let reorderCount = 0;
  let outOfStockCount = 0;
  let totalStockValue = new Decimal(0);

  const stageAcc = new Map<string, { itemCount: number; totalValue: Decimal }>(
    STAGE_META.map((s) => [s.key, { itemCount: 0, totalValue: new Decimal(0) }]),
  );

  const categoryAcc = new Map<string, { okCount: number; lowOrOutCount: number; totalValue: Decimal }>();
  const watchlistCandidates: Array<{
    itemId: string;
    itemCode: string;
    itemName: string;
    category: string;
    baseUnit: string;
    locationId: string;
    locationCode: string;
    locationName: string;
    bookQtyDec: Decimal;
    reorderLevelDec: Decimal;
    status: "OUT" | "REORDER_NOW";
  }> = [];

  for (const bal of balances) {
    const book = new Decimal(bal.bookQty.toString());
    const reorder = policyMap.get(`${bal.itemId}::${bal.locationId}`) ?? new Decimal(0);
    const isOut = book.lte(0);
    const isReorder = !isOut && reorder.gt(0) && book.lte(reorder);

    if (isOut) outOfStockCount += 1;
    else if (isReorder) reorderCount += 1;
    else okCount += 1;

    let lineValue = new Decimal(0);
    if (hasFinancialAccess) {
      const avg = new Decimal(bal.avgUnitCost.toString());
      const effectiveCost = avg.gt(0) ? avg : (latestCostByItem.get(bal.itemId) ?? null);
      if (effectiveCost && book.gt(0)) {
        lineValue = roundCurrency(book.mul(effectiveCost));
        totalStockValue = totalStockValue.plus(lineValue);
      }
    }

    const stage = stageAcc.get(bal.location.stockStage);
    if (stage) {
      stage.itemCount += 1;
      stage.totalValue = stage.totalValue.plus(lineValue);
    }

    const cat = categoryAcc.get(bal.item.category) ?? {
      okCount: 0,
      lowOrOutCount: 0,
      totalValue: new Decimal(0),
    };
    if (isOut || isReorder) cat.lowOrOutCount += 1;
    else cat.okCount += 1;
    cat.totalValue = cat.totalValue.plus(lineValue);
    categoryAcc.set(bal.item.category, cat);

    if (isOut || isReorder) {
      watchlistCandidates.push({
        itemId: bal.item.id,
        itemCode: bal.item.code,
        itemName: bal.item.name,
        category: bal.item.category,
        baseUnit: bal.item.baseUnit,
        locationId: bal.location.id,
        locationCode: bal.location.code,
        locationName: bal.location.name,
        bookQtyDec: book,
        reorderLevelDec: reorder,
        status: isOut ? "OUT" : "REORDER_NOW",
      });
    }
  }

  watchlistCandidates.sort((a, b) => {
    if (a.status !== b.status) return a.status === "OUT" ? -1 : 1;
    const cmp = a.bookQtyDec.comparedTo(b.bookQtyDec);
    if (cmp !== 0) return cmp;
    return a.itemName.localeCompare(b.itemName);
  });

  const categoryCounts = Array.from(categoryAcc.entries())
    .map(([category, v]) => ({
      category,
      okCount: v.okCount,
      lowOrOutCount: v.lowOrOutCount,
      totalValueGhs: hasFinancialAccess ? roundCurrency(v.totalValue).toFixed(2) : null,
      _sortVal: v.totalValue,
      _sortCount: v.okCount + v.lowOrOutCount,
    }))
    .sort((a, b) => {
      if (hasFinancialAccess) {
        const cmp = b._sortVal.comparedTo(a._sortVal);
        if (cmp !== 0) return cmp;
      }
      return b._sortCount - a._sortCount;
    })
    .slice(0, 10)
    .map(({ _sortVal, _sortCount, ...rest }) => {
      void _sortVal;
      void _sortCount;
      return rest;
    });

  // 14-day operational activity trend
  const activityMap = new Map(
    trendDates.map((date) => [
      date,
      { date, receipts: 0, transfers: 0, production: 0, waste: 0, adjustments: 0 },
    ]),
  );
  for (const ev of ledgerEvents14d) {
    const key = ev.businessDate.toISOString().slice(0, 10);
    const bucket = activityMap.get(key);
    if (!bucket) continue;
    switch (ev.eventType) {
      case "OPENING":
      case "RECEIPT":
        bucket.receipts += 1;
        break;
      case "TRANSFER_IN":
      case "TRANSFER_OUT":
      case "ISSUE":
        bucket.transfers += 1;
        break;
      case "PRODUCTION_CONSUME":
      case "PRODUCTION_OUTPUT":
        bucket.production += 1;
        break;
      case "WASTE":
        bucket.waste += 1;
        break;
      default:
        bucket.adjustments += 1;
        break;
    }
  }

  // Stockouts summary
  let openStockouts = 0;
  const stockoutByOutletMap = new Map<
    string,
    { outletCode: string; outletName: string; incidentCount: number; openCount: number; lostRev: Decimal }
  >();
  for (const s of stockoutRows) {
    if (s.status === "OPEN") openStockouts += 1;
    const key = s.outletId;
    const cur = stockoutByOutletMap.get(key) ?? {
      outletCode: s.outlet.code,
      outletName: s.outlet.name,
      incidentCount: 0,
      openCount: 0,
      lostRev: new Decimal(0),
    };
    cur.incidentCount += 1;
    if (s.status === "OPEN") cur.openCount += 1;
    cur.lostRev = cur.lostRev.plus(new Decimal(s.estimatedLostRevenue.toString()));
    stockoutByOutletMap.set(key, cur);
  }

  // Waste summary
  const wasteValueByRefId = new Map<string, Decimal>();
  let totalWasteValue = new Decimal(0);
  if (hasFinancialAccess) {
    for (const wl of wasteLedgerRows) {
      const costAbs = new Decimal(wl.totalCost.toString()).abs();
      totalWasteValue = totalWasteValue.plus(costAbs);
      wasteValueByRefId.set(wl.refId, (wasteValueByRefId.get(wl.refId) ?? new Decimal(0)).plus(costAbs));
    }
  }

  const wasteTypeAcc = new Map<string, { eventCount: number; totalQty: Decimal; value: Decimal }>();
  for (const w of wasteRows) {
    const cur = wasteTypeAcc.get(w.wasteType) ?? {
      eventCount: 0,
      totalQty: new Decimal(0),
      value: new Decimal(0),
    };
    cur.eventCount += 1;
    cur.totalQty = cur.totalQty.plus(new Decimal(w.baseQty.toString()));
    if (hasFinancialAccess) {
      cur.value = cur.value.plus(wasteValueByRefId.get(w.id) ?? new Decimal(0));
    }
    wasteTypeAcc.set(w.wasteType, cur);
  }

  const wasteByType = Array.from(wasteTypeAcc.entries())
    .map(([wasteType, v]) => ({
      wasteType,
      eventCount: v.eventCount,
      totalQty: v.totalQty.toFixed(2),
      valueGhs: hasFinancialAccess ? roundCurrency(v.value).toFixed(2) : null,
      _sortVal: v.value,
      _sortCount: v.eventCount,
    }))
    .sort((a, b) => (hasFinancialAccess ? b._sortVal.comparedTo(a._sortVal) : b._sortCount - a._sortCount))
    .map(({ _sortVal, _sortCount, ...rest }) => {
      void _sortVal;
      void _sortCount;
      return rest;
    });

  let executive: MyAnalyticsResult["executive"] = null;
  if (hasFinancialAccess) {
    const [
      outlets,
      salesReports,
      openInvoices,
      pendingApprovals,
      pendingPasswordResets,
      pendingPos,
      submittedCounts,
      activeUsers,
      activeLocations,
      activeItems,
      recentAuditRows,
    ] = await Promise.all([
      db.outlet.findMany({
        where: { isActive: true, ...(options.outletId ? { id: options.outletId } : {}) },
        select: { id: true, code: true, name: true },
        orderBy: { name: "asc" },
      }),
      db.salesReport.findMany({
        where: {
          ...outletWhere,
          status: "POSTED",
          businessDate: { gte: windowStart },
        },
        include: { lines: { select: { frozenTotalCost: true, isUncosted: true } } },
        orderBy: { businessDate: "asc" },
      }),
      db.supplierInvoice.findMany({
        where: {
          status: { in: ["PENDING_VALIDATION", "APPROVED_OUTSTANDING", "PART_PAID", "DISPUTED"] },
        },
        select: { dueDate: true, grossPayable: true, allocatedPaid: true, appliedCredit: true },
      }),
      db.approvalRequest.count({ where: { status: "PENDING" } }),
      typeof db.alertEvent?.count === "function"
        ? db.alertEvent.count({
            where: { alertType: "PASSWORD_RESET_REQUEST", resolvedAt: null },
          })
        : Promise.resolve(0),
      db.purchaseOrder.count({
        where: { poStatus: { in: ["DRAFT", "SUBMITTED", "APPROVED_PENDING_CLEARANCE"] } },
      }),
      db.stockCount.count({ where: { status: "SUBMITTED" } }),
      db.user.count({ where: { isActive: true } }),
      db.location.count({ where: { isActive: true } }),
      db.item.count({ where: { isActive: true } }),
      hasAuditAccess
        ? db.auditEvent.findMany({
            include: { actor: { select: { fullName: true, username: true } } },
            orderBy: { createdAt: "desc" },
            take: 8,
          })
        : Promise.resolve([]),
    ]);

    let netSalesTotal = new Decimal(0);
    let stdCogsTotal = new Decimal(0);
    let uncostedSalesLines = 0;

    const salesTrendMap = new Map(
      trendDates.map((date) => [
        date,
        { date, netSales: new Decimal(0), stdCogs: new Decimal(0), reportCount: 0 },
      ]),
    );

    const outletStats = new Map<
      string,
      { id: string; code: string; name: string; netSales: Decimal; stdCogs: Decimal; reportCount: number }
    >(
      outlets.map((o) => [
        o.id,
        { id: o.id, code: o.code, name: o.name, netSales: new Decimal(0), stdCogs: new Decimal(0), reportCount: 0 },
      ]),
    );

    for (const r of salesReports) {
      const repTotal = new Decimal(r.reportedTotal.toString());
      let repCost = new Decimal(0);
      for (const l of r.lines) {
        if (l.isUncosted) uncostedSalesLines += 1;
        if (l.frozenTotalCost) {
          repCost = repCost.plus(new Decimal(l.frozenTotalCost.toString()));
        }
      }
      netSalesTotal = netSalesTotal.plus(repTotal);
      stdCogsTotal = stdCogsTotal.plus(repCost);

      const dKey = r.businessDate.toISOString().slice(0, 10);
      const tBucket = salesTrendMap.get(dKey);
      if (tBucket) {
        tBucket.netSales = tBucket.netSales.plus(repTotal);
        tBucket.stdCogs = tBucket.stdCogs.plus(repCost);
        tBucket.reportCount += 1;
      }

      const oBucket = outletStats.get(r.outletId);
      if (oBucket) {
        oBucket.netSales = oBucket.netSales.plus(repTotal);
        oBucket.stdCogs = oBucket.stdCogs.plus(repCost);
        oBucket.reportCount += 1;
      }
    }

    const stdGpTotal = netSalesTotal.minus(stdCogsTotal);
    const standardGpPct = netSalesTotal.gt(0)
      ? stdGpTotal.div(netSalesTotal).mul(100).toFixed(2)
      : null;

    const bucketDefs = [
      { bucket: "Current", count: 0, amount: new Decimal(0) },
      { bucket: "1–30d", count: 0, amount: new Decimal(0) },
      { bucket: "31–60d", count: 0, amount: new Decimal(0) },
      { bucket: "61–90d", count: 0, amount: new Decimal(0) },
      { bucket: "90+d", count: 0, amount: new Decimal(0) },
    ];
    let totalOutstanding = new Decimal(0);
    let overdueOutstanding = new Decimal(0);
    let overdueInvoiceCount = 0;

    for (const inv of openInvoices) {
      const gross = new Decimal(inv.grossPayable.toString());
      const paid = new Decimal(inv.allocatedPaid.toString());
      const credit = new Decimal(inv.appliedCredit.toString());
      const outstanding = Decimal.max(0, gross.minus(paid).minus(credit));
      if (outstanding.lte(0)) continue;
      totalOutstanding = totalOutstanding.plus(outstanding);

      const msDiff = todayDate.getTime() - inv.dueDate.getTime();
      const daysOverdue = Math.floor(msDiff / (24 * 60 * 60 * 1000));
      let idx = 0;
      if (daysOverdue > 90) idx = 4;
      else if (daysOverdue > 60) idx = 3;
      else if (daysOverdue > 30) idx = 2;
      else if (daysOverdue > 0) idx = 1;

      bucketDefs[idx]!.count += 1;
      bucketDefs[idx]!.amount = bucketDefs[idx]!.amount.plus(outstanding);
      if (daysOverdue > 0) {
        overdueInvoiceCount += 1;
        overdueOutstanding = overdueOutstanding.plus(outstanding);
      }
    }

    const openStockoutCountByOutletId = new Map<string, number>();
    for (const s of stockoutRows) {
      if (s.status === "OPEN") {
        openStockoutCountByOutletId.set(
          s.outletId,
          (openStockoutCountByOutletId.get(s.outletId) ?? 0) + 1,
        );
      }
    }

    const outletPerformance = Array.from(outletStats.values())
      .map((o) => {
        const gp = o.netSales.minus(o.stdCogs);
        const gpPct = o.netSales.gt(0) ? gp.div(o.netSales).mul(100).toFixed(2) : null;
        return {
          outletId: o.id,
          outletCode: o.code,
          outletName: o.name,
          netSalesGhs: roundCurrency(o.netSales).toFixed(2),
          standardCogsGhs: roundCurrency(o.stdCogs).toFixed(2),
          standardGpGhs: roundCurrency(gp).toFixed(2),
          standardGpPct: gpPct,
          reportCount: o.reportCount,
          openStockouts: openStockoutCountByOutletId.get(o.id) ?? 0,
          _sortSales: o.netSales,
        };
      })
      .sort((a, b) => {
        const cmp = b._sortSales.comparedTo(a._sortSales);
        if (cmp !== 0) return cmp;
        return a.outletName.localeCompare(b.outletName);
      })
      .map(({ _sortSales, ...rest }) => {
        void _sortSales;
        return rest;
      });

    executive = {
      netSalesGhs: roundCurrency(netSalesTotal).toFixed(2),
      standardCogsGhs: roundCurrency(stdCogsTotal).toFixed(2),
      standardGpGhs: roundCurrency(stdGpTotal).toFixed(2),
      standardGpPct,
      salesReportCount: salesReports.length,
      uncostedSalesLines,
      salesTrend: Array.from(salesTrendMap.values()).map((t) => ({
        date: t.date,
        netSalesGhs: roundCurrency(t.netSales).toFixed(2),
        standardGpGhs: roundCurrency(t.netSales.minus(t.stdCogs)).toFixed(2),
        reportCount: t.reportCount,
      })),
      outletPerformance,
      payables: {
        openInvoiceCount: bucketDefs.reduce((s, b) => s + b.count, 0),
        overdueInvoiceCount,
        totalOutstandingGhs: roundCurrency(totalOutstanding).toFixed(2),
        overdueOutstandingGhs: roundCurrency(overdueOutstanding).toFixed(2),
        ageingBuckets: bucketDefs.map((b) => ({
          bucket: b.bucket,
          count: b.count,
          amountGhs: roundCurrency(b.amount).toFixed(2),
        })),
      },
      governance: {
        pendingApprovals,
        pendingPasswordResets,
        pendingPos,
        submittedCounts,
        activeUsers,
        activeOutlets: outlets.length,
        activeLocations,
        activeItems,
      },
      recentActivity: recentAuditRows.map((a) => ({
        id: a.id,
        action: a.action,
        entityType: a.entityType,
        actorName: a.actor?.fullName ?? a.actor?.username ?? "System",
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  return {
    asOf: new Date().toISOString(),
    windowDays,
    persona: {
      primaryRole,
      dashboardTitle: personaMeta.title,
      dashboardSubtitle: personaMeta.subtitle,
      isExecutive: hasFinancialAccess,
      hasFinancialAccess,
      hasAuditAccess,
    },
    stockHealth: {
      totalLines: balances.length,
      okCount,
      reorderCount,
      outOfStockCount,
      totalValueGhs: hasFinancialAccess ? roundCurrency(totalStockValue).toFixed(2) : null,
      stageBreakdown: STAGE_META.map((s) => {
        const entry = stageAcc.get(s.key) ?? { itemCount: 0, totalValue: new Decimal(0) };
        return {
          stage: s.key,
          label: s.label,
          itemCount: entry.itemCount,
          totalValueGhs: hasFinancialAccess ? roundCurrency(entry.totalValue).toFixed(2) : null,
        };
      }),
      lowStockWatchlist: watchlistCandidates.slice(0, 12).map((w) => ({
        itemId: w.itemId,
        itemCode: w.itemCode,
        itemName: w.itemName,
        category: w.category,
        baseUnit: w.baseUnit,
        locationId: w.locationId,
        locationCode: w.locationCode,
        locationName: w.locationName,
        bookQty: w.bookQtyDec.toString(),
        reorderLevel: w.reorderLevelDec.toString(),
        status: w.status,
      })),
      categoryCounts,
    },
    activityTrend: Array.from(activityMap.values()),
    operations: {
      pendingRequisitions: pendingReqs.length,
      recentRequisitions: pendingReqs.slice(0, 6).map((r) => ({
        id: r.id,
        requisitionNumber: r.requisitionNumber,
        locationName: locationById.get(r.locationId)?.name ?? "Unknown Location",
        lineCount: r.lines.length,
        neededByDate: r.neededByDate.toISOString().slice(0, 10),
        status: r.status,
      })),
      openStockouts,
      stockoutsByOutlet: Array.from(stockoutByOutletMap.values())
        .sort((a, b) => b.openCount - a.openCount || b.incidentCount - a.incidentCount)
        .map((s) => ({
          outletCode: s.outletCode,
          outletName: s.outletName,
          incidentCount: s.incidentCount,
          openCount: s.openCount,
          estimatedLostRevenueGhs: hasFinancialAccess ? roundCurrency(s.lostRev).toFixed(2) : null,
        })),
      wasteEvents30d: wasteRows.length,
      wasteValue30dGhs: hasFinancialAccess ? roundCurrency(totalWasteValue).toFixed(2) : null,
      wasteByType,
    },
    executive,
  };
}
