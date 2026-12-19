import crypto from "node:crypto";
import { ErrorCode } from "@oysta/shared";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalStringify(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(",")}}`;
}

export function hashPayload(payload: unknown): string {
  return crypto.createHash("sha256").update(canonicalStringify(payload)).digest("hex");
}

export async function executeIdempotent<T extends Prisma.InputJsonValue>(
  opts: {
    requestId: string;
    endpoint: string;
    payload: unknown;
    db?: PrismaClient;
    timeoutMs?: number;
  },
  fn: (tx: Prisma.TransactionClient) => Promise<{ statusCode: number; body: T }>,
): Promise<{ statusCode: number; body: T; replayed: boolean }> {
  const db = opts.db ?? prisma;
  const payloadHash = hashPayload(opts.payload);

  const run = async (tx: Prisma.TransactionClient) => {
    const existing = await tx.idempotencyRecord.findUnique({
      where: { requestId: opts.requestId },
    });

    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        throw new AppError(
          409,
          ErrorCode.IDEMPOTENCY_CONFLICT,
          `Request ID "${opts.requestId}" was already used with a different payload`,
        );
      }
      return {
        statusCode: existing.responseStatus,
        body: existing.responseBody as T,
        replayed: true,
      };
    }

    const result = await fn(tx);
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    await tx.idempotencyRecord.create({
      data: {
        id: crypto.randomUUID(),
        requestId: opts.requestId,
        endpoint: opts.endpoint,
        payloadHash,
        responseStatus: result.statusCode,
        responseBody: result.body,
        expiresAt,
      },
    });

    return { ...result, replayed: false };
  };

  return opts.timeoutMs
    ? db.$transaction(run, { timeout: opts.timeoutMs, maxWait: 20_000 })
    : db.$transaction(run);
}

export async function lookupRequestStatus(requestId: string, db: PrismaClient = prisma) {
  return db.idempotencyRecord.findUnique({
    where: { requestId },
    select: {
      requestId: true,
      endpoint: true,
      responseStatus: true,
      responseBody: true,
      createdAt: true,
    },
  });
}
