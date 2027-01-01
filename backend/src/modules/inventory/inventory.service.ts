import crypto from "node:crypto";
import {
  convertPackToBase,
  Decimal,
  ErrorCode,
  getCategoryGroup,
  roundCurrency,
  STANDARD_STORE_CATEGORIES,
} from "@oysta/shared";
import type { Prisma, PrismaClient, TransferType } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { getEscalationConfig } from "../admin/escalation-config.service.js";
import { canReceiveEscalationAlert, isStoreFulfiller } from "../alerts/alerts.service.js";
import { sendSmsViaMnotify } from "../alerts/sms.service.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertLocationScope } from "../auth/auth.middleware.js";
import { resolveEffectiveAuthScope, type AuthContext } from "../auth/auth.service.js";
import { executeIdempotent } from "../ledger/idempotency.service.js";
import { postLedgerEntries } from "../ledger/ledger.service.js";

export interface PostTransferInput {
  requestId: string;
  businessDate: string;
  sourceLocationId: string;
  destinationLocationId: string;
  transferType: TransferType;
  reason?: string;
  lines: Array<{
    itemId: string;
    packConversionId?: string;
    inputQty: string;
  }>;
}

export async function postTransfer(
  input: PostTransferInput,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  assertLocationScope(effectiveAuth, input.sourceLocationId);

  if (input.sourceLocationId === input.destinationLocationId) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Source and destination locations must differ");
  }
  if (input.lines.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Transfer must contain at least one line");
  }

  return executeIdempotent(
    { requestId: input.requestId, endpoint: "/api/v1/transfers", payload: input, db },
    async (tx) => {
      const transferId = crypto.randomUUID();
      const transferNumber = `TRF-${Date.now()}-${transferId.slice(0, 6).toUpperCase()}`;
      const businessDate = new Date(input.businessDate);

      const [sourceLocation, destinationLocation] = await Promise.all([
        tx.location.findUnique({ where: { id: input.sourceLocationId } }),
        tx.location.findUnique({ where: { id: input.destinationLocationId } }),
      ]);
      if (!sourceLocation || !sourceLocation.isActive) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Source location is inactive or missing");
      }
      if (!destinationLocation || !destinationLocation.isActive) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Destination location is inactive or missing");
      }

      const lineCreates = [];
      const ledgerEntries = [];

      for (const line of input.lines) {
        const qty = new Decimal(line.inputQty);
        if (qty.lte(0)) {
          throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Transfer quantity must be positive");
        }

        const item = await tx.item.findUnique({ where: { id: line.itemId } });
        if (!item || !item.isActive) {
          throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Item ${line.itemId} is inactive or missing`);
        }

        if (sourceLocation.stockStage && destinationLocation.stockStage) {
          if (
            item.handlingMode === "PROCESSED" &&
            sourceLocation.stockStage === "SUB_STORE_1_BULK" &&
            destinationLocation.stockStage === "SUB_STORE_3_OPERATING"
          ) {
            throw new AppError(
              400,
              ErrorCode.VALIDATION_ERROR,
              `${item.name} (${item.code}) requires portioning (1 → 2 → 3) and cannot move straight from Main Store (Sub-store 1) to ${destinationLocation.name} (Sub-store 3). Move it to Sub-store 2 and portion it first, then transfer from Sub-store 2 to ${destinationLocation.name}.`,
            );
          }

          if (
            item.handlingMode === "PASS_THROUGH" &&
            destinationLocation.stockStage === "SUB_STORE_2_PROCESSED"
          ) {
            throw new AppError(
              400,
              ErrorCode.VALIDATION_ERROR,
              `${item.name} (${item.code}) is set to Pass-Through (Sub-store 1 → Sub-store 3) and does not go through Sub-store 2. Transfer it straight to an Operating Unit (Sub-store 3), or change its Stock Flow Path to 'Processed (1 → 2 → 3)' under Stock Items.`,
            );
          }
        }

        let baseQty = qty;
        if (line.packConversionId) {
          const pack = await tx.packConversion.findUnique({ where: { id: line.packConversionId } });
          if (!pack || pack.itemId !== item.id || !pack.isActive) {
            throw new AppError(400, ErrorCode.INVALID_UNIT, `Invalid pack conversion for ${item.code}`);
          }
          baseQty = convertPackToBase(qty, pack.baseUnitsPerPack.toString());
        }

        const srcBal = await tx.stockBalance.findUnique({
          where: { itemId_locationId: { itemId: item.id, locationId: input.sourceLocationId } },
        });
        const carriedUnitCost = srcBal?.avgUnitCost?.toString() ?? "0";

        lineCreates.push({
          id: crypto.randomUUID(),
          itemId: item.id,
          packConversionId: line.packConversionId ?? null,
          inputQty: qty.toString(),
          baseQty: baseQty.toString(),
          unitCost: carriedUnitCost,
          createdById: effectiveAuth.userId,
        });

        // Two linked legs: TRANSFER_OUT from source, TRANSFER_IN to destination
        ledgerEntries.push(
          {
            eventType: "TRANSFER_OUT" as const,
            itemId: item.id,
            locationId: input.sourceLocationId,
            baseQtyDelta: baseQty.neg().toString(),
            unitCost: carriedUnitCost,
            packConversionId: line.packConversionId ?? null,
            inputQty: qty.toString(),
            inputUnit: line.packConversionId ? "PACK" : item.baseUnit,
            refType: "Transfer",
            refId: transferId,
            reason: input.reason ?? null,
          },
          {
            eventType: "TRANSFER_IN" as const,
            itemId: item.id,
            locationId: input.destinationLocationId,
            baseQtyDelta: baseQty.toString(),
            unitCost: carriedUnitCost,
            packConversionId: line.packConversionId ?? null,
            inputQty: qty.toString(),
            inputUnit: line.packConversionId ? "PACK" : item.baseUnit,
            refType: "Transfer",
            refId: transferId,
            reason: input.reason ?? null,
          },
        );
      }

      const transfer = await tx.transfer.create({
        data: {
          id: transferId,
          transferNumber,
          requestId: input.requestId,
          businessDate,
          sourceLocationId: input.sourceLocationId,
          destinationLocationId: input.destinationLocationId,
          transferType: input.transferType,
          status: "POSTED",
          reason: input.reason ?? null,
          requestedById: effectiveAuth.userId,
          postedById: effectiveAuth.userId,
          postedAt: new Date(),
          createdById: effectiveAuth.userId,
          lines: { create: lineCreates },
        },
      });

      const events = await postLedgerEntries(tx, ledgerEntries, {
        requestId: input.requestId,
        businessDate,
        postedById: effectiveAuth.userId,
      });

      await recordAuditEvent(
        {
          actorId: effectiveAuth.userId,
          action: "TRANSFER_POSTED",
          entityType: "Transfer",
          entityId: transfer.id,
          afterJson: {
            transferNumber,
            sourceLocationId: input.sourceLocationId,
            destinationLocationId: input.destinationLocationId,
            legCount: events.length,
          },
          reason: input.reason,
          requestId: input.requestId,
        },
        tx,
      );

      return {
        statusCode: 201,
        body: {
          transferId: transfer.id,
          transferNumber: transfer.transferNumber,
          status: transfer.status,
          ledgerEventIds: events.map((e) => e.id),
        },
      };
    },
  );
}

export interface ListTransfersInput {
  locationId?: string;
  search?: string;
  fromDate?: string;
  toDate?: string;
  limit?: number;
}

export interface TransferHistoryRow {
  id: string;
  transferId: string;
  transferNumber: string;
  requestId: string;
  transferType: string;
  status: string;
  businessDate: string;
  postedAt: string;
  sourceLocationId: string;
  sourceLocationCode: string;
  sourceLocationName: string;
  destinationLocationId: string;
  destinationLocationCode: string;
  destinationLocationName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit: string;
  packName: string | null;
  inputQty: string;
  baseQty: string;
  unitCostPerBase: string;
  unitCostPerDisplayUnit: string;
  lineTotalGhs: string;
  reason: string | null;
  postedByName: string;
}

export interface ListTransfersResult {
  rows: TransferHistoryRow[];
  summary: {
    transferCount: number;
    lineCount: number;
    totalValueGhs: string;
  };
}

export async function listTransfers(
  query: ListTransfersInput,
  auth: AuthContext,
  db: PrismaClient = prisma,
): Promise<ListTransfersResult> {
  if (query.locationId) {
    assertLocationScope(auth, query.locationId);
  }

  if (!query.locationId && !auth.hasGlobalScope && auth.locationIds.length === 0) {
    return {
      rows: [],
      summary: {
        transferCount: 0,
        lineCount: 0,
        totalValueGhs: "0.00",
      },
    };
  }

  const limit = Math.min(Math.max(1, query.limit ?? 100), 500);
  const andConditions: Prisma.TransferWhereInput[] = [];

  if (query.locationId) {
    andConditions.push({
      OR: [
        { sourceLocationId: query.locationId },
        { destinationLocationId: query.locationId },
      ],
    });
  } else if (!auth.hasGlobalScope) {
    andConditions.push({
      OR: [
        { sourceLocationId: { in: auth.locationIds } },
        { destinationLocationId: { in: auth.locationIds } },
      ],
    });
  }

  if (query.fromDate || query.toDate) {
    andConditions.push({
      businessDate: {
        ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
        ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
      },
    });
  }

  const trimmedSearch = query.search?.trim();
  if (trimmedSearch) {
    andConditions.push({
      OR: [
        { transferNumber: { contains: trimmedSearch, mode: "insensitive" } },
        { reason: { contains: trimmedSearch, mode: "insensitive" } },
        { sourceLocation: { name: { contains: trimmedSearch, mode: "insensitive" } } },
        { sourceLocation: { code: { contains: trimmedSearch, mode: "insensitive" } } },
        { destinationLocation: { name: { contains: trimmedSearch, mode: "insensitive" } } },
        { destinationLocation: { code: { contains: trimmedSearch, mode: "insensitive" } } },
        { lines: { some: { item: { name: { contains: trimmedSearch, mode: "insensitive" } } } } },
        { lines: { some: { item: { code: { contains: trimmedSearch, mode: "insensitive" } } } } },
      ],
    });
  }

  const where: Prisma.TransferWhereInput = andConditions.length > 0 ? { AND: andConditions } : {};

  const transfers = await db.transfer.findMany({
    where,
    orderBy: [{ postedAt: "desc" }, { createdAt: "desc" }],
    take: limit,
    include: {
      sourceLocation: { select: { id: true, code: true, name: true, stockStage: true } },
      destinationLocation: { select: { id: true, code: true, name: true, stockStage: true } },
      lines: {
        orderBy: { createdAt: "asc" },
        include: {
          item: { select: { id: true, code: true, name: true, baseUnit: true } },
          packConversion: { select: { id: true, packName: true, baseUnitsPerPack: true } },
        },
      },
    },
  });

  const actorIds = Array.from(
    new Set(transfers.map((t) => t.postedById ?? t.requestedById).filter(Boolean)),
  );
  const userMap = new Map<string, string>();
  if (actorIds.length > 0) {
    const users = await db.user.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, fullName: true, username: true },
    });
    for (const u of users) {
      userMap.set(u.id, u.fullName || u.username);
    }
  }

  const rows: TransferHistoryRow[] = [];
  let grandTotal = new Decimal(0);

  for (const t of transfers) {
    const businessDate = t.businessDate.toISOString().slice(0, 10);
    const postedAt = (t.postedAt ?? t.createdAt).toISOString();
    const postedByName = userMap.get(t.postedById ?? t.requestedById) ?? "Unknown";

    for (const line of t.lines) {
      const inputQty = new Decimal(line.inputQty.toString());
      const baseQty = new Decimal(line.baseQty.toString());
      const unitCostPerBase = new Decimal(line.unitCost.toString());
      const packFactor = line.packConversion
        ? new Decimal(line.packConversion.baseUnitsPerPack.toString())
        : new Decimal(1);
      const unitCostPerDisplayUnit = unitCostPerBase.mul(packFactor);
      const lineTotal = baseQty.mul(unitCostPerBase);
      grandTotal = grandTotal.plus(lineTotal);

      rows.push({
        id: line.id,
        transferId: t.id,
        transferNumber: t.transferNumber,
        requestId: t.requestId,
        transferType: t.transferType,
        status: t.status,
        businessDate,
        postedAt,
        sourceLocationId: t.sourceLocation.id,
        sourceLocationCode: t.sourceLocation.code,
        sourceLocationName: t.sourceLocation.name,
        destinationLocationId: t.destinationLocation.id,
        destinationLocationCode: t.destinationLocation.code,
        destinationLocationName: t.destinationLocation.name,
        itemId: line.item.id,
        itemCode: line.item.code,
        itemName: line.item.name,
        baseUnit: line.item.baseUnit,
        packName: line.packConversion?.packName ?? null,
        inputQty: inputQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
        baseQty: baseQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
        unitCostPerBase: unitCostPerBase.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
        unitCostPerDisplayUnit: unitCostPerDisplayUnit.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
        lineTotalGhs: lineTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
        reason: t.reason ?? null,
        postedByName,
      });
    }
  }

  return {
    rows,
    summary: {
      transferCount: transfers.length,
      lineCount: rows.length,
      totalValueGhs: grandTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    },
  };
}

export async function getBalances(
  auth: AuthContext,
  filters: { locationId?: string; itemId?: string },
  db: PrismaClient = prisma,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  if (filters.locationId) {
    assertLocationScope(effectiveAuth, filters.locationId);
  }

  const rows = await db.stockBalance.findMany({
    where: {
      item: { isActive: true },
      ...(filters.locationId
        ? { locationId: filters.locationId }
        : effectiveAuth.hasGlobalScope
          ? {}
          : {
              OR: [
                { locationId: { in: effectiveAuth.locationIds } },
                { location: { outletId: { in: effectiveAuth.outletIds } } },
              ],
            }),
      ...(filters.itemId ? { itemId: filters.itemId } : {}),
    },
    include: { item: true, location: true },
  });

  return rows.map((r) => {
    const usable = new Decimal(r.usableQty.toString());
    const reserved = new Decimal(r.reservedQty.toString());
    return {
      itemId: r.itemId,
      itemCode: r.item.code,
      itemName: r.item.name,
      category: r.item.category,
      baseUnit: r.item.baseUnit,
      locationId: r.locationId,
      locationCode: r.location.code,
      stockStage: r.location.stockStage,
      bookQty: r.bookQty.toString(),
      usableQty: r.usableQty.toString(),
      reservedQty: r.reservedQty.toString(),
      freeQty: usable.minus(reserved).toFixed(6),
      avgUnitCost: r.avgUnitCost.toString(),
      asOf: r.lastEventAt.toISOString(),
    };
  });
}

export async function listRequisitions(auth: AuthContext, db: PrismaClient = prisma) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  const escalationConfig = await getEscalationConfig(db);
  const canSeeAllRequests =
    effectiveAuth.hasGlobalScope ||
    isStoreFulfiller(effectiveAuth) ||
    canReceiveEscalationAlert(effectiveAuth, escalationConfig.recipientRoleCodes);
  const rows = await db.purchaseRequisition.findMany({
    where: canSeeAllRequests ? {} : { locationId: { in: effectiveAuth.locationIds } },
    include: { lines: true },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  const locIds = Array.from(new Set(rows.map((r) => r.locationId)));
  const itemIds = Array.from(new Set(rows.flatMap((r) => r.lines.map((l) => l.itemId))));
  const requesterIds = Array.from(new Set(rows.map((r) => r.requestedById).filter(Boolean)));

  const canQueryLocations = typeof db.location?.findMany === "function";
  const canQueryItems = itemIds.length > 0 && typeof db.item?.findMany === "function";
  const canQueryUsers = requesterIds.length > 0 && typeof db.user?.findMany === "function";
  const canQueryBalances = itemIds.length > 0 && typeof db.stockBalance?.findMany === "function";
  const canQueryCosts =
    itemIds.length > 0 &&
    typeof (db as { costVersion?: { findMany?: unknown } }).costVersion?.findMany === "function";

  const [allLocations, items, users, balanceRows, costRows] = await Promise.all([
    canQueryLocations
      ? db.location.findMany({
          where: { isActive: true },
          select: { id: true, code: true, name: true, stockStage: true, outletId: true },
        })
      : [],
    canQueryItems
      ? db.item.findMany({
          where: { id: { in: itemIds } },
          select: { id: true, code: true, name: true, baseUnit: true, handlingMode: true },
        })
      : [],
    canQueryUsers
      ? db.user.findMany({
          where: { id: { in: requesterIds } },
          select: { id: true, fullName: true },
        })
      : [],
    canQueryBalances
      ? db.stockBalance.findMany({
          where: { itemId: { in: itemIds } },
          select: { itemId: true, locationId: true, usableQty: true },
        })
      : [],
    canQueryCosts
      ? db.costVersion.findMany({
          where: { itemId: { in: itemIds }, status: { not: "SUPERSEDED" } },
          orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
          select: { itemId: true, unitCostPerBase: true },
        })
      : [],
  ]);

  const locMap = new Map(allLocations.map((l) => [l.id, l]));
  const sub1LocIds = new Set(
    allLocations.filter((l) => l.stockStage === "SUB_STORE_1_BULK").map((l) => l.id),
  );
  const sub2LocIds = new Set(
    allLocations.filter((l) => l.stockStage === "SUB_STORE_2_PROCESSED").map((l) => l.id),
  );
  const itemMap = new Map(items.map((i) => [i.id, i]));
  const userMap = new Map(users.map((u) => [u.id, u.fullName]));

  const latestCostByItem = new Map<string, string>();
  for (const cv of costRows) {
    if (!latestCostByItem.has(cv.itemId)) {
      latestCostByItem.set(cv.itemId, cv.unitCostPerBase.toString());
    }
  }

  // Sum usableQty by item across sub-store 1, sub-store 2, and per locationId
  const sub1ByItem = new Map<string, Decimal>();
  const sub2ByItem = new Map<string, Decimal>();
  const qtyByItemLoc = new Map<string, Decimal>();
  for (const b of balanceRows) {
    const qty = new Decimal(b.usableQty.toString());
    const key = `${b.itemId}:${b.locationId}`;
    qtyByItemLoc.set(key, (qtyByItemLoc.get(key) ?? new Decimal(0)).plus(qty));
    if (sub1LocIds.has(b.locationId)) {
      sub1ByItem.set(b.itemId, (sub1ByItem.get(b.itemId) ?? new Decimal(0)).plus(qty));
    } else if (sub2LocIds.has(b.locationId)) {
      sub2ByItem.set(b.itemId, (sub2ByItem.get(b.itemId) ?? new Decimal(0)).plus(qty));
    }
  }

  // Load latest escalation alerts for these requisitions (if AlertEvent query available)
  const reqIds = rows.map((r) => r.id);
  const canQueryAlerts =
    reqIds.length > 0 &&
    typeof (db as { alertEvent?: { findMany?: unknown } }).alertEvent?.findMany === "function";
  const escAlerts = canQueryAlerts
    ? await db.alertEvent.findMany({
        where: {
          alertType: "PROCUREMENT_ESCALATION",
          entityType: "PurchaseRequisition",
          entityId: { in: reqIds },
        },
        orderBy: { createdAt: "desc" },
        select: { entityId: true, createdAt: true, message: true, resolvedAt: true },
      })
    : [];
  const latestEscByReqId = new Map<
    string,
    { createdAt: Date; message: string; resolvedAt: Date | null }
  >();
  for (const ea of escAlerts) {
    if (ea.entityId && !latestEscByReqId.has(ea.entityId)) {
      latestEscByReqId.set(ea.entityId, {
        createdAt: ea.createdAt,
        message: ea.message,
        resolvedAt: ea.resolvedAt,
      });
    }
  }

  // Ensure locIds includes any location missing from active query fallback
  void locIds;

  return rows.map((r) => {
    const esc = latestEscByReqId.get(r.id);
    return {
      id: r.id,
      requisitionNumber: r.requisitionNumber,
      locationId: r.locationId,
      locationName: locMap.get(r.locationId)?.name ?? r.locationId,
      locationCode: locMap.get(r.locationId)?.code ?? "",
      neededByDate: r.neededByDate.toISOString().slice(0, 10),
      status: r.status,
      reason: r.reason,
      requestedById: r.requestedById,
      requestedByName: userMap.get(r.requestedById) ?? null,
      escalatedAt: esc ? esc.createdAt.toISOString() : null,
      escalationMessage: esc ? esc.message : null,
      escalationResolved: Boolean(esc?.resolvedAt),
      createdAt: r.createdAt.toISOString(),
      lines: r.lines.map((l) => {
        const itm = itemMap.get(l.itemId);
        const sub1Qty = (sub1ByItem.get(l.itemId) ?? new Decimal(0)).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString();
        const sub2Qty = (sub2ByItem.get(l.itemId) ?? new Decimal(0)).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString();
        const destQty = (qtyByItemLoc.get(`${l.itemId}:${r.locationId}`) ?? new Decimal(0))
          .toDecimalPlaces(6, Decimal.ROUND_HALF_UP)
          .toString();
        return {
          id: l.id,
          itemId: l.itemId,
          itemCode: itm?.code ?? "",
          itemName: itm?.name ?? l.itemId,
          baseUnit: itm?.baseUnit ?? l.unit,
          handlingMode: itm?.handlingMode ?? "PASS_THROUGH",
          unitCostGhs: latestCostByItem.get(l.itemId) ?? null,
          requestedQty: l.requestedQty.toString(),
          unit: l.unit,
          sub1Qty,
          sub2Qty,
          destQty,
        };
      }),
    };
  });
}

const OUTLET_REQUESTER_ROLES = [
  "ADMIN",
  "CHEF",
  "CASHIER",
  "BAR_ATTENDANT",
  "OUTLET_SUPERVISOR",
  "HOUSEKEEPING",
];

export async function createRequisition(
  input: {
    requestId: string;
    locationId: string;
    neededByDate: string;
    reason?: string;
    lines: Array<{ itemId: string; requestedQty: string; unit: string }>;
  },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  const isPureStorekeeper =
    effectiveAuth.roles.includes("STOREKEEPER") &&
    !effectiveAuth.roles.some((r) => OUTLET_REQUESTER_ROLES.includes(r));
  if (isPureStorekeeper) {
    throw new AppError(
      403,
      ErrorCode.FORBIDDEN,
      "Main Store Storekeepers receive and fulfill incoming stock requests rather than submitting outlet requests. If Main Store is out of stock, report it to management from Incoming Requests.",
    );
  }
  assertLocationScope(effectiveAuth, input.locationId);
  if (input.lines.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "At least one item line is required");
  }
  for (const line of input.lines) {
    if (new Decimal(line.requestedQty).lte(0)) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Requested quantity must be positive");
    }
  }

  let notifySummary: { reqNumber: string; locationName: string; itemSummary: string } | null = null;

  const idempResult = await executeIdempotent(
    {
      requestId: input.requestId,
      endpoint: "/api/v1/inventory/requisitions",
      payload: input,
      db,
    },
    async (tx) => {
      const location = await tx.location.findUnique({ where: { id: input.locationId } });
      if (!location || !location.isActive) {
        throw new AppError(404, ErrorCode.NOT_FOUND, "Location not found");
      }

      const reqItemIds = Array.from(new Set(input.lines.map((l) => l.itemId)));
      const reqItems =
        reqItemIds.length > 0 && typeof tx.item?.findMany === "function"
          ? await tx.item.findMany({
              where: { id: { in: reqItemIds } },
              select: { id: true, name: true, code: true },
            })
          : [];
      const reqItemNameMap = new Map(reqItems.map((i) => [i.id, i.name]));

      const requisition = await tx.purchaseRequisition.create({
        data: {
          id: crypto.randomUUID(),
          requisitionNumber: `REQ-${Date.now()}`,
          requestId: input.requestId,
          locationId: input.locationId,
          neededByDate: new Date(`${input.neededByDate}T00:00:00.000Z`),
          status: "SUBMITTED",
          reason: input.reason ?? null,
          requestedById: effectiveAuth.userId,
          createdById: effectiveAuth.userId,
          lines: {
            create: input.lines.map((l) => ({
              id: crypto.randomUUID(),
              itemId: l.itemId,
              requestedQty: l.requestedQty,
              unit: l.unit,
              createdById: effectiveAuth.userId,
            })),
          },
        },
        include: { lines: true },
      });

      const linePreviewParts = input.lines
        .slice(0, 4)
        .map((l) => `${reqItemNameMap.get(l.itemId) ?? "Item"} (${l.requestedQty} ${l.unit})`);
      const extraCount = input.lines.length - linePreviewParts.length;
      const itemSummary =
        extraCount > 0 ? `${linePreviewParts.join(", ")} +${extraCount} more` : linePreviewParts.join(", ");

      if (typeof (tx as { alertEvent?: { create?: unknown } }).alertEvent?.create === "function") {
        await tx.alertEvent.create({
          data: {
            id: crypto.randomUUID(),
            alertType: "STOCK_REQUESTED",
            severity: "WARNING",
            outletId: location.outletId ?? null,
            title: `Stock Requested — ${location.name} (${input.lines.length} item${input.lines.length === 1 ? "" : "s"})`,
            message: `${requisition.requisitionNumber} by ${effectiveAuth.fullName}: ${itemSummary}${input.reason ? ` · ${input.reason}` : ""}`,
            entityType: "PurchaseRequisition",
            entityId: requisition.id,
            createdById: effectiveAuth.userId,
          },
        });
      }

      notifySummary = {
        reqNumber: requisition.requisitionNumber,
        locationName: location.name,
        itemSummary,
      };

      await recordAuditEvent(
        {
          actorId: effectiveAuth.userId,
          action: "REQUISITION_SUBMITTED",
          entityType: "PurchaseRequisition",
          entityId: requisition.id,
          afterJson: {
            requisitionNumber: requisition.requisitionNumber,
            locationId: requisition.locationId,
            lineCount: requisition.lines.length,
          },
          reason: input.reason,
          requestId: input.requestId,
        },
        tx,
      );

      return {
        statusCode: 201,
        body: {
          requisitionId: requisition.id,
          requisitionNumber: requisition.requisitionNumber,
          status: requisition.status,
        },
      };
    },
  );

  // Best-effort SMS notification to active Storekeepers with a phone number (never blocks/fails API)
  if (!idempResult.replayed && notifySummary && typeof db.user?.findMany === "function") {
    const info = notifySummary as { reqNumber: string; locationName: string; itemSummary: string };
    void db.user
      .findMany({
        where: {
          isActive: true,
          phone: { not: null },
          roles: { some: { role: { code: "STOREKEEPER" } } },
        },
        select: { phone: true },
      })
      .then((storekeepers) => {
        const msg = `OYSTA Stock Request ${info.reqNumber} for ${info.locationName}: ${info.itemSummary}. Please check & issue.`;
        for (const sk of storekeepers) {
          if (sk.phone && sk.phone.trim()) {
            void sendSmsViaMnotify(sk.phone, msg).catch(() => undefined);
          }
        }
      })
      .catch(() => undefined);
  }

  return idempResult;
}

export async function fulfillRequisition(
  requisitionId: string,
  input: { requestId: string; sourceLocationId: string; businessDate: string },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  const reqRecord = await db.purchaseRequisition.findUnique({
    where: { id: requisitionId },
    include: { lines: true },
  });
  if (!reqRecord) {
    throw new AppError(404, ErrorCode.NOT_FOUND, "Requisition not found");
  }
  if (reqRecord.status !== "SUBMITTED" && reqRecord.status !== "APPROVED") {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Requisition is already ${reqRecord.status}`);
  }

  // Smart 3-stage routing: if source is Sub-store 1 and any line is PROCESSED, route PROCESSED lines from Sub-store 2
  let srcLoc: { id: string; stockStage?: string | null } | null = null;
  let sub2Loc: { id: string } | null = null;
  const itemHandlingMap = new Map<string, string>();

  if (typeof db.location?.findUnique === "function") {
    srcLoc = await db.location.findUnique({
      where: { id: input.sourceLocationId },
      select: { id: true, stockStage: true },
    });
  }
  if (srcLoc?.stockStage === "SUB_STORE_1_BULK" && typeof db.item?.findMany === "function") {
    const reqItems = await db.item.findMany({
      where: { id: { in: reqRecord.lines.map((l) => l.itemId) } },
      select: { id: true, handlingMode: true },
    });
    for (const i of reqItems) {
      itemHandlingMap.set(i.id, i.handlingMode);
    }
    const hasProcessed = reqRecord.lines.some((l) => itemHandlingMap.get(l.itemId) === "PROCESSED");
    if (hasProcessed && typeof db.location?.findFirst === "function") {
      sub2Loc = await db.location.findFirst({
        where: { isActive: true, stockStage: "SUB_STORE_2_PROCESSED" },
        select: { id: true },
      });
    }
  }

  const processedLines =
    sub2Loc ? reqRecord.lines.filter((l) => itemHandlingMap.get(l.itemId) === "PROCESSED") : [];
  const primaryLines =
    sub2Loc ? reqRecord.lines.filter((l) => itemHandlingMap.get(l.itemId) !== "PROCESSED") : reqRecord.lines;

  let transferResult: Awaited<ReturnType<typeof postTransfer>>;
  const transferNumbers: string[] = [];

  if (primaryLines.length > 0 && processedLines.length > 0 && sub2Loc) {
    const res1 = await postTransfer(
      {
        requestId: `${input.requestId}-P1`,
        businessDate: input.businessDate,
        sourceLocationId: input.sourceLocationId,
        destinationLocationId: reqRecord.locationId,
        transferType: "STORE_ISSUE",
        reason: `Fulfilling requisition ${reqRecord.requisitionNumber} (Pass-Through)`,
        lines: primaryLines.map((l) => ({ itemId: l.itemId, inputQty: l.requestedQty.toString() })),
      },
      effectiveAuth,
      db,
    );
    const res2 = await postTransfer(
      {
        requestId: `${input.requestId}-P2`,
        businessDate: input.businessDate,
        sourceLocationId: sub2Loc.id,
        destinationLocationId: reqRecord.locationId,
        transferType: "STORE_ISSUE",
        reason: `Fulfilling requisition ${reqRecord.requisitionNumber} (Processed)`,
        lines: processedLines.map((l) => ({ itemId: l.itemId, inputQty: l.requestedQty.toString() })),
      },
      effectiveAuth,
      db,
    );
    const num1 = (res1.body as { transferNumber?: string }).transferNumber;
    const num2 = (res2.body as { transferNumber?: string }).transferNumber;
    if (num1) transferNumbers.push(num1);
    if (num2) transferNumbers.push(num2);
    transferResult = {
      ...res1,
      body: {
        ...res1.body,
        transferNumber: transferNumbers.join(" & "),
      },
    };
  } else {
    const effectiveSourceId =
      processedLines.length > 0 && primaryLines.length === 0 && sub2Loc
        ? sub2Loc.id
        : input.sourceLocationId;
    transferResult = await postTransfer(
      {
        requestId: input.requestId,
        businessDate: input.businessDate,
        sourceLocationId: effectiveSourceId,
        destinationLocationId: reqRecord.locationId,
        transferType: "STORE_ISSUE",
        reason: `Fulfilling requisition ${reqRecord.requisitionNumber}`,
        lines: reqRecord.lines.map((l) => ({
          itemId: l.itemId,
          inputQty: l.requestedQty.toString(),
        })),
      },
      effectiveAuth,
      db,
    );
  }

  await db.purchaseRequisition.update({
    where: { id: requisitionId },
    data: { status: "CONVERTED", approvedById: effectiveAuth.userId },
  });

  if (typeof (db as { alertEvent?: { updateMany?: unknown } }).alertEvent?.updateMany === "function") {
    await db.alertEvent.updateMany({
      where: {
        entityType: "PurchaseRequisition",
        entityId: requisitionId,
        resolvedAt: null,
      },
      data: {
        isRead: true,
        resolvedAt: new Date(),
      },
    });
  }

  await recordAuditEvent(
    {
      actorId: effectiveAuth.userId,
      action: "REQUISITION_FULFILLED",
      entityType: "PurchaseRequisition",
      entityId: requisitionId,
      afterJson: {
        requisitionNumber: reqRecord.requisitionNumber,
        status: "CONVERTED",
        sourceLocationId: input.sourceLocationId,
      },
      requestId: input.requestId,
    },
    db,
  );

  return transferResult;
}

export async function escalateRequisitionShortage(
  requisitionId: string,
  input: { requestId: string; itemIds?: string[]; note?: string },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  const escalationConfig = await getEscalationConfig(db);
  const recipientRoleCodes = escalationConfig.recipientRoleCodes;
  const recipientRoleNames = escalationConfig.recipientRoleNames;

  let smsSummary: {
    reqNumber: string;
    locationName: string;
    itemSummary: string;
    note?: string;
  } | null = null;

  const idempResult = await executeIdempotent(
    {
      requestId: input.requestId,
      endpoint: `/api/v1/inventory/requisitions/${requisitionId}/escalate`,
      payload: input,
      db,
    },
    async (tx) => {
      const reqRecord = await tx.purchaseRequisition.findUnique({
        where: { id: requisitionId },
        include: { lines: true },
      });
      if (!reqRecord) {
        throw new AppError(404, ErrorCode.NOT_FOUND, "Requisition not found");
      }
      if (reqRecord.status !== "SUBMITTED" && reqRecord.status !== "APPROVED") {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          `Requisition is already ${reqRecord.status}`,
        );
      }

      const location =
        typeof tx.location?.findUnique === "function"
          ? await tx.location.findUnique({
              where: { id: reqRecord.locationId },
              select: { id: true, name: true, outletId: true },
            })
          : null;

      const filterSet = input.itemIds && input.itemIds.length > 0 ? new Set(input.itemIds) : null;
      const targetLines = filterSet
        ? reqRecord.lines.filter((l) => filterSet.has(l.itemId))
        : reqRecord.lines;

      if (targetLines.length === 0) {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          "No matching requested items found to report as unavailable.",
        );
      }

      const targetItemIds = Array.from(new Set(targetLines.map((l) => l.itemId)));
      const itemRows =
        typeof tx.item?.findMany === "function"
          ? await tx.item.findMany({
              where: { id: { in: targetItemIds } },
              select: { id: true, name: true, code: true, baseUnit: true },
            })
          : [];
      const itemById = new Map(itemRows.map((i) => [i.id, i]));

      const previewParts = targetLines
        .slice(0, 5)
        .map((l) => `${itemById.get(l.itemId)?.name ?? "Item"} (${l.requestedQty} ${l.unit})`);
      const extraCount = targetLines.length - previewParts.length;
      const itemSummary =
        extraCount > 0 ? `${previewParts.join(", ")} +${extraCount} more` : previewParts.join(", ");

      const alertId = crypto.randomUUID();
      const recipientLabel = recipientRoleNames.join(" / ");
      const noteClean = input.note?.trim();
      const locationName = location?.name ?? "Outlet";

      await tx.alertEvent.create({
        data: {
          id: alertId,
          alertType: "PROCUREMENT_ESCALATION",
          severity: "CRITICAL",
          outletId: location?.outletId ?? null,
          title: `Unavailable in Main Store — ${locationName} (${targetLines.length} item${targetLines.length === 1 ? "" : "s"})`,
          message: `${reqRecord.requisitionNumber} reported by ${effectiveAuth.fullName} to ${recipientLabel}: ${itemSummary}${noteClean ? ` · ${noteClean}` : ""}`,
          entityType: "PurchaseRequisition",
          entityId: reqRecord.id,
          createdById: effectiveAuth.userId,
        },
      });

      await recordAuditEvent(
        {
          actorId: effectiveAuth.userId,
          action: "REQUISITION_ESCALATED_TO_MANAGEMENT",
          entityType: "PurchaseRequisition",
          entityId: reqRecord.id,
          afterJson: {
            requisitionNumber: reqRecord.requisitionNumber,
            recipientRoleCodes,
            shortItemIds: targetItemIds,
            itemSummary,
            note: noteClean ?? null,
          },
          reason: noteClean || `Escalated unavailable stock to ${recipientLabel}`,
          requestId: input.requestId,
        },
        tx,
      );

      smsSummary = {
        reqNumber: reqRecord.requisitionNumber,
        locationName,
        itemSummary,
        note: noteClean,
      };

      return {
        statusCode: 201,
        body: {
          alertId,
          requisitionNumber: reqRecord.requisitionNumber,
          recipientRoleCodes,
          recipientRoleNames,
          reportedItemCount: targetLines.length,
        },
      };
    },
  );

  // Best-effort SMS notification to all active users holding any assigned escalation role
  if (!idempResult.replayed && smsSummary && typeof db.user?.findMany === "function") {
    const info = smsSummary as {
      reqNumber: string;
      locationName: string;
      itemSummary: string;
      note?: string;
    };
    void db.user
      .findMany({
        where: {
          isActive: true,
          phone: { not: null },
          roles: { some: { role: { code: { in: recipientRoleCodes } } } },
        },
        select: { phone: true },
      })
      .then((recipients) => {
        const msg = `OYSTA URGENT: Unavailable in Main Store (${info.reqNumber} for ${info.locationName}): ${info.itemSummary}.${info.note ? ` Note: ${info.note}` : ""} Please arrange procurement.`;
        for (const u of recipients) {
          if (u.phone && u.phone.trim()) {
            void sendSmsViaMnotify(u.phone, msg).catch(() => undefined);
          }
        }
      })
      .catch(() => undefined);
  }

  return idempResult;
}

export interface StockBreakdownInput {
  requestId: string;
  businessDate: string;
  locationId?: string;
  sourceLocationId?: string;
  destinationLocationId?: string;
  sourceItemId: string;
  sourcePackConversionId?: string;
  sourceQty: string;
  wasteQtyBase?: string;
  wasteType?: "SPOILAGE" | "PREP_LOSS" | "REJECT";
  wasteReason?: string;
  reason?: string;
  outputs: Array<{
    outputItemId: string;
    portionCount: number;
    weightPerPortionBase?: string;
  }>;
}

export async function postStockBreakdown(
  input: StockBreakdownInput,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  const sourceLocationId = input.sourceLocationId ?? input.locationId;
  if (!sourceLocationId) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Source location is required");
  }
  const destinationLocationId = input.destinationLocationId ?? sourceLocationId;

  assertLocationScope(auth, sourceLocationId);
  assertLocationScope(auth, destinationLocationId);
  if (input.outputs.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "At least one portion output is required");
  }

  return executeIdempotent(
    {
      requestId: input.requestId,
      endpoint: "/api/v1/inventory/breakdown",
      payload: input,
      db,
    },
    async (tx) => {
      const breakdownId = crypto.randomUUID();
      const businessDate = new Date(input.businessDate);

      const sourceItem = await tx.item.findUnique({ where: { id: input.sourceItemId } });
      if (!sourceItem || !sourceItem.isActive) {
        throw new AppError(404, ErrorCode.NOT_FOUND, "Source item not found or inactive");
      }

      const sourceLocation = await tx.location.findUnique({ where: { id: sourceLocationId } });
      const destinationLocation =
        destinationLocationId === sourceLocationId
          ? sourceLocation
          : await tx.location.findUnique({ where: { id: destinationLocationId } });
      if (!sourceLocation || !sourceLocation.isActive) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Source location is inactive or missing");
      }
      if (!destinationLocation || !destinationLocation.isActive) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Destination location is inactive or missing");
      }

      if (destinationLocation.stockStage === "SUB_STORE_3_OPERATING") {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          `Portioning outputs must be stored in Sub-store 2 (Processed & Portioned), not directly in ${destinationLocation.name} (Sub-store 3). Store portions in Sub-store 2 first, then transfer to ${destinationLocation.name}.`,
        );
      }

      if (
        sourceItem.handlingMode === "PASS_THROUGH" &&
        destinationLocation.stockStage === "SUB_STORE_2_PROCESSED"
      ) {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          `${sourceItem.name} (${sourceItem.code}) is set to Pass-Through (1 → 3) and cannot be portioned in Sub-store 2. Switch its Stock Flow Path to 'Processed (1 → 2 → 3)' under Stock Items if this item needs portioning.`,
        );
      }

      const inputQty = new Decimal(input.sourceQty);
      if (inputQty.lte(0)) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Source quantity must be positive");
      }

      let sourceBaseQty = inputQty;
      if (input.sourcePackConversionId) {
        const pack = await tx.packConversion.findUnique({ where: { id: input.sourcePackConversionId } });
        if (!pack || pack.itemId !== sourceItem.id || !pack.isActive) {
          throw new AppError(400, ErrorCode.INVALID_UNIT, "Invalid pack conversion for source item");
        }
        sourceBaseQty = convertPackToBase(inputQty, pack.baseUnitsPerPack);
      }

      const wasteQty = input.wasteQtyBase ? new Decimal(input.wasteQtyBase) : new Decimal(0);
      if (wasteQty.lt(0)) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Waste quantity cannot be negative");
      }
      if (wasteQty.gte(sourceBaseQty)) {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          "If all stock is spoiled/bad, use Record Wastage instead of processing",
        );
      }

      const sourceBalance = await tx.stockBalance.findUnique({
        where: { itemId_locationId: { itemId: sourceItem.id, locationId: sourceLocationId } },
      });
      const usableSource = sourceBalance ? new Decimal(sourceBalance.usableQty.toString()) : new Decimal(0);
      if (usableSource.lt(sourceBaseQty)) {
        throw new AppError(
          400,
          ErrorCode.INSUFFICIENT_STOCK,
          `Insufficient ${sourceItem.name}: available ${usableSource.toFixed(2)}, requested ${sourceBaseQty.toFixed(2)}`,
        );
      }

      // Conservation of value: total source cost = good transferred cost + waste loss cost
      const sourceUnitCost = sourceBalance ? new Decimal(sourceBalance.avgUnitCost.toString()) : new Decimal(0);
      const totalSourceCost = sourceBaseQty.mul(sourceUnitCost);
      const goodConsumedQty = sourceBaseQty.minus(wasteQty);
      const wasteLossCost = wasteQty.mul(sourceUnitCost);
      const goodTransferredCost = goodConsumedQty.mul(sourceUnitCost);

      let totalUsableOutputWeight = new Decimal(0);
      const preparedOutputs: Array<{
        outputItemId: string;
        outputItemBaseUnit: string;
        portionCount: number;
        weightPerPortionBase: Decimal;
        outputWeight: Decimal;
        outputBaseQty: Decimal;
      }> = [];

      for (const out of input.outputs) {
        if (out.portionCount <= 0) {
          throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Portion count must be positive");
        }
        const outItem = await tx.item.findUnique({ where: { id: out.outputItemId } });
        if (!outItem || !outItem.isActive) {
          throw new AppError(404, ErrorCode.NOT_FOUND, `Output item ${out.outputItemId} not found or inactive`);
        }

        const rawWeight = out.weightPerPortionBase?.trim();
        let weightPerPortion: Decimal;
        if (rawWeight && rawWeight.length > 0) {
          weightPerPortion = new Decimal(rawWeight);
          if (weightPerPortion.lte(0)) {
            throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Weight per portion must be positive");
          }
        } else if (outItem.baseUnit !== "PIECE" && input.outputs.length === 1) {
          weightPerPortion = goodConsumedQty.div(out.portionCount);
        } else {
          weightPerPortion = new Decimal(1);
        }

        const outputWeight = weightPerPortion.mul(out.portionCount);
        const outputBaseQty = outItem.baseUnit === "PIECE" ? new Decimal(out.portionCount) : outputWeight;
        totalUsableOutputWeight = totalUsableOutputWeight.plus(outputWeight);

        preparedOutputs.push({
          outputItemId: outItem.id,
          outputItemBaseUnit: outItem.baseUnit,
          portionCount: out.portionCount,
          weightPerPortionBase: weightPerPortion,
          outputWeight,
          outputBaseQty,
        });
      }

      if (totalUsableOutputWeight.lte(0)) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Total usable output weight must be positive");
      }

      const costPerWeightUnit = goodTransferredCost.div(totalUsableOutputWeight);

      const ledgerEntries: Array<{
        eventType: "PRODUCTION_CONSUME" | "WASTE" | "PRODUCTION_OUTPUT";
        itemId: string;
        locationId: string;
        baseQtyDelta: string;
        unitCost?: string;
        packConversionId?: string | null;
        inputQty?: string;
        inputUnit?: string;
        refType: string;
        refId: string;
        reason?: string;
      }> = [
        {
          eventType: "PRODUCTION_CONSUME",
          itemId: sourceItem.id,
          locationId: sourceLocationId,
          baseQtyDelta: goodConsumedQty.negated().toFixed(6),
          unitCost: sourceUnitCost.toFixed(8),
          packConversionId: input.sourcePackConversionId ?? null,
          inputQty: inputQty.toFixed(6),
          inputUnit: sourceItem.baseUnit,
          refType: "BREAKDOWN",
          refId: breakdownId,
          reason: input.reason ?? "Sub-store 1 → Sub-store 2 processing / portioning",
        },
      ];

      let wasteEventId: string | null = null;
      if (wasteQty.gt(0)) {
        wasteEventId = crypto.randomUUID();
        if (typeof (tx as unknown as { wasteEvent?: { create?: unknown } }).wasteEvent?.create === "function") {
          await tx.wasteEvent.create({
            data: {
              id: wasteEventId,
              requestId: `${input.requestId}-WASTE`,
              businessDate,
              locationId: sourceLocationId,
              itemId: sourceItem.id,
              baseQty: wasteQty.toFixed(6),
              wasteType: input.wasteType ?? "SPOILAGE",
              reason: input.wasteReason ?? input.reason ?? "Processing spoilage / bad stock loss",
              recordedById: auth.userId,
              createdById: auth.userId,
            },
          });
        }
        ledgerEntries.push({
          eventType: "WASTE",
          itemId: sourceItem.id,
          locationId: sourceLocationId,
          baseQtyDelta: wasteQty.negated().toFixed(6),
          unitCost: sourceUnitCost.toFixed(8),
          inputQty: wasteQty.toFixed(6),
          inputUnit: sourceItem.baseUnit,
          refType: "WasteEvent",
          refId: wasteEventId,
          reason: input.wasteReason ?? input.reason ?? "Processing spoilage / bad stock loss",
        });
      }

      const outputSummaries = preparedOutputs.map((out) => {
        const allocatedCost = out.outputWeight.mul(costPerWeightUnit);
        const outputUnitCost = allocatedCost.div(out.outputBaseQty);
        ledgerEntries.push({
          eventType: "PRODUCTION_OUTPUT",
          itemId: out.outputItemId,
          locationId: destinationLocationId,
          baseQtyDelta: out.outputBaseQty.toFixed(6),
          unitCost: outputUnitCost.toFixed(8),
          inputQty: String(out.portionCount),
          inputUnit: out.outputItemBaseUnit === "PIECE" ? "PIECE" : sourceItem.baseUnit,
          refType: "BREAKDOWN",
          refId: breakdownId,
          reason: input.reason ?? "Sub-store 2 processed / portioned output",
        });
        return {
          outputItemId: out.outputItemId,
          portionCount: out.portionCount,
          outputBaseQty: out.outputBaseQty.toFixed(6),
          unitCostGhs: outputUnitCost.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4),
          totalValueGhs: allocatedCost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
        };
      });

      const events = await postLedgerEntries(tx, ledgerEntries, {
        requestId: input.requestId,
        businessDate,
        postedById: auth.userId,
      });

      const trimOrWasteWeight = sourceBaseQty.minus(totalUsableOutputWeight);

      await recordAuditEvent(
        {
          actorId: auth.userId,
          action: "STOCK_BREAKDOWN_POSTED",
          entityType: "StockBreakdown",
          entityId: breakdownId,
          afterJson: {
            sourceLocationId,
            destinationLocationId,
            sourceItemId: sourceItem.id,
            sourceBaseQty: sourceBaseQty.toFixed(6),
            goodConsumedQty: goodConsumedQty.toFixed(6),
            wasteQtyBase: wasteQty.toFixed(6),
            totalSourceValueGhs: totalSourceCost.toFixed(2),
            transferredValueGhs: goodTransferredCost.toFixed(2),
            wasteLossValueGhs: wasteLossCost.toFixed(2),
            outputs: outputSummaries,
          },
          reason: input.reason,
          requestId: input.requestId,
        },
        tx,
      );

      return {
        statusCode: 201,
        body: {
          breakdownId,
          sourceLocationId,
          destinationLocationId,
          sourceBaseQty: sourceBaseQty.toFixed(6),
          goodConsumedQty: goodConsumedQty.toFixed(6),
          wasteQtyBase: wasteQty.toFixed(6),
          wasteEventId,
          totalUsableOutputWeight: totalUsableOutputWeight.toFixed(6),
          trimOrWasteWeight: trimOrWasteWeight.toFixed(6),
          totalSourceValueGhs: totalSourceCost.toFixed(2),
          transferredValueGhs: goodTransferredCost.toFixed(2),
          wasteLossValueGhs: wasteLossCost.toFixed(2),
          outputs: outputSummaries,
          ledgerEventIds: events.map((e) => e.id),
        },
      };
    },
  );
}

export interface StockBreakdownOutputRow {
  itemName: string;
  itemCode: string;
  baseUnit: string;
  portionCount: string;
  outputBaseQty: string;
  unitCostGhs: string;
  totalValueGhs: string;
}

export interface StockBreakdownHistoryRow {
  id: string;
  businessDate: string;
  postedAt: string;
  sourceLocationName: string;
  sourceLocationCode: string;
  destinationLocationName: string;
  destinationLocationCode: string;
  sourceItemName: string;
  sourceItemCode: string;
  sourceBaseUnit: string;
  sourcePackName: string | null;
  sourceQty: string;
  sourceBaseQty: string;
  sourceValueGhs: string;
  wasteQtyBase: string;
  wasteValueGhs: string;
  outputs: StockBreakdownOutputRow[];
  reason: string | null;
  postedByName: string;
}

export async function listStockBreakdowns(
  query: { limit?: number },
  auth: AuthContext,
  db: PrismaClient = prisma,
): Promise<{ rows: StockBreakdownHistoryRow[] }> {
  if (!auth.hasGlobalScope && auth.locationIds.length === 0) {
    return { rows: [] };
  }

  const limit = Math.min(Math.max(1, query.limit ?? 50), 200);
  const events = await db.ledgerEvent.findMany({
    where: {
      refType: "BREAKDOWN",
      ...(auth.hasGlobalScope ? {} : { locationId: { in: auth.locationIds } }),
    },
    orderBy: [{ postedAt: "desc" }, { createdAt: "desc" }],
    take: limit * 4,
    include: {
      item: { select: { id: true, code: true, name: true, baseUnit: true } },
      location: { select: { id: true, code: true, name: true, stockStage: true } },
      packConversion: { select: { id: true, packName: true, baseUnitsPerPack: true } },
    },
  });

  if (events.length === 0) {
    return { rows: [] };
  }

  const grouped = new Map<string, typeof events>();
  for (const ev of events) {
    const existing = grouped.get(ev.refId);
    if (existing) {
      existing.push(ev);
    } else if (grouped.size < limit) {
      grouped.set(ev.refId, [ev]);
    }
  }

  const requestIds = Array.from(
    new Set(
      Array.from(grouped.values())
        .map((list) => list[0]?.requestId)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const wasteByRequest = new Map<string, { qty: Decimal; value: Decimal }>();
  if (requestIds.length > 0) {
    const wasteEvents = await db.ledgerEvent.findMany({
      where: {
        eventType: "WASTE",
        requestId: { in: requestIds },
        ...(auth.hasGlobalScope ? {} : { locationId: { in: auth.locationIds } }),
      },
      select: {
        requestId: true,
        baseQtyDelta: true,
        totalCost: true,
      },
    });
    for (const w of wasteEvents) {
      const prev = wasteByRequest.get(w.requestId) ?? {
        qty: new Decimal(0),
        value: new Decimal(0),
      };
      wasteByRequest.set(w.requestId, {
        qty: prev.qty.plus(new Decimal(w.baseQtyDelta.toString()).abs()),
        value: prev.value.plus(new Decimal(w.totalCost.toString()).abs()),
      });
    }
  }

  const actorIds = Array.from(
    new Set(
      Array.from(grouped.values())
        .map((list) => list[0]?.postedById)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const userMap = new Map<string, string>();
  if (actorIds.length > 0) {
    const users = await db.user.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, fullName: true, username: true },
    });
    for (const u of users) {
      userMap.set(u.id, u.fullName || u.username);
    }
  }

  const rows: StockBreakdownHistoryRow[] = [];
  for (const [refId, list] of grouped.entries()) {
    const consume = list.find((e) => e.eventType === "PRODUCTION_CONSUME");
    const outputEvents = list.filter((e) => e.eventType === "PRODUCTION_OUTPUT");
    const anchor = consume ?? outputEvents[0] ?? list[0]!;
    const waste = wasteByRequest.get(anchor.requestId);

    const consumeBaseQty = consume
      ? new Decimal(consume.baseQtyDelta.toString()).abs()
      : new Decimal(0);
    const consumeValue = consume
      ? new Decimal(consume.totalCost.toString()).abs()
      : new Decimal(0);
    const wasteQty = waste?.qty ?? new Decimal(0);
    const wasteValue = waste?.value ?? new Decimal(0);
    const totalSourceBaseQty = consumeBaseQty.plus(wasteQty);
    const totalSourceValue = consumeValue.plus(wasteValue);

    const sourceQtyDec = consume?.inputQty
      ? new Decimal(consume.inputQty.toString())
      : totalSourceBaseQty;

    const firstOutput = outputEvents[0];
    const outputs: StockBreakdownOutputRow[] = outputEvents.map((ev) => {
      const outBaseQty = new Decimal(ev.baseQtyDelta.toString()).abs();
      const portionCountDec = ev.inputQty ? new Decimal(ev.inputQty.toString()).abs() : outBaseQty;
      const outValue = new Decimal(ev.totalCost.toString()).abs();
      const unitCostDec = portionCountDec.gt(0) ? outValue.div(portionCountDec) : new Decimal(0);
      const unitCostGhs =
        unitCostDec.gt(0) && unitCostDec.lt("0.01")
          ? unitCostDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4)
          : unitCostDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
      return {
        itemName: ev.item.name,
        itemCode: ev.item.code,
        baseUnit: ev.item.baseUnit,
        portionCount: portionCountDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString(),
        outputBaseQty: outBaseQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
        unitCostGhs,
        totalValueGhs: outValue.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      };
    });

    rows.push({
      id: refId,
      businessDate: anchor.businessDate.toISOString().slice(0, 10),
      postedAt: anchor.postedAt.toISOString(),
      sourceLocationName: consume?.location.name ?? anchor.location.name,
      sourceLocationCode: consume?.location.code ?? anchor.location.code,
      destinationLocationName: firstOutput?.location.name ?? anchor.location.name,
      destinationLocationCode: firstOutput?.location.code ?? anchor.location.code,
      sourceItemName: consume?.item.name ?? anchor.item.name,
      sourceItemCode: consume?.item.code ?? anchor.item.code,
      sourceBaseUnit: consume?.item.baseUnit ?? anchor.item.baseUnit,
      sourcePackName: consume?.packConversion?.packName ?? null,
      sourceQty: sourceQtyDec.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
      sourceBaseQty: totalSourceBaseQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
      sourceValueGhs: totalSourceValue.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      wasteQtyBase: wasteQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
      wasteValueGhs: wasteValue.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      outputs,
      reason: consume?.reason ?? anchor.reason ?? null,
      postedByName: userMap.get(anchor.postedById) ?? "Unknown",
    });
  }

  return { rows };
}

export async function getStockChain(
  auth: AuthContext,
  filters: { q?: string; category?: string; handlingMode?: "PASS_THROUGH" | "PROCESSED" },
  db: PrismaClient = prisma,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  const [locations, items] = await Promise.all([
    db.location.findMany({
      where: {
        isActive: true,
        ...(effectiveAuth.hasGlobalScope
          ? {}
          : {
              OR: [
                { id: { in: effectiveAuth.locationIds } },
                { outletId: { in: effectiveAuth.outletIds } },
              ],
            }),
      },
      orderBy: { code: "asc" },
    }),
    db.item.findMany({
      where: {
        isActive: true,
        ...(filters.category ? { category: filters.category } : {}),
        ...(filters.handlingMode ? { handlingMode: filters.handlingMode } : {}),
        ...(filters.q
          ? {
              OR: [
                { name: { contains: filters.q, mode: "insensitive" } },
                { code: { contains: filters.q, mode: "insensitive" } },
                { category: { contains: filters.q, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      include: {
        packConversions: {
          where: { isActive: true },
          orderBy: { isDefaultPurchase: "desc" },
        },
      },
      orderBy: { name: "asc" },
    }),
  ]);

  const locIds = locations.map((l) => l.id);
  const balances =
    !effectiveAuth.hasGlobalScope && locIds.length === 0
      ? []
      : await db.stockBalance.findMany({
          where: {
            ...(effectiveAuth.hasGlobalScope ? {} : { locationId: { in: locIds } }),
          },
        });

  const locById = new Map(locations.map((l) => [l.id, l]));
  const balancesByItem = new Map<string, typeof balances>();
  for (const b of balances) {
    if (!locById.has(b.locationId)) continue;
    const arr = balancesByItem.get(b.itemId) ?? [];
    arr.push(b);
    balancesByItem.set(b.itemId, arr);
  }

  let grandStage1Val = new Decimal(0);
  let grandStage2Val = new Decimal(0);
  let grandStage3Val = new Decimal(0);

  const rows = items.map((item) => {
    const stage1 = { qty: new Decimal(0), value: new Decimal(0), locations: [] as Array<{ locationId: string; code: string; name: string; qty: string; valueGhs: string }> };
    const stage2 = { qty: new Decimal(0), value: new Decimal(0), locations: [] as Array<{ locationId: string; code: string; name: string; qty: string; valueGhs: string }> };
    const stage3 = { qty: new Decimal(0), value: new Decimal(0), locations: [] as Array<{ locationId: string; code: string; name: string; qty: string; valueGhs: string }> };

    for (const bal of balancesByItem.get(item.id) ?? []) {
      const loc = locById.get(bal.locationId);
      if (!loc) continue;
      const qty = new Decimal(bal.bookQty.toString());
      const value = qty.mul(new Decimal(bal.avgUnitCost.toString()));
      const entry = {
        locationId: loc.id,
        code: loc.code,
        name: loc.name,
        qty: qty.toFixed(2),
        valueGhs: value.toFixed(2),
      };
      if (loc.stockStage === "SUB_STORE_1_BULK") {
        stage1.qty = stage1.qty.plus(qty);
        stage1.value = stage1.value.plus(value);
        if (!qty.isZero()) stage1.locations.push(entry);
      } else if (loc.stockStage === "SUB_STORE_2_PROCESSED") {
        stage2.qty = stage2.qty.plus(qty);
        stage2.value = stage2.value.plus(value);
        if (!qty.isZero()) stage2.locations.push(entry);
      } else {
        stage3.qty = stage3.qty.plus(qty);
        stage3.value = stage3.value.plus(value);
        if (!qty.isZero()) stage3.locations.push(entry);
      }
    }

    grandStage1Val = grandStage1Val.plus(stage1.value);
    grandStage2Val = grandStage2Val.plus(stage2.value);
    grandStage3Val = grandStage3Val.plus(stage3.value);

    const totalQty = stage1.qty.plus(stage2.qty).plus(stage3.qty);
    const totalVal = stage1.value.plus(stage2.value).plus(stage3.value);
    const defaultPack = item.packConversions[0];

    return {
      itemId: item.id,
      code: item.code,
      name: item.name,
      category: item.category,
      baseUnit: item.baseUnit,
      handlingMode: item.handlingMode,
      defaultPackName: defaultPack?.packName ?? null,
      defaultPackBaseUnits: defaultPack?.baseUnitsPerPack.toString() ?? null,
      stage1: { qty: stage1.qty.toFixed(2), valueGhs: stage1.value.toFixed(2), locations: stage1.locations },
      stage2: { qty: stage2.qty.toFixed(2), valueGhs: stage2.value.toFixed(2), locations: stage2.locations },
      stage3: { qty: stage3.qty.toFixed(2), valueGhs: stage3.value.toFixed(2), locations: stage3.locations },
      totalQty: totalQty.toFixed(2),
      totalValueGhs: totalVal.toFixed(2),
    };
  });

  const grandTotalVal = grandStage1Val.plus(grandStage2Val).plus(grandStage3Val);

  const catMap = new Map<
    string,
    { itemCount: number; stage1: Decimal; stage2: Decimal; stage3: Decimal; total: Decimal }
  >();
  // Pre-seed all 18 standard categories so they always appear across Sub-store 1, 2 & 3
  for (const cat of STANDARD_STORE_CATEGORIES) {
    catMap.set(cat, {
      itemCount: 0,
      stage1: new Decimal(0),
      stage2: new Decimal(0),
      stage3: new Decimal(0),
      total: new Decimal(0),
    });
  }
  for (const r of rows) {
    const cur = catMap.get(r.category) ?? {
      itemCount: 0,
      stage1: new Decimal(0),
      stage2: new Decimal(0),
      stage3: new Decimal(0),
      total: new Decimal(0),
    };
    cur.itemCount += 1;
    cur.stage1 = cur.stage1.plus(r.stage1.valueGhs);
    cur.stage2 = cur.stage2.plus(r.stage2.valueGhs);
    cur.stage3 = cur.stage3.plus(r.stage3.valueGhs);
    cur.total = cur.total.plus(r.totalValueGhs);
    catMap.set(r.category, cur);
  }

  const standardOrder = STANDARD_STORE_CATEGORIES as readonly string[];
  const byCategory = Array.from(catMap.entries())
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
      isCoreStoreCategory: standardOrder.includes(category),
      itemCount: v.itemCount,
      stage1ValueGhs: v.stage1.toFixed(2),
      stage2ValueGhs: v.stage2.toFixed(2),
      stage3ValueGhs: v.stage3.toFixed(2),
      totalValueGhs: v.total.toFixed(2),
    }));

  return {
    summary: {
      stage1ValueGhs: grandStage1Val.toFixed(2),
      stage2ValueGhs: grandStage2Val.toFixed(2),
      stage3ValueGhs: grandStage3Val.toFixed(2),
      totalValueGhs: grandTotalVal.toFixed(2),
      itemCount: rows.length,
    },
    byCategory,
    rows,
  };
}

export async function getDailyStockSummary(
  auth: AuthContext,
  filters: { date: string; locationId?: string },
  db: PrismaClient = prisma,
) {
  const effectiveAuth = await resolveEffectiveAuthScope(auth, db);
  if (filters.locationId) {
    assertLocationScope(effectiveAuth, filters.locationId);
  }
  const dayStart = new Date(`${filters.date}T00:00:00.000Z`);
  const dayEnd = new Date(`${filters.date}T23:59:59.999Z`);

  const locations = await db.location.findMany({
    where: {
      isActive: true,
      ...(filters.locationId
        ? { id: filters.locationId }
        : effectiveAuth.hasGlobalScope
          ? {}
          : {
              OR: [
                { id: { in: effectiveAuth.locationIds } },
                { outletId: { in: effectiveAuth.outletIds } },
              ],
            }),
    },
  });
  const locIds = locations.map((l) => l.id);
  const locById = new Map(locations.map((l) => [l.id, l]));

  if (locIds.length === 0) {
    return { date: filters.date, summary: { totalWasteLossGhs: "0.00", totalClosingValueGhs: "0.00" }, rows: [] };
  }

  const [openingAgg, dayEvents, items, balances] = await Promise.all([
    db.ledgerEvent.groupBy({
      by: ["itemId", "locationId"],
      where: {
        locationId: { in: locIds },
        businessDate: { lt: dayStart },
      },
      _sum: { baseQtyDelta: true },
    }),
    db.ledgerEvent.findMany({
      where: {
        locationId: { in: locIds },
        businessDate: { gte: dayStart, lte: dayEnd },
      },
      select: {
        itemId: true,
        locationId: true,
        eventType: true,
        baseQtyDelta: true,
        totalCost: true,
      },
    }),
    db.item.findMany({ where: { isActive: true }, select: { id: true, code: true, name: true, category: true, baseUnit: true } }),
    db.stockBalance.findMany({
      where: { locationId: { in: locIds } },
      select: { itemId: true, locationId: true, avgUnitCost: true },
    }),
  ]);

  const itemById = new Map(items.map((i) => [i.id, i]));
  const avgCostByKey = new Map(balances.map((b) => [`${b.itemId}::${b.locationId}`, new Decimal(b.avgUnitCost.toString())]));

  interface DailyAcc {
    itemId: string;
    locationId: string;
    openingQty: Decimal;
    receiptsQty: Decimal;
    transfersInQty: Decimal;
    transfersOutQty: Decimal;
    salesUsageQty: Decimal;
    wasteLossQty: Decimal;
    wasteLossValue: Decimal;
    countAdjQty: Decimal;
  }

  const map = new Map<string, DailyAcc>();
  const getOrCreate = (itemId: string, locationId: string): DailyAcc => {
    const key = `${itemId}::${locationId}`;
    let acc = map.get(key);
    if (!acc) {
      acc = {
        itemId,
        locationId,
        openingQty: new Decimal(0),
        receiptsQty: new Decimal(0),
        transfersInQty: new Decimal(0),
        transfersOutQty: new Decimal(0),
        salesUsageQty: new Decimal(0),
        wasteLossQty: new Decimal(0),
        wasteLossValue: new Decimal(0),
        countAdjQty: new Decimal(0),
      };
      map.set(key, acc);
    }
    return acc;
  };

  for (const o of openingAgg) {
    const qty = new Decimal((o._sum.baseQtyDelta ?? 0).toString());
    if (!qty.isZero()) {
      getOrCreate(o.itemId, o.locationId).openingQty = qty;
    }
  }

  for (const e of dayEvents) {
    const acc = getOrCreate(e.itemId, e.locationId);
    const delta = new Decimal(e.baseQtyDelta.toString());
    const cost = new Decimal(e.totalCost.toString());
    switch (e.eventType) {
      case "OPENING":
      case "RECEIPT":
        acc.receiptsQty = acc.receiptsQty.plus(delta);
        break;
      case "TRANSFER_IN":
      case "PRODUCTION_OUTPUT":
        acc.transfersInQty = acc.transfersInQty.plus(delta);
        break;
      case "TRANSFER_OUT":
      case "ISSUE":
      case "SUPPLIER_RETURN":
        acc.transfersOutQty = acc.transfersOutQty.plus(delta.abs());
        break;
      case "PRODUCTION_CONSUME":
        acc.salesUsageQty = acc.salesUsageQty.plus(delta.abs());
        break;
      case "WASTE":
        acc.wasteLossQty = acc.wasteLossQty.plus(delta.abs());
        acc.wasteLossValue = acc.wasteLossValue.plus(cost.abs());
        break;
      case "COUNT_ADJUSTMENT":
      case "REVERSAL":
        acc.countAdjQty = acc.countAdjQty.plus(delta);
        break;
    }
  }

  let totalWasteLoss = new Decimal(0);
  let totalClosingValue = new Decimal(0);

  const rows = Array.from(map.values())
    .map((acc) => {
      const item = itemById.get(acc.itemId);
      const loc = locById.get(acc.locationId);
      if (!item || !loc) return null;
      const closingQty = acc.openingQty
        .plus(acc.receiptsQty)
        .plus(acc.transfersInQty)
        .minus(acc.transfersOutQty)
        .minus(acc.salesUsageQty)
        .minus(acc.wasteLossQty)
        .plus(acc.countAdjQty);
      const unitCost = avgCostByKey.get(`${acc.itemId}::${acc.locationId}`) ?? new Decimal(0);
      const closingVal = closingQty.mul(unitCost);
      totalWasteLoss = totalWasteLoss.plus(acc.wasteLossValue);
      totalClosingValue = totalClosingValue.plus(closingVal);
      return {
        itemId: acc.itemId,
        itemCode: item.code,
        itemName: item.name,
        category: item.category,
        baseUnit: item.baseUnit,
        locationId: acc.locationId,
        locationCode: loc.code,
        locationName: loc.name,
        stockStage: loc.stockStage,
        openingQty: acc.openingQty.toFixed(2),
        receiptsQty: acc.receiptsQty.toFixed(2),
        transfersInQty: acc.transfersInQty.toFixed(2),
        transfersOutQty: acc.transfersOutQty.toFixed(2),
        salesUsageQty: acc.salesUsageQty.toFixed(2),
        wasteLossQty: acc.wasteLossQty.toFixed(2),
        wasteLossValueGhs: acc.wasteLossValue.toFixed(2),
        countAdjQty: acc.countAdjQty.toFixed(2),
        closingQty: closingQty.toFixed(2),
        closingValueGhs: closingVal.toFixed(2),
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .sort((a, b) => a.itemName.localeCompare(b.itemName) || a.locationCode.localeCompare(b.locationCode));

  return {
    date: filters.date,
    summary: {
      totalWasteLossGhs: totalWasteLoss.toFixed(2),
      totalClosingValueGhs: totalClosingValue.toFixed(2),
    },
    rows,
  };
}

export interface AdjustItemBalanceAndCostInput {
  requestId: string;
  itemId: string;
  locationId?: string | null;
  targetBookQty?: string;
  targetUnitCost?: string | null;
  clearUnitCost?: boolean;
  reason: string;
}

export async function adjustItemBalanceAndCost(
  input: AdjustItemBalanceAndCostInput,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  if (input.locationId) {
    assertLocationScope(auth, input.locationId);
  }

  let parsedTargetQty: Decimal | null = null;
  if (input.targetBookQty !== undefined && input.targetBookQty !== "") {
    try {
      parsedTargetQty = new Decimal(input.targetBookQty);
    } catch {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Invalid targetBookQty number");
    }
    if (!parsedTargetQty.isFinite() || parsedTargetQty.lt(0)) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Book Qty cannot be negative");
    }
  }

  let parsedTargetCost: Decimal | null = null;
  if (
    !input.clearUnitCost &&
    input.targetUnitCost !== undefined &&
    input.targetUnitCost !== null &&
    input.targetUnitCost !== ""
  ) {
    try {
      parsedTargetCost = new Decimal(input.targetUnitCost);
    } catch {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Invalid targetUnitCost number");
    }
    if (!parsedTargetCost.isFinite() || parsedTargetCost.lt(0)) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Unit Cost cannot be negative");
    }
  }

  const shouldClearCost =
    Boolean(input.clearUnitCost) || (parsedTargetCost !== null && parsedTargetCost.isZero());

  return executeIdempotent(
    {
      requestId: input.requestId,
      endpoint: "/api/v1/inventory/adjust-balance",
      payload: input,
      db,
    },
    async (tx) => {
      const item = await tx.item.findUnique({ where: { id: input.itemId } });
      if (!item || !item.isActive) {
        throw new AppError(404, ErrorCode.NOT_FOUND, "Stock item not found or inactive");
      }

      if (input.locationId) {
        const loc = await tx.location.findUnique({ where: { id: input.locationId } });
        if (!loc || !loc.isActive) {
          throw new AppError(404, ErrorCode.NOT_FOUND, "Location not found or inactive");
        }
      }

      const todayIso = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Accra",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      const businessDate = new Date(`${todayIso}T00:00:00.000Z`);

      let previousBookQty: string | null = null;
      let newBookQty: string | null = null;
      let previousAvgUnitCost: string | null = null;
      let newAvgUnitCost: string | null = null;
      const adjustmentId = crypto.randomUUID();

      if (input.locationId) {
        const bal = await tx.stockBalance.findUnique({
          where: { itemId_locationId: { itemId: input.itemId, locationId: input.locationId } },
        });
        const prevQty = new Decimal(bal?.bookQty?.toString() ?? "0");
        const prevCost = new Decimal(bal?.avgUnitCost?.toString() ?? "0");
        previousBookQty = prevQty.toFixed(6);
        previousAvgUnitCost = prevCost.toFixed(8);
        newBookQty = previousBookQty;
        newAvgUnitCost = previousAvgUnitCost;

        if (parsedTargetQty !== null) {
          const delta = parsedTargetQty.minus(prevQty);
          if (!delta.isZero()) {
            const eventUnitCost = shouldClearCost
              ? "0"
              : parsedTargetCost !== null && parsedTargetCost.gt(0)
                ? parsedTargetCost.toFixed(8)
                : prevCost.toFixed(8);

            await postLedgerEntries(
              tx,
              [
                {
                  eventType: "COUNT_ADJUSTMENT",
                  itemId: input.itemId,
                  locationId: input.locationId,
                  baseQtyDelta: delta.toFixed(6),
                  unitCost: eventUnitCost,
                  refType: "ManualAdjustment",
                  refId: adjustmentId,
                  reason: input.reason,
                },
              ],
              {
                requestId: input.requestId,
                businessDate,
                postedById: auth.userId,
              },
            );
            newBookQty = parsedTargetQty.toFixed(6);
          }
        }
      }

      // Cost version & StockBalance avgUnitCost update (soft history preserved)
      if (shouldClearCost) {
        await tx.costVersion.updateMany({
          where: { itemId: input.itemId, status: { not: "SUPERSEDED" } },
          data: { status: "SUPERSEDED" },
        });
        if (input.locationId) {
          await tx.stockBalance.updateMany({
            where: { itemId: input.itemId, locationId: input.locationId },
            data: { avgUnitCost: "0" },
          });
        } else {
          await tx.stockBalance.updateMany({
            where: { itemId: input.itemId },
            data: { avgUnitCost: "0" },
          });
        }
        newAvgUnitCost = "0.00000000";
      } else if (parsedTargetCost !== null && parsedTargetCost.gt(0)) {
        await tx.costVersion.updateMany({
          where: { itemId: input.itemId, status: { not: "SUPERSEDED" } },
          data: { status: "SUPERSEDED" },
        });
        await tx.costVersion.create({
          data: {
            id: crypto.randomUUID(),
            itemId: input.itemId,
            unitCostPerBase: parsedTargetCost.toFixed(8),
            status: "APPROVED",
            effectiveFrom: businessDate,
            source: "MANUAL_ADJUSTMENT",
            createdById: auth.userId,
          },
        });
        if (input.locationId) {
          await tx.stockBalance.updateMany({
            where: { itemId: input.itemId, locationId: input.locationId },
            data: { avgUnitCost: parsedTargetCost.toFixed(8) },
          });
        } else {
          await tx.stockBalance.updateMany({
            where: { itemId: input.itemId },
            data: { avgUnitCost: parsedTargetCost.toFixed(8) },
          });
        }
        newAvgUnitCost = parsedTargetCost.toFixed(8);
      }

      await recordAuditEvent(
        {
          actorId: auth.userId,
          action: "BALANCE_COST_ADJUSTED",
          entityType: "StockBalance",
          entityId: adjustmentId,
          beforeJson: {
            itemId: input.itemId,
            itemCode: item.code,
            locationId: input.locationId ?? null,
            bookQty: previousBookQty,
            avgUnitCost: previousAvgUnitCost,
          },
          afterJson: {
            itemId: input.itemId,
            itemCode: item.code,
            locationId: input.locationId ?? null,
            bookQty: newBookQty,
            avgUnitCost: newAvgUnitCost,
            costCleared: shouldClearCost,
          },
          reason: input.reason,
          requestId: input.requestId,
        },
        tx,
      );

      return {
        statusCode: 200,
        body: {
          itemId: input.itemId,
          locationId: input.locationId ?? null,
          previousBookQty,
          newBookQty,
          previousAvgUnitCost,
          newAvgUnitCost,
          costCleared: shouldClearCost,
        },
      };
    },
  );
}

export interface ClearAllBookQtyInput {
  requestId: string;
  locationId?: string | null;
  reason: string;
}

export async function clearAllBookQuantities(
  input: ClearAllBookQtyInput,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  if (input.locationId) {
    assertLocationScope(auth, input.locationId);
  }

  return executeIdempotent(
    {
      requestId: input.requestId,
      endpoint: "/api/v1/inventory/clear-book-qty",
      payload: input,
      db,
      timeoutMs: 60_000,
    },
    async (tx) => {
      const locationFilter = input.locationId
        ? { locationId: input.locationId }
        : auth.hasGlobalScope
          ? {}
          : { locationId: { in: auth.locationIds } };

      const balances = await tx.stockBalance.findMany({
        where: {
          ...locationFilter,
          bookQty: { not: 0 },
          item: { isActive: true },
          location: { isActive: true },
        },
        orderBy: [{ itemId: "asc" }, { locationId: "asc" }],
      });

      const resetBatchId = crypto.randomUUID();
      if (balances.length === 0) {
        return {
          statusCode: 200,
          body: {
            resetBatchId,
            clearedCount: 0,
            locationId: input.locationId ?? null,
            totalValueClearedGhs: "0.00",
          },
        };
      }

      // Lock matched balance rows in deterministic order to avoid deadlocks
      if (typeof (tx as unknown as { $queryRaw?: unknown }).$queryRaw === "function") {
        for (const bal of balances) {
          await tx.$queryRaw`
            SELECT id FROM "StockBalance"
            WHERE "itemId" = ${bal.itemId}::uuid AND "locationId" = ${bal.locationId}::uuid
            FOR UPDATE
          `;
        }
      }

      const todayIso = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Accra",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      const businessDate = new Date(`${todayIso}T00:00:00.000Z`);
      const now = new Date();

      let totalValueCleared = new Decimal(0);
      const ledgerEvents = balances.map((bal) => {
        const book = new Decimal(bal.bookQty.toString());
        const delta = book.negated();
        const avgCost = new Decimal(bal.avgUnitCost.toString());
        const lineValue = roundCurrency(book.mul(avgCost));
        totalValueCleared = totalValueCleared.plus(lineValue);

        return {
          id: crypto.randomUUID(),
          requestId: input.requestId,
          businessDate,
          postedAt: now,
          eventType: "COUNT_ADJUSTMENT" as const,
          itemId: bal.itemId,
          locationId: bal.locationId,
          baseQtyDelta: delta.toFixed(6),
          unitCost: avgCost.toFixed(8),
          totalCost: roundCurrency(delta.mul(avgCost)).toFixed(4),
          refType: "BulkBookQtyReset",
          refId: resetBatchId,
          reason: input.reason,
          postedById: auth.userId,
          createdById: auth.userId,
        };
      });

      await tx.ledgerEvent.createMany({ data: ledgerEvents });

      await tx.stockBalance.updateMany({
        where: { id: { in: balances.map((b) => b.id) } },
        data: {
          bookQty: "0",
          usableQty: "0",
          lastEventAt: now,
        },
      });

      const totalValueClearedGhs = roundCurrency(totalValueCleared).toFixed(2);

      await recordAuditEvent(
        {
          actorId: auth.userId,
          action: "BULK_CLEAR_BOOK_QTY",
          entityType: "StockBalance",
          entityId: resetBatchId,
          afterJson: {
            clearedCount: balances.length,
            locationId: input.locationId ?? null,
            totalValueClearedGhs,
          },
          reason: input.reason,
          requestId: input.requestId,
        },
        tx,
      );

      return {
        statusCode: 200,
        body: {
          resetBatchId,
          clearedCount: balances.length,
          locationId: input.locationId ?? null,
          totalValueClearedGhs,
        },
      };
    },
  );
}
