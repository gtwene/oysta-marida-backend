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

function slugSupplierCode(name: string): string {
  const slug = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  return `SUP-${slug}`;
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
    const grn = wb.getWorksheet("GRN")!;

    const creditGrns: Array<{
      refNo: string;
      supplierName: string;
      invoiceDate: Date;
      dueDate: Date;
      grossPayable: string;
      hasInvoice: boolean;
    }> = [];

    grn.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 5) return;
      const refNo = String(cellVal(row.getCell(2)) ?? "").trim();
      const supName = String(cellVal(row.getCell(3)) ?? "").trim();
      const val = cellVal(row.getCell(12));
      const invObtained = String(cellVal(row.getCell(14)) ?? "").trim().toUpperCase() === "Y";
      const isCashBuy = String(cellVal(row.getCell(15)) ?? "").trim().toUpperCase() === "Y";
      if (!refNo || !supName || typeof val !== "number" || val <= 0 || isCashBuy) return;

      const rawDate = cellVal(row.getCell(1));
      const invDate =
        rawDate instanceof Date
          ? new Date(Date.UTC(rawDate.getUTCFullYear(), rawDate.getUTCMonth(), rawDate.getUTCDate()))
          : new Date("2026-12-01T00:00:00.000Z");
      const dueDate = new Date(invDate.getTime() + 14 * 86400 * 1000);

      creditGrns.push({
        refNo,
        supplierName: supName,
        invoiceDate: invDate,
        dueDate,
        grossPayable: new Prisma.Decimal(String(val)).toFixed(4),
        hasInvoice: invObtained,
      });
    });

    const suppliers = await prisma.supplier.findMany();
    const supByCode = new Map(suppliers.map((s) => [s.code, s]));
    const supByName = new Map(suppliers.map((s) => [s.name.toLowerCase(), s]));
    const existingInvoices = await prisma.supplierInvoice.findMany({
      select: { supplierId: true, invoiceNumber: true },
    });
    const invKeys = new Set(existingInvoices.map((i) => `${i.supplierId}::${i.invoiceNumber}`));

    let created = 0;
    let skipped = 0;
    const toCreate: Prisma.SupplierInvoiceCreateManyInput[] = [];

    for (const g of creditGrns) {
      let sup = supByName.get(g.supplierName.toLowerCase()) ?? supByCode.get(slugSupplierCode(g.supplierName));
      if (!sup) {
        sup = await prisma.supplier.create({
          data: {
            id: crypto.randomUUID(),
            code: slugSupplierCode(g.supplierName),
            name: g.supplierName,
            paymentTerms: "CREDIT",
            creditDays: 14,
            isActive: true,
            isSample: true,
          },
        });
        supByCode.set(sup.code, sup);
        supByName.set(sup.name.toLowerCase(), sup);
      }

      const invoiceNumber = `INV-${g.refNo}`;
      const key = `${sup.id}::${invoiceNumber}`;
      if (invKeys.has(key)) {
        skipped += 1;
        continue;
      }

      toCreate.push({
        id: crypto.randomUUID(),
        supplierId: sup.id,
        invoiceNumber,
        invoiceDate: g.invoiceDate,
        dueDate: g.dueDate,
        grossPayable: g.grossPayable,
        status: g.hasInvoice ? "APPROVED_OUTSTANDING" : "PENDING_VALIDATION",
      });
      invKeys.add(key);
      created += 1;
    }

    if (toCreate.length > 0) {
      await prisma.supplierInvoice.createMany({ data: toCreate });
    }

    console.log(`FINANCE_INVOICES_OK db=${dbName} creditGrns=${creditGrns.length} created=${created} skipped=${skipped}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
