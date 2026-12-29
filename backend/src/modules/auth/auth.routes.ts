import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { loadEnv } from "../../config/env.js";
import { submitPasswordResetRequest } from "../admin/password-reset.service.js";
import { getSidebarConfig } from "../admin/sidebar-config.service.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { authenticate, type AuthenticatedRequest } from "./auth.middleware.js";
import {
  buildAuthContext,
  changeUserPassword,
  loginWithPassword,
  signAccessToken,
  signRefreshToken,
  switchUserByPin,
  verifyRefreshToken,
} from "./auth.service.js";

export const authRouter: Router = Router();

const loginSchema = z.object({
  identifier: z.string().min(1),
  password: z.string().min(1),
  twoFactorCode: z.string().optional(),
});

const pinSwitchSchema = z.object({
  deviceCode: z.string().min(1),
  username: z.string().min(1),
  pin: z.string().min(4).max(12),
});

function getRefreshCookieOptions() {
  const env = loadEnv();
  const isProd = env.NODE_ENV === "production";
  return {
    httpOnly: true,
    sameSite: (isProd ? "none" : "lax") as "none" | "lax",
    secure: isProd,
    path: "/api/v1/auth",
  };
}

function setRefreshCookie(res: Response, token: string): void {
  res.cookie("oysta_refresh", token, {
    ...getRefreshCookieOptions(),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

authRouter.post("/forgot-password", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = z
      .object({
        identifier: z.string().trim().min(2).max(160),
        note: z.string().trim().max(250).optional(),
      })
      .parse(req.body);

    const result = await submitPasswordResetRequest(body, {
      ipAddress: req.ip,
      requestId: res.locals.requestId as string | undefined,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.post("/login", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = loginSchema.parse(req.body);
    const result = await loginWithPassword(body, {
      ipAddress: req.ip,
      requestId: res.locals.requestId as string | undefined,
    });
    setRefreshCookie(res, result.refreshToken);
    res.json({ accessToken: result.accessToken, user: result.user });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/pin-switch", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = pinSwitchSchema.parse(req.body);
    const result = await switchUserByPin(body, {
      ipAddress: req.ip,
      requestId: res.locals.requestId as string | undefined,
    });
    setRefreshCookie(res, result.refreshToken);
    res.json({ accessToken: result.accessToken, user: result.user });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/refresh", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = req.cookies?.oysta_refresh as string | undefined;
    const { userId } = verifyRefreshToken(token ?? "");
    const ctx = await buildAuthContext(userId);
    const accessToken = signAccessToken(ctx);
    const newRefresh = signRefreshToken(userId);
    setRefreshCookie(res, newRefresh);
    res.json({ accessToken, user: ctx });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/extend", authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const ctx = await buildAuthContext(req.auth!.userId, req.auth!.deviceId);
    const accessToken = signAccessToken(ctx);
    const newRefresh = signRefreshToken(ctx.userId);
    setRefreshCookie(res, newRefresh);
    res.json({ accessToken, user: ctx });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/logout", authenticate, async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const rawReason =
      req.body && typeof req.body === "object" && "reason" in req.body
        ? (req.body as { reason?: unknown }).reason
        : undefined;
    const reason =
      typeof rawReason === "string" && rawReason.trim().length > 0
        ? rawReason.trim().slice(0, 200)
        : undefined;
    await recordAuditEvent({
      actorId: req.auth?.userId ?? null,
      deviceId: req.auth?.deviceId ?? null,
      action: "LOGOUT",
      entityType: "User",
      entityId: req.auth?.userId ?? null,
      reason,
      requestId: res.locals.requestId as string | undefined,
      ipAddress: req.ip,
    });
    res.clearCookie("oysta_refresh", getRefreshCookieOptions());
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

authRouter.get("/me", authenticate, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: req.auth });
});

authRouter.get("/sidebar-config", authenticate, async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const config = await getSidebarConfig();
    res.json(config);
  } catch (err) {
    next(err);
  }
});

authRouter.post("/change-password", authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const body = z
      .object({
        currentPassword: z.string().min(1),
        newPassword: z.string().min(8),
      })
      .parse(req.body);

    const result = await changeUserPassword(req.auth!.userId, body, {
      ipAddress: req.ip,
      requestId: res.locals.requestId as string | undefined,
    });
    setRefreshCookie(res, result.refreshToken);
    res.json({ accessToken: result.accessToken, user: result.user });
  } catch (err) {
    next(err);
  }
});
