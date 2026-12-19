import {
  Decimal,
  ErrorCode,
  getCategoryGroup,
  roundCurrency,
  STANDARD_STORE_CATEGORIES,
  type CategoryGroup,
} from "@oysta/shared";
import type { LedgerEventType, PrismaClient, StockStage } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { assertOutletScope } from "../auth/auth.middleware.js";
import type { AuthContext } from "../auth/auth.service.js";
import { computeNewAverageCost } from "../ledger/ledger.service.js";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const SHORT_MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export interface MonthBounds {
  month: string;
  label: string;
  shortLabel: string;
  startIso: string;
  endIso: string;
  startDate: Date;
  endDate: Date;
}

export function getMonthBounds(month: string): MonthBounds {
  if (!/^\d{4}-\d{2}$/.test(month)) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Invalid month format "${month}". Expected YYYY-MM.`);
  }
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  if (!Number.isInteger(year) || !Number.isInteger(m) || m < 1 || m > 12) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Invalid calendar month "${month}".`);
  }
  const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const startIso = `${month}-01`;
  const endIso = `${month}-${String(lastDay).padStart(2, "0")}`;
  return {
    month,
    label: `${MONTH_NAMES[m - 1]} ${year}`,
    shortLabel: `${SHORT_MONTH_NAMES[m - 1]} ${year}`,
    startIso,
    endIso,
    startDate: new Date(`${startIso}T00:00:00.000Z`),
    endDate: new Date(`${endIso}T23:59:59.999Z`),
  };
}

export function getCurrentAccraMonth(): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Accra",
    year: "numeric",
    month: "2-digit",
  });
  const parts = formatter.formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? String(new Date().getUTCFullYear());
  const m = parts.find((p) => p.type === "month")?.value ?? String(new Date().getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function getTrailingMonths(month: string, count = 6): string[] {
  getMonthBounds(month);
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const result: string[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const dt = new Date(Date.UTC(year, m - 1 - offset, 1));
    result.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return result;
}

export interface SnapshotLedgerEventInput {
  businessDate: Date;
  createdAt?: Date;
  eventType: LedgerEventType;
  itemId: string;
  locationId: string;
  baseQtyDelta: Decimal.Value;
  unitCost: Decimal.Value;
  totalCost: Decimal.Value;
}

export interface SnapshotItemMeta {
  id: string;
  code: string;
  name: string;
  category: string;
  baseUnit: string;
}

export interface SnapshotLocationMeta {
  id: string;
  code: string;
  name: string;
  outletId: string | null;
  stockStage: StockStage;
}

export interface SnapshotSalesReportInput {
  id: string;
  businessDate: Date;
  outletId: string;
  shift: string;
  channel: string;
  reportRef: string;
  reportedTotal: Decimal.Value;
  status: string;
  lines: Array<{
    frozenTotalCost: Decimal.Value | null;
    isUncosted: boolean;
  }>;
}

export interface HistoricalInventoryRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  category: string;
  baseUnit: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  stockStage: StockStage;
  openingQty: string;
  openingValueGhs: string;
  openingsInMonthQty: string;
  receiptsQty: string;
  receiptsValueGhs: string;
  transfersInQty: string;
  transfersOutQty: string;
  consumptionQty: string;
  wasteQty: string;
  wasteValueGhs: string;
  returnsQty: string;
  countAdjQty: string;
  closingQty: string;
  closingUnitCostGhs: string;
  closingValueGhs: string;
}

export interface HistoricalCategoryRow {
  category: string;
  group: CategoryGroup;
  itemCount: number;
  openingValueGhs: string;
  receiptsValueGhs: string;
  wasteValueGhs: string;
  stage1ValueGhs: string;
  stage2ValueGhs: string;
  stage3ValueGhs: string;
  closingValueGhs: string;
}

export interface MonthlyTrendPoint {
  month: string;
  label: string;
  receiptsValueGhs: string;
  netSalesGhs: string;
  wasteValueGhs: string;
  closingValueGhs: string;
}

function eventMonthKey(d: Date): string {
  return d.toISOString().slice(0, 7);
}

function isBeforeMonth(d: Date, startIso: string): boolean {
  return d.toISOString().slice(0, 10) < startIso;
}

function isInMonth(d: Date, startIso: string, endIso: string): boolean {
  const iso = d.toISOString().slice(0, 10);
  return iso >= startIso && iso <= endIso;
}

export function buildMonthlySnapshotFromEvents(input: {
  month: string;
  events: SnapshotLedgerEventInput[];
  items: SnapshotItemMeta[];
  locations: SnapshotLocationMeta[];
  salesReports: SnapshotSalesReportInput[];
  trendMonths?: string[];
}) {
  const bounds = getMonthBounds(input.month);
  const trendMonths = input.trendMonths ?? getTrailingMonths(input.month, 6);
  const trendSet = new Set(trendMonths);

  const itemMap = new Map(input.items.map((i) => [i.id, i]));
  const locMap = new Map(input.locations.map((l) => [l.id, l]));

  const sortedEvents = [...input.events]
    .filter((e) => e.businessDate.toISOString().slice(0, 10) <= bounds.endIso)
    .sort((a, b) => {
      const da = a.businessDate.toISOString().slice(0, 10);
      const db = b.businessDate.toISOString().slice(0, 10);
      if (da !== db) return da.localeCompare(db);
      const ca = a.createdAt ? a.createdAt.getTime() : 0;
      const cb = b.createdAt ? b.createdAt.getTime() : 0;
      return ca - cb;
    });

  interface BucketState {
    itemId: string;
    locationId: string;
    runningQty: Decimal;
    runningAvgCost: Decimal;
    openingQty: Decimal;
    openingVal: Decimal;
    openingsInMonthQty: Decimal;
    openingsInMonthVal: Decimal;
    receiptsQty: Decimal;
    receiptsVal: Decimal;
    transfersInQty: Decimal;
    transfersInVal: Decimal;
    transfersOutQty: Decimal;
    transfersOutVal: Decimal;
    consumptionQty: Decimal;
    consumptionVal: Decimal;
    wasteQty: Decimal;
    wasteVal: Decimal;
    returnsQty: Decimal;
    returnsVal: Decimal;
    countAdjQty: Decimal;
    countAdjVal: Decimal;
  }

  const buckets = new Map<string, BucketState>();
  const getBucket = (itemId: string, locationId: string): BucketState => {
    const key = `${itemId}::${locationId}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        itemId,
        locationId,
        runningQty: new Decimal(0),
        runningAvgCost: new Decimal(0),
        openingQty: new Decimal(0),
        openingVal: new Decimal(0),
        openingsInMonthQty: new Decimal(0),
        openingsInMonthVal: new Decimal(0),
        receiptsQty: new Decimal(0),
        receiptsVal: new Decimal(0),
        transfersInQty: new Decimal(0),
        transfersInVal: new Decimal(0),
        transfersOutQty: new Decimal(0),
        transfersOutVal: new Decimal(0),
        consumptionQty: new Decimal(0),
        consumptionVal: new Decimal(0),
        wasteQty: new Decimal(0),
        wasteVal: new Decimal(0),
        returnsQty: new Decimal(0),
        returnsVal: new Decimal(0),
        countAdjQty: new Decimal(0),
        countAdjVal: new Decimal(0),
      };
      buckets.set(key, b);
    }
    return b;
  };

  // Track rolling end-of-month balances for 6-month trend
  const trendReceipts = new Map<string, Decimal>();
  const trendWaste = new Map<string, Decimal>();
  const trendSales = new Map<string, Decimal>();
  const trendClosingVal = new Map<string, Decimal>();
  for (const m of trendMonths) {
    trendReceipts.set(m, new Decimal(0));
    trendWaste.set(m, new Decimal(0));
    trendSales.set(m, new Decimal(0));
    trendClosingVal.set(m, new Decimal(0));
  }

  const runningByKey = new Map<string, { qty: Decimal; avg: Decimal }>();
  const snapshotTrendMonth = (m: string) => {
    let total = new Decimal(0);
    for (const st of runningByKey.values()) {
      if (st.qty.gt(0)) {
        total = total.plus(roundCurrency(st.qty.mul(st.avg)));
      }
    }
    trendClosingVal.set(m, total);
  };

  let openingFrozen = false;
  let trendCursorIdx = 0;

  const advanceTrendBefore = (eventIsoDate: string) => {
    while (trendCursorIdx < trendMonths.length) {
      const tm = trendMonths[trendCursorIdx]!;
      const tmBounds = getMonthBounds(tm);
      if (eventIsoDate > tmBounds.endIso) {
        snapshotTrendMonth(tm);
        trendCursorIdx += 1;
      } else {
        break;
      }
    }
  };

  for (const ev of sortedEvents) {
    if (!itemMap.has(ev.itemId) || !locMap.has(ev.locationId)) continue;
    const evDateIso = ev.businessDate.toISOString().slice(0, 10);
    const evMonth = evDateIso.slice(0, 7);

    advanceTrendBefore(evDateIso);

    if (!openingFrozen && !isBeforeMonth(ev.businessDate, bounds.startIso)) {
      for (const b of buckets.values()) {
        b.openingQty = b.runningQty;
        b.openingVal = b.runningQty.gt(0) ? roundCurrency(b.runningQty.mul(b.runningAvgCost)) : new Decimal(0);
      }
      openingFrozen = true;
    }

    const b = getBucket(ev.itemId, ev.locationId);
    const delta = new Decimal(ev.baseQtyDelta);
    const unitCost = new Decimal(ev.unitCost);
    const totalCostAbs = new Decimal(ev.totalCost).abs();

    const prevQty = b.runningQty;
    const prevAvg = b.runningAvgCost;
    const nextQty = prevQty.plus(delta);
    const nextAvg = delta.gt(0)
      ? computeNewAverageCost(prevQty, prevAvg, delta, unitCost, "MWAC")
      : prevAvg;

    b.runningQty = nextQty;
    b.runningAvgCost = nextAvg;
    runningByKey.set(`${ev.itemId}::${ev.locationId}`, { qty: nextQty, avg: nextAvg });

    if (trendSet.has(evMonth)) {
      if (ev.eventType === "RECEIPT") {
        trendReceipts.set(evMonth, (trendReceipts.get(evMonth) ?? new Decimal(0)).plus(totalCostAbs));
      } else if (ev.eventType === "WASTE") {
        trendWaste.set(evMonth, (trendWaste.get(evMonth) ?? new Decimal(0)).plus(totalCostAbs));
      }
    }

    if (isInMonth(ev.businessDate, bounds.startIso, bounds.endIso)) {
      switch (ev.eventType) {
        case "OPENING":
          b.openingsInMonthQty = b.openingsInMonthQty.plus(delta);
          b.openingsInMonthVal = b.openingsInMonthVal.plus(delta.gte(0) ? totalCostAbs : totalCostAbs.neg());
          break;
        case "RECEIPT":
          b.receiptsQty = b.receiptsQty.plus(delta);
          b.receiptsVal = b.receiptsVal.plus(totalCostAbs);
          break;
        case "TRANSFER_IN":
        case "PRODUCTION_OUTPUT":
          b.transfersInQty = b.transfersInQty.plus(delta);
          b.transfersInVal = b.transfersInVal.plus(totalCostAbs);
          break;
        case "TRANSFER_OUT":
        case "ISSUE":
          b.transfersOutQty = b.transfersOutQty.plus(delta.abs());
          b.transfersOutVal = b.transfersOutVal.plus(totalCostAbs);
          break;
        case "PRODUCTION_CONSUME":
          b.consumptionQty = b.consumptionQty.plus(delta.abs());
          b.consumptionVal = b.consumptionVal.plus(totalCostAbs);
          break;
        case "WASTE":
          b.wasteQty = b.wasteQty.plus(delta.abs());
          b.wasteVal = b.wasteVal.plus(totalCostAbs);
          break;
        case "SUPPLIER_RETURN":
          b.returnsQty = b.returnsQty.plus(delta.abs());
          b.returnsVal = b.returnsVal.plus(totalCostAbs);
          break;
        case "COUNT_ADJUSTMENT":
        case "REVERSAL":
          b.countAdjQty = b.countAdjQty.plus(delta);
          b.countAdjVal = b.countAdjVal.plus(delta.gte(0) ? totalCostAbs : totalCostAbs.neg());
          break;
      }
    }
  }

  // Freeze opening if all events were before the selected month
  if (!openingFrozen) {
    for (const b of buckets.values()) {
      b.openingQty = b.runningQty;
      b.openingVal = b.runningQty.gt(0) ? roundCurrency(b.runningQty.mul(b.runningAvgCost)) : new Decimal(0);
    }
  }

  // Snapshot remaining trend months through bounds.endIso
  while (trendCursorIdx < trendMonths.length) {
    snapshotTrendMonth(trendMonths[trendCursorIdx]!);
    trendCursorIdx += 1;
  }

  let openingTotal = new Decimal(0);
  let openingsInMonthTotal = new Decimal(0);
  let receiptsTotal = new Decimal(0);
  let transfersInTotal = new Decimal(0);
  let transfersOutTotal = new Decimal(0);
  let consumptionTotal = new Decimal(0);
  let wasteTotal = new Decimal(0);
  let returnsTotal = new Decimal(0);
  let closingTotal = new Decimal(0);
  let stage1Total = new Decimal(0);
  let stage2Total = new Decimal(0);
  let stage3Total = new Decimal(0);

  const catAcc = new Map<
    string,
    {
      itemIds: Set<string>;
      opening: Decimal;
      receipts: Decimal;
      waste: Decimal;
      stage1: Decimal;
      stage2: Decimal;
      stage3: Decimal;
      closing: Decimal;
    }
  >();
  for (const cat of STANDARD_STORE_CATEGORIES) {
    catAcc.set(cat, {
      itemIds: new Set(),
      opening: new Decimal(0),
      receipts: new Decimal(0),
      waste: new Decimal(0),
      stage1: new Decimal(0),
      stage2: new Decimal(0),
      stage3: new Decimal(0),
      closing: new Decimal(0),
    });
  }

  const inventoryRows: HistoricalInventoryRow[] = [];

  for (const b of buckets.values()) {
    const item = itemMap.get(b.itemId);
    const loc = locMap.get(b.locationId);
    if (!item || !loc) continue;

    const closingQty = b.runningQty;
    const closingVal = closingQty.gt(0) ? roundCurrency(closingQty.mul(b.runningAvgCost)) : new Decimal(0);

    openingTotal = openingTotal.plus(b.openingVal);
    openingsInMonthTotal = openingsInMonthTotal.plus(b.openingsInMonthVal);
    receiptsTotal = receiptsTotal.plus(b.receiptsVal);
    transfersInTotal = transfersInTotal.plus(b.transfersInVal);
    transfersOutTotal = transfersOutTotal.plus(b.transfersOutVal);
    consumptionTotal = consumptionTotal.plus(b.consumptionVal);
    wasteTotal = wasteTotal.plus(b.wasteVal);
    returnsTotal = returnsTotal.plus(b.returnsVal);
    closingTotal = closingTotal.plus(closingVal);

    if (loc.stockStage === "SUB_STORE_1_BULK") stage1Total = stage1Total.plus(closingVal);
    else if (loc.stockStage === "SUB_STORE_2_PROCESSED") stage2Total = stage2Total.plus(closingVal);
    else stage3Total = stage3Total.plus(closingVal);

    let c = catAcc.get(item.category);
    if (!c) {
      c = {
        itemIds: new Set(),
        opening: new Decimal(0),
        receipts: new Decimal(0),
        waste: new Decimal(0),
        stage1: new Decimal(0),
        stage2: new Decimal(0),
        stage3: new Decimal(0),
        closing: new Decimal(0),
      };
      catAcc.set(item.category, c);
    }
    c.itemIds.add(item.id);
    c.opening = c.opening.plus(b.openingVal).plus(b.openingsInMonthVal);
    c.receipts = c.receipts.plus(b.receiptsVal);
    c.waste = c.waste.plus(b.wasteVal);
    c.closing = c.closing.plus(closingVal);
    if (loc.stockStage === "SUB_STORE_1_BULK") c.stage1 = c.stage1.plus(closingVal);
    else if (loc.stockStage === "SUB_STORE_2_PROCESSED") c.stage2 = c.stage2.plus(closingVal);
    else c.stage3 = c.stage3.plus(closingVal);

    inventoryRows.push({
      itemId: item.id,
      itemCode: item.code,
      itemName: item.name,
      category: item.category,
      baseUnit: item.baseUnit,
      locationId: loc.id,
      locationCode: loc.code,
      locationName: loc.name,
      stockStage: loc.stockStage,
      openingQty: b.openingQty.toFixed(2),
      openingValueGhs: b.openingVal.toFixed(2),
      openingsInMonthQty: b.openingsInMonthQty.toFixed(2),
      receiptsQty: b.receiptsQty.toFixed(2),
      receiptsValueGhs: b.receiptsVal.toFixed(2),
      transfersInQty: b.transfersInQty.toFixed(2),
      transfersOutQty: b.transfersOutQty.toFixed(2),
      consumptionQty: b.consumptionQty.toFixed(2),
      wasteQty: b.wasteQty.toFixed(2),
      wasteValueGhs: b.wasteVal.toFixed(2),
      returnsQty: b.returnsQty.toFixed(2),
      countAdjQty: b.countAdjQty.toFixed(2),
      closingQty: closingQty.toFixed(2),
      closingUnitCostGhs: b.runningAvgCost.toFixed(4),
      closingValueGhs: closingVal.toFixed(2),
    });
  }

  inventoryRows.sort(
    (a, b) => a.itemName.localeCompare(b.itemName) || a.locationCode.localeCompare(b.locationCode),
  );

  // Sales aggregation for selected month + trailing 6 months
  let netSales = new Decimal(0);
  let standardCogs = new Decimal(0);
  let uncostedSalesLines = 0;
  let monthSalesReportCount = 0;

  for (const sr of input.salesReports) {
    const srMonth = eventMonthKey(sr.businessDate);
    if (trendSet.has(srMonth)) {
      trendSales.set(srMonth, (trendSales.get(srMonth) ?? new Decimal(0)).plus(new Decimal(sr.reportedTotal)));
    }
    if (srMonth === input.month) {
      monthSalesReportCount += 1;
      netSales = netSales.plus(new Decimal(sr.reportedTotal));
      for (const l of sr.lines) {
        if (l.isUncosted || l.frozenTotalCost === null) {
          uncostedSalesLines += 1;
        } else {
          standardCogs = standardCogs.plus(new Decimal(l.frozenTotalCost));
        }
      }
    }
  }

  const effectiveOpening = roundCurrency(openingTotal.plus(openingsInMonthTotal));
  const actualCogs = roundCurrency(
    effectiveOpening
      .plus(receiptsTotal)
      .plus(transfersInTotal)
      .minus(transfersOutTotal)
      .minus(returnsTotal)
      .minus(closingTotal),
  );

  const standardGp = roundCurrency(netSales.minus(standardCogs));
  const actualGp = roundCurrency(netSales.minus(actualCogs));
  const costVariance = roundCurrency(actualCogs.minus(standardCogs));

  const standardGpPct = netSales.gt(0) ? standardGp.div(netSales).mul(100).toFixed(2) : null;
  const actualGpPct = netSales.gt(0) ? actualGp.div(netSales).mul(100).toFixed(2) : null;

  const standardOrder = STANDARD_STORE_CATEGORIES as readonly string[];
  const byCategory: HistoricalCategoryRow[] = Array.from(catAcc.entries())
    .sort(([a], [b]) => {
      const ia = standardOrder.indexOf(a);
      const ib = standardOrder.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b);
    })
    .map(([category, v]) => ({
      category,
      group: getCategoryGroup(category),
      itemCount: v.itemIds.size,
      openingValueGhs: roundCurrency(v.opening).toFixed(2),
      receiptsValueGhs: roundCurrency(v.receipts).toFixed(2),
      wasteValueGhs: roundCurrency(v.waste).toFixed(2),
      stage1ValueGhs: roundCurrency(v.stage1).toFixed(2),
      stage2ValueGhs: roundCurrency(v.stage2).toFixed(2),
      stage3ValueGhs: roundCurrency(v.stage3).toFixed(2),
      closingValueGhs: roundCurrency(v.closing).toFixed(2),
    }));

  const trend: MonthlyTrendPoint[] = trendMonths.map((m) => {
    const mb = getMonthBounds(m);
    return {
      month: m,
      label: mb.shortLabel,
      receiptsValueGhs: roundCurrency(trendReceipts.get(m) ?? new Decimal(0)).toFixed(2),
      netSalesGhs: roundCurrency(trendSales.get(m) ?? new Decimal(0)).toFixed(2),
      wasteValueGhs: roundCurrency(trendWaste.get(m) ?? new Decimal(0)).toFixed(2),
      closingValueGhs: roundCurrency(trendClosingVal.get(m) ?? new Decimal(0)).toFixed(2),
    };
  });

  return {
    summary: {
      openingCarriedForwardGhs: roundCurrency(openingTotal).toFixed(2),
      openingsInMonthGhs: roundCurrency(openingsInMonthTotal).toFixed(2),
      openingTotalGhs: effectiveOpening.toFixed(2),
      receiptsValueGhs: roundCurrency(receiptsTotal).toFixed(2),
      transfersInValueGhs: roundCurrency(transfersInTotal).toFixed(2),
      transfersOutValueGhs: roundCurrency(transfersOutTotal).toFixed(2),
      consumptionValueGhs: roundCurrency(consumptionTotal).toFixed(2),
      wasteValueGhs: roundCurrency(wasteTotal).toFixed(2),
      returnsValueGhs: roundCurrency(returnsTotal).toFixed(2),
      closingValueGhs: roundCurrency(closingTotal).toFixed(2),
      netSalesGhs: roundCurrency(netSales).toFixed(2),
      salesReportCount: monthSalesReportCount,
      standardCogsGhs: roundCurrency(standardCogs).toFixed(2),
      standardGpGhs: standardGp.toFixed(2),
      standardGpPct,
      actualCogsGhs: actualCogs.toFixed(2),
      actualGpGhs: actualGp.toFixed(2),
      actualGpPct,
      costVarianceGhs: costVariance.toFixed(2),
      uncostedSalesLines,
      activeBalanceRows: inventoryRows.length,
    },
    stageBreakdown: {
      stage1ValueGhs: roundCurrency(stage1Total).toFixed(2),
      stage2ValueGhs: roundCurrency(stage2Total).toFixed(2),
      stage3ValueGhs: roundCurrency(stage3Total).toFixed(2),
      combinedClosingValueGhs: roundCurrency(closingTotal).toFixed(2),
    },
    trend,
    byCategory,
    inventoryRows,
  };
}

export async function getMonthlyHistoricalReport(
  input: { month?: string; outletId?: string },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const month = input.month ?? getCurrentAccraMonth();
  const bounds = getMonthBounds(month);
  if (input.outletId) {
    assertOutletScope(auth, input.outletId);
  }

  const trendMonths = getTrailingMonths(month, 6);
  const trendStart = getMonthBounds(trendMonths[0]!).startDate;

  const [allOutlets, allLocations, allItems] = await Promise.all([
    db.outlet.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.location.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true, outletId: true, stockStage: true },
      orderBy: { code: "asc" },
    }),
    db.item.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true, category: true, baseUnit: true },
    }),
  ]);

  const outletMap = new Map(allOutlets.map((o) => [o.id, o]));
  const itemMap = new Map(allItems.map((i) => [i.id, i]));
  const locMap = new Map(allLocations.map((l) => [l.id, l]));

  const visibleOutlets = auth.hasGlobalScope
    ? allOutlets
    : allOutlets.filter((o) => auth.outletIds.includes(o.id));

  const scopedLocations = input.outletId
    ? allLocations.filter((l) => l.outletId === input.outletId)
    : auth.hasGlobalScope
      ? allLocations
      : allLocations.filter(
          (l) => auth.locationIds.includes(l.id) || (l.outletId !== null && auth.outletIds.includes(l.outletId)),
        );

  const scopedLocationIds = scopedLocations.map((l) => l.id);

  const salesOutletWhere = input.outletId
    ? { outletId: input.outletId }
    : auth.hasGlobalScope
      ? {}
      : { outletId: { in: auth.outletIds } };

  const [
    ledgerEvents,
    salesReports,
    wasteEvents,
    stockoutIncidents,
    periodCloses,
    distinctLedgerDates,
    distinctSalesDates,
  ] = await Promise.all([
    scopedLocationIds.length > 0
      ? db.ledgerEvent.findMany({
          where: {
            locationId: { in: scopedLocationIds },
            businessDate: { lte: bounds.endDate },
          },
          select: {
            businessDate: true,
            createdAt: true,
            eventType: true,
            itemId: true,
            locationId: true,
            baseQtyDelta: true,
            unitCost: true,
            totalCost: true,
          },
          orderBy: [{ businessDate: "asc" }, { createdAt: "asc" }],
        })
      : Promise.resolve([]),
    db.salesReport.findMany({
      where: {
        ...salesOutletWhere,
        status: { in: ["POSTED", "LOCKED"] },
        businessDate: { gte: trendStart, lte: bounds.endDate },
      },
      include: {
        lines: { select: { frozenTotalCost: true, isUncosted: true } },
      },
      orderBy: [{ businessDate: "desc" }, { createdAt: "desc" }],
    }),
    scopedLocationIds.length > 0
      ? db.wasteEvent.findMany({
          where: {
            locationId: { in: scopedLocationIds },
            businessDate: { gte: bounds.startDate, lte: bounds.endDate },
          },
          orderBy: { businessDate: "desc" },
        })
      : Promise.resolve([]),
    db.stockoutIncident.findMany({
      where: {
        ...salesOutletWhere,
        startedAt: { gte: bounds.startDate, lte: bounds.endDate },
      },
      orderBy: { startedAt: "desc" },
    }),
    db.periodClose.findMany({
      where: {
        ...(input.outletId ? { OR: [{ outletId: input.outletId }, { outletId: null }] } : {}),
        periodStart: { lte: bounds.endDate },
        periodEnd: { gte: bounds.startDate },
      },
      orderBy: { certifiedAt: "desc" },
    }),
    db.ledgerEvent.findMany({
      distinct: ["businessDate"],
      select: { businessDate: true },
      orderBy: { businessDate: "desc" },
      take: 365,
    }),
    db.salesReport.findMany({
      distinct: ["businessDate"],
      select: { businessDate: true },
      orderBy: { businessDate: "desc" },
      take: 365,
    }),
  ]);

  const snapshot = buildMonthlySnapshotFromEvents({
    month,
    events: ledgerEvents,
    items: allItems,
    locations: scopedLocations,
    salesReports,
    trendMonths,
  });

  // Month-scoped sales details & outlet breakdown
  const monthSales = salesReports.filter((r) => eventMonthKey(r.businessDate) === month);
  const salesByOutletAcc = new Map<
    string,
    { outletId: string; outletCode: string; outletName: string; reports: number; netSales: Decimal; stdCogs: Decimal }
  >();
  for (const sr of monthSales) {
    const outlet = outletMap.get(sr.outletId);
    const cur = salesByOutletAcc.get(sr.outletId) ?? {
      outletId: sr.outletId,
      outletCode: outlet?.code ?? "",
      outletName: outlet?.name ?? sr.outletId,
      reports: 0,
      netSales: new Decimal(0),
      stdCogs: new Decimal(0),
    };
    cur.reports += 1;
    cur.netSales = cur.netSales.plus(new Decimal(sr.reportedTotal.toString()));
    for (const l of sr.lines) {
      if (!l.isUncosted && l.frozenTotalCost !== null) {
        cur.stdCogs = cur.stdCogs.plus(new Decimal(l.frozenTotalCost.toString()));
      }
    }
    salesByOutletAcc.set(sr.outletId, cur);
  }

  const salesByOutlet = Array.from(salesByOutletAcc.values())
    .sort((a, b) => b.netSales.comparedTo(a.netSales))
    .map((v) => {
      const gp = roundCurrency(v.netSales.minus(v.stdCogs));
      return {
        outletId: v.outletId,
        outletCode: v.outletCode,
        outletName: v.outletName,
        reportCount: v.reports,
        netSalesGhs: roundCurrency(v.netSales).toFixed(2),
        standardCogsGhs: roundCurrency(v.stdCogs).toFixed(2),
        standardGpGhs: gp.toFixed(2),
        standardGpPct: v.netSales.gt(0) ? gp.div(v.netSales).mul(100).toFixed(2) : null,
      };
    });

  const certifiedPeriod = periodCloses.find((p) => p.status === "CERTIFIED_LOCKED");
  const periodStatus = certifiedPeriod ? "CERTIFIED_LOCKED" : periodCloses[0]?.status ?? "OPEN";

  const availableMonthsSet = new Set<string>([getCurrentAccraMonth()]);
  for (const r of distinctLedgerDates) availableMonthsSet.add(eventMonthKey(r.businessDate));
  for (const r of distinctSalesDates) availableMonthsSet.add(eventMonthKey(r.businessDate));
  const availableMonths = Array.from(availableMonthsSet)
    .sort((a, b) => b.localeCompare(a))
    .map((m) => ({ month: m, label: getMonthBounds(m).shortLabel }));

  const totalLostRevenue = stockoutIncidents.reduce(
    (acc, inc) => acc.plus(new Decimal(inc.estimatedLostRevenue.toString())),
    new Decimal(0),
  );

  return {
    month,
    monthLabel: bounds.label,
    periodStart: bounds.startIso,
    periodEnd: bounds.endIso,
    periodStatus,
    certifiedAt: certifiedPeriod?.certifiedAt?.toISOString() ?? null,
    generatedAt: new Date().toISOString(),
    outletScope: input.outletId
      ? { id: input.outletId, name: outletMap.get(input.outletId)?.name ?? input.outletId }
      : { id: null, name: "All Outlets (Consolidated)" },
    outlets: visibleOutlets,
    availableMonths,
    summary: {
      ...snapshot.summary,
      wasteEventCount: wasteEvents.length,
      stockoutCount: stockoutIncidents.length,
      estimatedLostRevenueGhs: roundCurrency(totalLostRevenue).toFixed(2),
    },
    stageBreakdown: snapshot.stageBreakdown,
    trend: snapshot.trend,
    byCategory: snapshot.byCategory,
    inventoryRows: snapshot.inventoryRows,
    salesByOutlet,
    salesReports: monthSales.map((sr) => ({
      id: sr.id,
      businessDate: sr.businessDate.toISOString().slice(0, 10),
      outletId: sr.outletId,
      outletName: outletMap.get(sr.outletId)?.name ?? sr.outletId,
      shift: sr.shift,
      channel: sr.channel,
      reportRef: sr.reportRef,
      reportedTotalGhs: roundCurrency(new Decimal(sr.reportedTotal.toString())).toFixed(2),
      status: sr.status,
      uncostedLines: sr.lines.filter((l) => l.isUncosted).length,
    })),
    wasteEvents: wasteEvents.map((w) => ({
      id: w.id,
      businessDate: w.businessDate.toISOString().slice(0, 10),
      itemCode: itemMap.get(w.itemId)?.code ?? "",
      itemName: itemMap.get(w.itemId)?.name ?? w.itemId,
      baseUnit: itemMap.get(w.itemId)?.baseUnit ?? "",
      locationCode: locMap.get(w.locationId)?.code ?? "",
      locationName: locMap.get(w.locationId)?.name ?? w.locationId,
      baseQty: new Decimal(w.baseQty.toString()).toFixed(2),
      wasteType: w.wasteType,
      reason: w.reason,
    })),
    stockoutIncidents: stockoutIncidents.map((s) => ({
      id: s.id,
      startedAt: s.startedAt.toISOString(),
      outletName: outletMap.get(s.outletId)?.name ?? s.outletId,
      productName: s.productName,
      itemName: s.itemId ? itemMap.get(s.itemId)?.name ?? null : null,
      estimatedLostUnits: new Decimal(s.estimatedLostUnits.toString()).toFixed(0),
      estimatedLostRevenueGhs: roundCurrency(new Decimal(s.estimatedLostRevenue.toString())).toFixed(2),
      reason: s.reason,
      status: s.status,
    })),
  };
}
