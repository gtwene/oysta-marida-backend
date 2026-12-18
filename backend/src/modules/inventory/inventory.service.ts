import crypto from "node:crypto";
import { convertPackToBase, Decimal, ErrorCode } from "@oysta/shared";
import type { PrismaClient, TransferType } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertLocationScope } from "../auth/auth.middleware.js";
import type { AuthContext } from "../auth/auth.service.js";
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
  assertLocationScope(auth, input.sourceLocationId);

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
          createdById: auth.userId,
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
          requestedById: auth.userId,
          postedById: auth.userId,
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

export async function getBalances(
  auth: AuthContext,
  filters: { locationId?: string; itemId?: string },
  db: PrismaClient = prisma,
) {
  if (filters.locationId) {
    assertLocationScope(auth, filters.locationId);
  }

  const rows = await db.stockBalance.findMany({
    where: {
      item: { isActive: true },
      ...(filters.locationId
        ? { locationId: filters.locationId }
        : auth.hasGlobalScope
          ? {}
          : { locationId: { in: auth.locationIds } }),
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
      baseUnit: r.item.baseUnit,
      locationId: r.locationId,
      locationCode: r.location.code,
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
  const rows = await db.purchaseRequisition.findMany({
    where: auth.hasGlobalScope ? {} : { locationId: { in: auth.locationIds } },
    include: { lines: true },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  const locIds = Array.from(new Set(rows.map((r) => r.locationId)));
  const itemIds = Array.from(new Set(rows.flatMap((r) => r.lines.map((l) => l.itemId))));

  const [locations, items] = await Promise.all([
    locIds.length > 0
      ? db.location.findMany({ where: { id: { in: locIds } }, select: { id: true, code: true, name: true } })
      : [],
    itemIds.length > 0
      ? db.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, code: true, name: true, baseUnit: true } })
      : [],
  ]);

  const locMap = new Map(locations.map((l) => [l.id, l]));
  const itemMap = new Map(items.map((i) => [i.id, i]));

  return rows.map((r) => ({
    id: r.id,
    requisitionNumber: r.requisitionNumber,
    locationId: r.locationId,
    locationName: locMap.get(r.locationId)?.name ?? r.locationId,
    locationCode: locMap.get(r.locationId)?.code ?? "",
    neededByDate: r.neededByDate.toISOString().slice(0, 10),
    status: r.status,
    reason: r.reason,
    createdAt: r.createdAt.toISOString(),
    lines: r.lines.map((l) => ({
      id: l.id,
      itemId: l.itemId,
      itemCode: itemMap.get(l.itemId)?.code ?? "",
      itemName: itemMap.get(l.itemId)?.name ?? l.itemId,
      requestedQty: l.requestedQty.toString(),
      unit: l.unit,
    })),
  }));
}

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
  assertLocationScope(auth, input.locationId);
  if (input.lines.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "At least one item line is required");
  }
  for (const line of input.lines) {
    if (new Decimal(line.requestedQty).lte(0)) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Requested quantity must be positive");
    }
  }

  return executeIdempotent(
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

      const requisition = await tx.purchaseRequisition.create({
        data: {
          id: crypto.randomUUID(),
          requisitionNumber: `REQ-${Date.now()}`,
          requestId: input.requestId,
          locationId: input.locationId,
          neededByDate: new Date(`${input.neededByDate}T00:00:00.000Z`),
          status: "SUBMITTED",
          reason: input.reason ?? null,
          requestedById: auth.userId,
          createdById: auth.userId,
          lines: {
            create: input.lines.map((l) => ({
              id: crypto.randomUUID(),
              itemId: l.itemId,
              requestedQty: l.requestedQty,
              unit: l.unit,
              createdById: auth.userId,
            })),
          },
        },
        include: { lines: true },
      });

      await recordAuditEvent(
        {
          actorId: auth.userId,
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
}

export async function fulfillRequisition(
  requisitionId: string,
  input: { requestId: string; sourceLocationId: string; businessDate: string },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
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

  const transferResult = await postTransfer(
    {
      requestId: input.requestId,
      businessDate: input.businessDate,
      sourceLocationId: input.sourceLocationId,
      destinationLocationId: reqRecord.locationId,
      transferType: "STORE_ISSUE",
      reason: `Fulfilling requisition ${reqRecord.requisitionNumber}`,
      lines: reqRecord.lines.map((l) => ({
        itemId: l.itemId,
        inputQty: l.requestedQty.toString(),
      })),
    },
    auth,
    db,
  );

  await db.purchaseRequisition.update({
    where: { id: requisitionId },
    data: { status: "CONVERTED", approvedById: auth.userId },
  });

  return transferResult;
}

export interface StockBreakdownInput {
  requestId: string;
  businessDate: string;
  locationId: string;
  sourceItemId: string;
  sourcePackConversionId?: string;
  sourceQty: string;
  reason?: string;
  outputs: Array<{
    outputItemId: string;
    portionCount: number;
    weightPerPortionBase: string;
  }>;
}

export async function postStockBreakdown(
  input: StockBreakdownInput,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  assertLocationScope(auth, input.locationId);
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

      const sourceBalance = await tx.stockBalance.findUnique({
        where: { itemId_locationId: { itemId: sourceItem.id, locationId: input.locationId } },
      });
      const usableSource = sourceBalance ? new Decimal(sourceBalance.usableQty.toString()) : new Decimal(0);
      if (usableSource.lt(sourceBaseQty)) {
        throw new AppError(
          400,
          ErrorCode.INSUFFICIENT_STOCK,
          `Insufficient ${sourceItem.name}: available ${usableSource.toFixed(2)}, requested ${sourceBaseQty.toFixed(2)}`,
        );
      }

      const sourceUnitCost = sourceBalance ? new Decimal(sourceBalance.avgUnitCost.toString()) : new Decimal(0);
      const totalSourceCost = sourceBaseQty.mul(sourceUnitCost);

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
        const weightPerPortion = new Decimal(out.weightPerPortionBase);
        if (weightPerPortion.lte(0)) {
          throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Weight per portion must be positive");
        }
        const outItem = await tx.item.findUnique({ where: { id: out.outputItemId } });
        if (!outItem || !outItem.isActive) {
          throw new AppError(404, ErrorCode.NOT_FOUND, `Output item ${out.outputItemId} not found or inactive`);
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

      const costPerWeightUnit = totalSourceCost.div(totalUsableOutputWeight);

      const ledgerEntries = [
        {
          eventType: "PRODUCTION_CONSUME" as const,
          itemId: sourceItem.id,
          locationId: input.locationId,
          baseQtyDelta: sourceBaseQty.negated().toFixed(6),
          packConversionId: input.sourcePackConversionId ?? null,
          inputQty: inputQty.toFixed(6),
          inputUnit: sourceItem.baseUnit,
          refType: "BREAKDOWN",
          refId: breakdownId,
          reason: input.reason ?? "Storekeeper stock breakdown / portioning",
        },
        ...preparedOutputs.map((out) => {
          const allocatedCost = out.outputWeight.mul(costPerWeightUnit);
          const outputUnitCost = allocatedCost.div(out.outputBaseQty);
          return {
            eventType: "PRODUCTION_OUTPUT" as const,
            itemId: out.outputItemId,
            locationId: input.locationId,
            baseQtyDelta: out.outputBaseQty.toFixed(6),
            unitCost: outputUnitCost.toFixed(8),
            inputQty: String(out.portionCount),
            inputUnit: out.outputItemBaseUnit === "PIECE" ? "PIECE" : sourceItem.baseUnit,
            refType: "BREAKDOWN",
            refId: breakdownId,
            reason: input.reason ?? "Storekeeper portion output",
          };
        }),
      ];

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
            sourceItemId: sourceItem.id,
            sourceBaseQty: sourceBaseQty.toFixed(6),
            totalUsableOutputWeight: totalUsableOutputWeight.toFixed(6),
            trimOrWasteWeight: trimOrWasteWeight.toFixed(6),
            outputs: preparedOutputs.map((o) => ({
              outputItemId: o.outputItemId,
              portionCount: o.portionCount,
              weightPerPortionBase: o.weightPerPortionBase.toFixed(2),
            })),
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
          sourceBaseQty: sourceBaseQty.toFixed(6),
          totalUsableOutputWeight: totalUsableOutputWeight.toFixed(6),
          trimOrWasteWeight: trimOrWasteWeight.toFixed(6),
          ledgerEventIds: events.map((e) => e.id),
        },
      };
    },
  );
}
