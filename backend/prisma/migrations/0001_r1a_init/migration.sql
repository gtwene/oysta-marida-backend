-- OYSTA-Marida Platform — R1a Initial Schema & PostgreSQL Protections
-- Includes: immutable LedgerEvent triggers, check constraints, and partial unique indexes.

-- 1. Enums
CREATE TYPE "BaseUnit" AS ENUM ('G', 'ML', 'PIECE');
CREATE TYPE "StorageType" AS ENUM ('DRY', 'CHILLED', 'FROZEN', 'AMBIENT');
CREATE TYPE "PricingMethod" AS ENUM ('COST_PLUS', 'PRICE_LED', 'PER_HEAD_QUOTE', 'COST_PER_NIGHT');
CREATE TYPE "PackagingRule" AS ENUM ('ALWAYS', 'TAKEAWAY_ONLY', 'PER_PACK', 'NONE');
CREATE TYPE "LocationType" AS ENUM ('CENTRAL_STORE', 'UNIT_STORE', 'BAR', 'KITCHEN', 'COLD_ROOM', 'HOUSEKEEPING');
CREATE TYPE "CountFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');
CREATE TYPE "PaymentTerms" AS ENUM ('CASH', 'CREDIT', 'MIXED');
CREATE TYPE "LedgerEventType" AS ENUM ('OPENING', 'RECEIPT', 'SUPPLIER_RETURN', 'TRANSFER_OUT', 'TRANSFER_IN', 'ISSUE', 'PRODUCTION_CONSUME', 'PRODUCTION_OUTPUT', 'WASTE', 'COUNT_ADJUSTMENT', 'REVERSAL');
CREATE TYPE "LotStatus" AS ENUM ('AVAILABLE', 'QUARANTINED', 'EXPIRED', 'DEPLETED');
CREATE TYPE "ReceiptStatus" AS ENUM ('DRAFT', 'POSTED', 'REVERSED');
CREATE TYPE "TransferType" AS ENUM ('TRANSFER', 'STORE_ISSUE');
CREATE TYPE "TransferStatus" AS ENUM ('DRAFT', 'PENDING_ACK', 'POSTED', 'REJECTED');
CREATE TYPE "StockCountType" AS ENUM ('DAILY_CRITICAL', 'SPOT', 'FULL');
CREATE TYPE "StockCountStatus" AS ENUM ('OPEN', 'SUBMITTED', 'RECOUNT', 'APPROVED', 'POSTED', 'CLOSED');
CREATE TYPE "StockoutStatus" AS ENUM ('OPEN', 'RESOLVED');
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "ImportMode" AS ENUM ('SAMPLE_SEED', 'PRODUCTION_IMPORT', 'DRY_RUN');
CREATE TYPE "ImportRunStatus" AS ENUM ('STAGED', 'COMPLETED', 'FAILED');
CREATE TYPE "StagingValidationStatus" AS ENUM ('VALID', 'REVIEW_NEEDED', 'REJECTED');

-- 2. Auth, RBAC, Approvals & Audit
CREATE TABLE "User" (
  "id" UUID PRIMARY KEY,
  "username" TEXT NOT NULL UNIQUE,
  "email" TEXT UNIQUE,
  "fullName" TEXT NOT NULL,
  "passwordHash" TEXT,
  "pinHash" TEXT,
  "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false,
  "twoFactorMethod" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "Role" (
  "id" UUID PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "Permission" (
  "id" UUID PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "description" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "RolePermission" (
  "roleId" UUID NOT NULL REFERENCES "Role"("id"),
  "permissionId" UUID NOT NULL REFERENCES "Permission"("id"),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY ("roleId", "permissionId")
);

CREATE TABLE "UserRole" (
  "userId" UUID NOT NULL REFERENCES "User"("id"),
  "roleId" UUID NOT NULL REFERENCES "Role"("id"),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY ("userId", "roleId")
);

-- 3. Masters
CREATE TABLE "Outlet" (
  "id" UUID PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "parentOutletId" UUID REFERENCES "Outlet"("id"),
  "pricingMethod" "PricingMethod" NOT NULL DEFAULT 'COST_PLUS',
  "targetCostPct" DECIMAL(5,2) NOT NULL DEFAULT 55,
  "minCashMargin" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "packagingRule" "PackagingRule" NOT NULL DEFAULT 'NONE',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "Location" (
  "id" UUID PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "outletId" UUID REFERENCES "Outlet"("id"),
  "locationType" "LocationType" NOT NULL,
  "allowNegativeStock" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "UserOutlet" (
  "id" UUID PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id"),
  "outletId" UUID REFERENCES "Outlet"("id"),
  "locationId" UUID REFERENCES "Location"("id"),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID,
  UNIQUE ("userId", "outletId", "locationId")
);

CREATE TABLE "DeviceRegistration" (
  "id" UUID PRIMARY KEY,
  "deviceCode" TEXT NOT NULL UNIQUE,
  "userId" UUID REFERENCES "User"("id"),
  "locationId" UUID REFERENCES "Location"("id"),
  "isBlocked" BOOLEAN NOT NULL DEFAULT false,
  "lastSyncAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "ApprovalRule" (
  "id" UUID PRIMARY KEY,
  "entityType" TEXT NOT NULL,
  "minAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "maxAmount" DECIMAL(18,4),
  "variancePct" DECIMAL(5,2),
  "approverRoleId" UUID NOT NULL REFERENCES "Role"("id"),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "ApprovalRequest" (
  "id" UUID PRIMARY KEY,
  "entityType" TEXT NOT NULL,
  "entityId" UUID NOT NULL,
  "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "requestedById" UUID NOT NULL REFERENCES "User"("id"),
  "decidedById" UUID REFERENCES "User"("id"),
  "decidedAt" TIMESTAMPTZ,
  "reason" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "AuditEvent" (
  "id" UUID PRIMARY KEY,
  "actorId" UUID REFERENCES "User"("id"),
  "deviceId" UUID,
  "action" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" UUID,
  "beforeJson" JSONB,
  "afterJson" JSONB,
  "reason" TEXT,
  "requestId" TEXT,
  "ipAddress" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE "Item" (
  "id" UUID PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "specification" TEXT,
  "category" TEXT NOT NULL,
  "baseUnit" "BaseUnit" NOT NULL,
  "storageType" "StorageType" NOT NULL DEFAULT 'DRY',
  "shelfLifeDays" INTEGER,
  "isPerishable" BOOLEAN NOT NULL DEFAULT false,
  "trackLots" BOOLEAN NOT NULL DEFAULT false,
  "isCritical" BOOLEAN NOT NULL DEFAULT false,
  "densityGPerMl" DECIMAL(10,6),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "PackConversion" (
  "id" UUID PRIMARY KEY,
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "packName" TEXT NOT NULL,
  "baseUnitsPerPack" DECIMAL(18,6) NOT NULL CHECK ("baseUnitsPerPack" > 0),
  "isDefaultPurchase" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID,
  UNIQUE ("itemId", "packName")
);

CREATE UNIQUE INDEX "uq_pack_default_purchase"
  ON "PackConversion" ("itemId")
  WHERE "isDefaultPurchase" = true AND "isActive" = true;

CREATE TABLE "ItemLocationPolicy" (
  "id" UUID PRIMARY KEY,
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "reorderLevel" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "maxLevel" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "leadTimeDays" INTEGER NOT NULL DEFAULT 1,
  "safetyStock" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "countFrequency" "CountFrequency" NOT NULL DEFAULT 'WEEKLY',
  "isCritical" BOOLEAN NOT NULL DEFAULT false,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID,
  UNIQUE ("itemId", "locationId")
);

CREATE TABLE "Supplier" (
  "id" UUID PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "contactName" TEXT,
  "phone" TEXT,
  "momoNumber" TEXT,
  "paymentTerms" "PaymentTerms" NOT NULL DEFAULT 'CASH',
  "creditDays" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "SupplierItem" (
  "id" UUID PRIMARY KEY,
  "supplierId" UUID NOT NULL REFERENCES "Supplier"("id"),
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "packConversionId" UUID NOT NULL REFERENCES "PackConversion"("id"),
  "supplierSku" TEXT,
  "lastQuotedPrice" DECIMAL(18,4),
  "leadTimeDays" INTEGER NOT NULL DEFAULT 1,
  "minOrderQty" DECIMAL(18,6) NOT NULL DEFAULT 1,
  "isPreferred" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID,
  UNIQUE ("supplierId", "itemId", "packConversionId")
);

-- 4. Immutable Stock Ledger & Balances
CREATE TABLE "StockLot" (
  "id" UUID PRIMARY KEY,
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "lotNumber" TEXT NOT NULL,
  "expiryDate" DATE,
  "status" "LotStatus" NOT NULL DEFAULT 'AVAILABLE',
  "remainingQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID,
  UNIQUE ("itemId", "locationId", "lotNumber")
);

CREATE TABLE "LedgerEvent" (
  "id" UUID PRIMARY KEY,
  "requestId" TEXT NOT NULL,
  "businessDate" DATE NOT NULL,
  "postedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "eventType" "LedgerEventType" NOT NULL,
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "lotId" UUID REFERENCES "StockLot"("id"),
  "baseQtyDelta" DECIMAL(18,6) NOT NULL CHECK ("baseQtyDelta" <> 0),
  "unitCost" DECIMAL(18,8) NOT NULL CHECK ("unitCost" >= 0),
  "totalCost" DECIMAL(18,4) NOT NULL,
  "packConversionId" UUID REFERENCES "PackConversion"("id"),
  "inputQty" DECIMAL(18,6),
  "inputUnit" TEXT,
  "refType" TEXT NOT NULL,
  "refId" UUID NOT NULL,
  "linkedEventId" UUID,
  "reversalOfId" UUID,
  "reason" TEXT,
  "postedById" UUID NOT NULL,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE INDEX "idx_ledger_item_loc_date" ON "LedgerEvent" ("itemId", "locationId", "businessDate");
CREATE INDEX "idx_ledger_ref" ON "LedgerEvent" ("refType", "refId");
CREATE INDEX "idx_ledger_request" ON "LedgerEvent" ("requestId");
CREATE UNIQUE INDEX "uq_ledger_opening_once" ON "LedgerEvent" ("itemId", "locationId") WHERE "eventType" = 'OPENING';

-- PostgreSQL Trigger: Enforce LedgerEvent immutability (no UPDATE or DELETE)
CREATE OR REPLACE FUNCTION prevent_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'LedgerEvent rows are immutable; post a REVERSAL or COUNT_ADJUSTMENT instead.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_ledger_event_immutable
BEFORE UPDATE OR DELETE ON "LedgerEvent"
FOR EACH ROW
EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TABLE "StockBalance" (
  "id" UUID PRIMARY KEY,
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "bookQty" DECIMAL(18,6) NOT NULL DEFAULT 0 CHECK ("bookQty" >= 0),
  "usableQty" DECIMAL(18,6) NOT NULL DEFAULT 0 CHECK ("usableQty" >= 0),
  "reservedQty" DECIMAL(18,6) NOT NULL DEFAULT 0 CHECK ("reservedQty" >= 0),
  "avgUnitCost" DECIMAL(18,8) NOT NULL DEFAULT 0,
  "lastEventAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID,
  UNIQUE ("itemId", "locationId")
);

CREATE TABLE "IdempotencyRecord" (
  "id" UUID PRIMARY KEY,
  "requestId" TEXT NOT NULL UNIQUE,
  "endpoint" TEXT NOT NULL,
  "payloadHash" TEXT NOT NULL,
  "responseStatus" INTEGER NOT NULL,
  "responseBody" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "expiresAt" TIMESTAMPTZ NOT NULL
);

-- 5. R1a Operations: Receiving, Transfers, Counts, Stockouts
CREATE TABLE "GoodsReceipt" (
  "id" UUID PRIMARY KEY,
  "receiptNumber" TEXT NOT NULL UNIQUE,
  "requestId" TEXT NOT NULL UNIQUE,
  "businessDate" DATE NOT NULL,
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "supplierId" UUID REFERENCES "Supplier"("id"),
  "purchaseOrderId" UUID,
  "deliveryNoteRef" TEXT,
  "isEmergency" BOOLEAN NOT NULL DEFAULT false,
  "status" "ReceiptStatus" NOT NULL DEFAULT 'DRAFT',
  "flags" JSONB,
  "photoUrls" JSONB,
  "receivedById" UUID NOT NULL,
  "postedAt" TIMESTAMPTZ,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "GoodsReceiptLine" (
  "id" UUID PRIMARY KEY,
  "goodsReceiptId" UUID NOT NULL REFERENCES "GoodsReceipt"("id"),
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "packConversionId" UUID REFERENCES "PackConversion"("id"),
  "orderedQty" DECIMAL(18,6),
  "acceptedQty" DECIMAL(18,6) NOT NULL,
  "rejectedQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "unitCost" DECIMAL(18,8) NOT NULL,
  "lotNumber" TEXT,
  "expiryDate" DATE,
  "rejectReason" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "Transfer" (
  "id" UUID PRIMARY KEY,
  "transferNumber" TEXT NOT NULL UNIQUE,
  "requestId" TEXT NOT NULL UNIQUE,
  "businessDate" DATE NOT NULL,
  "sourceLocationId" UUID NOT NULL REFERENCES "Location"("id"),
  "destinationLocationId" UUID NOT NULL REFERENCES "Location"("id"),
  "transferType" "TransferType" NOT NULL DEFAULT 'TRANSFER',
  "status" "TransferStatus" NOT NULL DEFAULT 'DRAFT',
  "reason" TEXT,
  "requestedById" UUID NOT NULL,
  "postedById" UUID,
  "postedAt" TIMESTAMPTZ,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "TransferLine" (
  "id" UUID PRIMARY KEY,
  "transferId" UUID NOT NULL REFERENCES "Transfer"("id"),
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "packConversionId" UUID REFERENCES "PackConversion"("id"),
  "inputQty" DECIMAL(18,6) NOT NULL,
  "baseQty" DECIMAL(18,6) NOT NULL,
  "unitCost" DECIMAL(18,8) NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "StockCount" (
  "id" UUID PRIMARY KEY,
  "countNumber" TEXT NOT NULL UNIQUE,
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "countType" "StockCountType" NOT NULL DEFAULT 'DAILY_CRITICAL',
  "cutoffAt" TIMESTAMPTZ NOT NULL,
  "status" "StockCountStatus" NOT NULL DEFAULT 'OPEN',
  "startedById" UUID NOT NULL,
  "approvedById" UUID,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "StockCountLine" (
  "id" UUID PRIMARY KEY,
  "stockCountId" UUID NOT NULL REFERENCES "StockCount"("id"),
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "fullPacks" INTEGER NOT NULL DEFAULT 0,
  "looseQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "countedBaseQty" DECIMAL(18,6),
  "expectedBaseQty" DECIMAL(18,6),
  "varianceQty" DECIMAL(18,6),
  "varianceValue" DECIMAL(18,4),
  "causeReason" TEXT,
  "recountRequired" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID,
  UNIQUE ("stockCountId", "itemId")
);

CREATE TABLE "StockoutIncident" (
  "id" UUID PRIMARY KEY,
  "requestId" TEXT NOT NULL UNIQUE,
  "outletId" UUID NOT NULL REFERENCES "Outlet"("id"),
  "locationId" UUID REFERENCES "Location"("id"),
  "itemId" UUID REFERENCES "Item"("id"),
  "productName" TEXT NOT NULL,
  "startedAt" TIMESTAMPTZ NOT NULL,
  "endedAt" TIMESTAMPTZ,
  "estimatedLostUnits" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "estimatedLostRevenue" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "reason" TEXT NOT NULL,
  "actionTaken" TEXT,
  "ownerId" UUID,
  "status" "StockoutStatus" NOT NULL DEFAULT 'OPEN',
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

-- 6. Import Staging
CREATE TABLE "ImportRun" (
  "id" UUID PRIMARY KEY,
  "sourceFile" TEXT NOT NULL,
  "fileHash" TEXT NOT NULL,
  "mode" "ImportMode" NOT NULL,
  "status" "ImportRunStatus" NOT NULL DEFAULT 'STAGED',
  "totalRows" INTEGER NOT NULL DEFAULT 0,
  "acceptedRows" INTEGER NOT NULL DEFAULT 0,
  "reviewRows" INTEGER NOT NULL DEFAULT 0,
  "rejectedRows" INTEGER NOT NULL DEFAULT 0,
  "startedById" UUID,
  "completedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "ImportStagingRow" (
  "id" UUID PRIMARY KEY,
  "importRunId" UUID NOT NULL REFERENCES "ImportRun"("id"),
  "sheetName" TEXT NOT NULL,
  "rowNumber" INTEGER NOT NULL,
  "rawJson" JSONB NOT NULL,
  "validationStatus" "StagingValidationStatus" NOT NULL,
  "errorCodes" TEXT[] NOT NULL DEFAULT '{}',
  "resolvedEntityType" TEXT,
  "resolvedEntityId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);
