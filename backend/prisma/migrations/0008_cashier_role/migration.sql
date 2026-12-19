-- Add CASHIER role and availability:read permission for front-of-house food/drink availability verification

INSERT INTO "Permission" ("id", "code", "description", "createdAt", "updatedAt")
VALUES (gen_random_uuid(), 'availability:read', 'availability:read', NOW(), NOW())
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "Role" ("id", "code", "name", "description", "isActive", "createdAt", "updatedAt")
VALUES (
  gen_random_uuid(),
  'CASHIER',
  'Cashier / Front-of-House',
  'Verify menu & ingredient stock availability, submit POS sales, and log confirmed stockouts',
  true,
  NOW(),
  NOW()
)
ON CONFLICT ("code") DO NOTHING;

-- Grant availability:read to all operational and management roles
INSERT INTO "RolePermission" ("roleId", "permissionId", "createdAt")
SELECT r."id", p."id", NOW()
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r."code" IN (
  'ADMIN',
  'CEO',
  'COO',
  'FINANCE',
  'COSTING_ADMIN',
  'PROCUREMENT',
  'STOREKEEPER',
  'OUTLET_SUPERVISOR',
  'CHEF',
  'BAR_ATTENDANT',
  'HOUSEKEEPING',
  'CASHIER',
  'AUDITOR'
)
  AND p."code" = 'availability:read'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Grant sales:create and stockouts:create to CASHIER
INSERT INTO "RolePermission" ("roleId", "permissionId", "createdAt")
SELECT r."id", p."id", NOW()
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r."code" = 'CASHIER'
  AND p."code" IN ('sales:create', 'stockouts:create')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
