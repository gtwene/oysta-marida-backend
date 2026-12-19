import crypto from "node:crypto";
import { Decimal, ErrorCode } from "@oysta/shared";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertLocationScope, assertOutletScope } from "../auth/auth.middleware.js";
import type { AuthContext } from "../auth/auth.service.js";
import { executeIdempotent } from "../ledger/idempotency.service.js";
import { computeProductFeasibleServings } from "../planning/availability.service.js";

export type AvailabilityStatus = "OUT" | "REORDER_NOW" | "LOW" | "OK";

export type MenuAvailabilityVerdict =
  | "AVAILABLE_IN_UNIT"
  | "IN_MAIN_STORE_READY"
  | "IN_MAIN_STORE_BULK"
  | "OUT_OF_STOCK"
  | "UNMAPPED";

export interface DishAvailabilityLineInput {
  itemId: string;
  itemCode: string;
  itemName: string;
  category: string;
  baseUnit: string;
  qtyPerServing: Decimal.Value;
  subStore3Qty: Decimal.Value;
  subStore2Qty: Decimal.Value;
  subStore1Qty: Decimal.Value;
}

export interface IngredientProofLine {
  itemId: string;
  itemCode: string;
  itemName: string;
  category: string;
  baseUnit: string;
  qtyPerServing: string;
  subStore3Qty: string;
  subStore2Qty: string;
  subStore1Qty: string;
  totalQty: string;
  isLimiting: boolean;
}

export interface DishAvailabilityEvaluation {
  verdict: MenuAvailabilityVerdict;
  unitServings: number;
  readyStoreServings: number;
  allStoreServings: number;
  limitingItemId: string | null;
  limitingItemName: string | null;
  ingredients: IngredientProofLine[];
}

function formatQty(val: Decimal, maxDp = 2): string {
  return val.toFixed(maxDp);
}

function formatPerServingQty(val: Decimal): string {
  const fixed = val.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);
  return fixed.replace(/\.?0+$/, "") || "0";
}

function isUnscopedCashierUser(auth: AuthContext): boolean {
  return (
    auth.roles.includes("CASHIER") &&
    auth.outletIds.length === 0 &&
    auth.locationIds.length === 0
  );
}

const DRINK_TOKEN_MAP: Array<{ pattern: RegExp; code: string }> = [
  { pattern: /coca[- ]?cola|\bcoke\b/i, code: "DR-COKE" },
  { pattern: /\bclub\b/i, code: "DR-CLUB" },
  { pattern: /\bguinness\b/i, code: "DR-GUINNESS" },
  { pattern: /\bmalta\b/i, code: "DR-MALTA" },
  { pattern: /johnnie\s*walker|\bjwb\b/i, code: "DR-JWB" },
  { pattern: /\bbitters\b/i, code: "DR-BITTERS" },
  { pattern: /\brobertson\b/i, code: "DR-WINE-ROB" },
  { pattern: /house\s*wine/i, code: "DR-WINE-HSE" },
];

export function evaluateDishAvailability(input: {
  lines: DishAvailabilityLineInput[];
}): DishAvailabilityEvaluation {
  if (input.lines.length === 0) {
    return {
      verdict: "UNMAPPED",
      unitServings: 0,
      readyStoreServings: 0,
      allStoreServings: 0,
      limitingItemId: null,
      limitingItemName: null,
      ingredients: [],
    };
  }

  const normalized = input.lines.map((l) => {
    const qtyPerServing = new Decimal(l.qtyPerServing);
    const sub3 = Decimal.max(0, new Decimal(l.subStore3Qty));
    const sub2 = Decimal.max(0, new Decimal(l.subStore2Qty));
    const sub1 = Decimal.max(0, new Decimal(l.subStore1Qty));
    const ready = sub3.plus(sub2);
    const total = ready.plus(sub1);
    return { ...l, qtyPerServing, sub3, sub2, sub1, ready, total };
  });

  const unitCheck = computeProductFeasibleServings(
    normalized.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      qtyPerServing: l.qtyPerServing,
      availableQty: l.sub3,
    })),
  );
  const readyCheck = computeProductFeasibleServings(
    normalized.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      qtyPerServing: l.qtyPerServing,
      availableQty: l.ready,
    })),
  );
  const allCheck = computeProductFeasibleServings(
    normalized.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      qtyPerServing: l.qtyPerServing,
      availableQty: l.total,
    })),
  );

  if (unitCheck.status === "INCOMPLETE") {
    return {
      verdict: "UNMAPPED",
      unitServings: 0,
      readyStoreServings: 0,
      allStoreServings: 0,
      limitingItemId: unitCheck.limitingItemId,
      limitingItemName: unitCheck.limitingItemName,
      ingredients: normalized.map((l) => ({
        itemId: l.itemId,
        itemCode: l.itemCode,
        itemName: l.itemName,
        category: l.category,
        baseUnit: l.baseUnit,
        qtyPerServing: formatPerServingQty(l.qtyPerServing),
        subStore3Qty: formatQty(l.sub3),
        subStore2Qty: formatQty(l.sub2),
        subStore1Qty: formatQty(l.sub1),
        totalQty: formatQty(l.total),
        isLimiting: l.itemId === unitCheck.limitingItemId,
      })),
    };
  }

  let verdict: MenuAvailabilityVerdict;
  let limitingItemId: string | null;
  let limitingItemName: string | null;

  if (unitCheck.feasibleServings > 0) {
    verdict = "AVAILABLE_IN_UNIT";
    limitingItemId = unitCheck.limitingItemId;
    limitingItemName = unitCheck.limitingItemName;
  } else if (readyCheck.feasibleServings > 0) {
    verdict = "IN_MAIN_STORE_READY";
    limitingItemId = unitCheck.limitingItemId;
    limitingItemName = unitCheck.limitingItemName;
  } else if (allCheck.feasibleServings > 0) {
    verdict = "IN_MAIN_STORE_BULK";
    limitingItemId = unitCheck.limitingItemId;
    limitingItemName = unitCheck.limitingItemName;
  } else {
    verdict = "OUT_OF_STOCK";
    limitingItemId = allCheck.limitingItemId;
    limitingItemName = allCheck.limitingItemName;
  }

  return {
    verdict,
    unitServings: unitCheck.feasibleServings,
    readyStoreServings: readyCheck.feasibleServings,
    allStoreServings: allCheck.feasibleServings,
    limitingItemId,
    limitingItemName,
    ingredients: normalized.map((l) => ({
      itemId: l.itemId,
      itemCode: l.itemCode,
      itemName: l.itemName,
      category: l.category,
      baseUnit: l.baseUnit,
      qtyPerServing: formatPerServingQty(l.qtyPerServing),
      subStore3Qty: formatQty(l.sub3),
      subStore2Qty: formatQty(l.sub2),
      subStore1Qty: formatQty(l.sub1),
      totalQty: formatQty(l.total),
      isLimiting: l.itemId === limitingItemId,
    })),
  };
}

export function classifyStockStatus(bookQty: Decimal, reorderLevel: Decimal): AvailabilityStatus {
  if (bookQty.lte(0)) return "OUT";
  if (bookQty.lte(reorderLevel)) return "REORDER_NOW";
  if (bookQty.lte(reorderLevel.mul(new Decimal("1.25")))) return "LOW";
  return "OK";
}

export async function getDailyAvailabilityCheck(
  locationId: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  assertLocationScope(auth, locationId);

  const policies = await db.itemLocationPolicy.findMany({
    where: { locationId, isCritical: true },
    include: { item: true },
  });

  const balances = await db.stockBalance.findMany({
    where: { locationId, itemId: { in: policies.map((p) => p.itemId) } },
  });
  const balMap = new Map(balances.map((b) => [b.itemId, b]));

  return policies.map((p) => {
    const bal = balMap.get(p.itemId);
    const bookQty = new Decimal(bal?.bookQty?.toString() ?? "0");
    const reorderLevel = new Decimal(p.reorderLevel.toString());
    return {
      itemId: p.itemId,
      itemCode: p.item.code,
      itemName: p.item.name,
      baseUnit: p.item.baseUnit,
      bookQty: bookQty.toFixed(6),
      reorderLevel: reorderLevel.toFixed(6),
      status: classifyStockStatus(bookQty, reorderLevel),
      asOf: bal?.lastEventAt?.toISOString() ?? null,
    };
  });
}

export async function getMenuAvailabilityCheck(
  filters: { outletId?: string; q?: string },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const isUnscopedCashier = isUnscopedCashierUser(auth);

  const [allOutlets, allLocations, allItems, allBalances, batchRecipes] = await Promise.all([
    db.outlet.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.location.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true, outletId: true, stockStage: true },
    }),
    db.item.findMany({
      where: { isActive: true },
      select: {
        id: true,
        code: true,
        name: true,
        category: true,
        baseUnit: true,
        handlingMode: true,
      },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    db.stockBalance.findMany({
      select: {
        itemId: true,
        locationId: true,
        usableQty: true,
        reservedQty: true,
        lastEventAt: true,
      },
    }),
    db.recipe.findMany({
      where: { isActive: true, recipeType: "BATCH" },
      include: {
        versions: {
          orderBy: { versionNumber: "desc" },
          take: 1,
          include: { lines: true },
        },
      },
    }),
  ]);

  const locationMap = new Map(allLocations.map((l) => [l.id, l]));
  const itemMap = new Map(allItems.map((i) => [i.id, i]));
  const itemByCode = new Map(allItems.map((i) => [i.code.toLowerCase(), i]));
  const itemByName = new Map(allItems.map((i) => [i.name.trim().toLowerCase(), i]));

  let allowedOutletIds: Set<string> | null = null;
  if (!auth.hasGlobalScope && !isUnscopedCashier) {
    allowedOutletIds = new Set<string>(auth.outletIds);
    for (const locId of auth.locationIds) {
      const loc = locationMap.get(locId);
      if (loc?.outletId) allowedOutletIds.add(loc.outletId);
    }
    if (filters.outletId && !allowedOutletIds.has(filters.outletId)) {
      throw new AppError(
        403,
        ErrorCode.FORBIDDEN,
        `Access denied: user is not scoped to outlet ${filters.outletId}`,
      );
    }
  }

  const visibleOutlets =
    allowedOutletIds === null
      ? allOutlets
      : allOutlets.filter((o) => allowedOutletIds!.has(o.id));
  const outletMap = new Map(allOutlets.map((o) => [o.id, o]));

  // Aggregate free usable qty by stock stage (strictly NO cost fields)
  const sub1ByItem = new Map<string, Decimal>();
  const sub2ByItem = new Map<string, Decimal>();
  const sub3ByOutletItem = new Map<string, Decimal>();

  const addToMap = (map: Map<string, Decimal>, key: string, qty: Decimal) => {
    if (qty.lte(0)) return;
    map.set(key, (map.get(key) ?? new Decimal(0)).plus(qty));
  };

  for (const bal of allBalances) {
    const loc = locationMap.get(bal.locationId);
    if (!loc) continue;
    const freeUsable = Decimal.max(
      0,
      new Decimal(bal.usableQty.toString()).minus(new Decimal(bal.reservedQty.toString())),
    );
    if (freeUsable.lte(0)) continue;

    if (loc.stockStage === "SUB_STORE_1_BULK") {
      addToMap(sub1ByItem, bal.itemId, freeUsable);
    } else if (loc.stockStage === "SUB_STORE_2_PROCESSED") {
      addToMap(sub2ByItem, bal.itemId, freeUsable);
    } else if (loc.stockStage === "SUB_STORE_3_OPERATING" && loc.outletId) {
      addToMap(sub3ByOutletItem, `${loc.outletId}::${bal.itemId}`, freeUsable);
    }
  }

  const batchRecipeMap = new Map(batchRecipes.map((r) => [r.id, r]));

  const expandRecipeLines = (
    lines: Array<{
      itemId: string | null;
      subRecipeId: string | null;
      quantity: { toString(): string };
      isEdibleQty: boolean;
      prepYieldFraction: { toString(): string };
      isOptionalGarnish: boolean;
    }>,
    scaleFactor: Decimal,
    acc: Map<string, Decimal>,
    visited: Set<string>,
  ) => {
    for (const line of lines) {
      if (line.isOptionalGarnish) continue;
      let rawQty = new Decimal(line.quantity.toString());
      if (line.isEdibleQty) {
        const yFrac = new Decimal(line.prepYieldFraction.toString());
        if (yFrac.gt(0)) {
          rawQty = rawQty.div(yFrac);
        }
      }
      const scaledQty = rawQty.mul(scaleFactor);
      if (scaledQty.lte(0)) continue;

      if (line.itemId) {
        addToMap(acc, line.itemId, scaledQty);
      } else if (line.subRecipeId && !visited.has(line.subRecipeId)) {
        const sr = batchRecipeMap.get(line.subRecipeId);
        const srVer = sr?.versions[0];
        if (!srVer || srVer.lines.length === 0) continue;
        const srYield = new Decimal(srVer.batchYieldQty.toString());
        const srFactor = srYield.gt(0) ? scaledQty.div(srYield) : scaledQty;
        const nextVisited = new Set(visited);
        nextVisited.add(line.subRecipeId);
        expandRecipeLines(srVer.lines, srFactor, acc, nextVisited);
      }
    }
  };

  const trimmedQ = filters.q?.trim() ?? "";
  const outletFilterWhere = filters.outletId
    ? { outletId: filters.outletId }
    : allowedOutletIds !== null
      ? { outletId: { in: Array.from(allowedOutletIds) } }
      : {};

  const products = await db.product.findMany({
    where: {
      isActive: true,
      isSellable: true,
      ...outletFilterWhere,
      ...(trimmedQ
        ? {
          OR: [
            { name: { contains: trimmedQ, mode: "insensitive" as const } },
            { code: { contains: trimmedQ, mode: "insensitive" as const } },
            { category: { contains: trimmedQ, mode: "insensitive" as const } },
          ],
        }
        : {}),
    },
    include: {
      recipes: {
        where: { isActive: true },
        include: {
          versions: {
            orderBy: { versionNumber: "desc" },
            take: 1,
            include: { lines: true },
          },
        },
        take: 1,
      },
    },
    orderBy: [{ name: "asc" }],
  });

  const matchFinishedDrinkItem = (product: { name: string; code: string }) => {
    const normName = product.name.trim().toLowerCase();
    const byName = itemByName.get(normName);
    if (byName) return byName;

    const byCode = itemByCode.get(product.code.toLowerCase());
    if (byCode) return byCode;

    const firstWord = normName.split(/\s+/)[0] ?? "";
    if (firstWord) {
      const byPrefix = itemByCode.get(`dr-${firstWord}`);
      if (byPrefix) return byPrefix;
    }

    for (const rule of DRINK_TOKEN_MAP) {
      if (rule.pattern.test(product.name)) {
        const matched = itemByCode.get(rule.code.toLowerCase());
        if (matched) return matched;
      }
    }
    return null;
  };

  const dishes = products.map((product) => {
    const outlet = outletMap.get(product.outletId);
    const recipe = product.recipes[0];
    const recipeVer = recipe?.versions[0] ?? null;

    const reqByItem = new Map<string, Decimal>();
    if (recipe && recipeVer && recipeVer.lines.length > 0) {
      const batchYield = new Decimal(recipeVer.batchYieldQty.toString());
      const scale = batchYield.gt(0) ? new Decimal(1).div(batchYield) : new Decimal(1);
      const visited = new Set<string>([recipe.id]);
      expandRecipeLines(recipeVer.lines, scale, reqByItem, visited);
    }

    if (reqByItem.size === 0) {
      const matched = matchFinishedDrinkItem(product);
      if (matched) {
        reqByItem.set(matched.id, new Decimal(1));
      }
    }

    const evalLines: DishAvailabilityLineInput[] = [];
    for (const [itemId, qtyPerServing] of reqByItem.entries()) {
      const item = itemMap.get(itemId);
      if (!item) continue;
      evalLines.push({
        itemId: item.id,
        itemCode: item.code,
        itemName: item.name,
        category: item.category,
        baseUnit: item.baseUnit,
        qtyPerServing,
        subStore3Qty: sub3ByOutletItem.get(`${product.outletId}::${item.id}`) ?? new Decimal(0),
        subStore2Qty: sub2ByItem.get(item.id) ?? new Decimal(0),
        subStore1Qty: sub1ByItem.get(item.id) ?? new Decimal(0),
      });
    }

    const evaluation = evaluateDishAvailability({ lines: evalLines });

    return {
      productId: product.id,
      productCode: product.code,
      productName: product.name,
      category: product.category,
      saleUnit: product.saleUnit,
      outletId: product.outletId,
      outletCode: outlet?.code ?? "",
      outletName: outlet?.name ?? "Unknown Outlet",
      ...evaluation,
    };
  });

  const qLower = trimmedQ.toLowerCase();
  const visibleItems = allItems
    .filter((i) => {
      if (!qLower) return true;
      return (
        i.name.toLowerCase().includes(qLower) ||
        i.code.toLowerCase().includes(qLower) ||
        i.category.toLowerCase().includes(qLower)
      );
    })
    .map((item) => {
      let sub3 = new Decimal(0);
      if (filters.outletId) {
        sub3 = sub3ByOutletItem.get(`${filters.outletId}::${item.id}`) ?? new Decimal(0);
      } else {
        for (const o of visibleOutlets) {
          sub3 = sub3.plus(sub3ByOutletItem.get(`${o.id}::${item.id}`) ?? new Decimal(0));
        }
      }
      const sub2 = sub2ByItem.get(item.id) ?? new Decimal(0);
      const sub1 = sub1ByItem.get(item.id) ?? new Decimal(0);
      const total = sub3.plus(sub2).plus(sub1);

      let status: "IN_UNIT" | "IN_MAIN_STORE_READY" | "IN_MAIN_STORE_BULK" | "OUT_OF_STOCK";
      if (sub3.gt(0)) status = "IN_UNIT";
      else if (sub2.gt(0)) status = "IN_MAIN_STORE_READY";
      else if (sub1.gt(0)) status = "IN_MAIN_STORE_BULK";
      else status = "OUT_OF_STOCK";

      return {
        itemId: item.id,
        itemCode: item.code,
        itemName: item.name,
        category: item.category,
        baseUnit: item.baseUnit,
        handlingMode: item.handlingMode,
        subStore3Qty: formatQty(sub3),
        subStore2Qty: formatQty(sub2),
        subStore1Qty: formatQty(sub1),
        totalQty: formatQty(total),
        status,
      };
    });

  const summary = {
    totalDishes: dishes.length,
    availableInUnit: dishes.filter((d) => d.verdict === "AVAILABLE_IN_UNIT").length,
    inMainStoreReady: dishes.filter((d) => d.verdict === "IN_MAIN_STORE_READY").length,
    inMainStoreBulk: dishes.filter((d) => d.verdict === "IN_MAIN_STORE_BULK").length,
    outOfStock: dishes.filter((d) => d.verdict === "OUT_OF_STOCK").length,
    unmapped: dishes.filter((d) => d.verdict === "UNMAPPED").length,
  };

  return {
    checkedAt: new Date().toISOString(),
    outlets: visibleOutlets,
    summary,
    dishes,
    items: visibleItems,
  };
}

export async function logStockoutIncident(
  input: {
    requestId: string;
    outletId: string;
    locationId?: string;
    itemId?: string;
    productName: string;
    startedAt: string;
    estimatedLostUnits?: string;
    estimatedLostRevenue?: string;
    reason: string;
    actionTaken?: string;
  },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  if (isUnscopedCashierUser(auth)) {
    const outlet = await db.outlet.findFirst({
      where: { id: input.outletId, isActive: true },
      select: { id: true },
    });
    if (!outlet) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "Outlet not found or inactive");
    }
  } else {
    assertOutletScope(auth, input.outletId);
  }

  return executeIdempotent(
    { requestId: input.requestId, endpoint: "/api/v1/stockouts", payload: input, db },
    async (tx) => {
      const incident = await tx.stockoutIncident.create({
        data: {
          id: crypto.randomUUID(),
          requestId: input.requestId,
          outletId: input.outletId,
          locationId: input.locationId ?? null,
          itemId: input.itemId ?? null,
          productName: input.productName,
          startedAt: new Date(input.startedAt),
          estimatedLostUnits: input.estimatedLostUnits ?? "0",
          estimatedLostRevenue: input.estimatedLostRevenue ?? "0",
          reason: input.reason,
          actionTaken: input.actionTaken ?? null,
          ownerId: auth.userId,
          status: "OPEN",
          createdById: auth.userId,
        },
      });

      await recordAuditEvent(
        {
          actorId: auth.userId,
          action: "STOCKOUT_LOGGED",
          entityType: "StockoutIncident",
          entityId: incident.id,
          afterJson: { productName: incident.productName, reason: incident.reason },
          requestId: input.requestId,
        },
        tx,
      );

      return { statusCode: 201, body: { incident } };
    },
  );
}

export async function resolveStockoutIncident(
  incidentId: string,
  input: { endedAt: string; actionTaken: string },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const existing = await db.stockoutIncident.findUnique({ where: { id: incidentId } });
  if (!existing) {
    throw new AppError(404, ErrorCode.NOT_FOUND, "Stockout incident not found");
  }
  assertOutletScope(auth, existing.outletId);

  return db.stockoutIncident.update({
    where: { id: incidentId },
    data: {
      endedAt: new Date(input.endedAt),
      actionTaken: input.actionTaken,
      status: "RESOLVED",
    },
  });
}
