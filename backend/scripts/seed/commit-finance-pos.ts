import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const SOURCE_DIR = path.join(REPO_ROOT, "docs/source");
const OUT_DIR = path.join(REPO_ROOT, "docs/seed");

function assertGuards(): string {
  if (process.env.NODE_ENV === "production") {
    throw new Error("GUARD: Sample seed is forbidden in NODE_ENV=production");
  }
  if (process.env.SEED_ALLOW_SAMPLE !== "true") {
    throw new Error("GUARD: Set SEED_ALLOW_SAMPLE=true to run sample seed");
  }
  const idx = process.argv.indexOf("--confirm-db");
  const confirmDb = idx >= 0 ? process.argv[idx + 1] : undefined;
  const dbUrl = process.env.DATABASE_URL ?? "";
  const urlDb = dbUrl.split("/").pop()?.split("?")[0] ?? "";
  if (!confirmDb || confirmDb !== urlDb) {
    throw new Error(`GUARD: --confirm-db "${confirmDb ?? ""}" does not match target database "${urlDb}"`);
  }
  return urlDb;
}

function sha256File(filePath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function verifySourceHashes(): void {
  const hashesPath = path.join(OUT_DIR, "hashes.json");
  const expected = JSON.parse(fs.readFileSync(hashesPath, "utf8")) as Record<string, string>;
  for (const [file, expHash] of Object.entries(expected)) {
    const actual = sha256File(path.join(SOURCE_DIR, file));
    if (actual !== expHash) throw new Error(`HASH MISMATCH for ${file}`);
  }
}

function cellVal(cell: ExcelJS.Cell): unknown {
  if (cell.type === ExcelJS.ValueType.Formula) {
    return (cell.value as ExcelJS.CellFormulaValue).result ?? null;
  }
  return cell.value;
}

async function main() {
  const dbName = assertGuards();
  verifySourceHashes();

  const rawUrl = process.env.DATABASE_URL ?? "";
  const dbUrl = rawUrl.includes("connect_timeout")
    ? rawUrl
    : `${rawUrl}${rawUrl.includes("?") ? "&" : "?"}connect_timeout=30&pool_timeout=30`;
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });

  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(SOURCE_DIR, "OYSTA Stock and Purchasing Control.xlsx"));
    const os = wb.getWorksheet("Order Sheet")!;

    interface OrderLineInput {
      itemCode: string;
      supplierName: string;
      suggestedPurchUnits: number;
      unitPrice: number;
      packName: string;
    }

    const bySupplier = new Map<string, OrderLineInput[]>();
    os.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 5) return;
      const itemCode = String(cellVal(row.getCell(1)) ?? "").trim();
      const supplierName = String(cellVal(row.getCell(3)) ?? "").trim();
      const suggestedUnits = Number(cellVal(row.getCell(12)) ?? 0);
      const packName = String(cellVal(row.getCell(13)) ?? "").trim();
      const unitPrice = Number(cellVal(row.getCell(14)) ?? 0);
      if (!itemCode || !supplierName || !Number.isFinite(suggestedUnits) || suggestedUnits <= 0) return;

      const arr = bySupplier.get(supplierName) ?? [];
      arr.push({ itemCode, supplierName, suggestedPurchUnits: suggestedUnits, unitPrice, packName });
      bySupplier.set(supplierName, arr);
    });

    const [centralStore, suppliers, items, packs, existingPos] = await Promise.all([
      prisma.location.findUnique({ where: { code: "CENTRAL-STORE" } }),
      prisma.supplier.findMany(),
      prisma.item.findMany({ where: { isSample: true } }),
      prisma.packConversion.findMany({ where: { isSample: true } }),
      prisma.purchaseOrder.findMany({ where: { isSample: true }, select: { poNumber: true } }),
    ]);

    if (!centralStore) throw new Error("CENTRAL-STORE not found");
    const supByName = new Map(suppliers.map((s) => [s.name.toLowerCase(), s]));
    const itemByCode = new Map(items.map((i) => [i.code, i]));
    const packByKey = new Map(packs.map((p) => [`${p.itemId}::${p.packName}`, p]));
    const existingNums = new Set(existingPos.map((p) => p.poNumber));

    let createdPos = 0;
    let idx = 0;

    for (const [supName, lines] of Array.from(bySupplier.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
      idx += 1;
      const poNumber = `PO-SAMPLE-${String(idx).padStart(3, "0")}`;
      if (existingNums.has(poNumber)) continue;

      const sup = supByName.get(supName.toLowerCase());
      if (!sup) continue;

      const totalNet = lines.reduce(
        (acc, l) => acc.plus(new Prisma.Decimal(l.suggestedPurchUnits).mul(l.unitPrice)),
        new Prisma.Decimal(0),
      );

      const poId = crypto.randomUUID();
      const poLines: Prisma.PurchaseOrderLineCreateManyInput[] = [];
      for (const l of lines) {
        const item = itemByCode.get(l.itemCode);
        if (!item) continue;
        const pack = packByKey.get(`${item.id}::${l.packName}`);
        poLines.push({
          id: crypto.randomUUID(),
          purchaseOrderId: poId,
          itemId: item.id,
          packConversionId: pack?.id ?? null,
          orderedQty: new Prisma.Decimal(l.suggestedPurchUnits).toFixed(6),
          unitPrice: new Prisma.Decimal(l.unitPrice).toFixed(4),
        });
      }

      if (poLines.length === 0) continue;

      await prisma.$transaction(async (tx) => {
        await tx.purchaseOrder.create({
          data: {
            id: poId,
            poNumber,
            requestId: `SEED-${poNumber}`,
            supplierId: sup.id,
            locationId: centralStore.id,
            paymentTerms: sup.paymentTerms,
            poStatus: "APPROVED",
            fundingStatus: "REQUESTED",
            totalNetAmount: totalNet.toFixed(4),
            expectedDate: new Date("2026-12-10T00:00:00.000Z"),
            isSample: true,
          },
        });
        await tx.purchaseOrderLine.createMany({ data: poLines });
      });
      createdPos += 1;
    }

    console.log(`FINANCE_POS_OK db=${dbName} suppliers=${bySupplier.size} createdPos=${createdPos}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
