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
  listLocationPolicies,
  listLocations,
  listOutlets,
  listSuppliers,
  searchItems,
} from "./masters.service.js";

export const mastersRouter: Router = Router();

const createItemSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(200),
  specification: z.string().optional(),
  category: z.string().min(2),
  baseUnit: z.enum(["G", "ML", "PIECE"]),
  storageType: z.enum(["DRY", "CHILLED", "FROZEN", "AMBIENT"]).optional(),
  shelfLifeDays: z.number().int().positive().optional(),
  isPerishable: z.boolean().optional(),
  trackLots: z.boolean().optional(),
  isCritical: z.boolean().optional(),
  densityGPerMl: z.string().optional(),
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
    const isCritical =
      req.query.isCritical === "true" ? true : req.query.isCritical === "false" ? false : undefined;
    const items = await searchItems({ q, category, isCritical });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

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
