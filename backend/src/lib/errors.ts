import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { ErrorCode, type ErrorCodeType } from "@oysta/shared";
import { ZodError } from "zod";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCodeType;
  public readonly details?: unknown;

  constructor(statusCode: number, code: ErrorCodeType, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const headerId = req.header("x-request-id");
  const requestId = headerId && headerId.trim().length > 0 ? headerId.trim() : crypto.randomUUID();
  res.locals.requestId = requestId;
  res.setHeader("x-request-id", requestId);
  next();
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  const requestId = typeof res.locals.requestId === "string" ? res.locals.requestId : undefined;

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
        requestId,
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: ErrorCode.VALIDATION_ERROR,
        message: "Request validation failed",
        details: err.flatten(),
        requestId,
      },
    });
    return;
  }

  if (typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002") {
    res.status(409).json({
      error: {
        code: ErrorCode.DUPLICATE,
        message: "A record with this unique value already exists",
        requestId,
      },
    });
    return;
  }

  console.error("[oysta-api] unhandled error:", err);
  res.status(500).json({
    error: {
      code: ErrorCode.VALIDATION_ERROR,
      message: "Internal server error",
      requestId,
    },
  });
}
