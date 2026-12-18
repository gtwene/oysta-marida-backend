import path from "node:path";
import { dryRunValidateWorkbooks } from "../src/modules/imports/import.service.js";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const fileArg = process.argv.find((a) => a.startsWith("--dir="))?.split("=")[1];
  const sourceDir = fileArg ? path.resolve(fileArg) : path.resolve(process.cwd(), "../docs/source");

  const result = await dryRunValidateWorkbooks(sourceDir);
  console.log("=== OYSTA Production Workbook Import ===");
  console.log(`Mode: ${dryRun ? "DRY_RUN" : "PRODUCTION_IMPORT"} (isSample = false)`);
  console.log(
    `Total: ${result.totalRows} | Valid: ${result.validRows} | Review Needed: ${result.reviewRows} | Rejected: ${result.rejectedRows}`,
  );
  if (result.rejectedRows > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
