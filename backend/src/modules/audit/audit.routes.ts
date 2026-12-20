import ExcelJS from "exceljs";
import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePermission, type AuthenticatedRequest } from "../auth/auth.middleware.js";
import { queryAuditTrail, recordAuditEvent } from "./audit.service.js";

export const auditRouter: Router = Router();

const categoryEnum = z.enum([
  "AUTH_SECURITY",
  "USER_ACCESS",
  "INVENTORY_LEDGER",
  "MASTER_DATA",
  "RECIPES_PRICING",
  "FINANCE_PURCHASING",
  "REPORTING_EXPORTS",
  "SYSTEM",
]);

const severityEnum = z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW"]);

const querySchema = z.object({
  q: z.string().max(200).optional(),
  category: categoryEnum.optional(),
  severity: severityEnum.optional(),
  action: z.string().max(100).optional(),
  entityType: z.string().max(100).optional(),
  entityId: z.string().uuid().optional(),
  actorId: z.string().uuid().optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(200).optional(),
});

const exportSchema = querySchema.extend({
  format: z.enum(["csv", "xlsx"]).default("xlsx"),
});

function csvEscape(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function summarizeChanges(
  changes: Array<{ field: string; before: unknown; after: unknown; changeType: string }>,
): string {
  if (changes.length === 0) return "";
  return changes
    .map((c) => {
      const b = c.before === null || c.before === undefined ? "—" : JSON.stringify(c.before);
      const a = c.after === null || c.after === undefined ? "—" : JSON.stringify(c.after);
      return `${c.field}: ${b} -> ${a}`;
    })
    .join(" | ");
}

auditRouter.get(
  "/",
  authenticate,
  requirePermission("audit:read"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const filters = querySchema.parse(req.query);
      const result = await queryAuditTrail(filters);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

auditRouter.get(
  "/export",
  authenticate,
  requirePermission("audit:read"),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = exportSchema.parse(req.query);
      const { format, ...filters } = parsed;
      const result = await queryAuditTrail({ ...filters, page: 1, pageSize: 2000 });

      await recordAuditEvent({
        actorId: req.auth!.userId,
        action: "AUDIT_LOG_EXPORTED",
        entityType: "AuditEvent",
        afterJson: {
          format,
          exportedCount: result.events.length,
          filters: {
            q: filters.q ?? null,
            category: filters.category ?? null,
            severity: filters.severity ?? null,
            entityType: filters.entityType ?? null,
            entityId: filters.entityId ?? null,
            actorId: filters.actorId ?? null,
            dateFrom: filters.dateFrom ?? null,
            dateTo: filters.dateTo ?? null,
          },
        },
        reason: `Exported compliance audit trail (${format.toUpperCase()}, ${result.events.length} rows)`,
      });

      const dateTag = new Date().toISOString().slice(0, 10);
      const headers = [
        "Timestamp (Africa/Accra)",
        "Timestamp (UTC)",
        "Severity",
        "Category",
        "Action",
        "Action Code",
        "Actor",
        "Username",
        "Roles",
        "Entity Type",
        "Entity ID",
        "Changed Fields Count",
        "Field Changes (Before -> After)",
        "Reason",
        "IP Address",
        "Request ID",
        "HTTP Endpoint",
        "SHA-256 Checksum",
      ];

      if (format === "csv") {
        const lines = [
          headers.map(csvEscape).join(","),
          ...result.events.map((ev) =>
            [
              ev.timestampAccra,
              ev.createdAt,
              ev.severity,
              ev.category,
              ev.label,
              ev.action,
              ev.actorName,
              ev.actorUsername ?? "",
              ev.actorRoles.join("; "),
              ev.entityType,
              ev.entityId ?? "",
              ev.changeCount,
              summarizeChanges(ev.changes),
              ev.reason ?? "",
              ev.ipAddress ?? "",
              ev.requestId ?? "",
              ev.httpMeta ? `${ev.httpMeta.httpMethod} ${ev.httpMeta.httpPath}` : "",
              ev.checksum,
            ]
              .map(csvEscape)
              .join(","),
          ),
        ];
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="oysta-audit-trail-${dateTag}.csv"`);
        res.send(lines.join("\n"));
        return;
      }

      const wb = new ExcelJS.Workbook();
      wb.creator = "OYSTA-Marida Platform";
      wb.created = new Date();
      const ws = wb.addWorksheet("Audit Trail");

      const titleRow = ws.addRow(["OYSTA-Marida Deep Audit Trail & Compliance Log"]);
      titleRow.font = { bold: true, size: 14, color: { argb: "FF1D1D48" } };
      ws.addRow([`Generated: ${new Date().toISOString()} | Records: ${result.events.length} | Timezone: Africa/Accra`]);
      ws.addRow([]);

      const headerRow = ws.addRow(headers);
      headerRow.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D1D48" } };
        cell.alignment = { vertical: "middle", horizontal: "left" };
      });

      for (const ev of result.events) {
        ws.addRow([
          ev.timestampAccra,
          ev.createdAt,
          ev.severity,
          ev.category,
          ev.label,
          ev.action,
          ev.actorName,
          ev.actorUsername ?? "",
          ev.actorRoles.join("; "),
          ev.entityType,
          ev.entityId ?? "",
          ev.changeCount,
          summarizeChanges(ev.changes),
          ev.reason ?? "",
          ev.ipAddress ?? "",
          ev.requestId ?? "",
          ev.httpMeta ? `${ev.httpMeta.httpMethod} ${ev.httpMeta.httpPath}` : "",
          ev.checksum,
        ]);
      }

      const colWidths = [20, 24, 11, 20, 24, 26, 22, 16, 18, 18, 36, 10, 48, 32, 16, 36, 32, 66];
      colWidths.forEach((w, i) => {
        ws.getColumn(i + 1).width = w;
      });
      ws.views = [{ state: "frozen", ySplit: 4 }];

      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      res.setHeader("Content-Disposition", `attachment; filename="oysta-audit-trail-${dateTag}.xlsx"`);
      const buffer = await wb.xlsx.writeBuffer();
      res.send(Buffer.from(buffer));
    } catch (err) {
      next(err);
    }
  },
);
