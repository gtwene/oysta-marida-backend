import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { renumberLegacyItemCodes } from "../src/modules/masters/masters.service.js";

const prisma = new PrismaClient();

async function main() {
  const result = await renumberLegacyItemCodes(null, prisma);
  console.log(`Total items: ${result.totalItems}`);
  console.log(`Renumbered: ${result.updatedCount}`);
  console.log(`Next auto-generated code: ${result.nextCode}`);

  if (result.mappings.length > 0) {
    console.log("\nFirst 10 mappings:");
    for (const m of result.mappings.slice(0, 10)) {
      console.log(`  ${m.oldCode} -> ${m.newCode} (${m.name})`);
    }
    if (result.mappings.length > 10) {
      console.log("\nLast 5 mappings:");
      for (const m of result.mappings.slice(-5)) {
        console.log(`  ${m.oldCode} -> ${m.newCode} (${m.name})`);
      }
    }
  } else {
    console.log("All items already follow the 6-digit numeric sequence (000001...). No changes made.");
  }
}

main()
  .catch((err) => {
    console.error("Failed to renumber item codes:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
