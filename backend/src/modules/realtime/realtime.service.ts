import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../auth/auth.middleware.js";

export type RealtimeTopic =
  | "all"
  | "dashboard"
  | "inventory"
  | "stock"
  | "availability"
  | "recipes"
  | "margins"
  | "sales"
  | "finance"
  | "exceptions"
  | "reports"
  | "audit"
  | "admin"
  | "sidebar";

export interface RealtimeEventPayload {
  id: string;
  type: "DATA_CHANGED";
  topics: RealtimeTopic[];
  path: string;
  method: string;
  actorId: string | null;
  timestamp: string;
}

interface SseClient {
  id: string;
  userId: string;
  res: Response;
}

const clients = new Set<SseClient>();

export function classifyMutationTopics(rawPath: string): RealtimeTopic[] {
  const path = rawPath.split("?")[0] ?? rawPath;
  if (path.startsWith("/api/v1/auth/forgot-password")) {
    return ["admin", "dashboard", "audit"];
  }
  if (path.startsWith("/api/v1/masters")) {
    return ["inventory", "stock", "availability", "dashboard", "margins", "audit"];
  }
  if (
    path.startsWith("/api/v1/inventory") ||
    path.startsWith("/api/v1/alerts") ||
    path.startsWith("/api/v1/receipts") ||
    path.startsWith("/api/v1/counts") ||
    path.startsWith("/api/v1/stockouts") ||
    path.startsWith("/api/v1/waste") ||
    path.startsWith("/api/v1/sync") ||
    path.startsWith("/api/v1/bar") ||
    path.startsWith("/api/v1/cabins") ||
    path.startsWith("/api/v1/catering") ||
    path.startsWith("/api/v1/magajia")
  ) {
    return ["inventory", "stock", "availability", "dashboard", "reports", "exceptions", "audit"];
  }
  if (path.startsWith("/api/v1/recipes") || path.startsWith("/api/v1/costing")) {
    return ["recipes", "margins", "availability", "dashboard", "audit"];
  }
  if (path.startsWith("/api/v1/sales")) {
    return ["sales", "inventory", "dashboard", "reports", "audit"];
  }
  if (
    path.startsWith("/api/v1/finance") ||
    path.startsWith("/api/v1/purchasing") ||
    path.startsWith("/api/v1/periods")
  ) {
    return ["finance", "exceptions", "dashboard", "reports", "audit"];
  }
  if (path.startsWith("/api/v1/approvals")) {
    return ["exceptions", "inventory", "finance", "dashboard", "audit"];
  }
  if (path.startsWith("/api/v1/admin")) {
    return ["admin", "sidebar", "dashboard", "audit"];
  }
  return ["dashboard", "audit"];
}

export function registerSseClient(userId: string, res: Response): () => void {
  const client: SseClient = {
    id: crypto.randomUUID(),
    userId,
    res,
  };
  clients.add(client);
  return () => {
    clients.delete(client);
  };
}

export function getConnectedClientCount(): number {
  return clients.size;
}

export function broadcastRealtimeEvent(event: RealtimeEventPayload): void {
  if (clients.size === 0) return;
  const frame = `event: update\ndata: ${JSON.stringify(event)}\n\n`;
  for (const client of Array.from(clients)) {
    try {
      client.res.write(frame);
    } catch {
      clients.delete(client);
    }
  }
}

const MUTATION_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const AUTH_NO_BROADCAST_RE = /^\/api\/v1\/auth\/(login|refresh|extend|logout|pin-switch)/;

export function realtimeMutationBroadcastMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!MUTATION_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const rawUrl = req.originalUrl ?? req.url ?? "";
  const cleanPath = rawUrl.split("?")[0] ?? rawUrl;

  if (
    !cleanPath.startsWith("/api/v1/") ||
    cleanPath.startsWith("/api/v1/events/") ||
    AUTH_NO_BROADCAST_RE.test(cleanPath)
  ) {
    next();
    return;
  }

  res.on("finish", () => {
    if (res.statusCode < 200 || res.statusCode >= 300) return;
    broadcastRealtimeEvent({
      id: crypto.randomUUID(),
      type: "DATA_CHANGED",
      topics: classifyMutationTopics(cleanPath),
      path: cleanPath,
      method: req.method.toUpperCase(),
      actorId: (req as AuthenticatedRequest).auth?.userId ?? null,
      timestamp: new Date().toISOString(),
    });
  });

  next();
}
