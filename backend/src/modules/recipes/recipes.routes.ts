import { Decimal, ErrorCode } from "@oysta/shared";
import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../audit/audit.service.js";
import { assertOutletScope, authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import {
  addProductVariant,
  cloneProductToOutlet,
  createMenuProduct,
  createRecipeVersion,
  getRecipeEditorCatalog,
  publishRecipeVersion,
  updateVariantSellingPrice,
  upsertProductRecipeAndPrice,
} from "./recipes.service.js";

export const recipesRouter: Router = Router();

const RECIPE_EDIT_ROLES = new Set([
  "ADMIN",
  "CEO",
  "COO",
  "FINANCE",
  "COSTING_ADMIN",
  "EXECUTIVE_CHEF",
  "STOREKEEPER",
]);

recipesRouter.get(
  "/catalog",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const auth = req.auth!;
      const allowed =
        auth.permissions.includes("*") ||
        auth.permissions.includes("reports:read") ||
        auth.permissions.includes("recipes:write") ||
        auth.permissions.includes("masters:write");
      if (!allowed) {
        throw new AppError(403, ErrorCode.FORBIDDEN, "Missing permission to view recipe catalog");
      }
      const catalog = await getRecipeEditorCatalog();
      res.json(catalog);
    } catch (err) {
      next(err);
    }
  },
);

recipesRouter.put(
  "/by-product/:productId",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const auth = req.auth!;
      const allowed =
        auth.permissions.includes("*") ||
        auth.permissions.includes("recipes:write") ||
        auth.permissions.includes("masters:write") ||
        auth.roles.some((r) => RECIPE_EDIT_ROLES.has(r));
      if (!allowed) {
        throw new AppError(403, ErrorCode.FORBIDDEN, "Not authorized to edit or link recipes");
      }

      const productId = String(req.params.productId);
      const product = await prisma.product.findUnique({ where: { id: productId }, select: { outletId: true } });
      if (!product) {
        throw new AppError(404, ErrorCode.NOT_FOUND, "Product not found");
      }
      assertOutletScope(auth, product.outletId);

      const body = z
        .object({
          variantId: z.string().uuid().optional(),
          sellingPriceGhs: z.string().optional(),
          notes: z.string().max(500).optional(),
          reason: z.string().max(300).optional(),
          lines: z.array(
            z.object({
              itemId: z.string().uuid().optional(),
              subRecipeId: z.string().uuid().optional(),
              quantity: z.string(),
              unit: z.string().min(1).max(32),
              prepYieldFraction: z.string().optional(),
              isPackaging: z.boolean().optional(),
              isOptionalGarnish: z.boolean().optional(),
            }),
          ).min(1),
        })
        .parse(req.body);

      const result = await upsertProductRecipeAndPrice(productId, body, auth);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

recipesRouter.patch(
  "/variants/:variantId/price",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const auth = req.auth!;
      const allowed =
        auth.permissions.includes("*") ||
        auth.permissions.includes("recipes:write") ||
        auth.permissions.includes("masters:write") ||
        auth.roles.some((r) => RECIPE_EDIT_ROLES.has(r));
      if (!allowed) {
        throw new AppError(403, ErrorCode.FORBIDDEN, "Not authorized to edit selling prices");
      }

      const variantId = String(req.params.variantId);
      const variant = await prisma.productVariant.findUnique({
        where: { id: variantId },
        include: { product: { select: { outletId: true } } },
      });
      if (!variant) {
        throw new AppError(404, ErrorCode.NOT_FOUND, "Product variant not found");
      }
      assertOutletScope(auth, variant.product.outletId);

      const body = z
        .object({
          sellingPriceGhs: z.string().min(1),
          reason: z.string().max(300).optional(),
        })
        .parse(req.body);

      const result = await updateVariantSellingPrice(variantId, body, auth);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

const variantPresetEnum = z.enum(["STD", "BTL", "GLS175", "GLS250", "SHOT30", "DBL60", "HALF", "CUSTOM_ML"]);

recipesRouter.post(
  "/products",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const auth = req.auth!;
      const allowed =
        auth.permissions.includes("*") ||
        auth.permissions.includes("recipes:write") ||
        auth.permissions.includes("masters:write") ||
        auth.roles.some((r) => RECIPE_EDIT_ROLES.has(r));
      if (!allowed) {
        throw new AppError(403, ErrorCode.FORBIDDEN, "Not authorized to create menu/bar items");
      }

      const body = z
        .object({
          name: z.string().min(2).max(120),
          category: z.string().min(2).max(60),
          outletIds: z.array(z.string().uuid()).min(1),
          saleUnit: z.string().max(32).optional(),
          variants: z
            .array(
              z.object({
                name: z.string().min(1).max(60),
                variantPreset: variantPresetEnum,
                customMl: z.number().positive().optional(),
                sellingPriceGhs: z.string().min(1),
              }),
            )
            .min(1),
          itemId: z.string().uuid().optional(),
          quantity: z.string().optional(),
          unit: z.string().max(32).optional(),
          reason: z.string().max(300).optional(),
        })
        .parse(req.body);

      for (const oid of body.outletIds) {
        assertOutletScope(auth, oid);
      }

      const result = await createMenuProduct(body, auth);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

recipesRouter.post(
  "/products/:productId/variants",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const auth = req.auth!;
      const allowed =
        auth.permissions.includes("*") ||
        auth.permissions.includes("recipes:write") ||
        auth.permissions.includes("masters:write") ||
        auth.roles.some((r) => RECIPE_EDIT_ROLES.has(r));
      if (!allowed) {
        throw new AppError(403, ErrorCode.FORBIDDEN, "Not authorized to add product variants");
      }

      const productId = String(req.params.productId);
      const product = await prisma.product.findUnique({ where: { id: productId }, select: { outletId: true } });
      if (!product) {
        throw new AppError(404, ErrorCode.NOT_FOUND, "Product not found");
      }
      assertOutletScope(auth, product.outletId);

      const body = z
        .object({
          name: z.string().min(1).max(60),
          variantPreset: variantPresetEnum,
          customMl: z.number().positive().optional(),
          channel: z.string().max(32).optional(),
          sellingPriceGhs: z.string().min(1),
          reason: z.string().max(300).optional(),
        })
        .parse(req.body);

      const result = await addProductVariant(productId, body, auth);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

recipesRouter.post(
  "/products/:productId/copy-to-outlet",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const auth = req.auth!;
      const allowed =
        auth.permissions.includes("*") ||
        auth.permissions.includes("recipes:write") ||
        auth.permissions.includes("masters:write") ||
        auth.roles.some((r) => RECIPE_EDIT_ROLES.has(r));
      if (!allowed) {
        throw new AppError(403, ErrorCode.FORBIDDEN, "Not authorized to copy product to another outlet");
      }

      const productId = String(req.params.productId);
      const body = z
        .object({
          targetOutletId: z.string().uuid(),
          variantPrices: z.array(
            z.object({
              sourceVariantId: z.string().uuid(),
              sellingPriceGhs: z.string().min(1),
            }),
          ),
          reason: z.string().max(300).optional(),
        })
        .parse(req.body);

      assertOutletScope(auth, body.targetOutletId);

      const result = await cloneProductToOutlet(productId, body, auth);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

recipesRouter.post(
  "/",
  authenticate,
  requirePermission("recipes:write"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = z
        .object({
          code: z.string().min(2),
          name: z.string().min(2),
          recipeType: z.enum(["BATCH", "DISH", "BEVERAGE"]).default("DISH"),
          productId: z.string().uuid().optional(),
          outletId: z.string().uuid().optional(),
          effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          batchYieldQty: z.string(),
          batchYieldUnit: z.string(),
          portionSizeQty: z.string().optional(),
          saleableUnits: z.string(),
          notes: z.string().optional(),
          lines: z.array(
            z.object({
              itemId: z.string().uuid().optional(),
              subRecipeId: z.string().uuid().optional(),
              quantity: z.string(),
              unit: z.string(),
              isEdibleQty: z.boolean().optional(),
              prepYieldFraction: z.string().optional(),
              isPackaging: z.boolean().optional(),
              isOptionalGarnish: z.boolean().optional(),
            }),
          ),
        })
        .parse(req.body);
      const version = await createRecipeVersion(body, req.auth!);
      res.status(201).json({ version });
    } catch (err) {
      next(err);
    }
  },
);

recipesRouter.post(
  "/variants/:variantId/approve-margin",
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const auth = req.auth!;
      const allowed =
        auth.permissions.includes("*") ||
        auth.permissions.includes("recipes:write") ||
        auth.permissions.includes("masters:write") ||
        auth.roles.some((r) => RECIPE_EDIT_ROLES.has(r));
      if (!allowed) {
        throw new AppError(403, ErrorCode.FORBIDDEN, "Not authorized to confirm margin statuses");
      }

      const variantId = String(req.params.variantId);
      const body = z
        .object({
          sellingPriceGhs: z.string().min(1),
          totalCostGhs: z.string().min(1),
          originalStatus: z.enum(["CHECK", "WATCH"]),
          reason: z.string().max(300).optional(),
        })
        .parse(req.body);

      const variant = await prisma.productVariant.findUnique({
        where: { id: variantId },
        include: { product: { select: { outletId: true, name: true } } },
      });
      if (!variant) {
        throw new AppError(404, ErrorCode.NOT_FOUND, "Product variant not found");
      }
      assertOutletScope(auth, variant.product.outletId);

      const sellingPriceGhs = new Decimal(body.sellingPriceGhs)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        .toFixed(2);
      const totalCostGhs = new Decimal(body.totalCostGhs)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        .toFixed(2);

      const actor = await prisma.user.findUnique({
        where: { id: auth.userId },
        select: { fullName: true, username: true },
      });
      const approvedByName = actor?.fullName ?? actor?.username ?? auth.username ?? "Manager";
      const approvedAt = new Date().toISOString();

      await recordAuditEvent({
        actorId: auth.userId,
        action: "MARGIN_STATUS_APPROVED",
        entityType: "ProductVariant",
        entityId: variantId,
        afterJson: {
          sellingPriceGhs,
          totalCostGhs,
          originalStatus: body.originalStatus,
          approvedByName,
          approvedAt,
        },
        reason: body.reason?.trim() || `Confirmed ${body.originalStatus} margin status as OK`,
      });

      res.json({
        variantId,
        status: "OK",
        marginVerified: true,
        marginVerifiedBy: approvedByName,
        marginVerifiedAt: approvedAt,
      });
    } catch (err) {
      next(err);
    }
  },
);

recipesRouter.post(
  "/versions/:id/publish",
  authenticate,
  requirePermission("recipes:approve"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await publishRecipeVersion(String(req.params.id), req.auth!);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);
