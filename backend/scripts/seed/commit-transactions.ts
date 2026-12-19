import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import "dotenv/config";
import { Decimal } from "@oysta/shared";
import { Prisma, PrismaClient } from "@prisma/client";
import { postLedgerEntries, type LedgerPostEntry } from "../../src/modules/ledger/ledger.service.js";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const SOURCE_DIR = path.join(REPO_ROOT, "docs/source");
const OUT_DIR = path.join(REPO_ROOT, "docs/seed");
const AS_AT_DATE = "2026-12-08";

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

function deterministicUuid(key: string): string {
  const h = crypto.createHash("sha256").update(key).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function verifySourceHashes(): Record<string, string> {
  const hashesPath = path.join(OUT_DIR, "hashes.json");
  if (!fs.existsSync(hashesPath)) {
    throw new Error("Missing docs/seed/hashes.json — run Phase 0 profiler first");
  }
  const expected = JSON.parse(fs.readFileSync(hashesPath, "utf8")) as Record<string, string>;
  for (const [file, expHash] of Object.entries(expected)) {
    const actual = sha256File(path.join(SOURCE_DIR, file));
    if (actual !== expHash) {
      throw new Error(`HASH MISMATCH for ${file}: expected ${expHash}, got ${actual}`);
    }
  }
  return expected;
}

function cellVal(cell: ExcelJS.Cell): unknown {
  if (cell.type === ExcelJS.ValueType.Formula) {
    return (cell.value as ExcelJS.CellFormulaValue).result ?? null;
  }
  if (cell.type === ExcelJS.ValueType.RichText) {
    return (cell.value as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join("");
  }
  return cell.value;
}

function cellStr(cell: ExcelJS.Cell): string {
  const v = cellVal(cell);
  if (v === null || v === undefined) return "";
  if (typeof v === "object" && "error" in (v as Record<string, unknown>)) return "";
  return String(v).trim();
}

function cellNumStr(cell: ExcelJS.Cell): string | null {
  const v = cellVal(cell);
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? s : null;
}

function cellDateYmd(cell: ExcelJS.Cell): string | null {
  const v = cellVal(cell);
  if (v instanceof Date) {
    const y = v.getUTCFullYear();
    const m = String(v.getUTCMonth() + 1).padStart(2, "0");
    const d = String(v.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const s = String(v ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return null;
}

async function main() {
  const dbName = assertGuards();
  const hashes = verifySourceHashes();
  const rawUrl = process.env.DATABASE_URL ?? "";
  const dbUrl = rawUrl.includes("connect_timeout")
    ? rawUrl
    : `${rawUrl}${rawUrl.includes("?") ? "&" : "?"}connect_timeout=30&pool_timeout=30`;
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });

  try {
    const costingWb = new ExcelJS.Workbook();
    await costingWb.xlsx.readFile(path.join(SOURCE_DIR, "OYSTA Costing Engine.xlsx"));
    const stockWb = new ExcelJS.Workbook();
    await stockWb.xlsx.readFile(path.join(SOURCE_DIR, "OYSTA Stock and Purchasing Control.xlsx"));

    // Build baseUnitsPerStockUnit map from Ingredients (col 12) + 1 for DR- items
    const basePerStockByCode = new Map<string, Decimal>();
    const ingSheet = costingWb.getWorksheet("Ingredients")!;
    ingSheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 4) return;
      const code = cellStr(row.getCell(1));
      const bps = cellNumStr(row.getCell(12));
      if (code && bps) basePerStockByCode.set(code, new Decimal(bps));
    });
    const stockItemsSheet = stockWb.getWorksheet("Stock Items")!;
    const oracleSohByCode = new Map<string, Decimal>();
    stockItemsSheet.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 5) return;
      const code = cellStr(row.getCell(1));
      if (!code) return;
      if (!basePerStockByCode.has(code)) basePerStockByCode.set(code, new Decimal(1));
      const soh = cellNumStr(row.getCell(25));
      if (soh !== null) oracleSohByCode.set(code, new Decimal(soh));
    });

    // Parse Stock Count (header row 5, 121 rows: 96 on 2026-11-30, 25 on 2026-12-07)
    interface CountRow {
      rowNum: number;
      date: string;
      code: string;
      countedStockQty: string;
      comment: string;
    }
    const countRows: CountRow[] = [];
    stockWb.getWorksheet("Stock Count")!.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 5) return;
      const date = cellDateYmd(row.getCell(1));
      const code = cellStr(row.getCell(2));
      const counted = cellNumStr(row.getCell(5));
      if (!date || !code || counted === null) return;
      countRows.push({
        rowNum: rn,
        date,
        code,
        countedStockQty: counted,
        comment: cellStr(row.getCell(9)),
      });
    });

    // Parse GRN (header row 5, 71 rows)
    interface GrnRow {
      rowNum: number;
      date: string;
      refNo: string;
      code: string;
      stockUnitsReceived: string;
      lineValue: string;
    }
    const grnRows: GrnRow[] = [];
    stockWb.getWorksheet("GRN")!.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 5) return;
      const date = cellDateYmd(row.getCell(1));
      const refNo = cellStr(row.getCell(2));
      const code = cellStr(row.getCell(4));
      const stockUnits = cellNumStr(row.getCell(9));
      const lineVal = cellNumStr(row.getCell(12));
      if (!date || !refNo || !code || !stockUnits || !lineVal) return;
      grnRows.push({
        rowNum: rn,
        date,
        refNo,
        code,
        stockUnitsReceived: stockUnits,
        lineValue: lineVal,
      });
    });

    // Parse Issues (header row 5, 989 valid + 2 rejected)
    interface IssueRow {
      rowNum: number;
      date: string;
      code: string;
      unitCode: string;
      stockUnits: string;
      reqNo: string;
    }
    const issueRows: IssueRow[] = [];
    let rejectedIssues = 0;
    stockWb.getWorksheet("Issues")!.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 5) return;
      const date = cellDateYmd(row.getCell(1));
      const code = cellStr(row.getCell(2));
      const qty = cellNumStr(row.getCell(5));
      if (!date && !code && !qty) return;
      if (!date || !code || !qty || Number(qty) <= 0 || date > AS_AT_DATE) {
        rejectedIssues += 1;
        return;
      }
      issueRows.push({
        rowNum: rn,
        date,
        code,
        unitCode: cellStr(row.getCell(4)) || "TAY",
        stockUnits: qty,
        reqNo: cellStr(row.getCell(9)) || `REQ-ROW-${rn}`,
      });
    });

    // Parse Wastage (header row 5, 6 rows)
    interface WasteRow {
      rowNum: number;
      date: string;
      code: string;
      stockUnits: string;
      unitCode: string;
      reason: string;
    }
    const wasteRows: WasteRow[] = [];
    stockWb.getWorksheet("Wastage")!.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 5) return;
      const date = cellDateYmd(row.getCell(1));
      const code = cellStr(row.getCell(2));
      const qty = cellNumStr(row.getCell(4));
      if (!date || !code || !qty) return;
      wasteRows.push({
        rowNum: rn,
        date,
        code,
        stockUnits: qty,
        unitCode: cellStr(row.getCell(7)) || "CENTRAL",
        reason: cellStr(row.getCell(8)) || "Sample wastage",
      });
    });

    // Parse Stockout Log (header row 5, 22 rows)
    interface StockoutRow {
      rowNum: number;
      date: string;
      unitCode: string;
      productName: string;
      itemCode: string;
      reason: string;
      lostUnits: string;
      lostSales: string;
      actionTaken: string;
    }
    const stockoutRows: StockoutRow[] = [];
    stockWb.getWorksheet("Stockout Log")!.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn <= 5) return;
      const date = cellDateYmd(row.getCell(1));
      const unitCode = cellStr(row.getCell(2));
      const productName = cellStr(row.getCell(3));
      const itemCode = cellStr(row.getCell(4));
      if (!date || !unitCode || !productName) return;
      stockoutRows.push({
        rowNum: rn,
        date,
        unitCode,
        productName,
        itemCode,
        reason: cellStr(row.getCell(6)) || "Stockout",
        lostUnits: cellNumStr(row.getCell(8)) ?? "0",
        lostSales: cellNumStr(row.getCell(10)) ?? "0",
        actionTaken: cellStr(row.getCell(11)),
      });
    });

    // Load DB lookups sequentially to avoid saturating remote SSL handshake
    await prisma.$connect();
    const centralStore = await prisma.location.findUnique({ where: { code: "CENTRAL-STORE" } });
    const magUnit = await prisma.location.findUnique({ where: { code: "MAG-UNIT" } });
    const tayKitchen = await prisma.location.findUnique({ where: { code: "TAY-KITCHEN" } });
    const superadmin = await prisma.user.findUnique({ where: { username: "superadmin" } });
    const items = await prisma.item.findMany({ where: { isSample: true } });
    const outlets = await prisma.outlet.findMany();
    const costVersions = await prisma.costVersion.findMany({ where: { isSample: true } });
    const existingEvents = await prisma.ledgerEvent.findMany({
      where: { isSample: true },
      select: { refType: true, refId: true },
    });
    const existingStockouts = await prisma.stockoutIncident.findMany({
      where: { isSample: true },
      select: { requestId: true },
    });

    if (!centralStore || !magUnit || !tayKitchen) throw new Error("Required locations not found");
    if (!superadmin) throw new Error("superadmin user not found");

    const itemByCode = new Map(items.map((i) => [i.code, i]));
    const outletByCode = new Map(outlets.map((o) => [o.code, o]));
    const costByItemId = new Map(costVersions.map((c) => [c.itemId, c.unitCostPerBase]));
    const postedRefs = new Set(existingEvents.map((e) => `${e.refType}::${e.refId}`));
    const existingStockoutReqs = new Set(existingStockouts.map((s) => s.requestId));

    const runId = crypto.randomUUID();
    await prisma.importRun.create({
      data: {
        id: runId,
        sourceFile: "PHASE4_TRANSACTIONS (Stock Control)",
        fileHash: hashes["OYSTA Stock and Purchasing Control.xlsx"],
        mode: "SAMPLE_SEED",
        status: "STAGED",
        totalRows: countRows.length + grnRows.length + issueRows.length + rejectedIssues + wasteRows.length + stockoutRows.length,
        acceptedRows: countRows.length + grnRows.length + issueRows.length + wasteRows.length + stockoutRows.length,
        reviewRows: 0,
        rejectedRows: rejectedIssues,
      },
    });

    const stats = {
      openingPosted: 0,
      openingSkipped: 0,
      grnPosted: 0,
      grnSkipped: 0,
      issuePosted: 0,
      issueSkipped: 0,
      issueRejected: rejectedIssues,
      wastePosted: 0,
      wasteSkipped: 0,
      countAdjPosted: 0,
      countAdjSkipped: 0,
      stockoutsCreated: 0,
      stockoutsSkipped: 0,
    };

    // Group events by date chronologically: 2026-11-30 .. 2026-12-08
    const allDates = Array.from(
      new Set([
        ...countRows.map((r) => r.date),
        ...grnRows.map((r) => r.date),
        ...issueRows.map((r) => r.date),
        ...wasteRows.map((r) => r.date),
      ]),
    ).sort();

    for (const dateStr of allDates) {
      const businessDate = new Date(`${dateStr}T12:00:00.000Z`);
      const entries: LedgerPostEntry[] = [];

      // 1. Opening Counts on 2026-11-30
      if (dateStr === "2026-11-30") {
        for (const c of countRows.filter((r) => r.date === dateStr)) {
          const refId = deterministicUuid(`SAMPLE_OPENING::OPEN-${c.code}`);
          const refKey = `SAMPLE_OPENING::${refId}`;
          if (postedRefs.has(refKey)) {
            stats.openingSkipped += 1;
            continue;
          }
          const item = itemByCode.get(c.code);
          const bps = basePerStockByCode.get(c.code);
          if (!item || !bps) throw new Error(`Missing item/bps for opening count ${c.code}`);
          const baseQty = new Decimal(c.countedStockQty).mul(bps);
          if (baseQty.lte(0)) continue;
          const unitCost = costByItemId.get(item.id) ?? new Prisma.Decimal(0);
          entries.push({
            eventType: "OPENING",
            itemId: item.id,
            locationId: centralStore.id,
            baseQtyDelta: baseQty.toFixed(6),
            unitCost: unitCost.toString(),
            inputQty: c.countedStockQty,
            inputUnit: "stock_unit",
            refType: "SAMPLE_OPENING",
            refId,
            reason: `Opening count 2026-11-30 [OPEN-${c.code}]`,
            isSample: true,
            importRunId: runId,
          });
          stats.openingPosted += 1;
        }
      }

      // 2. GRNs on this date (inbound first!)
      for (const g of grnRows.filter((r) => r.date === dateStr)) {
        const refId = deterministicUuid(`SAMPLE_GRN::${g.refNo}`);
        const refKey = `SAMPLE_GRN::${refId}`;
        if (postedRefs.has(refKey)) {
          stats.grnSkipped += 1;
          continue;
        }
        const item = itemByCode.get(g.code);
        const bps = basePerStockByCode.get(g.code);
        if (!item || !bps) throw new Error(`Missing item/bps for GRN ${g.refNo} (${g.code})`);
        const baseQty = new Decimal(g.stockUnitsReceived).mul(bps);
        const unitCost = new Decimal(g.lineValue).div(baseQty).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
        entries.push({
          eventType: "RECEIPT",
          itemId: item.id,
          locationId: centralStore.id,
          baseQtyDelta: baseQty.toFixed(6),
          unitCost: unitCost.toFixed(8),
          inputQty: g.stockUnitsReceived,
          inputUnit: "stock_unit",
          refType: "SAMPLE_GRN",
          refId,
          reason: `Sample GRN ${g.refNo}`,
          isSample: true,
          importRunId: runId,
        });
        stats.grnPosted += 1;
      }

      // 3. Issues on this date
      for (const iss of issueRows.filter((r) => r.date === dateStr)) {
        const rawRef = `${iss.reqNo}-R${iss.rowNum}`;
        const refId = deterministicUuid(`SAMPLE_ISSUE::${rawRef}`);
        const refKey = `SAMPLE_ISSUE::${refId}`;
        const item = itemByCode.get(iss.code);
        const bps = basePerStockByCode.get(iss.code);
        if (!item || !bps) throw new Error(`Missing item/bps for Issue ${rawRef} (${iss.code})`);
        const baseQty = new Decimal(iss.stockUnits).mul(bps);
        const transferToOutletLoc =
          (iss.code === "TOMATO" && iss.unitCode === "MAG" && dateStr <= "2026-12-02" && magUnit.id) ||
          (iss.code === "CHICKEN" && iss.unitCode === "TAY" && dateStr <= "2026-12-03" && tayKitchen.id) ||
          null;
        const inRefId = deterministicUuid(`SAMPLE_ISSUE_IN::${rawRef}`);
        const inRefKey = `SAMPLE_ISSUE_IN::${inRefId}`;

        if (postedRefs.has(refKey)) {
          if (transferToOutletLoc && !postedRefs.has(inRefKey)) {
            const unitCost = costByItemId.get(item.id) ?? new Prisma.Decimal(0);
            entries.push({
              eventType: "TRANSFER_IN",
              itemId: item.id,
              locationId: transferToOutletLoc,
              baseQtyDelta: baseQty.toFixed(6),
              unitCost: unitCost.toString(),
              inputQty: iss.stockUnits,
              inputUnit: "stock_unit",
              refType: "SAMPLE_ISSUE_IN",
              refId: inRefId,
              reason: `Received from Central Store (${iss.reqNo})`,
              isSample: true,
              importRunId: runId,
            });
          } else {
            stats.issueSkipped += 1;
          }
          continue;
        }

        if (transferToOutletLoc) {
          const unitCost = costByItemId.get(item.id) ?? new Prisma.Decimal(0);
          entries.push({
            eventType: "TRANSFER_OUT",
            itemId: item.id,
            locationId: centralStore.id,
            baseQtyDelta: baseQty.neg().toFixed(6),
            inputQty: iss.stockUnits,
            inputUnit: "stock_unit",
            refType: "SAMPLE_ISSUE",
            refId,
            reason: `Transfer to ${iss.unitCode} (${iss.reqNo})`,
            isSample: true,
            importRunId: runId,
          });
          entries.push({
            eventType: "TRANSFER_IN",
            itemId: item.id,
            locationId: transferToOutletLoc,
            baseQtyDelta: baseQty.toFixed(6),
            unitCost: unitCost.toString(),
            inputQty: iss.stockUnits,
            inputUnit: "stock_unit",
            refType: "SAMPLE_ISSUE_IN",
            refId: inRefId,
            reason: `Received from Central Store (${iss.reqNo})`,
            isSample: true,
            importRunId: runId,
          });
        } else {
          entries.push({
            eventType: "ISSUE",
            itemId: item.id,
            locationId: centralStore.id,
            baseQtyDelta: baseQty.neg().toFixed(6),
            inputQty: iss.stockUnits,
            inputUnit: "stock_unit",
            refType: "SAMPLE_ISSUE",
            refId,
            reason: `Issued to ${iss.unitCode} (${iss.reqNo})`,
            isSample: true,
            importRunId: runId,
          });
        }
        stats.issuePosted += 1;
      }

      // 4. Wastage on this date
      for (const w of wasteRows.filter((r) => r.date === dateStr)) {
        const rawRef = `WASTE-R${w.rowNum}`;
        const refId = deterministicUuid(`SAMPLE_WASTE::${rawRef}`);
        const refKey = `SAMPLE_WASTE::${refId}`;
        if (postedRefs.has(refKey)) {
          stats.wasteSkipped += 1;
          continue;
        }
        const item = itemByCode.get(w.code);
        const bps = basePerStockByCode.get(w.code);
        if (!item || !bps) throw new Error(`Missing item/bps for Wastage ${rawRef} (${w.code})`);
        const baseQty = new Decimal(w.stockUnits).mul(bps).neg();
        const wasteLocId =
          w.code === "TOMATO" && w.unitCode === "MAG"
            ? magUnit.id
            : w.code === "CHICKEN" && w.unitCode === "TAY"
              ? tayKitchen.id
              : centralStore.id;
        entries.push({
          eventType: "WASTE",
          itemId: item.id,
          locationId: wasteLocId,
          baseQtyDelta: baseQty.toFixed(6),
          inputQty: w.stockUnits,
          inputUnit: "stock_unit",
          refType: "SAMPLE_WASTE",
          refId,
          reason: `${w.unitCode}: ${w.reason} [${rawRef}]`,
          isSample: true,
          importRunId: runId,
        });
        stats.wastePosted += 1;
      }

      // Post day's movements through the real posting service in chunks of 25
      if (entries.length > 0) {
        const CHUNK_SIZE = 25;
        for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
          const chunk = entries.slice(i, i + CHUNK_SIZE);
          await prisma.$transaction(
            async (tx) => {
              await postLedgerEntries(tx, chunk, {
                requestId: `PHASE4-${dateStr}-MOVEMENTS-${i}`,
                businessDate,
                postedById: superadmin.id,
                allowNegativeOverride: true,
              });
            },
            { maxWait: 30000, timeout: 120000 },
          );
        }
        console.log(`  [${dateStr}] posted ${entries.length} ledger events`);
      }

      // 5. Stock Count adjustments on 2026-12-07 (after 2026-12-07 movements, using as-of-Dec-7 ledger sum)
      if (dateStr === "2026-12-07") {
        const dec7Counts = countRows.filter((r) => r.date === "2026-12-07");
        const adjEntries: LedgerPostEntry[] = [];
        const dec7Sums = await prisma.ledgerEvent.groupBy({
          by: ["itemId"],
          where: {
            locationId: centralStore.id,
            businessDate: { lte: new Date("2026-12-07T23:59:59.999Z") },
          },
          _sum: { baseQtyDelta: true },
        });
        const balByItemId = new Map(
          dec7Sums.map((s) => [s.itemId, new Decimal((s._sum.baseQtyDelta ?? 0).toString())]),
        );

        for (const c of dec7Counts) {
          const rawRef = `CNT-20261207-${c.code}`;
          const refId = deterministicUuid(`SAMPLE_COUNT::${rawRef}`);
          const refKey = `SAMPLE_COUNT::${refId}`;
          if (postedRefs.has(refKey)) {
            stats.countAdjSkipped += 1;
            continue;
          }
          const item = itemByCode.get(c.code);
          const bps = basePerStockByCode.get(c.code);
          if (!item || !bps) continue;
          const targetBaseQty = new Decimal(c.countedStockQty).mul(bps);
          const currentBaseQty = balByItemId.get(item.id) ?? new Decimal(0);
          const delta = targetBaseQty.minus(currentBaseQty);
          if (delta.abs().lt(new Decimal("0.000001"))) {
            stats.countAdjSkipped += 1;
            continue;
          }
          const unitCost = costByItemId.get(item.id) ?? new Prisma.Decimal(0);
          adjEntries.push({
            eventType: "COUNT_ADJUSTMENT",
            itemId: item.id,
            locationId: centralStore.id,
            baseQtyDelta: delta.toFixed(6),
            unitCost: delta.gt(0) ? unitCost.toString() : undefined,
            inputQty: c.countedStockQty,
            inputUnit: "stock_unit",
            refType: "SAMPLE_COUNT",
            refId,
            reason: c.comment || "Sample stock count 2026-12-07",
            isSample: true,
            importRunId: runId,
          });
          stats.countAdjPosted += 1;
        }

        if (adjEntries.length > 0) {
          const CHUNK_SIZE = 25;
          for (let i = 0; i < adjEntries.length; i += CHUNK_SIZE) {
            const chunk = adjEntries.slice(i, i + CHUNK_SIZE);
            await prisma.$transaction(
              async (tx) => {
                await postLedgerEntries(tx, chunk, {
                  requestId: `PHASE4-2026-12-07-COUNT-ADJ-${i}`,
                  businessDate,
                  postedById: superadmin.id,
                  allowNegativeOverride: true,
                });
              },
              { maxWait: 30000, timeout: 120000 },
            );
          }
          console.log(`  [2026-12-07] posted ${adjEntries.length} count adjustments`);
        }
      }
    }

    // 6. Stockout Log (22 incidents)
    const newStockouts: Prisma.StockoutIncidentCreateManyInput[] = [];
    for (const s of stockoutRows) {
      const reqId = `SAMPLE-STOCKOUT-R${s.rowNum}`;
      if (existingStockoutReqs.has(reqId)) {
        stats.stockoutsSkipped += 1;
        continue;
      }
      const outlet = outletByCode.get(s.unitCode);
      if (!outlet) continue;
      const item = itemByCode.get(s.itemCode);
      newStockouts.push({
        id: crypto.randomUUID(),
        requestId: reqId,
        outletId: outlet.id,
        locationId: centralStore.id,
        itemId: item?.id ?? null,
        productName: s.productName,
        startedAt: new Date(`${s.date}T10:00:00.000Z`),
        estimatedLostUnits: new Prisma.Decimal(s.lostUnits).toDecimalPlaces(2),
        estimatedLostRevenue: new Prisma.Decimal(s.lostSales).toDecimalPlaces(4),
        reason: s.reason,
        actionTaken: s.actionTaken || null,
        status: "RESOLVED",
        isSample: true,
        importRunId: runId,
      });
      stats.stockoutsCreated += 1;
    }
    if (newStockouts.length > 0) {
      await prisma.stockoutIncident.createMany({ data: newStockouts });
    }

    await prisma.importRun.update({
      where: { id: runId },
      data: { status: "COMPLETED" },
    });

    // Verify final StockBalance vs Stock Items oracle SOH (col 25)
    const finalBalances = await prisma.stockBalance.findMany({
      where: { locationId: centralStore.id },
    });
    const finalByItemId = new Map(finalBalances.map((b) => [b.itemId, new Decimal(b.bookQty.toString())]));
    let oracleMatches = 0;
    const oracleMismatches: string[] = [];
    for (const [code, expSoh] of oracleSohByCode.entries()) {
      const item = itemByCode.get(code);
      const bps = basePerStockByCode.get(code);
      if (!item || !bps) continue;
      const actualBase = finalByItemId.get(item.id) ?? new Decimal(0);
      const actualSoh = actualBase.div(bps);
      const diff = actualSoh.minus(expSoh).abs();
      if (diff.lte(new Decimal("0.01"))) {
        oracleMatches += 1;
      } else {
        oracleMismatches.push(`${code}: actual=${actualSoh.toFixed(4)} vs oracle=${expSoh.toFixed(4)}`);
      }
    }

    const summaryMd = [
      "# Phase 4 — Demo Transactions & Stock On Hand Verification",
      "",
      `- **Target DB:** \`${dbName}\``,
      `- **ImportRun ID:** \`${runId}\``,
      `- **Rejected Issues:** ${stats.issueRejected} (rows 995–996: incomplete / after as-at date ${AS_AT_DATE})`,
      "",
      "| Transaction Type | Posted | Skipped (Idempotent) |",
      "|---|---|---|",
      `| Opening Counts (2026-11-30) | ${stats.openingPosted} | ${stats.openingSkipped} |`,
      `| GRN Receipts | ${stats.grnPosted} | ${stats.grnSkipped} |`,
      `| Store Issues | ${stats.issuePosted} | ${stats.issueSkipped} |`,
      `| Wastage | ${stats.wastePosted} | ${stats.wasteSkipped} |`,
      `| Stock Count Adjustments (2026-12-07) | ${stats.countAdjPosted} | ${stats.countAdjSkipped} |`,
      `| Stockout Incidents | ${stats.stockoutsCreated} | ${stats.stockoutsSkipped} |`,
      "",
      `## Stock On Hand Oracle Check (${oracleMatches} / ${oracleSohByCode.size} within 0.01)`,
      oracleMismatches.length === 0
        ? "All 96 items match `Stock Items` STOCK ON HAND within 0.01."
        : oracleMismatches.map((m) => `- MISMATCH: ${m}`).join("\n"),
      "",
    ].join("\n");

    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, "phase4-transactions-report.md"), summaryMd, "utf8");

    console.log(`PHASE4_OK db=${dbName} runId=${runId}`);
    console.log("  stats:", JSON.stringify(stats));
    console.log(`  oracleMatches: ${oracleMatches}/${oracleSohByCode.size}`);
    if (oracleMismatches.length) {
      console.log("  mismatches:", oracleMismatches.slice(0, 10).join(" | "));
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
