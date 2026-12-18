import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";

export interface NotificationChannel {
  send(recipient: string, title: string, message: string): Promise<void>;
}

export async function createInAppAlert(
  input: {
    alertType: string;
    severity?: "INFO" | "WARNING" | "CRITICAL";
    outletId?: string;
    title: string;
    message: string;
    entityType?: string;
    entityId?: string;
  },
  db: PrismaClient = prisma,
) {
  return db.alertEvent.create({
    data: {
      id: crypto.randomUUID(),
      alertType: input.alertType,
      severity: input.severity ?? "WARNING",
      outletId: input.outletId ?? null,
      title: input.title,
      message: input.message,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
    },
  });
}
