import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";

export interface AuditRequestContext {
  requestId: string;
  ipAddress: string | null;
  httpMethod: string;
  httpPath: string;
  userAgent: string | null;
  actorId?: string | null;
  actorUsername?: string | null;
  actorRoles?: string[];
}

const auditContextStorage = new AsyncLocalStorage<AuditRequestContext>();

function extractClientIp(req: Request): string | null {
  const forwarded = req.header("x-forwarded-for");
  if (forwarded && forwarded.trim().length > 0) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.header("x-real-ip");
  if (realIp && realIp.trim().length > 0) {
    return realIp.trim();
  }
  return req.ip || req.socket?.remoteAddress || null;
}

export function auditContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId =
    typeof res.locals.requestId === "string" && res.locals.requestId.length > 0
      ? res.locals.requestId
      : "unknown";
  const rawPath = (req.originalUrl || req.url || "/").split("?")[0] ?? "/";
  const rawUa = req.header("user-agent");
  const userAgent = rawUa ? rawUa.trim().slice(0, 180) : null;

  const ctx: AuditRequestContext = {
    requestId,
    ipAddress: extractClientIp(req),
    httpMethod: req.method.toUpperCase(),
    httpPath: rawPath,
    userAgent,
  };

  auditContextStorage.run(ctx, () => next());
}

export function getAuditContext(): AuditRequestContext | undefined {
  return auditContextStorage.getStore();
}

export function setAuditActor(actorId: string, username?: string, roles?: string[]): void {
  const store = auditContextStorage.getStore();
  if (!store) return;
  store.actorId = actorId;
  if (username !== undefined) store.actorUsername = username;
  if (roles !== undefined) store.actorRoles = roles;
}
