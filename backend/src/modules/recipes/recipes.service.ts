import crypto from "node:crypto";
import { Decimal, ErrorCode } from "@oysta/shared";
import type { PrismaClient, RecipeType } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import type { AuthContext } from "../auth/auth.service.js";
import { computeRecipeCost } from "../costing/costing.service.js";

/**
 * DFS cycle detection on sub-recipe BOM graph.
 */
export function detectRecipeCycle(
  rootRecipeId: string,
  adjacency: Map<string, string[]>,
): boolean {
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function dfs(node: string): boolean {
    if (visiting.has(node)) return true;
    if (visited.has(node)) return false;
    visiting.add(node);
    for (const next of adjacency.get(node) ?? []) {
      if (dfs(next)) return true;
    }
    visiting.delete(node);
    visited.add(node);
    return false;
  }

  return dfs(rootRecipeId);
}

export async function createRecipeVersion(
  input: {
    code: string;
    name: string;
    recipeType: RecipeType;
    productId?: string;
    outletId?: string;
    effectiveFrom: string;
    batchYieldQty: string;
    batchYieldUnit: string;
    portionSizeQty?: string;
    saleableUnits: string;
    notes?: string;
    lines: Array<{
      itemId?: string;
      subRecipeId?: string;
      quantity: string;
      unit: string;
      isEdibleQty?: boolean;
      prepYieldFraction?: string;
      isPackaging?: boolean;
      isOptionalGarnish?: boolean;
    }>;
  },
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  if (input.lines.length === 0) {
    throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Recipe must have at least one line");
  }

  // Duplicate component guard
  const seenKeys = new Set<string>();
  for (const line of input.lines) {
    if (new Decimal(line.quantity).lte(0)) {
      throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Recipe line quantity must be positive");
    }
    const key = line.itemId ? `item:${line.itemId}:${line.isPackaging ? "pkg" : "ing"}` : `sub:${line.subRecipeId}`;
    if (seenKeys.has(key)) {
      throw new AppError(400, ErrorCode.DUPLICATE, `Duplicate recipe component: ${key}`);
    }
    seenKeys.add(key);
  }

  return db.$transaction(async (tx) => {
    let recipe = await tx.recipe.findUnique({ where: { code: input.code.trim().toUpperCase() } });
    if (!recipe) {
      recipe = await tx.recipe.create({
        data: {
          id: crypto.randomUUID(),
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          recipeType: input.recipeType,
          productId: input.productId ?? null,
          outletId: input.outletId ?? null,
          createdById: auth.userId,
        },
      });
    }

    // Cycle check for any sub-recipes
    const subIds = input.lines.map((l) => l.subRecipeId).filter((v): v is string => Boolean(v));
    if (subIds.length > 0) {
      const adj = new Map<string, string[]>([[recipe.id, subIds]]);
      const allLines = await tx.recipeLine.findMany({
        where: { subRecipeId: { not: null } },
        include: { recipeVersion: true },
      });
      for (const rl of allLines) {
        if (!rl.subRecipeId) continue;
        const list = adj.get(rl.recipeVersion.recipeId) ?? [];
        list.push(rl.subRecipeId);
        adj.set(rl.recipeVersion.recipeId, list);
      }
      if (detectRecipeCycle(recipe.id, adj)) {
        throw new AppError(400, ErrorCode.VALIDATION_ERROR, "Cyclic sub-recipe reference rejected");
      }
    }

    const lastVersion = await tx.recipeVersion.findFirst({
      where: { recipeId: recipe.id },
      orderBy: { versionNumber: "desc" },
    });

    const version = await tx.recipeVersion.create({
      data: {
        id: crypto.randomUUID(),
        recipeId: recipe.id,
        versionNumber: (lastVersion?.versionNumber ?? 0) + 1,
        status: "DRAFT",
        effectiveFrom: new Date(input.effectiveFrom),
        batchYieldQty: input.batchYieldQty,
        batchYieldUnit: input.batchYieldUnit,
        portionSizeQty: input.portionSizeQty ?? "1",
        saleableUnits: input.saleableUnits,
        notes: input.notes ?? null,
        createdById: auth.userId,
        lines: {
          create: input.lines.map((l) => ({
            id: crypto.randomUUID(),
            itemId: l.itemId ?? null,
            subRecipeId: l.subRecipeId ?? null,
            quantity: l.quantity,
            unit: l.unit,
            isEdibleQty: l.isEdibleQty ?? false,
            prepYieldFraction: l.prepYieldFraction ?? "1",
            isPackaging: l.isPackaging ?? false,
            isOptionalGarnish: l.isOptionalGarnish ?? false,
            createdById: auth.userId,
          })),
        },
      },
      include: { lines: true },
    });

    return version;
  });
}

export async function publishRecipeVersion(
  versionId: string,
  auth: AuthContext,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const version = await tx.recipeVersion.findUnique({
      where: { id: versionId },
      include: { lines: true, recipe: true },
    });
    if (!version) {
      throw new AppError(404, ErrorCode.NOT_FOUND, "Recipe version not found");
    }
    if (version.createdById === auth.userId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, "Recipe author cannot approve/publish their own version");
    }

    // Verify all raw item lines have approved CostVersion (UNCOSTED blocks publishing)
    const costingInputs = [];
    for (const line of version.lines) {
      if (line.itemId) {
        const latestCost = await tx.costVersion.findFirst({
          where: { itemId: line.itemId, status: "APPROVED" },
          orderBy: { effectiveFrom: "desc" },
        });
        costingInputs.push({
          itemId: line.itemId,
          unitCostPerBase: latestCost ? new Decimal(latestCost.unitCostPerBase.toString()) : null,
          quantity: line.quantity.toString(),
          isEdibleQty: line.isEdibleQty,
          prepYieldFraction: line.prepYieldFraction.toString(),
          isPackaging: line.isPackaging,
        });
      }
    }

    const costEval = computeRecipeCost(costingInputs, version.saleableUnits.toString());
    if (costEval.status === "UNCOSTED") {
      throw new AppError(
        400,
        ErrorCode.UNCOSTED,
        `Cannot publish UNCOSTED recipe: ${costEval.missingInputs.join("; ")}`,
      );
    }

    const published = await tx.recipeVersion.update({
      where: { id: versionId },
      data: {
        status: "PUBLISHED",
        approvedById: auth.userId,
        publishedAt: new Date(),
      },
    });

    await recordAuditEvent(
      {
        actorId: auth.userId,
        action: "RECIPE_PUBLISHED",
        entityType: "RecipeVersion",
        entityId: versionId,
        afterJson: { unitCost: costEval.unitCost, batchCost: costEval.batchCost },
      },
      tx,
    );

    return { version: published, costing: costEval };
  });
}
