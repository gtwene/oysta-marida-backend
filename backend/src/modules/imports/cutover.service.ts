import crypto from "node:crypto";
import { Decimal, ErrorCode, roundCurrency } from "@oysta/shared";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { postLedgerEntries } from "../ledger/ledger.service.js";

export interface OpeningBalanceRow {
  itemId: string;
  locationId: string;
  baseQty: string;
  unitCost: string;
}

/**
 * R4 Cutover: Imports a single signed, verified opening balance per item & location
 * through the authoritative ledger posting service (never raw SQL).
 */
export async function importSignedOpeningBalances(
  input: {
    importRunId: string;
    businessDate: string;
    signedBy: string;
    expectedTotalValueGhs: string;
    rows: OpeningBalanceRow[];
    postedById: string;
  },
  db: PrismaClient = prisma,
) {
  if (input.rows.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Opening balance import cannot be empty");
  }

  let computedTotalValue = new Decimal(0);
  for (const row of input.rows) {
    const qty = new Decimal(row.baseQty);
    const cost = new Decimal(row.unitCost);
    if (qty.lte(0) || cost.lt(0)) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, `Invalid opening qty/cost for item ${row.itemId}`);
    }
    computedTotalValue = computedTotalValue.plus(roundCurrency(qty.mul(cost)));
  }

  const expected = new Decimal(input.expectedTotalValueGhs);
  if (computedTotalValue.minus(expected).abs().gt("0.01")) {
    throw new AppError(
      400,
      ErrorCode.VALIDATION_ERROR,
      `Opening balance total (${computedTotalValue.toFixed(2)}) does not reconcile to signed source (${expected.toFixed(2)})`,
    );
  }

  return db.$transaction(async (tx) => {
    const businessDate = new Date(input.businessDate);
    const entries = input.rows.map((row) => ({
      eventType: "OPENING" as const,
      itemId: row.itemId,
      locationId: row.locationId,
      baseQtyDelta: row.baseQty,
      unitCost: row.unitCost,
      refType: "CutoverOpening",
      refId: input.importRunId,
      reason: `Signed cutover opening by ${input.signedBy}`,
      isSample: false,
      importRunId: input.importRunId,
    }));

    const events = await postLedgerEntries(tx, entries, {
      requestId: `cutover-opening-${input.importRunId}`,
      businessDate,
      postedById: input.postedById,
    });

    await recordAuditEvent(
      {
        actorId: input.postedById,
        action: "CUTOVER_OPENING_POSTED",
        entityType: "ImportRun",
        entityId: input.importRunId,
        afterJson: {
          rowCount: input.rows.length,
          totalValueGhs: computedTotalValue.toFixed(2),
          signedBy: input.signedBy,
        },
      },
      tx,
    );

    return {
      importRunId: input.importRunId,
      postedCount: events.length,
      reconciledTotalGhs: computedTotalValue.toFixed(2),
      eventIds: events.map((e) => e.id ?? crypto.randomUUID()),
    };
  });
}
