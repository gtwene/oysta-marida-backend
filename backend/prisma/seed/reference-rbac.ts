import crypto from "node:crypto";
import { prisma } from "../../src/lib/prisma.js";
import { hashSecret } from "../../src/modules/auth/auth.service.js";

const PERMISSIONS = [
  "*",
  "admin:users",
  "audit:read",
  "approvals:read",
  "approvals:decide",
  "masters:write",
  "receipts:create",
  "transfers:create",
  "counts:create",
  "counts:approve",
  "stockouts:create",
  "recipes:write",
  "recipes:approve",
  "purchasing:create",
  "purchasing:approve",
  "finance:clear",
  "waste:create",
  "waste:approve",
  "sales:create",
  "reports:read",
  "reports:export",
  "availability:read",
];

const ROLES: Array<{ code: string; name: string; permissions: string[] }> = [
  { code: "ADMIN", name: "Super Admin", permissions: ["*"] },
  { code: "CEO", name: "CEO / Managing Director", permissions: ["reports:read", "reports:export", "approvals:read", "approvals:decide", "audit:read", "purchasing:approve", "availability:read"] },
  { code: "COO", name: "COO / GM Operations", permissions: ["reports:read", "reports:export", "approvals:read", "approvals:decide", "counts:approve", "purchasing:approve", "waste:approve", "availability:read"] },
  { code: "FINANCE", name: "Finance / Accounts", permissions: ["reports:read", "reports:export", "approvals:read", "approvals:decide", "counts:approve", "finance:clear", "audit:read", "availability:read"] },
  { code: "COSTING_ADMIN", name: "Costing Administrator", permissions: ["masters:write", "recipes:write", "recipes:approve", "reports:read", "availability:read"] },
  { code: "PROCUREMENT", name: "Procurement / Buyer", permissions: ["purchasing:create", "receipts:create", "reports:read", "availability:read"] },
  { code: "STOREKEEPER", name: "Storekeeper", permissions: ["masters:write", "receipts:create", "transfers:create", "counts:create", "stockouts:create", "waste:create", "availability:read"] },
  { code: "OUTLET_SUPERVISOR", name: "Outlet Supervisor", permissions: ["transfers:create", "counts:create", "stockouts:create", "waste:create", "sales:create", "availability:read"] },
  { code: "CHEF", name: "Head Chef / Kitchen Lead", permissions: ["recipes:write", "transfers:create", "waste:create", "stockouts:create", "availability:read"] },
  { code: "BAR_ATTENDANT", name: "Bar Attendant (Hooch)", permissions: ["counts:create", "sales:create", "stockouts:create", "waste:create", "availability:read"] },
  { code: "HOUSEKEEPING", name: "Housekeeping Lead (Cabins)", permissions: ["counts:create", "stockouts:create", "availability:read"] },
  { code: "CASHIER", name: "Cashier / Front-of-House", permissions: ["availability:read", "sales:create", "stockouts:create"] },
  { code: "AUDITOR", name: "Auditor / Board (Read-Only)", permissions: ["reports:read", "audit:read", "availability:read"] },
];

async function main() {
  console.log("Seeding reference RBAC roles, permissions, outlets & Super Admin...");

  const permMap = new Map<string, string>();
  for (const code of PERMISSIONS) {
    const p = await prisma.permission.upsert({
      where: { code },
      update: {},
      create: { id: crypto.randomUUID(), code, description: code },
    });
    permMap.set(code, p.id);
  }

  let adminRoleId = "";
  for (const r of ROLES) {
    const role = await prisma.role.upsert({
      where: { code: r.code },
      update: { name: r.name },
      create: { id: crypto.randomUUID(), code: r.code, name: r.name },
    });
    if (r.code === "ADMIN") adminRoleId = role.id;

    for (const pCode of r.permissions) {
      const permissionId = permMap.get(pCode);
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  // Bootstrap Super Admin if not present
  const adminPassword = process.env.SUPER_ADMIN_PASSWORD ?? "ChangeMe!Oysta2027";
  const existingAdmin = await prisma.user.findUnique({ where: { username: "superadmin" } });
  if (!existingAdmin) {
    await prisma.user.create({
      data: {
        id: crypto.randomUUID(),
        username: "superadmin",
        email: "admin@oystamarida.com",
        fullName: "OYSTA Super Admin",
        passwordHash: await hashSecret(adminPassword),
        roles: { create: [{ roleId: adminRoleId }] },
      },
    });
    console.log("Created bootstrap user: superadmin (email: admin@oystamarida.com)");
  }

  // Reference 8 business units (DEC-001: HOOCH rolls up to TAY) + Central Stores
  const tay = await prisma.outlet.upsert({
    where: { code: "TAY" },
    update: {},
    create: { id: crypto.randomUUID(), code: "TAY", name: "Tayiba", pricingMethod: "COST_PLUS", targetCostPct: "55", packagingRule: "TAKEAWAY_ONLY" },
  });

  const units = [
    { code: "MAG", name: "Magajia", pricingMethod: "PRICE_LED" as const, targetCostPct: "35", packagingRule: "PER_PACK" as const },
    { code: "HWK", name: "Hot Wok", pricingMethod: "COST_PLUS" as const, targetCostPct: "50", packagingRule: "ALWAYS" as const },
    { code: "CAT", name: "Corporate Catering", pricingMethod: "PER_HEAD_QUOTE" as const, targetCostPct: "40", packagingRule: "ALWAYS" as const },
    { code: "PRZ", name: "Papa Razze", pricingMethod: "COST_PLUS" as const, targetCostPct: "55", packagingRule: "ALWAYS" as const },
    { code: "SUY", name: "Suya Supreme", pricingMethod: "PRICE_LED" as const, targetCostPct: "45", packagingRule: "ALWAYS" as const },
    { code: "PCB", name: "Premier Cabins", pricingMethod: "COST_PER_NIGHT" as const, targetCostPct: "0", packagingRule: "NONE" as const },
    { code: "HOOCH", name: "Hooch Bar & Cocktails", pricingMethod: "COST_PLUS" as const, targetCostPct: "35", packagingRule: "NONE" as const, parentOutletId: tay.id },
  ];

  const outletIdByCode = new Map<string, string>([["TAY", tay.id]]);
  for (const u of units) {
    const created = await prisma.outlet.upsert({
      where: { code: u.code },
      update: {},
      create: { id: crypto.randomUUID(), ...u },
    });
    outletIdByCode.set(u.code, created.id);
  }

  const locations = [
    { code: "CENTRAL-STORE", name: "Central Stores", locationType: "CENTRAL_STORE" as const, stockStage: "SUB_STORE_1_BULK" as const, outletId: null },
    { code: "CENTRAL-DRY", name: "Central Dry Store", locationType: "CENTRAL_STORE" as const, stockStage: "SUB_STORE_1_BULK" as const, outletId: null },
    { code: "CENTRAL-COLD", name: "Central Cold Room", locationType: "COLD_ROOM" as const, stockStage: "SUB_STORE_1_BULK" as const, outletId: null },
    { code: "CENTRAL-PROCESSED", name: "Main Store — Processed & Portioned", locationType: "UNIT_STORE" as const, stockStage: "SUB_STORE_2_PROCESSED" as const, outletId: null },
    { code: "TAY-KITCHEN", name: "Tayiba Kitchen", locationType: "KITCHEN" as const, stockStage: "SUB_STORE_3_OPERATING" as const, outletId: outletIdByCode.get("TAY") ?? null },
    { code: "HOOCH-BAR", name: "Hooch Bar", locationType: "BAR" as const, stockStage: "SUB_STORE_3_OPERATING" as const, outletId: outletIdByCode.get("HOOCH") ?? null },
    { code: "MAG-UNIT", name: "Magajia Unit Store", locationType: "UNIT_STORE" as const, stockStage: "SUB_STORE_3_OPERATING" as const, outletId: outletIdByCode.get("MAG") ?? null },
    { code: "HWK-KITCHEN", name: "Hot Wok Kitchen", locationType: "KITCHEN" as const, stockStage: "SUB_STORE_3_OPERATING" as const, outletId: outletIdByCode.get("HWK") ?? null },
    { code: "CAT-KITCHEN", name: "Corporate Catering Kitchen", locationType: "KITCHEN" as const, stockStage: "SUB_STORE_3_OPERATING" as const, outletId: outletIdByCode.get("CAT") ?? null },
    { code: "PRZ-BAKERY", name: "Papa Razze Bakery", locationType: "KITCHEN" as const, stockStage: "SUB_STORE_3_OPERATING" as const, outletId: outletIdByCode.get("PRZ") ?? null },
    { code: "SUY-GRILL", name: "Suya Supreme Grill", locationType: "KITCHEN" as const, stockStage: "SUB_STORE_3_OPERATING" as const, outletId: outletIdByCode.get("SUY") ?? null },
    { code: "PCB-HK", name: "Premier Cabins Housekeeping", locationType: "HOUSEKEEPING" as const, stockStage: "SUB_STORE_3_OPERATING" as const, outletId: outletIdByCode.get("PCB") ?? null },
  ];

  for (const loc of locations) {
    await prisma.location.upsert({
      where: { code: loc.code },
      update: { name: loc.name, locationType: loc.locationType, stockStage: loc.stockStage, outletId: loc.outletId },
      create: { id: crypto.randomUUID(), ...loc },
    });
  }

  console.log("Reference RBAC & business units seeded successfully.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
