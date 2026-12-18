import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { loadEnv } from "../../config/env.js";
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

function setRefreshCookie(res: Response, token: string): void {
  const env = loadEnv();
  res.cookie("oysta_refresh", token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/api/v1/auth",
  });
}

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

authRouter.post("/logout", authenticate, async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    await recordAuditEvent({
      actorId: req.auth?.userId ?? null,
      deviceId: req.auth?.deviceId ?? null,
      action: "LOGOUT",
      entityType: "User",
      entityId: req.auth?.userId ?? null,
      requestId: res.locals.requestId as string | undefined,
      ipAddress: req.ip,
    });
    res.clearCookie("oysta_refresh", { path: "/api/v1/auth" });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

authRouter.get("/me", authenticate, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: req.auth });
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
