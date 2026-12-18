-- OYSTA-Marida Platform — R2 Sales, Planning, Production, Reconciliation & Alerts

CREATE TYPE "DemandSource" AS ENUM ('FORECAST', 'CONFIRMED_CATERING', 'EVENT', 'BREAKFAST', 'SPECIAL_ORDER');
CREATE TYPE "DemandStatus" AS ENUM ('DRAFT', 'CONFIRMED', 'RESERVED', 'ISSUED', 'FULFILLED', 'CANCELLED');
CREATE TYPE "SalesAccountingMode" AS ENUM ('STANDARD', 'PACK_LEVEL', 'COMPONENT_LEVEL');
CREATE TYPE "SalesReportStatus" AS ENUM ('DRAFT', 'POSTED', 'LOCKED');
CREATE TYPE "MenuClass" AS ENUM ('STAR', 'PLOWHORSE', 'PUZZLE', 'DOG');

CREATE TABLE "DemandLine" (
  "id" UUID PRIMARY KEY,
  "businessDate" DATE NOT NULL,
  "shift" TEXT NOT NULL DEFAULT 'ALL',
  "outletId" UUID NOT NULL REFERENCES "Outlet"("id"),
  "productId" UUID NOT NULL REFERENCES "Product"("id"),
  "plannedQty" DECIMAL(18,6) NOT NULL CHECK ("plannedQty" > 0),
  "source" "DemandSource" NOT NULL DEFAULT 'FORECAST',
  "priority" INTEGER NOT NULL DEFAULT 2,
  "status" "DemandStatus" NOT NULL DEFAULT 'DRAFT',
  "refType" TEXT,
  "refId" UUID,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "Reservation" (
  "id" UUID PRIMARY KEY,
  "demandLineId" UUID NOT NULL REFERENCES "DemandLine"("id"),
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "reservedQty" DECIMAL(18,6) NOT NULL CHECK ("reservedQty" > 0),
  "fulfilledQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);
CREATE INDEX "idx_reservation_item_loc_status" ON "Reservation" ("itemId", "locationId", "status");

CREATE TABLE "ProductionBatch" (
  "id" UUID PRIMARY KEY,
  "batchNumber" TEXT NOT NULL UNIQUE,
  "requestId" TEXT NOT NULL UNIQUE,
  "businessDate" DATE NOT NULL,
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "recipeVersionId" UUID NOT NULL REFERENCES "RecipeVersion"("id"),
  "plannedBatches" DECIMAL(18,6) NOT NULL,
  "actualOutputQty" DECIMAL(18,6) NOT NULL,
  "rejectQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "leftoverQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "recordedById" UUID NOT NULL,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "SalesReport" (
  "id" UUID PRIMARY KEY,
  "requestId" TEXT NOT NULL UNIQUE,
  "outletId" UUID NOT NULL REFERENCES "Outlet"("id"),
  "businessDate" DATE NOT NULL,
  "shift" TEXT NOT NULL DEFAULT 'ALL',
  "channel" TEXT NOT NULL DEFAULT 'ALL',
  "reportRef" TEXT NOT NULL,
  "accountingMode" "SalesAccountingMode" NOT NULL DEFAULT 'STANDARD',
  "reportedTotal" DECIMAL(18,4) NOT NULL,
  "status" "SalesReportStatus" NOT NULL DEFAULT 'DRAFT',
  "submittedById" UUID NOT NULL,
  "postedAt" TIMESTAMPTZ,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID,
  UNIQUE ("outletId", "businessDate", "shift", "channel", "reportRef")
);

CREATE TABLE "SalesReportLine" (
  "id" UUID PRIMARY KEY,
  "salesReportId" UUID NOT NULL REFERENCES "SalesReport"("id"),
  "variantId" UUID NOT NULL REFERENCES "ProductVariant"("id"),
  "quantitySold" DECIMAL(18,6) NOT NULL,
  "discountAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "returnAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "voidAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "compAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "taxAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "netRevenue" DECIMAL(18,4) NOT NULL,
  "recipeVersionId" UUID,
  "frozenUnitCost" DECIMAL(18,8),
  "frozenTotalCost" DECIMAL(18,4),
  "isUncosted" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "PotRecord" (
  "id" UUID PRIMARY KEY,
  "businessDate" DATE NOT NULL,
  "outletId" UUID NOT NULL REFERENCES "Outlet"("id"),
  "recipeVersionId" UUID NOT NULL REFERENCES "RecipeVersion"("id"),
  "batchesCooked" DECIMAL(18,6) NOT NULL,
  "expectedPortions" DECIMAL(18,6) NOT NULL,
  "actualPortions" DECIMAL(18,6) NOT NULL,
  "yieldPct" DECIMAL(6,2) NOT NULL,
  "isFlagged" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "AlertEvent" (
  "id" UUID PRIMARY KEY,
  "alertType" TEXT NOT NULL,
  "severity" TEXT NOT NULL DEFAULT 'WARNING',
  "outletId" UUID REFERENCES "Outlet"("id"),
  "title" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "entityType" TEXT,
  "entityId" UUID,
  "isRead" BOOLEAN NOT NULL DEFAULT false,
  "resolvedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);
