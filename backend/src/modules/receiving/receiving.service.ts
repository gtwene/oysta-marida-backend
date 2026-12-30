import crypto from "node:crypto";
import { convertPackToBase, Decimal, ErrorCode } from "@oysta/shared";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertLocationScope } from "../auth/auth.middleware.js";
import type { AuthContext } from "../auth/auth.service.js";
import { executeIdempotent } from "../ledger/idempotency.service.js";
import { postLedgerEntries } from "../ledger/ledger.service.js";

export interface ReceiptLineInput {
  itemId: string;
  packConversionId?: string;
  orderedQty?: string;
  acceptedQty: string;
  rejectedQty?: string;
  unitCost?: string; // Optional: if omitted, server resolves latest CostVersion per base unit
  lotNumber?: string;
  expiryDate?: string;
  rejectReason?: string;
}

export interface PostReceiptInput {
  requestId: string;
  businessDate: string;
  locationId: string;
  supplierId?: string;
  purchaseOrderId?: string;
  deliveryNoteRef?: string;
  isEmergency?: boolean;
  photoUrls?: string[];
  lines: ReceiptLineInput[];
}

export interface ListGoodsReceiptsInput {
  locationId?: string;
  search?: string;
  fromDate?: string;
  toDate?: string;
  limit?: number;
}

export interface GoodsReceiptRow {
  id: string;
  receiptId: string;
  receiptNumber: string;
  requestId: string;
  businessDate: string;
  postedAt: string;
  status: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  supplierName: string | null;
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit: string;
  packName: string | null;
  acceptedQty: string;
  baseQty: string;
  unitCostPerBase: string;
  unitCostPerDisplayUnit: string;
  lineTotalGhs: string;
  receivedByName: string;
  isSample: boolean;
}

export interface ListGoodsReceiptsResult {
  rows: GoodsReceiptRow[];
  summary: {
    receiptCount: number;
    lineCount: number;
    totalValueGhs: string;
  };
}

export async function listGoodsReceipts(
  query: ListGoodsReceiptsInput,
  auth: AuthContext,
  db: PrismaClient = prisma,
): Promise<ListGoodsReceiptsResult> {
  if (query.locationId) {
    assertLocationScope(auth, query.locationId);
  }

  if (!query.locationId && !auth.hasGlobalScope && auth.locationIds.length === 0) {
    return {
      rows: [],
      summary: {
        receiptCount: 0,
        lineCount: 0,
        totalValueGhs: "0.00",
      },
    };
  }

  const limit = Math.min(Math.max(1, query.limit ?? 100), 500);
  const where: Prisma.GoodsReceiptWhereInput = {};

  if (query.locationId) {
    where.locationId = query.locationId;
  } else if (!auth.hasGlobalScope) {
    where.locationId = { in: auth.locationIds };
  }

  if (query.fromDate || query.toDate) {
    where.businessDate = {
      ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
      ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
    };
  }

  const trimmedSearch = query.search?.trim();
  if (trimmedSearch) {
    where.OR = [
      { receiptNumber: { contains: trimmedSearch, mode: "insensitive" } },
      { deliveryNoteRef: { contains: trimmedSearch, mode: "insensitive" } },
      { location: { name: { contains: trimmedSearch, mode: "insensitive" } } },
      { location: { code: { contains: trimmedSearch, mode: "insensitive" } } },
      { lines: { some: { item: { name: { contains: trimmedSearch, mode: "insensitive" } } } } },
      { lines: { some: { item: { code: { contains: trimmedSearch, mode: "insensitive" } } } } },
    ];
  }

  const receipts = await db.goodsReceipt.findMany({
    where,
    orderBy: [{ postedAt: "desc" }, { createdAt: "desc" }],
    take: limit,
    include: {
      location: { select: { id: true, code: true, name: true, stockStage: true } },
      supplier: { select: { id: true, name: true } },
      lines: {
        orderBy: { createdAt: "asc" },
        include: {
          item: { select: { id: true, code: true, name: true, baseUnit: true } },
          packConversion: { select: { id: true, packName: true, baseUnitsPerPack: true } },
        },
      },
    },
  });

  const receiverIds = Array.from(new Set(receipts.map((r) => r.receivedById).filter(Boolean)));
  const userMap = new Map<string, string>();
  if (receiverIds.length > 0) {
    const users = await db.user.findMany({
      where: { id: { in: receiverIds } },
      select: { id: true, fullName: true, username: true },
    });
    for (const u of users) {
      userMap.set(u.id, u.fullName || u.username);
    }
  }

  const rows: GoodsReceiptRow[] = [];
  let grandTotal = new Decimal(0);

  for (const receipt of receipts) {
    const businessDate = receipt.businessDate.toISOString().slice(0, 10);
    const postedAt = (receipt.postedAt ?? receipt.createdAt).toISOString();
    const receivedByName = userMap.get(receipt.receivedById) ?? "Unknown";

    for (const line of receipt.lines) {
      const acceptedQty = new Decimal(line.acceptedQty.toString());
      const packFactor = line.packConversion
        ? new Decimal(line.packConversion.baseUnitsPerPack.toString())
        : new Decimal(1);
      const baseQty = acceptedQty.mul(packFactor);
      const unitCostPerBase = new Decimal(line.unitCost.toString());
      const unitCostPerDisplayUnit = unitCostPerBase.mul(packFactor);
      const lineTotal = baseQty.mul(unitCostPerBase);
      grandTotal = grandTotal.plus(lineTotal);

      rows.push({
        id: line.id,
        receiptId: receipt.id,
        receiptNumber: receipt.receiptNumber,
        requestId: receipt.requestId,
        businessDate,
        postedAt,
        status: receipt.status,
        locationId: receipt.location.id,
        locationCode: receipt.location.code,
        locationName: receipt.location.name,
        supplierName: receipt.supplier?.name ?? null,
        itemId: line.item.id,
        itemCode: line.item.code,
        itemName: line.item.name,
        baseUnit: line.item.baseUnit,
        packName: line.packConversion?.packName ?? null,
        acceptedQty: acceptedQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
        baseQty: baseQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
        unitCostPerBase: unitCostPerBase.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
        unitCostPerDisplayUnit: unitCostPerDisplayUnit.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
        lineTotalGhs: lineTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
        receivedByName,
        isSample: receipt.isSample,
      });
    }
  }

  return {
    rows,
    summary: {
      receiptCount: receipts.length,
      lineCount: rows.length,
      totalValueGhs: grandTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    },
  };
}

export async function postGoodsReceipt(
  input: PostReceiptInput,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  assertLocationScope(auth, input.locationId);

  if (input.lines.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Receipt must contain at least one line");
  }

  return executeIdempotent(
    { requestId: input.requestId, endpoint: "/api/v1/receipts", payload: input, db },
    async (tx) => {
      const receiptId = crypto.randomUUID();
      const receiptNumber = `GRN-${Date.now()}-${receiptId.slice(0, 6).toUpperCase()}`;
      const businessDate = new Date(input.businessDate);
      const flags = new Set<string>();

      if (!input.supplierId && (!input.photoUrls || input.photoUrls.length === 0)) {
        flags.add("NO_RECEIPT");
      }

      const ledgerEntries = [];
      const lineCreates = [];

      for (const line of input.lines) {
        const accepted = new Decimal(line.acceptedQty);
        const rejected = new Decimal(line.rejectedQty ?? "0");
        if (accepted.lt(0) || rejected.lt(0) || (accepted.isZero() && rejected.isZero())) {
          throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Accepted/rejected quantities must be non-negative and non-zero");
        }
        if (rejected.gt(0)) {
          flags.add("QUALITY_REJECT");
        }
        if (line.orderedQty && accepted.lt(new Decimal(line.orderedQty))) {
          flags.add("SHORT_DELIVERY");
        }

        const item = await tx.item.findUnique({ where: { id: line.itemId } });
        if (!item || !item.isActive) {
          throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Item ${line.itemId} is inactive or missing`);
        }

        if (item.trackLots && accepted.gt(0) && (!line.lotNumber || !line.expiryDate)) {
          throw new AppError(
            400,
            ErrorCode.VALIDATION_ERROR,
            `Item ${item.code} requires lotNumber and expiryDate`,
          );
        }

        let baseAccepted = accepted;
        let packFactor: Decimal | null = null;

        if (line.packConversionId) {
          const pack = await tx.packConversion.findUnique({ where: { id: line.packConversionId } });
          if (!pack || pack.itemId !== item.id || !pack.isActive) {
            throw new AppError(400, ErrorCode.INVALID_UNIT, `Invalid pack conversion for ${item.code}`);
          }
          packFactor = new Decimal(pack.baseUnitsPerPack.toString());
          baseAccepted = convertPackToBase(accepted, packFactor);
        }

        let unitCostPerBase: Decimal;
        if (line.unitCost !== undefined && line.unitCost.trim() !== "") {
          unitCostPerBase = new Decimal(line.unitCost);
          if (packFactor) {
            unitCostPerBase = unitCostPerBase.div(packFactor);
          }
        } else {
          const latestCost = await tx.costVersion.findFirst({
            where: { itemId: item.id, status: { not: "SUPERSEDED" } },
            orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
          });
          if (!latestCost) {
            throw new AppError(
              400,
              ErrorCode.VALIDATION_ERROR,
              `${item.name} (${item.code}) has no unit cost set in Stock Items yet. Set its cost under Stock Items (Add/Edit) before receiving.`,
            );
          }
          unitCostPerBase = new Decimal(latestCost.unitCostPerBase.toString());
        }

        let lotId: string | null = null;
        if (line.lotNumber && accepted.gt(0)) {
          const existingLot = await tx.stockLot.findUnique({
            where: {
              itemId_locationId_lotNumber: {
                itemId: item.id,
                locationId: input.locationId,
                lotNumber: line.lotNumber,
              },
            },
          });
          if (existingLot) {
            const updatedLot = await tx.stockLot.update({
              where: { id: existingLot.id },
              data: {
                remainingQty: new Decimal(existingLot.remainingQty.toString()).plus(baseAccepted).toString(),
              },
            });
            lotId = updatedLot.id;
          } else {
            const createdLot = await tx.stockLot.create({
              data: {
                id: crypto.randomUUID(),
                itemId: item.id,
                locationId: input.locationId,
                lotNumber: line.lotNumber,
                expiryDate: line.expiryDate ? new Date(line.expiryDate) : null,
                status: "AVAILABLE",
                remainingQty: baseAccepted.toString(),
                createdById: auth.userId,
              },
            });
            lotId = createdLot.id;
          }
        }

        lineCreates.push({
          id: crypto.randomUUID(),
          itemId: item.id,
          packConversionId: line.packConversionId ?? null,
          orderedQty: line.orderedQty ?? null,
          acceptedQty: accepted.toString(),
          rejectedQty: rejected.toString(),
          unitCost: unitCostPerBase.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
          lotNumber: line.lotNumber ?? null,
          expiryDate: line.expiryDate ? new Date(line.expiryDate) : null,
          rejectReason: line.rejectReason ?? null,
          createdById: auth.userId,
        });

        if (baseAccepted.gt(0)) {
          ledgerEntries.push({
            eventType: "RECEIPT" as const,
            itemId: item.id,
            locationId: input.locationId,
            lotId,
            baseQtyDelta: baseAccepted.toString(),
            unitCost: unitCostPerBase.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString(),
            packConversionId: line.packConversionId ?? null,
            inputQty: accepted.toString(),
            inputUnit: line.packConversionId ? "PACK" : item.baseUnit,
            refType: "GoodsReceipt",
            refId: receiptId,
          });
        }
      }

      const flagList = Array.from(flags);
      const receipt = await tx.goodsReceipt.create({
        data: {
          id: receiptId,
          receiptNumber,
          requestId: input.requestId,
          businessDate,
          locationId: input.locationId,
          supplierId: input.supplierId ?? null,
          purchaseOrderId: input.purchaseOrderId ?? null,
          deliveryNoteRef: input.deliveryNoteRef ?? null,
          isEmergency: input.isEmergency ?? false,
          status: "POSTED",
          flags: flagList,
          photoUrls: input.photoUrls ?? [],
          receivedById: auth.userId,
          postedAt: new Date(),
          createdById: auth.userId,
          lines: { create: lineCreates },
        },
      });

      const events = await postLedgerEntries(tx, ledgerEntries, {
        requestId: input.requestId,
        businessDate,
        postedById: auth.userId,
      });

      await recordAuditEvent(
        {
          actorId: auth.userId,
          action: "RECEIPT_POSTED",
          entityType: "GoodsReceipt",
          entityId: receipt.id,
          afterJson: { receiptNumber, flags: flagList, eventCount: events.length },
          requestId: input.requestId,
        },
        tx,
      );

      return {
        statusCode: 201,
        body: {
          receiptId: receipt.id,
          receiptNumber: receipt.receiptNumber,
          status: receipt.status,
          flags: flagList,
          ledgerEventIds: events.map((e) => e.id),
        },
      };
    },
  );
}
