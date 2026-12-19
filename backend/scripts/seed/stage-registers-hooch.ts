import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import "dotenv/config";
import { Prisma, PrismaClient, StagingValidationStatus } from "@prisma/client";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const SOURCE_DIR = path.join(REPO_ROOT, "docs/source");
const OUT_DIR = path.join(REPO_ROOT, "docs/seed");

function assertGuards(): string {
  if (process.env.NODE_ENV === "production") {
    throw new Error("GUARD: Sample seed is forbidden in NODE_ENV=production");
  }
  if (process.env.SEED_ALLOW_SAMPLE !== "true") {
    throw new Error("GUARD: Set SEED_ALLOW_SAMPLE=true to run sample staging");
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

function normName(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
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

function parsePriceFlag(raw: string): { price: number | null; flags: string[] } {
  const flags: string[] = [];
  const s = raw.trim();
  if (!s) {
    flags.push("MISSING_PRICE");
    return { price: null, flags };
  }
  const m = s.match(/^(?:GH[₵¢]?\s*)?(\d+(?:\.\d+)?)(?:\s*Cedis?)?$/i);
  if (!m) {
    flags.push("UNPARSED_PRICE");
    return { price: null, flags };
  }
  const price = Number(m[1]);
  return { price, flags };
}

function checkPackFlags(packRaw: string, itemNameNorm: string, price: number | null): string[] {
  const flags: string[] = [];
  const p = packRaw.trim().toLowerCase();
  if (!p) {
    flags.push("MISSING_PACK");
  } else if (/(olonka|basket|sac|bundle|bunch|line|tin|cup|sachet)/i.test(p)) {
    flags.push("LOCAL_MEASURE");
  }
  if (
    price !== null &&
    price >= 500 &&
    /(body lotion|shower gel|bar soap|30ml|25g)/i.test(itemNameNorm)
  ) {
    flags.push("SUSPECT_PRICE");
  }
  return flags;
}

interface HoochIngredient {
  ingredient: string;
  quantity: number | null;
  unit: string | null;
  rawLine: string;
  isGarnish: boolean;
}

interface HoochRecipe {
  code: string;
  category: "MOCKTAIL" | "COCKTAIL";
  name: string;
  glassware: string;
  method: string;
  yield: string;
  status: "PENDING_APPROVAL";
  ingredients: HoochIngredient[];
}

function extractHoochRecipes(pdfPath: string): HoochRecipe[] {
  const txtPath = "/tmp/hooch_pdf.txt";
  if (!fs.existsSync(txtPath)) {
    execFileSync("swift", [
      "-module-cache-path",
      "/tmp/clang_cache",
      "-e",
      `import Foundation\nimport PDFKit\nlet doc = PDFDocument(url: URL(fileURLWithPath: "${pdfPath}"))!\nvar out = ""\nfor i in 0..<doc.pageCount { out += "=== PAGE \\(i+1) ===\\n" + (doc.page(at: i)?.string ?? "") + "\\n" }\ntry out.write(toFile: "${txtPath}", atomically: true, encoding: .utf8)`,
    ]);
  }
  const raw = fs.readFileSync(txtPath, "utf8");
  const pages = raw.split(/=== PAGE \d+ ===\n/);
  const recipes: HoochRecipe[] = [];

  for (const page of pages) {
    const lines = page
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const headerIdx = lines.findIndex((l) => /^(MOCKTAIL|COCKTAIL)\s*\/\s*([MC]\d{3})$/.test(l));
    if (headerIdx < 0) continue;

    const mHeader = lines[headerIdx].match(/^(MOCKTAIL|COCKTAIL)\s*\/\s*([MC]\d{3})$/)!;
    const category = mHeader[1] as "MOCKTAIL" | "COCKTAIL";
    const code = mHeader[2];

    // Deduplicate lines in order (since PDFKit outputs dual-layer text)
    const seen = new Set<string>();
    const uniq: string[] = [];
    for (const l of lines.slice(headerIdx)) {
      if (!seen.has(l)) {
        seen.add(l);
        uniq.push(l);
      }
    }

    const name = uniq[1] ?? code;
    const glassLine = uniq.find((l) => l.startsWith("Glassware:")) ?? "";
    const glassMatch = glassLine.match(/^Glassware:\s*(.*?)\s*\|\s*Method:\s*(.*)$/);
    const glassware = glassMatch ? glassMatch[1].trim() : glassLine;
    const method = glassMatch ? glassMatch[2].trim() : "";
    const yieldLine = uniq.find((l) => l.startsWith("Yield:")) ?? "Yield: One serving";
    const yieldStr = yieldLine.replace(/^Yield:\s*/, "").trim();

    const ingStart = uniq.findIndex((l) => l === "Ingredient Quantity");
    const prepStart = uniq.findIndex((l) => l === "Preparation");
    const ingredients: HoochIngredient[] = [];
    if (ingStart >= 0 && prepStart > ingStart) {
      for (const line of uniq.slice(ingStart + 1, prepStart)) {
        const mIng = line.match(/^(.*?)\s+(\d+(?:\.\d+)?)\s*(g|ml|pc|pcs|dash|dashes|drop|drops|sprig|slice|wedge|leaf|leaves|tsp|tbsp|oz|cl)$/i);
        const isGarnish = /garnish/i.test(line);
        if (mIng) {
          ingredients.push({
            ingredient: mIng[1].trim(),
            quantity: Number(mIng[2]),
            unit: mIng[3].toLowerCase(),
            rawLine: line,
            isGarnish,
          });
        } else {
          ingredients.push({
            ingredient: line,
            quantity: null,
            unit: null,
            rawLine: line,
            isGarnish,
          });
        }
      }
    }

    recipes.push({
      code,
      category,
      name,
      glassware,
      method,
      yield: yieldStr,
      status: "PENDING_APPROVAL",
      ingredients,
    });
  }

  return recipes;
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
    const cashFile = path.join(SOURCE_DIR, "Cash Items Stock excel  (1).xlsx");
    const procFile = path.join(SOURCE_DIR, "Procurement list Comprehensives.xlsx");
    const hoochFile = path.join(SOURCE_DIR, "Hooch_Bar_Recipe_Book_2027_Garnish_Edition.pdf");

    const cashWb = new ExcelJS.Workbook();
    await cashWb.xlsx.readFile(cashFile);
    const procWb = new ExcelJS.Workbook();
    await procWb.xlsx.readFile(procFile);

    interface StagedItem {
      sourceFile: string;
      sourceSheet: string;
      rowNumber: number;
      category: string;
      rawName: string;
      norm: string;
      rawPack: string;
      rawPrice: string;
      parsedPrice: number | null;
      supplier: string;
      flags: string[];
    }

    const cashItems: StagedItem[] = [];
    const cashSheets = ["General Items", "Proteins", "Disposables", "Breakfast Items", "Detergents", "Drinks"];
    const cashCountsBySheet: Record<string, number> = {};

    for (const sName of cashSheets) {
      const ws = cashWb.getWorksheet(sName);
      if (!ws) throw new Error(`Missing Cash sheet ${sName}`);
      let count = 0;
      ws.eachRow({ includeEmpty: false }, (row, rn) => {
        if (rn <= 4) return;
        const rawName = cellStr(row.getCell(1));
        if (!rawName) return;
        count += 1;
        const rawPack = cellStr(row.getCell(2));
        const rawPrice = cellStr(row.getCell(3));
        const { price, flags: pFlags } = parsePriceFlag(rawPrice);
        const norm = normName(rawName);
        const flags = [...pFlags, ...checkPackFlags(rawPack, norm, price)];
        cashItems.push({
          sourceFile: "Cash Items Stock excel  (1).xlsx",
          sourceSheet: sName,
          rowNumber: rn,
          category: sName,
          rawName,
          norm,
          rawPack,
          rawPrice,
          parsedPrice: price,
          supplier: "",
          flags,
        });
      });
      cashCountsBySheet[sName] = count;
    }

    // Parse Procurement list blocks (Sheet1)
    const procSheet = procWb.getWorksheet("Sheet1")!;
    const blocks = [
      { label: "General Items", nameCol: 1, packCol: 2, priceCol: 3, supCol: 4 },
      { label: "PROTIENS", nameCol: 7, packCol: 8, priceCol: 9, supCol: 10 },
      { label: "DISPOSABLES", nameCol: 12, packCol: 13, priceCol: 14, supCol: 15 },
      { label: "BREAKFAST ITEMS", nameCol: 17, packCol: 18, priceCol: 19, supCol: 0 },
      { label: "DETERGENTS", nameCol: 21, packCol: 22, priceCol: 23, supCol: 0 },
      { label: "DRINKS", nameCol: 25, packCol: 26, priceCol: 27, supCol: 0 },
    ];

    const procItems: StagedItem[] = [];
    for (const blk of blocks) {
      procSheet.eachRow({ includeEmpty: false }, (row, rn) => {
        if (rn <= 4) return;
        const rawName = cellStr(row.getCell(blk.nameCol));
        if (!rawName || /^(item|name|general|protiens|proteins|disposables|breakfast|detergents|drinks)/i.test(rawName)) {
          return;
        }
        const rawPack = cellStr(row.getCell(blk.packCol));
        const rawPrice = cellStr(row.getCell(blk.priceCol));
        const supplier = blk.supCol ? cellStr(row.getCell(blk.supCol)) : "";
        const { price, flags: pFlags } = parsePriceFlag(rawPrice);
        const norm = normName(rawName);
        const flags = [...pFlags, ...checkPackFlags(rawPack, norm, price)];
        procItems.push({
          sourceFile: "Procurement list Comprehensives.xlsx",
          sourceSheet: `Sheet1/${blk.label}`,
          rowNumber: rn,
          category: blk.label,
          rawName,
          norm,
          rawPack,
          rawPrice,
          parsedPrice: price,
          supplier,
          flags,
        });
      });
    }

    // Duplicate & cross-register PACK_CONFLICT detection
    const cashSeen = new Map<string, StagedItem>();
    for (const item of cashItems) {
      const key = `${item.category}::${item.norm}`;
      const prev = cashSeen.get(key);
      if (prev) {
        if (normName(prev.rawPack) === normName(item.rawPack) && prev.parsedPrice === item.parsedPrice) {
          item.flags.push("DUPLICATE");
        }
      } else {
        cashSeen.set(key, item);
      }
    }

    const cashByNorm = new Map<string, StagedItem[]>();
    for (const c of cashItems) {
      const arr = cashByNorm.get(c.norm) ?? [];
      arr.push(c);
      cashByNorm.set(c.norm, arr);
    }

    let packConflicts = 0;
    for (const p of procItems) {
      const matches = cashByNorm.get(p.norm);
      if (matches) {
        for (const c of matches) {
          if (c.rawPack && p.rawPack && normName(c.rawPack) !== normName(p.rawPack)) {
            if (!c.flags.includes("PACK_CONFLICT")) c.flags.push("PACK_CONFLICT");
            if (!p.flags.includes("PACK_CONFLICT")) p.flags.push("PACK_CONFLICT");
            packConflicts += 1;
          }
        }
      }
    }

    const allStaged = [...cashItems, ...procItems];
    const reviewRows = allStaged.filter((r) => r.flags.length > 0);
    const validRows = allStaged.filter((r) => r.flags.length === 0);

    // Extract Hooch PDF fixture (26 recipes)
    const hoochRecipes = extractHoochRecipes(hoochFile);
    if (hoochRecipes.length !== 26) {
      throw new Error(`Expected 26 Hooch recipes from PDF, extracted ${hoochRecipes.length}`);
    }

    const hoochOutPath = path.join(OUT_DIR, "hooch-recipes-fixture.json");
    fs.writeFileSync(hoochOutPath, JSON.stringify(hoochRecipes, null, 2), "utf8");

    // Write review CSV
    const csvLines = [
      "sourceFile,sourceSheet,rowNumber,category,rawName,rawPack,rawPrice,parsedPrice,supplier,flags",
      ...reviewRows.map((r) =>
        [
          JSON.stringify(r.sourceFile),
          JSON.stringify(r.sourceSheet),
          r.rowNumber,
          JSON.stringify(r.category),
          JSON.stringify(r.rawName),
          JSON.stringify(r.rawPack),
          JSON.stringify(r.rawPrice),
          r.parsedPrice ?? "",
          JSON.stringify(r.supplier),
          JSON.stringify(r.flags.join("|")),
        ].join(","),
      ),
    ];
    fs.writeFileSync(path.join(OUT_DIR, "registers-review.csv"), csvLines.join("\n"), "utf8");

    // Persist staging-only ImportRun + ImportStagingRow batch in DB (idempotent check by fileHash)
    const combinedHash = crypto
      .createHash("sha256")
      .update(
        `${hashes["Cash Items Stock excel  (1).xlsx"]}:${hashes["Procurement list Comprehensives.xlsx"]}:${hashes["Hooch_Bar_Recipe_Book_2027_Garnish_Edition.pdf"]}`,
      )
      .digest("hex");

    let run = await prisma.importRun.findFirst({
      where: { sourceFile: "PHASE5_REGISTERS_AND_HOOCH", fileHash: combinedHash },
    });
    let stagedCreated = 0;

    if (!run) {
      const runId = crypto.randomUUID();
      await prisma.$transaction(
        async (tx) => {
          run = await tx.importRun.create({
            data: {
              id: runId,
              sourceFile: "PHASE5_REGISTERS_AND_HOOCH",
              fileHash: combinedHash,
              mode: "SAMPLE_SEED",
              status: "STAGED",
              totalRows: allStaged.length,
              acceptedRows: validRows.length,
              reviewRows: reviewRows.length,
              rejectedRows: 0,
            },
          });

          const stagingPayload: Prisma.ImportStagingRowCreateManyInput[] = allStaged.map((r) => ({
            id: crypto.randomUUID(),
            importRunId: runId,
            sheetName: `${r.sourceFile}#${r.sourceSheet}`,
            rowNumber: r.rowNumber,
            rawJson: {
              rawName: r.rawName,
              norm: r.norm,
              rawPack: r.rawPack,
              rawPrice: r.rawPrice,
              parsedPrice: r.parsedPrice,
              supplier: r.supplier,
            },
            validationStatus:
              r.flags.length > 0 ? StagingValidationStatus.REVIEW_NEEDED : StagingValidationStatus.VALID,
            errorCodes: r.flags,
          }));

          await tx.importStagingRow.createMany({ data: stagingPayload });
          stagedCreated = stagingPayload.length;
        },
        { maxWait: 30000, timeout: 60000 },
      );
    }

    const reportMd = [
      "# Phase 5 — Registers & Hooch PDF Staging Report",
      "",
      `- **Target DB:** \`${dbName}\``,
      `- **ImportRun ID:** \`${run!.id}\` (status: \`STAGED\` — review only, zero master writes)`,
      "",
      "## Cash Items Register Counts",
      ...Object.entries(cashCountsBySheet).map(([k, v]) => `- ${k}: ${v} rows`),
      `- Summary discrepancies noted: Detergents (13 listed in summary vs ${cashCountsBySheet["Detergents"]} found), Drinks (71 listed in summary vs ${cashCountsBySheet["Drinks"]} found)`,
      "",
      "## Staging Summary",
      `- Total Register + Procurement Rows: **${allStaged.length}** (Cash: ${cashItems.length}, Procurement: ${procItems.length})`,
      `- Clean (` + "`VALID`" + `): **${validRows.length}**`,
      `- Flagged (` + "`REVIEW_NEEDED`" + `): **${reviewRows.length}** (cross-register PACK_CONFLICT pairs: ${packConflicts})`,
      `- Newly staged in DB this run: **${stagedCreated}**`,
      "",
      "## Hooch Bar Recipe Book (PDF Fixture)",
      `- Extracted **${hoochRecipes.length} / 26** recipes (M001–M005 Mocktails, C001–C021 Cocktails)`,
      "- Status: `PENDING_APPROVAL` (saved to `docs/seed/hooch-recipes-fixture.json`, not auto-approved)",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(OUT_DIR, "phase5-registers-hooch-report.md"), reportMd, "utf8");

    console.log(`PHASE5_OK db=${dbName} runId=${run!.id}`);
    console.log(
      `  registers: total=${allStaged.length} (cash=${cashItems.length}, proc=${procItems.length}) valid=${validRows.length} review=${reviewRows.length} stagedNow=${stagedCreated}`,
    );
    console.log(`  hoochRecipes: ${hoochRecipes.length}/26 (M001-M005, C001-C021)`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
