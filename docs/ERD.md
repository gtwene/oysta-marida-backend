# OYSTA-Marida Platform — Entity-Relationship Diagram & Data Dictionary (`docs/ERD.md`)

> **Conventions (AGENTS.md §4):**
> - Primary keys: UUIDv7 (`id String @id @db.Uuid`) + human-readable unique business `code` where applicable.
> - Audit columns on every table: `createdAt DateTime @default(now())`, `updatedAt DateTime @updatedAt`, `createdById String? @db.Uuid`.
> - Business date (`businessDate DateTime @db.Date` in `Africa/Accra`) stored separately from UTC `createdAt` / `postedAt` timestamps.
> - Exact arithmetic: quantities `Decimal(18,6)`, unit costs `Decimal(18,8)`, monetary amounts `Decimal(18,4)`.
> - Soft-deactivation on masters (`isActive Boolean @default(true)` + effective dates), never hard-delete.
> - Sample data flag: `isSample Boolean @default(false)` + `importRunId String? @db.Uuid` on seedable entities for clean `db:purge:sample`.

---

## 1. Domain ER Diagrams (Mermaid)

### 1.1 Auth, RBAC, Approvals & Audit (R1a)

```mermaid
erDiagram
    User ||--o{ UserRole : has
    User ||--o{ UserOutlet : scoped_to
    User ||--o{ DeviceRegistration : uses
    Role ||--o{ UserRole : assigned
    Role ||--o{ RolePermission : grants
    Permission ||--o{ RolePermission : mapped
    Outlet ||--o{ UserOutlet : grants_access
    ApprovalRule }o--|| Role : approver_role
    ApprovalRequest }o--|| User : requested_by
    ApprovalRequest }o--o| User : decided_by
    AuditEvent }o--|| User : actor

    User {
        uuid id PK
        string username UK
        string email UK
        string fullName
        string passwordHash
        string pinHash
        boolean twoFactorEnabled
        boolean isActive
    }
    Role {
        uuid id PK
        string code UK
        string name
    }
    UserOutlet {
        uuid id PK
        uuid userId FK
        uuid outletId FK
        uuid locationId FK
    }
    ApprovalRule {
        uuid id PK
        string entityType
        decimal minAmount
        decimal maxAmount
        uuid approverRoleId FK
        boolean isActive
    }
    ApprovalRequest {
        uuid id PK
        string entityType
        uuid entityId
        string status
        uuid requestedById FK
        uuid decidedById FK
        string reason
    }
    AuditEvent {
        uuid id PK
        uuid actorId FK
        string action
        string entityType
        uuid entityId
        jsonb beforeJson
        jsonb afterJson
        string reason
        string requestId
    }
```

### 1.2 Master Data & Conversions (R1a + R1b)

```mermaid
erDiagram
    Outlet ||--o{ Location : contains
    Outlet ||--o| Outlet : parent_rollup
    Item ||--o{ PackConversion : has_packs
    Item ||--o{ ItemLocationPolicy : policies
    Location ||--o{ ItemLocationPolicy : governs
    Supplier ||--o{ SupplierItem : supplies
    Item ||--o{ SupplierItem : sourced_from
    Item ||--o{ CostVersion : cost_history
    Item ||--o{ YieldRecord : yield_history

    Outlet {
        uuid id PK
        string code UK
        string name
        uuid parentOutletId FK
        string pricingMethod
        decimal targetCostPct
        decimal minCashMargin
        string packagingRule
        boolean isActive
    }
    Location {
        uuid id PK
        string code UK
        string name
        uuid outletId FK
        string locationType
        boolean isActive
    }
    Item {
        uuid id PK
        string code UK
        string name
        string category
        string baseUnit
        string storageType
        boolean isPerishable
        boolean trackLots
        boolean isCritical
        boolean isActive
        boolean isSample
    }
    PackConversion {
        uuid id PK
        uuid itemId FK
        string packName
        decimal baseUnitsPerPack
        boolean isDefaultPurchase
        boolean isActive
    }
    ItemLocationPolicy {
        uuid id PK
        uuid itemId FK
        uuid locationId FK
        decimal reorderLevel
        decimal maxLevel
        int leadTimeDays
        decimal safetyStock
        string countFrequency
        boolean isCritical
    }
    Supplier {
        uuid id PK
        string code UK
        string name
        string phone
        string momoNumber
        string paymentTerms
        int creditDays
        boolean isActive
    }
    SupplierItem {
        uuid id PK
        uuid supplierId FK
        uuid itemId FK
        uuid packConversionId FK
        decimal lastQuotedPrice
        int leadTimeDays
        decimal minOrderQty
        boolean isPreferred
    }
```

### 1.3 Immutable Stock Ledger, Receiving, Transfers & Counts (R1a)

```mermaid
erDiagram
    LedgerEvent }o--|| Item : tracks
    LedgerEvent }o--|| Location : at_location
    LedgerEvent }o--o| StockLot : lot
    LedgerEvent }o--o| LedgerEvent : reverses
    StockBalance }o--|| Item : caches
    StockBalance }o--|| Location : at_location
    GoodsReceipt ||--o{ GoodsReceiptLine : lines
    GoodsReceipt }o--|| Location : received_at
    GoodsReceipt }o--o| Supplier : from_supplier
    Transfer ||--o{ TransferLine : lines
    Transfer }o--|| Location : source
    Transfer }o--|| Location : destination
    StockCount ||--o{ StockCountLine : lines
    StockCount }o--|| Location : counted_at
    StockoutIncident }o--|| Outlet : at_outlet
    StockoutIncident }o--o| Item : missing_item

    LedgerEvent {
        uuid id PK
        string requestId
        date businessDate
        timestamp postedAt
        string eventType
        uuid itemId FK
        uuid locationId FK
        uuid lotId FK
        decimal baseQtyDelta
        decimal unitCost
        decimal totalCost
        string refType
        uuid refId
        uuid reversalOfId FK
        uuid postedById FK
    }
    StockBalance {
        uuid id PK
        uuid itemId FK
        uuid locationId FK
        decimal bookQty
        decimal usableQty
        decimal reservedQty
        decimal avgUnitCost
        timestamp lastEventAt
    }
    IdempotencyRecord {
        uuid id PK
        string requestId UK
        string endpoint
        string payloadHash
        int responseStatus
        jsonb responseBody
        timestamp expiresAt
    }
```

### 1.4 Recipes, Costing & Purchasing (R1b)

```mermaid
erDiagram
    Product ||--o{ ProductVariant : has
    Product }o--|| Outlet : belongs_to
    Product ||--o{ RecipeVersion : versions
    RecipeVersion ||--o{ RecipeLine : ingredients
    RecipeLine }o--o| Item : raw_item
    RecipeLine }o--o| RecipeVersion : sub_recipe
    ProductVariant ||--o{ ProductPriceVersion : prices
    TaxRule }o--|| Outlet : applies_to
    ReorderProposal }o--|| Item : suggests
    ReorderProposal }o--|| Location : for_location
    PurchaseRequisition ||--o{ PurchaseRequisitionLine : lines
    PurchaseOrder ||--o{ PurchaseOrderLine : lines
    PurchaseOrder }o--|| Supplier : vendor
    WasteEvent }o--|| Item : wastes
    WasteEvent }o--|| Location : at_location
```

### 1.5 Planning, Sales, Reconciliation & Specialised Modules (R2 & R3)

```mermaid
erDiagram
    DemandLine ||--o{ Reservation : allocates
    ProductionBatch ||--o{ ProductionBatchLine : inputs
    SalesReport ||--o{ SalesReportLine : lines
    SalesReportLine }o--|| ProductVariant : sold
    SalesReportLine }o--o| RecipeVersion : frozen_recipe
    MagajiaComponent }o--|| Item : uses
    HoochPourRule }o--|| Item : bottle_item
    BarOpenBottle }o--|| Item : tracks
    CateringQuote ||--o{ CateringOrder : converts_to
    CabinRoomType ||--o{ CabinAmenityPolicy : requires
    PurchaseOrder ||--o{ FundRequest : funded_by
    SupplierInvoice ||--o{ PaymentAllocation : settled_by
    SupplierPayment ||--o{ PaymentAllocation : allocates
    PeriodClose }o--o| Outlet : closes
```

---

## 2. Field Dictionary (Core R1a + Full Platform Entities)

### 2.1 `Outlet` & `Location`
- `Outlet`: `id` (UUIDv7 PK), `code` (unique, e.g. `TAY`, `MAG`, `HWK`, `CAT`, `PRZ`, `SUY`, `PCB`, `HOOCH`), `name`, `parentOutletId` (nullable self-FK for Hooch → Tayiba rollup), `pricingMethod` (`COST_PLUS` | `PRICE_LED` | `PER_HEAD_QUOTE` | `COST_PER_NIGHT`), `targetCostPct` (`Decimal(5,2)`), `minCashMargin` (`Decimal(18,4)`), `packagingRule` (`ALWAYS` | `TAKEAWAY_ONLY` | `PER_PACK` | `NONE`), `isActive`, `isSample`.
- `Location`: `id` (UUIDv7 PK), `code` (unique, e.g. `CENTRAL-DRY`, `CENTRAL-COLD`, `TAY-KITCHEN`, `HOOCH-BAR`), `name`, `outletId` (nullable FK — `null` for Central Stores), `locationType` (`CENTRAL_STORE` | `UNIT_STORE` | `BAR` | `KITCHEN` | `COLD_ROOM` | `HOUSEKEEPING`), `isActive`, `isSample`.

### 2.2 `Item`, `PackConversion`, `ItemLocationPolicy`, `Supplier`, `SupplierItem`
- `Item`: `id` (UUIDv7 PK), `code` (unique), `name`, `category`, `baseUnit` (`G` | `ML` | `PIECE`), `storageType` (`DRY` | `CHILLED` | `FROZEN` | `AMBIENT`), `shelfLifeDays` (int nullable), `isPerishable` (bool), `trackLots` (bool), `isCritical` (bool), `densityGPerMl` (`Decimal(10,6)` nullable — required if g↔ml conversion is ever permitted), `isActive`, `isSample`, `importRunId`.
- `PackConversion`: `id` (UUIDv7 PK), `itemId` (FK), `packName` (e.g. `25kg bag`, `Crate of 30`), `baseUnitsPerPack` (`Decimal(18,6)` > 0), `isDefaultPurchase` (bool), `isActive`, `isSample`. Unique `(itemId, packName)`.
- `ItemLocationPolicy`: `id` (UUIDv7 PK), `itemId` (FK), `locationId` (FK), `reorderLevel` (`Decimal(18,6)`), `maxLevel` (`Decimal(18,6)`), `leadTimeDays` (int), `safetyStock` (`Decimal(18,6)`), `countFrequency` (`DAILY` | `WEEKLY` | `MONTHLY`), `isCritical` (bool). Unique `(itemId, locationId)`.
- `Supplier`: `id` (UUIDv7 PK), `code` (unique), `name`, `contactName`, `phone`, `momoNumber`, `paymentTerms` (`CASH` | `CREDIT` | `MIXED`), `creditDays` (int), `isActive`, `isSample`.
- `SupplierItem`: `id` (UUIDv7 PK), `supplierId` (FK), `itemId` (FK), `packConversionId` (FK), `supplierSku`, `lastQuotedPrice` (`Decimal(18,4)`), `leadTimeDays` (int), `minOrderQty` (`Decimal(18,6)`), `isPreferred` (bool).

### 2.3 `LedgerEvent`, `StockBalance`, `StockLot`, `IdempotencyRecord`
- `LedgerEvent` (append-only): `id` (UUIDv7 PK), `requestId` (string), `businessDate` (date in `Africa/Accra`), `postedAt` (timestamptz), `eventType` (`OPENING` | `RECEIPT` | `SUPPLIER_RETURN` | `TRANSFER_OUT` | `TRANSFER_IN` | `ISSUE` | `PRODUCTION_CONSUME` | `PRODUCTION_OUTPUT` | `WASTE` | `COUNT_ADJUSTMENT` | `REVERSAL`), `itemId` (FK), `locationId` (FK), `lotId` (nullable FK), `baseQtyDelta` (`Decimal(18,6)` != 0), `unitCost` (`Decimal(18,8)` >= 0), `totalCost` (`Decimal(18,4)`), `packConversionId` (nullable FK), `inputQty` (`Decimal(18,6)` nullable), `inputUnit` (nullable), `refType` (string), `refId` (UUID), `linkedEventId` (nullable self-FK for transfer legs), `reversalOfId` (nullable self-FK), `reason` (nullable), `postedById` (FK), `isSample` (bool).
- `StockBalance` (rebuildable cache): `id` (UUIDv7 PK), `itemId` (FK), `locationId` (FK), `bookQty` (`Decimal(18,6)`), `usableQty` (`Decimal(18,6)`), `reservedQty` (`Decimal(18,6)`), `avgUnitCost` (`Decimal(18,8)`), `lastEventAt` (timestamptz). Unique `(itemId, locationId)`.
- `StockLot`: `id` (UUIDv7 PK), `itemId` (FK), `locationId` (FK), `lotNumber`, `expiryDate` (date nullable), `status` (`AVAILABLE` | `QUARANTINED` | `EXPIRED` | `DEPLETED`), `remainingQty` (`Decimal(18,6)`).
- `IdempotencyRecord`: `id` (UUIDv7 PK), `requestId` (unique), `endpoint`, `payloadHash` (SHA-256), `responseStatus` (int), `responseBody` (jsonb), `createdAt`, `expiresAt`.

### 2.4 `GoodsReceipt`, `Transfer`, `StockCount`, `StockoutIncident` (R1a Operations)
- `GoodsReceipt` + `GoodsReceiptLine`: `id`, `receiptNumber` (unique), `requestId`, `businessDate`, `locationId`, `supplierId` (nullable for market buys), `purchaseOrderId` (nullable in R1a), `deliveryNoteRef`, `isEmergency` (bool), `status` (`DRAFT` | `POSTED` | `REVERSED`), `flags` (jsonb: `SHORT_DELIVERY`, `PRICE_ABOVE_ORDER`, `NO_RECEIPT`, `QUALITY_REJECT`), `photoUrls` (jsonb), `receivedById`. Lines: `itemId`, `packConversionId`, `orderedQty`, `acceptedQty`, `rejectedQty`, `unitCost`, `lotNumber`, `expiryDate`.
- `Transfer` + `TransferLine`: `id`, `transferNumber` (unique), `requestId`, `businessDate`, `sourceLocationId`, `destinationLocationId`, `transferType` (`TRANSFER` | `STORE_ISSUE`), `status` (`DRAFT` | `PENDING_ACK` | `POSTED` | `REJECTED`), `reason`, `requestedById`, `postedById`. Lines: `itemId`, `packConversionId`, `inputQty`, `baseQty`, `unitCost`.
- `StockCount` + `StockCountLine`: `id`, `countNumber` (unique), `locationId`, `countType` (`DAILY_CRITICAL` | `SPOT` | `FULL`), `cutoffAt` (timestamptz), `status` (`OPEN` | `SUBMITTED` | `RECOUNT` | `APPROVED` | `POSTED` | `CLOSED`), `startedById`, `approvedById`. Lines: `itemId`, `fullPacks` (int), `looseQty` (`Decimal(18,6)`), `countedBaseQty` (`Decimal(18,6)` nullable — null means "not counted", never zero), `expectedBaseQty` (`Decimal(18,6)` hidden until submit), `varianceQty` (`Decimal(18,6)`), `varianceValue` (`Decimal(18,4)`), `causeReason`, `recountRequired` (bool).
- `StockoutIncident`: `id`, `outletId`, `locationId` (nullable), `itemId` (nullable), `productName` (string), `startedAt`, `endedAt` (nullable), `estimatedLostUnits` (`Decimal(18,2)`), `estimatedLostRevenue` (`Decimal(18,4)`), `reason`, `actionTaken`, `ownerId`, `status` (`OPEN` | `RESOLVED`), `requestId`.

### 2.5 Staging & Import Pipeline (R1a+)
- `ImportRun`: `id` (UUIDv7 PK), `sourceFile`, `fileHash`, `mode` (`SAMPLE_SEED` | `PRODUCTION_IMPORT` | `DRY_RUN`), `status` (`STAGED` | `COMPLETED` | `FAILED`), `totalRows`, `acceptedRows`, `reviewRows`, `rejectedRows`, `startedById`, `completedAt`.
- `ImportStagingRow`: `id`, `importRunId` (FK), `sheetName`, `rowNumber`, `rawJson` (jsonb), `validationStatus` (`VALID` | `REVIEW_NEEDED` | `REJECTED`), `errorCodes` (string[]), `resolvedEntityType`, `resolvedEntityId`.

---

## 3. PostgreSQL-Level Protections (Raw SQL Migrations)

Prisma cannot natively express triggers, partial unique indexes, or row-level locks. These are maintained in `apps/api/prisma/migrations/` with explicit SQL:

1. **Immutable `LedgerEvent` Trigger (`prevent_ledger_mutation`):**
   - `BEFORE UPDATE OR DELETE ON "LedgerEvent" FOR EACH ROW EXECUTE FUNCTION raise_ledger_immutable();`
   - Raises `EXCEPTION 'LedgerEvent rows are immutable; use a REVERSAL or COUNT_ADJUSTMENT event.'`.
2. **Non-Zero Ledger Delta Check Constraint:**
   - `ALTER TABLE "LedgerEvent" ADD CONSTRAINT chk_ledger_nonzero_delta CHECK ("baseQtyDelta" <> 0);`
3. **Non-Negative Stock Balance Check Constraint (Default Policy):**
   - `ALTER TABLE "StockBalance" ADD CONSTRAINT chk_balance_nonnegative CHECK ("bookQty" >= 0 AND "usableQty" >= 0);`
   - Exceptions for authorised negative stock are handled via explicit policy override before balance update if Finance/GM enables `allowNegativeStock` on a location.
4. **Partial Unique Index for Active Primary Pack:**
   - `CREATE UNIQUE INDEX uq_pack_default_purchase ON "PackConversion" ("itemId") WHERE "isDefaultPurchase" = true AND "isActive" = true;`
5. **Partial Unique Index for Single Opening Event per Item/Location:**
   - `CREATE UNIQUE INDEX uq_ledger_opening_once ON "LedgerEvent" ("itemId", "locationId") WHERE "eventType" = 'OPENING';`
6. **Deadlock-Free Atomic Row Locking:**
   - Every posting transaction acquires `SELECT id, "bookQty", "avgUnitCost" FROM "StockBalance" WHERE ("itemId", "locationId") IN (...) ORDER BY "itemId", "locationId" FOR UPDATE;` before validating and inserting `LedgerEvent` rows.
