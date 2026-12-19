import { prisma } from "../src/lib/prisma.js";

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Sample purge cannot run in production!");
  }

  console.log("Purging all sample records (isSample = true)...");
  await prisma.$transaction(async (tx) => {
    await tx.wasteEvent.deleteMany({ where: { isSample: true } });
    await tx.stockoutIncident.deleteMany({ where: { isSample: true } });
    await tx.stockCount.deleteMany({ where: { isSample: true } });
    await tx.transfer.deleteMany({ where: { isSample: true } });
    await tx.goodsReceipt.deleteMany({ where: { isSample: true } });
    await tx.productionBatch.deleteMany({ where: { isSample: true } });
    await tx.salesReport.deleteMany({ where: { isSample: true } });
    await tx.demandLine.deleteMany({ where: { isSample: true } });
    await tx.reorderProposal.deleteMany({ where: { isSample: true } });
    await tx.purchaseOrder.deleteMany({ where: { isSample: true } });
    await tx.supplierInvoice.deleteMany({ where: { invoiceNumber: { startsWith: "INV-GRN-" } } });
    await tx.cateringOrder.deleteMany({ where: { orderNumber: "CAT-SAMPLE-2027-01" } });
    await tx.recipeLine.deleteMany({ where: { recipeVersion: { isSample: true } } });
    await tx.recipeVersion.deleteMany({ where: { isSample: true } });
    await tx.recipe.deleteMany({ where: { isSample: true } });
    await tx.productPriceVersion.deleteMany({ where: { isSample: true } });
    await tx.productVariant.deleteMany({ where: { isSample: true } });
    await tx.product.deleteMany({ where: { isSample: true } });
    await tx.yieldRecord.deleteMany({ where: { isSample: true } });
    await tx.costVersion.deleteMany({ where: { isSample: true } });
    await tx.itemLocationPolicy.deleteMany({ where: { isSample: true } });
    await tx.supplierItem.deleteMany({ where: { isSample: true } });
    await tx.packConversion.deleteMany({ where: { isSample: true } });
    await tx.cabinAmenityPolicy.deleteMany({ where: { itemId: { in: (await tx.item.findMany({ where: { isSample: true }, select: { id: true } })).map((i) => i.id) } } });
    await tx.item.deleteMany({ where: { isSample: true } });
    await tx.supplier.deleteMany({ where: { isSample: true } });
    await tx.location.deleteMany({ where: { isSample: true } });
    await tx.outlet.deleteMany({ where: { isSample: true } });
    await tx.importStagingRow.deleteMany({ where: { importRun: { mode: "SAMPLE_SEED" } } });
    await tx.importRun.deleteMany({ where: { mode: "SAMPLE_SEED" } });
  }, { timeout: 60000 });
  console.log("All sample records purged cleanly.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
