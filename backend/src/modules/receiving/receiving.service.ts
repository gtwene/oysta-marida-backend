import crypto from "node:crypto";
import { convertPackToBase, Decimal, ErrorCode } from "@oysta/shared";
import type { PrismaClient } from "@prisma/client";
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
