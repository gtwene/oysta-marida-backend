-- Re-categorize existing seeded drinks, bar & water items into the 13 standardized Beverage & Bar categories
-- (shared across Sub-store 1, Sub-store 2, and Sub-store 3 alongside the 5 Food & Store categories).

UPDATE "Item"
SET "category" = 'Lagers & Beers'
WHERE "code" IN ('DR-CLUB', 'DR-GUINNESS');

UPDATE "Item"
SET "category" = 'Malts & Sodas'
WHERE "code" IN ('DR-COKE', 'DR-MALTA');

UPDATE "Item"
SET "category" = 'Box & Bottle Juices'
WHERE "code" IN ('OJ', 'PINE-JC');

UPDATE "Item"
SET "category" = 'Cocktail Mixers'
WHERE "code" IN ('TONIC');

UPDATE "Item"
SET "category" = 'Spirits & Liquers'
WHERE "code" IN ('GIN', 'VODKA', 'RUM', 'DR-JWB', 'DR-BITTERS');

UPDATE "Item"
SET "category" = 'Wines'
WHERE "code" IN ('DR-WINE-HSE', 'DR-WINE-ROB');

UPDATE "Item"
SET "category" = 'Bottled Water'
WHERE "code" IN ('WATER-500');
