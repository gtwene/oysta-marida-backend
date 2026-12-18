-- OYSTA-Marida Platform — R1b MVP Migration (additive on top of 0001_r1a_init)

CREATE TYPE "CostStatus" AS ENUM ('UNVERIFIED', 'APPROVED', 'SUPERSEDED');
CREATE TYPE "RecipeType" AS ENUM ('BATCH', 'DISH', 'BEVERAGE');
CREATE TYPE "RecipeStatus" AS ENUM ('DRAFT_SAMPLE', 'DRAFT', 'SUBMITTED', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "StockMode" AS ENUM ('RAW_CONSUMPTION', 'STOCKED_INTERMEDIATE', 'STOCKED_FINISHED');
CREATE TYPE "ReorderProposalStatus" AS ENUM ('OPEN', 'CONVERTED', 'DEFERRED', 'CANCELLED');
CREATE TYPE "RequisitionStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CONVERTED');
CREATE TYPE "PurchaseOrderStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED_PENDING_CLEARANCE', 'RELEASED', 'PART_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED');
CREATE TYPE "FundingStatus" AS ENUM ('NOT_REQUIRED', 'REQUESTED', 'APPROVED', 'HELD', 'RELEASED', 'RECONCILED');
CREATE TYPE "WasteType" AS ENUM ('PREP_LOSS', 'SPOILAGE', 'BREAKAGE', 'REJECT', 'EXPIRED', 'COMP');

CREATE TABLE "CostVersion" (
  "id" UUID PRIMARY KEY,
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "unitCostPerBase" DECIMAL(18,8) NOT NULL CHECK ("unitCostPerBase" >= 0),
  "currency" TEXT NOT NULL DEFAULT 'GHS',
  "effectiveFrom" DATE NOT NULL,
  "source" TEXT NOT NULL,
  "status" "CostStatus" NOT NULL DEFAULT 'UNVERIFIED',
  "approvedById" UUID,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);
CREATE INDEX "idx_cost_version_item_date" ON "CostVersion" ("itemId", "effectiveFrom");

CREATE TABLE "YieldRecord" (
  "id" UUID PRIMARY KEY,
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "asPurchasedQty" DECIMAL(18,6) NOT NULL CHECK ("asPurchasedQty" > 0),
  "trimLossQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "cookingLossQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "yieldFraction" DECIMAL(10,6) NOT NULL CHECK ("yieldFraction" > 0 AND "yieldFraction" <= 1),
  "effectiveFrom" DATE NOT NULL,
  "source" TEXT NOT NULL,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);
CREATE INDEX "idx_yield_item_date" ON "YieldRecord" ("itemId", "effectiveFrom");

CREATE TABLE "Product" (
  "id" UUID PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "outletId" UUID NOT NULL REFERENCES "Outlet"("id"),
  "name" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "saleUnit" TEXT NOT NULL DEFAULT 'portion',
  "stockMode" "StockMode" NOT NULL DEFAULT 'RAW_CONSUMPTION',
  "isSellable" BOOLEAN NOT NULL DEFAULT true,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "ProductVariant" (
  "id" UUID PRIMARY KEY,
  "productId" UUID NOT NULL REFERENCES "Product"("id"),
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "channel" TEXT NOT NULL DEFAULT 'ALL',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "ProductPriceVersion" (
  "id" UUID PRIMARY KEY,
  "variantId" UUID NOT NULL REFERENCES "ProductVariant"("id"),
  "grossPrice" DECIMAL(18,4) NOT NULL,
  "netPrice" DECIMAL(18,4) NOT NULL,
  "effectiveFrom" DATE NOT NULL,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);
CREATE INDEX "idx_price_variant_date" ON "ProductPriceVersion" ("variantId", "effectiveFrom");

CREATE TABLE "TaxRule" (
  "id" UUID PRIMARY KEY,
  "outletId" UUID NOT NULL REFERENCES "Outlet"("id"),
  "name" TEXT NOT NULL,
  "ratePct" DECIMAL(6,4) NOT NULL,
  "isInclusive" BOOLEAN NOT NULL DEFAULT true,
  "effectiveFrom" DATE NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "Recipe" (
  "id" UUID PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "recipeType" "RecipeType" NOT NULL DEFAULT 'DISH',
  "productId" UUID REFERENCES "Product"("id"),
  "outletId" UUID REFERENCES "Outlet"("id"),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "RecipeVersion" (
  "id" UUID PRIMARY KEY,
  "recipeId" UUID NOT NULL REFERENCES "Recipe"("id"),
  "versionNumber" INTEGER NOT NULL,
  "status" "RecipeStatus" NOT NULL DEFAULT 'DRAFT',
  "effectiveFrom" DATE NOT NULL,
  "batchYieldQty" DECIMAL(18,6) NOT NULL CHECK ("batchYieldQty" > 0),
  "batchYieldUnit" TEXT NOT NULL,
  "portionSizeQty" DECIMAL(18,6) NOT NULL DEFAULT 1,
  "saleableUnits" DECIMAL(18,6) NOT NULL DEFAULT 1 CHECK ("saleableUnits" > 0),
  "notes" TEXT,
  "approvedById" UUID,
  "publishedAt" TIMESTAMPTZ,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "importRunId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID,
  UNIQUE ("recipeId", "versionNumber")
);

CREATE TABLE "RecipeLine" (
  "id" UUID PRIMARY KEY,
  "recipeVersionId" UUID NOT NULL REFERENCES "RecipeVersion"("id"),
  "itemId" UUID REFERENCES "Item"("id"),
  "subRecipeId" UUID REFERENCES "Recipe"("id"),
  "quantity" DECIMAL(18,6) NOT NULL CHECK ("quantity" > 0),
  "unit" TEXT NOT NULL,
  "isEdibleQty" BOOLEAN NOT NULL DEFAULT false,
  "prepYieldFraction" DECIMAL(10,6) NOT NULL DEFAULT 1 CHECK ("prepYieldFraction" > 0 AND "prepYieldFraction" <= 1),
  "isPackaging" BOOLEAN NOT NULL DEFAULT false,
  "isOptionalGarnish" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID,
  CHECK (("itemId" IS NOT NULL AND "subRecipeId" IS NULL) OR ("itemId" IS NULL AND "subRecipeId" IS NOT NULL))
);

CREATE TABLE "ReorderProposal" (
  "id" UUID PRIMARY KEY,
  "proposalNumber" TEXT NOT NULL UNIQUE,
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "supplierId" UUID REFERENCES "Supplier"("id"),
  "freeQty" DECIMAL(18,6) NOT NULL,
  "projectedFreeQty" DECIMAL(18,6) NOT NULL,
  "recommendedQty" DECIMAL(18,6) NOT NULL,
  "neededByDate" DATE NOT NULL,
  "status" "ReorderProposalStatus" NOT NULL DEFAULT 'OPEN',
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "PurchaseRequisition" (
  "id" UUID PRIMARY KEY,
  "requisitionNumber" TEXT NOT NULL UNIQUE,
  "requestId" TEXT NOT NULL UNIQUE,
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "neededByDate" DATE NOT NULL,
  "status" "RequisitionStatus" NOT NULL DEFAULT 'DRAFT',
  "reason" TEXT,
  "requestedById" UUID NOT NULL,
  "approvedById" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "PurchaseRequisitionLine" (
  "id" UUID PRIMARY KEY,
  "requisitionId" UUID NOT NULL REFERENCES "PurchaseRequisition"("id"),
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "requestedQty" DECIMAL(18,6) NOT NULL CHECK ("requestedQty" > 0),
  "unit" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "PurchaseOrder" (
  "id" UUID PRIMARY KEY,
  "poNumber" TEXT NOT NULL UNIQUE,
  "requestId" TEXT NOT NULL UNIQUE,
  "supplierId" UUID NOT NULL REFERENCES "Supplier"("id"),
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "paymentTerms" "PaymentTerms" NOT NULL DEFAULT 'CASH',
  "poStatus" "PurchaseOrderStatus" NOT NULL DEFAULT 'DRAFT',
  "fundingStatus" "FundingStatus" NOT NULL DEFAULT 'REQUESTED',
  "totalNetAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "expectedDate" DATE,
  "approvedById" UUID,
  "clearedById" UUID,
  "releasedAt" TIMESTAMPTZ,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "PurchaseOrderLine" (
  "id" UUID PRIMARY KEY,
  "purchaseOrderId" UUID NOT NULL REFERENCES "PurchaseOrder"("id"),
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "packConversionId" UUID REFERENCES "PackConversion"("id"),
  "orderedQty" DECIMAL(18,6) NOT NULL CHECK ("orderedQty" > 0),
  "receivedQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
  "unitPrice" DECIMAL(18,4) NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "WasteEvent" (
  "id" UUID PRIMARY KEY,
  "requestId" TEXT NOT NULL UNIQUE,
  "businessDate" DATE NOT NULL,
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "lotId" UUID REFERENCES "StockLot"("id"),
  "baseQty" DECIMAL(18,6) NOT NULL CHECK ("baseQty" > 0),
  "wasteType" "WasteType" NOT NULL,
  "reason" TEXT NOT NULL,
  "recordedById" UUID NOT NULL,
  "approvedById" UUID,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);
