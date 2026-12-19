-- Standardize Main Store (Sub-store 1 & Sub-store 2) categories:
-- 1. Dry Foods  2. Fresh Produce  3. Frozen Foods  4. Packaging  5. Fuels
-- Drinks, Bar, and Amenities are preserved as-is.

UPDATE "Item"
SET "category" = 'Dry Foods'
WHERE LOWER("category") IN ('dry goods', 'dry foods', 'spices', 'spices & seasoning', 'bakery');

UPDATE "Item"
SET "category" = 'Fresh Produce'
WHERE LOWER("category") IN ('fresh produce', 'vegetables & produce', 'dairy');

UPDATE "Item"
SET "category" = 'Frozen Foods'
WHERE LOWER("category") IN ('protein', 'meat & poultry', 'meat', 'poultry', 'seafood & fish', 'frozen foods');

UPDATE "Item"
SET "category" = 'Packaging'
WHERE LOWER("category") = 'packaging';

UPDATE "Item"
SET "category" = 'Fuels'
WHERE LOWER("category") IN ('fuel', 'fuels');
