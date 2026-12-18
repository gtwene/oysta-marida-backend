# OYSTA-Marida Platform — R1a Tablet Prototype Plan (`docs/PROTOTYPE-PLAN-R1A.md`)

> Target device: 10-inch Android tablet (portrait & landscape), kiosk-friendly PWA (`apps/tablet`), English plain language, large touch targets (≥ 48px), numeric keypad for quantities, OYSTA palette (`#0F213E` navy, `#D4A017` gold, `#F06D22` orange).
> Every screen displays a persistent top bar with: **Active User + Outlet/Location**, **PIN Switch button**, **Online/Offline badge**, **Pending Sync count**, and **Last Synced ("as of") timestamp**.

---

## Offline States Shown Across All Screens

Every transaction record displays one of six explicit badges:
1. `DRAFT` — Saved in local Dexie IndexedDB; editable; not queued for sync.
2. `QUEUED_OFFLINE` — Submitted by user while offline; stored in encrypted Dexie outbox with client-generated UUIDv7 `requestId`.
3. `SYNCING` — Outbox worker is actively posting to `/api/v1/sync/batch`.
4. `SUBMITTED` — Received by server, awaiting manager/supervisor approval (e.g. blinded count variance).
5. `POSTED` — Atomically committed to PostgreSQL `LedgerEvent`.
6. `REJECTED` — Server rejected on sync (e.g. `INSUFFICIENT_STOCK`, `LOCKED_PERIOD`); routed to Supervisor Conflict Queue with error reason.

---

## R1a Screen Specifications

### 1. Home & Today's Tasks (`/`)
- **Purpose:** Role-filtered launcher and daily checklist.
- **Elements:**
  - Large action tiles (filtered by RBAC): **Receive Goods (GRN)**, **Transfer / Issue**, **Stock Count**, **Daily Check**, **Log Stockout**, **Item Search**.
  - **Today's Due Tasks** list with completion ticks (e.g. Daily Critical Availability Check, Morning GRN, Evening Critical Count).
  - **Outbox Summary Banner:** `N items pending sync` + `Sync Now` button + `View Conflicts` if any `REJECTED`.
- **Validations & Offline:** Works 100% offline from cached Dexie tasks and last-known `asOf` balances.

### 2. Item Search (`/items`)
- **Purpose:** Fast lookup without typing spreadsheets.
- **Fields / Controls:** Search input (name, code, category, or barcode scan), filter chips (`Critical Only`, `Favourites`, `Recent`), unit/pack badge, and last-known usable stock (`as of <timestamp>`).
- **Validations:** Deactivated items (`isActive = false`) are hidden from transaction pickers and flagged `INACTIVE` if scanned.
- **Offline State:** Searches local encrypted Dexie `items` + `packConversions` table; displays `Stock as of HH:MM`.

### 3. Goods Receiving — GRN (`/receive`)
- **Fields:**
  - `businessDate` (defaults to today `Africa/Accra`), `locationId` (user's assigned store), `supplierId` (or `Market (Cash)`), `deliveryNoteRef`, `isEmergency` toggle + reason (if non-PO).
  - Line items: Item picker, Pack/Unit selector (`25kg bag`, `crate of 30`, or base unit `g`/`ml`/`piece`), `acceptedQty`, `rejectedQty`, `rejectReason` (required if `rejectedQty > 0`), `unitCost` (GHS), `lotNumber` & `expiryDate` (required if `item.trackLots = true`), Camera photo capture (invoice/receipt).
- **Validations:**
  - Positive `acceptedQty` or `rejectedQty`; incompatible unit rejected.
  - Missing receipt photo on cash/market buy raises visible `NO_RECEIPT` warning flag.
  - Confirmation summary before submit; freezes `packConversionId` on submit.
- **Offline State:** `DRAFT` on every field change (no data loss on power cut) → `QUEUED_OFFLINE` on submit → `POSTED` on sync.

### 4. Transfer & Store Issue (`/transfer`)
- **Fields:**
  - `transferType` (`TRANSFER` | `STORE_ISSUE`), `sourceLocationId`, `destinationLocationId`, `businessDate`, `reason`.
  - Line items: Item picker, Pack/Unit selector, `inputQty` (shows auto-converted base units read-only and last-known source `usableQty` "as of" last sync).
- **Validations:**
  - `sourceLocationId !== destinationLocationId`.
  - `inputQty > 0`; warns immediately if `baseQty > cachedUsableQty` (soft warning offline, hard server block on sync).
- **Offline State:** Queued transfers show `PENDING (awaiting live stock check)` until server atomically validates `SELECT ... FOR UPDATE` balance. If source stock was already consumed, status becomes `REJECTED` (`INSUFFICIENT_STOCK`) and enters the Supervisor Conflict Queue.

### 5. Blinded Stock Count (`/count`)
- **Fields:**
  - Select open count session (`DAILY_CRITICAL`, `SPOT`, `FULL`) for assigned location; displays `cutoffAt` timestamp and progress (`X of Y items counted`).
  - Per item: `fullPacks` (integer stepper/keypad), `looseQty` (numeric keypad in stock/base unit), `Confirm Zero` checkbox (explicitly distinguishes `0` from omitted `"not counted"`), optional `lotNumber`/`expiryDate`, and photo.
  - **Blinding rule:** `expectedBaseQty` is **never** sent to the tablet or displayed during entry.
- **Validations:**
  - Cannot submit a zero count without `Confirm Zero` checked.
  - Omitted items remain `null` ("not counted") and are highlighted in the pre-submit review modal.
- **Offline State:** Counts save per-item to Dexie immediately (`DRAFT`) and queue as `QUEUED_OFFLINE` → `SUBMITTED` (awaiting COO/Finance approval before any `COUNT_ADJUSTMENT` ledger event posts).

### 6. Daily Availability Check & Stockout Incident Log (`/stockouts`)
- **Daily Check Tab:**
  - Preloaded list of `isCritical = true` items at user's location showing system status (`OUT`, `REORDER_NOW`, `LOW`, `OK` as of last sync) with a one-tap `Physically OK` / `Flag Shortage` toggle.
- **Log Stockout Tab:**
  - Fields: `outletId`, `productName` (or menu item), `itemId` (missing ingredient/input), `startedAt`, `estimatedLostUnits`, `reason` (dropdown from configurable reference list + notes), `actionTaken`, `ownerId`.
- **Validations:** `outletId`, `productName`, `startedAt`, and `reason` are required.
- **Offline State:** Queues as `QUEUED_OFFLINE` with `requestId` and syncs idempotently to `POST /api/v1/stockouts`.
