import type { NextFunction, Request, Response } from "express";
import { ErrorCode } from "@oysta/shared";
import { AppError } from "../../lib/errors.js";
import { setAuditActor } from "../audit/audit-context.js";
import { verifyAccessToken, type AuthContext } from "./auth.service.js";

export interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
}

export function authenticate(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const header = req.header("authorization");
  if (!header || !header.startsWith("Bearer ")) {
    next(new AppError(401, ErrorCode.UNAUTHORIZED, "Missing Bearer authorization token"));
    return;
  }

  const token = header.slice("Bearer ".length).trim();
  try {
    req.auth = verifyAccessToken(token);
    setAuditActor(req.auth.userId, req.auth.username, req.auth.roles);
    next();
  } catch (err) {
    next(err);
  }
}

export function requirePermission(permissionCode: string) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new AppError(401, ErrorCode.UNAUTHORIZED, "Authentication required"));
      return;
    }

    if (
      req.auth.roles.includes("ADMIN") ||
      req.auth.permissions.includes("*") ||
      req.auth.permissions.includes(permissionCode)
    ) {
      next();
      return;
    }

    next(
      new AppError(403, ErrorCode.FORBIDDEN, `Missing required permission: ${permissionCode}`),
    );
  };
}

export function assertOutletScope(auth: AuthContext, outletId?: string | null): void {
  if (auth.hasGlobalScope || !outletId) {
    return;
  }
  if (!auth.outletIds.includes(outletId)) {
    throw new AppError(
      403,
      ErrorCode.FORBIDDEN,
      `Access denied: user is not scoped to outlet ${outletId}`,
    );
  }
}

export function assertLocationScope(auth: AuthContext, locationId?: string | null): void {
  if (auth.hasGlobalScope || !locationId) {
    return;
  }
  if (!auth.locationIds.includes(locationId)) {
    throw new AppError(
      403,
      ErrorCode.FORBIDDEN,
      `Access denied: user is not scoped to location ${locationId}`,
    );
  }
}
