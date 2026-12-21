import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import {
  assertLocationScope,
  authenticate,
  requirePermission,
  type AuthenticatedRequest,
} from "../auth/auth.middleware.js";
import {
  createItemWithPacks,
  deactivateItem,
  getItemBaseUnitChangeImpact,
  listLocationPolicies,
  listLocations,
  listOutlets,
  listSuppliers,
  previewNextItemCode,
  searchItems,
  updateItemWithPacks,
} from "./masters.service.js";

export const mastersRouter: Router = Router();

const createItemSchema = z.object({
  code: z.string().optional(),
  name: z.string().min(2).max(200),
  specification: z.string().optional(),
  category: z.string().min(2),
  baseUnit: z.enum(["G", "ML", "PIECE"]),
  handlingMode: z.enum(["PASS_THROUGH", "PROCESSED"]).default("PASS_THROUGH"),
  storageType: z.enum(["DRY", "CHILLED", "FROZEN", "AMBIENT"]).optional(),
  shelfLifeDays: z.number().int().positive().optional(),
  isPerishable: z.boolean().optional(),
  trackLots: z.boolean().optional(),
  isCritical: z.boolean().optional(),
  densityGPerMl: z.string().optional(),
  initialUnitCostPerBase: z.string().optional(),
  packs: z
    .array(
      z.object({
        packName: z.string().min(1),
        baseUnitsPerPack: z.string().min(1),
        isDefaultPurchase: z.boolean().optional(),
      }),
    )
    .default([]),
});

const updateItemSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  specification: z.string().nullable().optional(),
  category: z.string().min(2).optional(),
  baseUnit: z.enum(["G", "ML", "PIECE"]).optional(),
  handlingMode: z.enum(["PASS_THROUGH", "PROCESSED"]).optional(),
  storageType: z.enum(["DRY", "CHILLED", "FROZEN", "AMBIENT"]).optional(),
  shelfLifeDays: z.number().int().positive().nullable().optional(),
  isPerishable: z.boolean().optional(),
  trackLots: z.boolean().optional(),
  isCritical: z.boolean().optional(),
  isActive: z.boolean().optional(),
  newUnitCostPerBase: z.string().optional(),
  forceZeroBalancesForBaseUnitChange: z.boolean().optional(),
  baseUnitChangeReason: z.string().max(300).optional(),
  packs: z
    .array(
      z.object({
        packName: z.string().min(1),
        baseUnitsPerPack: z.string().min(1),
        isDefaultPurchase: z.boolean().optional(),
      }),
    )
    .optional(),
});

mastersRouter.get("/outlets", authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const outlets = await listOutlets(req.auth!);
    res.json({ outlets });
  } catch (err) {
    next(err);
  }
});

mastersRouter.get("/locations", authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const locations = await listLocations(req.auth!);
    res.json({ locations });
  } catch (err) {
    next(err);
  }
});

mastersRouter.get("/items", authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q : undefined;
    const category = typeof req.query.category === "string" ? req.query.category : undefined;
    const handlingMode =
      req.query.handlingMode === "PASS_THROUGH" || req.query.handlingMode === "PROCESSED"
        ? req.query.handlingMode
        : undefined;
    const includeInactive = req.query.includeInactive === "true";
    const isCritical =
      req.query.isCritical === "true" ? true : req.query.isCritical === "false" ? false : undefined;
    const items = await searchItems({ q, category, handlingMode, isCritical, includeInactive });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

mastersRouter.get(
  "/items/next-code",
  authenticate,
  requirePermission("masters:write"),
  async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const nextCode = await previewNextItemCode();
      res.json({ nextCode });
    } catch (err) {
      next(err);
    }
  },
);

mastersRouter.post(
  "/items",
  authenticate,
  requirePermission("masters:write"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = createItemSchema.parse(req.body);
      const item = await createItemWithPacks(body, req.auth!.userId);
      res.status(201).json({ item });
    } catch (err) {
      next(err);
    }
  },
);

mastersRouter.get(
  "/items/:id/base-unit-impact",
  authenticate,
  requirePermission("masters:write"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const impact = await getItemBaseUnitChangeImpact(String(req.params.id));
      res.json(impact);
    } catch (err) {
      next(err);
    }
  },
);

mastersRouter.patch(
  "/items/:id",
  authenticate,
  requirePermission("masters:write"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = updateItemSchema.parse(req.body);
      const item = await updateItemWithPacks(String(req.params.id), body, req.auth!.userId);
      res.json({ item });
    } catch (err) {
      next(err);
    }
  },
);

mastersRouter.patch(
  "/items/:id/deactivate",
  authenticate,
  requirePermission("masters:write"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { reason } = z.object({ reason: z.string().min(3) }).parse(req.body);
      const item = await deactivateItem(String(req.params.id), reason, req.auth!.userId);
      res.json({ item });
    } catch (err) {
      next(err);
    }
  },
);

mastersRouter.get("/suppliers", authenticate, async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const suppliers = await listSuppliers();
    res.json({ suppliers });
  } catch (err) {
    next(err);
  }
});

mastersRouter.get("/policies", authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const locationId = typeof req.query.locationId === "string" ? req.query.locationId : undefined;
    if (locationId) {
      assertLocationScope(req.auth!, locationId);
    }
    const policies = await listLocationPolicies(req.auth!, locationId);
    res.json({ policies });
  } catch (err) {
    next(err);
  }
});
