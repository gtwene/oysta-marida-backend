-- OYSTA-Marida Platform — R3 Specialised Units & Finance

CREATE TYPE "CateringStatus" AS ENUM ('DRAFT', 'CONFIRMED', 'RESERVED', 'FULFILLED', 'POSTED_TO_SALES', 'CANCELLED');
CREATE TYPE "CabinDriver" AS ENUM ('PER_ARRIVAL', 'PER_GUEST', 'PER_OCCUPIED_NIGHT');
CREATE TYPE "InvoiceStatus" AS ENUM ('PENDING_VALIDATION', 'APPROVED_OUTSTANDING', 'PART_PAID', 'PAID', 'DISPUTED', 'CANCELLED');
CREATE TYPE "PeriodStatus" AS ENUM ('OPEN', 'CLOSING', 'CERTIFIED_LOCKED');

CREATE TABLE "HoochPourRule" (
  "id" UUID PRIMARY KEY,
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "productId" UUID REFERENCES "Product"("id"),
  "bottleMl" DECIMAL(18,6) NOT NULL CHECK ("bottleMl" > 0),
  "pourMl" DECIMAL(18,6) NOT NULL CHECK ("pourMl" > 0),
  "expectedLossPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "BarOpenBottle" (
  "id" UUID PRIMARY KEY,
  "locationId" UUID NOT NULL REFERENCES "Location"("id"),
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "bottleLabel" TEXT NOT NULL,
  "measuredMl" DECIMAL(18,6) NOT NULL CHECK ("measuredMl" >= 0),
  "measuredAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "measuredById" UUID NOT NULL,
  "isClosed" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "CateringOrder" (
  "id" UUID PRIMARY KEY,
  "orderNumber" TEXT NOT NULL UNIQUE,
  "clientName" TEXT NOT NULL,
  "serviceDate" DATE NOT NULL,
  "confirmedHeads" INTEGER NOT NULL CHECK ("confirmedHeads" > 0),
  "perHeadNetPrice" DECIMAL(18,4) NOT NULL,
  "directCost" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "status" "CateringStatus" NOT NULL DEFAULT 'DRAFT',
  "salesReportId" UUID REFERENCES "SalesReport"("id"),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "CabinAmenityPolicy" (
  "id" UUID PRIMARY KEY,
  "roomType" TEXT NOT NULL,
  "itemId" UUID NOT NULL REFERENCES "Item"("id"),
  "driver" "CabinDriver" NOT NULL,
  "qtyPerDriver" DECIMAL(18,6) NOT NULL CHECK ("qtyPerDriver" > 0),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "SupplierInvoice" (
  "id" UUID PRIMARY KEY,
  "supplierId" UUID NOT NULL REFERENCES "Supplier"("id"),
  "invoiceNumber" TEXT NOT NULL,
  "purchaseOrderId" UUID REFERENCES "PurchaseOrder"("id"),
  "invoiceDate" DATE NOT NULL,
  "dueDate" DATE NOT NULL,
  "grossPayable" DECIMAL(18,4) NOT NULL CHECK ("grossPayable" > 0),
  "allocatedPaid" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "appliedCredit" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "status" "InvoiceStatus" NOT NULL DEFAULT 'PENDING_VALIDATION',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID,
  UNIQUE ("supplierId", "invoiceNumber")
);

CREATE TABLE "SupplierPayment" (
  "id" UUID PRIMARY KEY,
  "paymentRef" TEXT NOT NULL UNIQUE,
  "supplierId" UUID NOT NULL REFERENCES "Supplier"("id"),
  "paymentDate" DATE NOT NULL,
  "amount" DECIMAL(18,4) NOT NULL CHECK ("amount" > 0),
  "method" TEXT NOT NULL,
  "approvedById" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "PaymentAllocation" (
  "id" UUID PRIMARY KEY,
  "supplierPaymentId" UUID NOT NULL REFERENCES "SupplierPayment"("id"),
  "supplierInvoiceId" UUID NOT NULL REFERENCES "SupplierInvoice"("id"),
  "allocatedAmount" DECIMAL(18,4) NOT NULL CHECK ("allocatedAmount" > 0),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);

CREATE TABLE "PeriodClose" (
  "id" UUID PRIMARY KEY,
  "outletId" UUID REFERENCES "Outlet"("id"),
  "periodStart" DATE NOT NULL,
  "periodEnd" DATE NOT NULL,
  "status" "PeriodStatus" NOT NULL DEFAULT 'OPEN',
  "actualCogs" DECIMAL(18,4),
  "standardCogs" DECIMAL(18,4),
  "netSales" DECIMAL(18,4),
  "certifiedById" UUID,
  "certifiedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdById" UUID
);
