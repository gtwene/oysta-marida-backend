# OYSTA-Marida Platform — Architecture Notes (`docs/ARCHITECTURE.md`)

## 1. System Overview
- **Single Source of Truth:** One PostgreSQL 16 database + one Node.js/Express/Prisma API (`backend/`).
- **Frontend (`frontend/`):** Next.js App Router application serving both the responsive management portal (`/`) and the offline-first 10-inch Android tablet PWA (`/tablet`, Serwist service worker + encrypted Dexie IndexedDB outbox).
- **Shared Core:** `packages/shared` (Zod schemas, `Decimal.js` exact arithmetic helpers, stable `ErrorCode` constants) and `packages/ui` (OYSTA navy/gold/orange theme tokens).

## 2. Core Invariants
1. **Immutable Ledger:** `LedgerEvent` rows are append-only, enforced by PostgreSQL `BEFORE UPDATE OR DELETE` trigger `trg_ledger_event_immutable`.
2. **Atomic Posting & Concurrency:** Stock mutations lock `StockBalance` rows in deterministic `(itemId, locationId)` order using `SELECT ... FOR UPDATE` inside a single DB transaction.
3. **Idempotency:** Every posting command requires a client-generated UUIDv7 `requestId` checked against `IdempotencyRecord` (exact match replays; payload mismatch returns `409 IDEMPOTENCY_CONFLICT`).
4. **Exact Arithmetic:** `Decimal(18,6)` for quantities, `Decimal(18,8)` for unit costs, `Decimal(18,4)` for amounts; final GHS display rounded half-up to 2 decimal places.

## 3. R1a Tablet Prototype Plan
See [PROTOTYPE-PLAN-R1A.md](file:///Users/z/Desktop/Projects/Dr_Albert_Eliason/OYSTA-Marida%20Platform/docs/PROTOTYPE-PLAN-R1A.md) for the screen-by-screen field, validation, and offline state specifications.
