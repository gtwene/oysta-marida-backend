export const ErrorCode = {
  INVALID_UNIT: "INVALID_UNIT",
  INSUFFICIENT_STOCK: "INSUFFICIENT_STOCK",
  MISSING_APPROVAL: "MISSING_APPROVAL",
  LOCKED_PERIOD: "LOCKED_PERIOD",
  DUPLICATE: "DUPLICATE",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  STALE_VERSION: "STALE_VERSION",
  FORBIDDEN: "FORBIDDEN",
  UNAUTHORIZED: "UNAUTHORIZED",
  NOT_FOUND: "NOT_FOUND",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  UNCOSTED: "UNCOSTED",
} as const;

export type ErrorCodeType = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface ApiErrorResponse {
  error: {
    code: ErrorCodeType;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}
