import argon2 from "argon2";
import jwt from "jsonwebtoken";
import { ErrorCode } from "@oysta/shared";
import type { PrismaClient } from "@prisma/client";
import { loadEnv, type AppEnv } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";

export interface AuthContext {
  userId: string;
  username: string;
  fullName: string;
  roles: string[];
  permissions: string[];
  outletIds: string[];
  locationIds: string[];
  hasGlobalScope: boolean;
  mustChangePassword?: boolean;
  deviceId?: string;
}

export interface TwoFactorProvider {
  verifyCode(userId: string, code: string, method: string): Promise<boolean>;
}

const defaultTwoFactorProvider: TwoFactorProvider = {
  async verifyCode(_userId: string, code: string): Promise<boolean> {
    // Pluggable 2FA hook (DEC-018); provider TBD with OYSTA IT.
    return code.trim().length >= 6;
  },
};

const GLOBAL_SCOPE_ROLES = new Set(["CEO", "COO", "FINANCE", "AUDITOR", "ADMIN", "COSTING_ADMIN", "STOREKEEPER"]);

export async function hashSecret(secret: string): Promise<string> {
  return argon2.hash(secret, { type: argon2.argon2id });
}

export async function verifySecret(hash: string, plain: string): Promise<boolean> {
  return argon2.verify(hash, plain);
}

export function signAccessToken(ctx: AuthContext, env: AppEnv = loadEnv()): string {
  return jwt.sign(ctx, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions["expiresIn"],
  });
}

export function signRefreshToken(userId: string, env: AppEnv = loadEnv()): string {
  return jwt.sign({ userId, type: "refresh" }, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_TTL as jwt.SignOptions["expiresIn"],
  });
}

export function verifyAccessToken(token: string, env: AppEnv = loadEnv()): AuthContext {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET) as AuthContext;
  } catch {
    throw new AppError(401, ErrorCode.UNAUTHORIZED, "Invalid or expired access token");
  }
}

export function verifyRefreshToken(token: string, env: AppEnv = loadEnv()): { userId: string } {
  try {
    const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET) as { userId: string; type: string };
    if (decoded.type !== "refresh") {
      throw new Error("Invalid token type");
    }
    return { userId: decoded.userId };
  } catch {
    throw new AppError(401, ErrorCode.UNAUTHORIZED, "Invalid or expired refresh token");
  }
}

export async function buildAuthContext(
  userId: string,
  deviceId?: string,
  db: PrismaClient = prisma,
): Promise<AuthContext> {
  const user = await db.user.findUnique({
    where: { id: userId },
    include: {
      roles: {
        include: {
          role: {
            include: {
              permissions: { include: { permission: true } },
            },
          },
        },
      },
      outletScopes: true,
    },
  });

  if (!user || !user.isActive) {
    throw new AppError(401, ErrorCode.UNAUTHORIZED, "Account is inactive or not found");
  }

  const roles = user.roles.map((r) => r.role.code);
  const permissions = Array.from(
    new Set(user.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.code))),
  );
  const outletIds = Array.from(
    new Set(user.outletScopes.map((s) => s.outletId).filter((v): v is string => Boolean(v))),
  );
  const locationIds = Array.from(
    new Set(user.outletScopes.map((s) => s.locationId).filter((v): v is string => Boolean(v))),
  );
  const hasGlobalScope = roles.some((r) => GLOBAL_SCOPE_ROLES.has(r));

  return {
    userId: user.id,
    username: user.username,
    fullName: user.fullName,
    roles,
    permissions,
    outletIds,
    locationIds,
    hasGlobalScope,
    mustChangePassword: user.mustChangePassword,
    deviceId,
  };
}

export async function loginWithPassword(
  input: { identifier: string; password: string; twoFactorCode?: string },
  meta: { ipAddress?: string; requestId?: string },
  db: PrismaClient = prisma,
  twoFactorProvider: TwoFactorProvider = defaultTwoFactorProvider,
) {
  const user = await db.user.findFirst({
    where: {
      OR: [{ username: input.identifier }, { email: input.identifier }],
    },
  });

  if (!user || !user.isActive || !user.passwordHash) {
    await recordAuditEvent(
      {
        actorId: user?.id ?? null,
        action: "LOGIN_FAILED",
        entityType: "User",
        entityId: user?.id ?? null,
        reason: "Invalid credentials or inactive user",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
      },
      db,
    );
    throw new AppError(401, ErrorCode.UNAUTHORIZED, "Invalid username/email or password");
  }

  const valid = await verifySecret(user.passwordHash, input.password);
  if (!valid) {
    await recordAuditEvent(
      {
        actorId: user.id,
        action: "LOGIN_FAILED",
        entityType: "User",
        entityId: user.id,
        reason: "Password mismatch",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
      },
      db,
    );
    throw new AppError(401, ErrorCode.UNAUTHORIZED, "Invalid username/email or password");
  }

  if (user.twoFactorEnabled) {
    if (!input.twoFactorCode) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "Two-factor authentication code required");
    }
    const verified = await twoFactorProvider.verifyCode(
      user.id,
      input.twoFactorCode,
      user.twoFactorMethod ?? "totp",
    );
    if (!verified) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "Invalid two-factor authentication code");
    }
  }

  const ctx = await buildAuthContext(user.id, undefined, db);
  const accessToken = signAccessToken(ctx);
  const refreshToken = signRefreshToken(user.id);

  await recordAuditEvent(
    {
      actorId: user.id,
      action: "LOGIN_SUCCESS",
      entityType: "User",
      entityId: user.id,
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
    },
    db,
  );

  return { accessToken, refreshToken, user: ctx };
}

export async function switchUserByPin(
  input: { deviceCode: string; username: string; pin: string },
  meta: { ipAddress?: string; requestId?: string },
  db: PrismaClient = prisma,
) {
  const device = await db.deviceRegistration.findUnique({
    where: { deviceCode: input.deviceCode },
  });
  if (!device || device.isBlocked) {
    throw new AppError(403, ErrorCode.FORBIDDEN, "Device is not registered or has been blocked");
  }

  const user = await db.user.findUnique({
    where: { username: input.username },
  });

  if (!user || !user.isActive || !user.pinHash) {
    await recordAuditEvent(
      {
        actorId: user?.id ?? null,
        deviceId: device.id,
        action: "PIN_SWITCH_FAILED",
        entityType: "User",
        entityId: user?.id ?? null,
        reason: "Unknown user or PIN not configured",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
      },
      db,
    );
    throw new AppError(401, ErrorCode.UNAUTHORIZED, "Invalid username or PIN");
  }

  const valid = await verifySecret(user.pinHash, input.pin);
  if (!valid) {
    await recordAuditEvent(
      {
        actorId: user.id,
        deviceId: device.id,
        action: "PIN_SWITCH_FAILED",
        entityType: "User",
        entityId: user.id,
        reason: "PIN mismatch",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
      },
      db,
    );
    throw new AppError(401, ErrorCode.UNAUTHORIZED, "Invalid username or PIN");
  }

  const ctx = await buildAuthContext(user.id, device.id, db);
  const accessToken = signAccessToken(ctx);
  const refreshToken = signRefreshToken(user.id);

  await recordAuditEvent(
    {
      actorId: user.id,
      deviceId: device.id,
      action: "PIN_SWITCH_SUCCESS",
      entityType: "User",
      entityId: user.id,
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
    },
    db,
  );

  return { accessToken, refreshToken, user: ctx };
}

export async function changeUserPassword(
  userId: string,
  input: { currentPassword: string; newPassword: string },
  meta: { ipAddress?: string; requestId?: string },
  db: PrismaClient = prisma,
) {
  if (input.newPassword.length < 8) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "New password must be at least 8 characters");
  }
  if (input.newPassword === input.currentPassword) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "New password must be different from temporary password");
  }

  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || !user.isActive || !user.passwordHash) {
    throw new AppError(401, ErrorCode.UNAUTHORIZED, "Account not found or inactive");
  }

  const valid = await verifySecret(user.passwordHash, input.currentPassword);
  if (!valid) {
    throw new AppError(401, ErrorCode.UNAUTHORIZED, "Current / temporary password is incorrect");
  }

  const newHash = await hashSecret(input.newPassword);
  await db.user.update({
    where: { id: user.id },
    data: { passwordHash: newHash, mustChangePassword: false },
  });

  await recordAuditEvent(
    {
      actorId: user.id,
      action: "PASSWORD_CHANGED",
      entityType: "User",
      entityId: user.id,
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
    },
    db,
  );

  const ctx = await buildAuthContext(user.id, undefined, db);
  const accessToken = signAccessToken(ctx);
  const refreshToken = signRefreshToken(user.id);
  return { accessToken, refreshToken, user: ctx };
}
