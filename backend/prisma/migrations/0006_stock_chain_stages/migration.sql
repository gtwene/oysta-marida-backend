-- Add 3-stage stock chain enums (Sub-store 1 Bulk/Receiving -> Sub-store 2 Processed/Portioned -> Sub-store 3 Operating Units)
DO $$ BEGIN
  CREATE TYPE "StockStage" AS ENUM ('SUB_STORE_1_BULK', 'SUB_STORE_2_PROCESSED', 'SUB_STORE_3_OPERATING');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "ItemHandlingMode" AS ENUM ('PASS_THROUGH', 'PROCESSED');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

ALTER TABLE "Location" ADD COLUMN IF NOT EXISTS "stockStage" "StockStage" NOT NULL DEFAULT 'SUB_STORE_3_OPERATING';
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "handlingMode" "ItemHandlingMode" NOT NULL DEFAULT 'PASS_THROUGH';

-- Backfill existing locations into the 3 stages
UPDATE "Location"
SET "stockStage" = 'SUB_STORE_1_BULK'
WHERE "code" IN ('CENTRAL-STORE', 'CENTRAL-DRY', 'CENTRAL-COLD')
   OR "locationType" IN ('CENTRAL_STORE', 'COLD_ROOM');

UPDATE "Location"
SET "stockStage" = 'SUB_STORE_3_OPERATING'
WHERE "locationType" IN ('KITCHEN', 'BAR', 'UNIT_STORE', 'HOUSEKEEPING')
  AND "code" <> 'CENTRAL-PROCESSED';

-- Ensure Sub-store 2 (Main Store — Processed & Portioned) exists idempotently
INSERT INTO "Location" ("id", "code", "name", "locationType", "stockStage", "allowNegativeStock", "isActive", "isSample", "createdAt", "updatedAt")
VALUES (gen_random_uuid(), 'CENTRAL-PROCESSED', 'Main Store — Processed & Portioned', 'UNIT_STORE', 'SUB_STORE_2_PROCESSED', false, true, false, NOW(), NOW())
ON CONFLICT ("code") DO UPDATE
  SET "stockStage" = 'SUB_STORE_2_PROCESSED',
      "name" = 'Main Store — Processed & Portioned';

-- Mark common raw protein items as PROCESSED
UPDATE "Item"
SET "handlingMode" = 'PROCESSED'
WHERE "code" IN ('GOAT', 'CHICKEN', 'BEEF', 'TILAPIA', 'GIZZARD');
