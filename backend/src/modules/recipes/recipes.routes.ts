import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { createRecipeVersion, publishRecipeVersion } from "./recipes.service.js";

export const recipesRouter: Router = Router();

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
