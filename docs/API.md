# OYSTA-Marida Platform — R1a API Contract (`docs/API.md`)

> Base URL: `/api/v1` (OpenAPI 3.1 generated from Zod schemas at `/docs` in non-production).
> Timezone: `Africa/Accra` (`businessDate` formatted `YYYY-MM-DD`).
> All monetary/quantity fields are serialized as **decimal strings** (never binary floats) to preserve exact `Decimal` precision.

---

## 1. Standard Error & Idempotency Contracts

### 1.1 Error Envelope
```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Location CENTRAL-DRY has 10000.000000 G of RICE-BASMATI; requested 15000.000000 G.",
    "details": { "itemId": "...", "available": "10000.000000", "requested": "15000.000000" },
    "requestId": "0194..."
  }
}
```
Stable error codes: `INVALID_UNIT`, `INSUFFICIENT_STOCK`, `MISSING_APPROVAL`, `LOCKED_PERIOD`, `DUPLICATE`, `IDEMPOTENCY_CONFLICT`, `STALE_VERSION`, `FORBIDDEN`, `UNAUTHORIZED`, `NOT_FOUND`, `VALIDATION_ERROR`, `UNCOSTED`.

### 1.2 Idempotent Posting Contract
Every state-mutating / posting endpoint (`POST /receipts`, `POST /transfers`, `POST /counts/:id/approve`, `POST /stockouts`, etc.) requires:
- `requestId`: client-generated **UUIDv7** in request body (or `X-Request-Id` header).
- **Replay behavior:**
  - Same `requestId` + identical canonical SHA-256 payload hash → returns original `responseStatus` and `responseBody` with `X-Idempotency-Replay: true` (no second ledger effect).
  - Same `requestId` + different payload hash → `409 Conflict` (`IDEMPOTENCY_CONFLICT`).
- **Status lookup (`GET /api/v1/requests/:requestId`):** Allows offline tablets that timed out mid-response to check whether a `requestId` was committed (`200` with original result, or `404` if never received).

---

## 2. Authentication & Session (`auth`)

| Method | Path | Description | Auth |
|---|---|---|---|
| `POST` | `/api/v1/auth/login` | Manager login (`username`/`email` + `password`) → short-lived JWT access token + httpOnly refresh cookie | Public |
| `POST` | `/api/v1/auth/pin-switch` | Fast user switch on registered shared tablet (`deviceCode` + `username` + `pin`) | Device token |
| `POST` | `/api/v1/auth/refresh` | Rotate refresh token | Cookie |
| `POST` | `/api/v1/auth/logout` | Revoke refresh token & log audit event | Bearer |
| `GET` | `/api/v1/auth/me` | Current user profile, roles, permissions, and assigned `outletIds` / `locationIds` | Bearer |

---

## 3. Master Data (`masters`)

All master endpoints enforce outlet/location scope and return `updatedAt` for delta sync.

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/v1/masters/outlets` | List outlets accessible to current user |
| `GET` | `/api/v1/masters/locations` | List locations (`central store`, `unit store`, `bar`, `kitchen`, `cold room`) |
| `GET` | `/api/v1/masters/items` | Search/filter items (`q`, `category`, `isCritical`, `isActive`) with `packConversions` |
| `POST` | `/api/v1/masters/items` | Create item + pack conversions (`COSTING_ADMIN` / `ADMIN` only) |
| `PATCH` | `/api/v1/masters/items/:id` | Update or soft-deactivate item (`isActive: false`, audited) |
| `GET` | `/api/v1/masters/suppliers` | List suppliers and `SupplierItem` links |
| `GET` | `/api/v1/masters/policies` | List `ItemLocationPolicy` (reorder level, max, safety stock, count frequency) |

---

## 4. Goods Receiving (`receiving`)

- `POST /api/v1/receipts`
  - **Request:** `{ requestId, businessDate, locationId, supplierId?, purchaseOrderId?, deliveryNoteRef?, isEmergency, photoUrls?, lines: [{ itemId, packConversionId?, acceptedQty, rejectedQty, unitCost, lotNumber?, expiryDate?, rejectReason? }] }`
  - **Behavior:** Validates location access, positive quantities, valid pack conversion (freezes `baseUnitsPerPack`). Atomically creates `GoodsReceipt` (`POSTED`), `StockLot` (if `trackLots`), `LedgerEvent` (`RECEIPT`), and updates `StockBalance` (MWAC recalculation). Flags `NO_RECEIPT` if `photoUrls` empty on market buy.
  - **Response (`201`):** `{ receiptId, receiptNumber, status: "POSTED", flags, ledgerEventIds }`
- `POST /api/v1/receipts/:id/reverse` — Reverses a posted receipt via `REVERSAL` ledger events (requires `reason` and manager approval).

---

## 5. Transfers & Store Issues (`inventory/transfers`)

- `POST /api/v1/transfers`
  - **Request:** `{ requestId, businessDate, sourceLocationId, destinationLocationId, transferType: "TRANSFER" | "STORE_ISSUE", reason, lines: [{ itemId, packConversionId?, inputQty }] }`
  - **Behavior:** Locks `StockBalance` rows in deterministic `(itemId, locationId)` order (`SELECT ... FOR UPDATE`). Validates sufficient `usableQty` at `sourceLocationId`. Writes two linked `LedgerEvent` legs (`TRANSFER_OUT` and `TRANSFER_IN`) with identical base quantities and carried unit cost in one transaction.
  - **Response (`201`):** `{ transferId, transferNumber, status: "POSTED", legs }`
- `GET /api/v1/inventory/balances` — Query current `bookQty`, `usableQty`, `reservedQty`, `freeQty`, `avgUnitCost` filtered by `locationId` / `itemId` (server-enforced scope).

---

## 6. Blinded Stock Counts (`counts`)

- `POST /api/v1/counts` — Supervisor opens a count session (`locationId`, `countType`, `cutoffAt`, optional `itemIds`).
- `GET /api/v1/counts/:id` — **Blinded:** returns count lines WITHOUT `expectedBaseQty` while `status` is `OPEN`.
- `PUT /api/v1/counts/:id/lines` — Operator submits `fullPacks`, `looseQty`, and `isZeroConfirmed` (`countedBaseQty` computed server-side; omitted items stay `null` = "not counted").
- `POST /api/v1/counts/:id/submit` — Freezes `expectedBaseQty` as of `cutoffAt`, computes `varianceQty` and `varianceValue`, reveals variances to supervisor.
- `POST /api/v1/counts/:id/approve` — Requires `COO` or `FINANCE` (and `approvedById !== startedById`). Posts `COUNT_ADJUSTMENT` `LedgerEvent` for non-zero deltas.

---

## 7. Daily Availability Check & Stockout Incident Log (`stockouts`)

- `GET /api/v1/stockouts/daily-check?locationId=...` — Returns critical items for the location with current `bookQty`, `reorderLevel`, and status (`OUT`, `REORDER_NOW`, `LOW`, `OK`).
- `POST /api/v1/stockouts` — Logs a stockout incident (`requestId`, `outletId`, `locationId?`, `itemId?`, `productName`, `startedAt`, `estimatedLostUnits`, `reason`, `actionTaken?`, `ownerId?`).
- `PATCH /api/v1/stockouts/:id/resolve` — Marks incident `RESOLVED` with `endedAt` and resolution notes.

---

## 8. Delta Sync & Offline Queue (`sync`)

- `GET /api/v1/sync/delta?since=<ISO_TIMESTAMP>&locationId=<UUID>`
  - **Response (`200`):**
    ```json
    {
      "serverTime": "2027-01-05T10:15:00.000Z",
      "outlets": [...],
      "locations": [...],
      "items": [...],
      "packConversions": [...],
      "suppliers": [...],
      "policies": [...],
      "balancesAsOf": {
        "asOf": "2027-01-05T10:15:00.000Z",
        "rows": [{ "itemId": "...", "locationId": "...", "usableQty": "25000.000000" }]
      }
    }
    ```
- `POST /api/v1/sync/batch`
  - Accepts an ordered array of queued offline mutations (`[{ requestId, type, payload }]`).
  - Processes each item through the exact same idempotent command handler; returns per-item `{ requestId, status: "POSTED" | "REPLAYED" | "REJECTED", errorCode?, result? }`. Rejected items (e.g., `INSUFFICIENT_STOCK`) are logged for supervisor conflict resolution.
