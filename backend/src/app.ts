import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import helmet from "helmet";
import { loadEnv, type AppEnv } from "./config/env.js";
import { errorHandler, requestIdMiddleware } from "./lib/errors.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import { alertsRouter } from "./modules/alerts/alerts.routes.js";
import { approvalsRouter } from "./modules/approvals/approvals.routes.js";
import { auditContextMiddleware } from "./modules/audit/audit-context.js";
import { auditRouter } from "./modules/audit/audit.routes.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { barRouter } from "./modules/bar/bar.routes.js";
import { cabinsRouter } from "./modules/cabins/cabins.routes.js";
import { cateringRouter } from "./modules/catering/catering.routes.js";
import { costingRouter } from "./modules/costing/costing.routes.js";
import { countsRouter } from "./modules/counts/counts.routes.js";
import { financeRouter } from "./modules/finance/finance.routes.js";
import { inventoryRouter } from "./modules/inventory/inventory.routes.js";
import { magajiaRouter } from "./modules/magajia/magajia.routes.js";
import { mastersRouter } from "./modules/masters/masters.routes.js";
import { periodsRouter } from "./modules/periods/periods.routes.js";
import { purchasingRouter } from "./modules/purchasing/purchasing.routes.js";
import { realtimeRouter } from "./modules/realtime/realtime.routes.js";
import { realtimeMutationBroadcastMiddleware } from "./modules/realtime/realtime.service.js";
import { receivingRouter } from "./modules/receiving/receiving.routes.js";
import { recipesRouter } from "./modules/recipes/recipes.routes.js";
import { reportingRouter } from "./modules/reporting/reporting.routes.js";
import { salesRouter } from "./modules/sales/sales.routes.js";
import { stockoutsRouter } from "./modules/stockouts/stockouts.routes.js";
import { syncRouter } from "./modules/sync/sync.routes.js";
import { wasteRouter } from "./modules/waste/waste.routes.js";

export function createApp(env: AppEnv = loadEnv()): Express {
  const app = express();

  app.use(helmet() as unknown as RequestHandler);
  app.use(
    cors({
      origin: env.CORS_ORIGINS.split(",").map((o) => o.trim()),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "2mb" }));
  app.use(cookieParser() as unknown as RequestHandler);
  app.use(requestIdMiddleware);
  app.use(auditContextMiddleware);
  app.use(realtimeMutationBroadcastMiddleware);

  app.get("/health", (_req: Request, res: Response) => {
    res.status(200).json({
      status: "ok",
      service: "oysta-api",
      timezone: env.APP_TIMEZONE,
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/events", realtimeRouter);
  app.use("/api/v1/admin", adminRouter);
  app.use("/api/v1/alerts", alertsRouter);
  app.use("/api/v1/approvals", approvalsRouter);
  app.use("/api/v1/audit", auditRouter);
  app.use("/api/v1/masters", mastersRouter);
  app.use("/api/v1/receipts", receivingRouter);
  app.use("/api/v1/inventory", inventoryRouter);
  app.use("/api/v1/counts", countsRouter);
  app.use("/api/v1/stockouts", stockoutsRouter);
  app.use("/api/v1/sync", syncRouter);
  app.use("/api/v1/recipes", recipesRouter);
  app.use("/api/v1/purchasing", purchasingRouter);
  app.use("/api/v1/waste", wasteRouter);
  app.use("/api/v1/sales", salesRouter);
  app.use("/api/v1/reports", reportingRouter);
  app.use("/api/v1/bar", barRouter);
  app.use("/api/v1/catering", cateringRouter);
  app.use("/api/v1/cabins", cabinsRouter);
  app.use("/api/v1/finance", financeRouter);
  app.use("/api/v1/periods", periodsRouter);
  app.use("/api/v1/magajia", magajiaRouter);
  app.use("/api/v1/costing", costingRouter);

  app.use(errorHandler);

  return app;
}
