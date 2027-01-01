"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../components/AuthGuard";
import { Modal } from "../../components/Modal";
import { PageLoader } from "../../components/PageLoader";
import { Pagination } from "../../components/Pagination";
import { SearchableSelect } from "../../components/SearchableSelect";
import { useRealtimeRefresh } from "../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken } from "../../lib/auth-client";
import { fmtInt } from "../../lib/format";

type AuditSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

interface AuditFieldChange {
  field: string;
  before: unknown;
  after: unknown;
  changeType: "ADDED" | "REMOVED" | "MODIFIED";
}

interface EnrichedAuditEvent {
  id: string;
  createdAt: string;
  timestampAccra: string;
  businessDate: string;
  action: string;
  label: string;
  category: string;
  severity: AuditSeverity;
  entityType: string;
  entityId: string | null;
  actorId: string | null;
  actorName: string;
  actorUsername: string | null;
  actorRoles: string[];
  reason: string | null;
  requestId: string | null;
  ipAddress: string | null;
  httpMeta: { httpMethod: string; httpPath: string; userAgent: string | null } | null;
  beforeJson: unknown;
  afterJson: unknown;
  changes: AuditFieldChange[];
  changeCount: number;
  checksum: string;
}

interface AuditTrailResponse {
  events: EnrichedAuditEvent[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  summary: {
    totalAll: number;
    totalFiltered: number;
    last24hCount: number;
    criticalHighCount: number;
    failedLoginsCount: number;
    activeActorsCount: number;
    byCategory: Record<string, number>;
    bySeverity: Record<AuditSeverity, number>;
  };
  filterOptions: {
    entityTypes: string[];
    actions: string[];
    actors: Array<{ id: string; label: string }>;
  };
}

const CATEGORY_LABELS: Record<string, string> = {
  AUTH_SECURITY: "Auth & Security",
  USER_ACCESS: "Users & Access",
  INVENTORY_LEDGER: "Inventory & Ledger",
  MASTER_DATA: "Master Data",
  RECIPES_PRICING: "Recipes & Pricing",
  FINANCE_PURCHASING: "Finance & Purchasing",
  REPORTING_EXPORTS: "Reporting & Exports",
  SYSTEM: "System",
};

const SEVERITY_COLORS: Record<AuditSeverity, { bg: string; fg: string; border: string }> = {
  CRITICAL: { bg: "#FEE2E2", fg: "#991B1B", border: "#FCA5A5" },
  HIGH: { bg: "#FFEDD5", fg: "#9A3412", border: "#FDBA74" },
  MEDIUM: { bg: "#DBEAFE", fg: "#1E40AF", border: "#93C5FD" },
  LOW: { bg: "#F1F5F9", fg: "#475569", border: "#CBD5E1" },
};

function formatValue(val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "string") return val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export default function AuditTrailPage() {
  const [data, setData] = useState<AuditTrailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<"csv" | "xlsx" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("ALL");
  const [severity, setSeverity] = useState("ALL");
  const [actorId, setActorId] = useState("ALL");
  const [entityType, setEntityType] = useState("ALL");
  const [entityId, setEntityId] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [selectedEvent, setSelectedEvent] = useState<EnrichedAuditEvent | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);

  const buildQueryString = useCallback(
    (override?: { page?: number; pageSize?: number; format?: "csv" | "xlsx" }) => {
      const params = new URLSearchParams();
      if (search.trim()) params.set("q", search.trim());
      if (category !== "ALL") params.set("category", category);
      if (severity !== "ALL") params.set("severity", severity);
      if (actorId !== "ALL") params.set("actorId", actorId);
      if (entityType !== "ALL") params.set("entityType", entityType);
      if (entityId.trim()) params.set("entityId", entityId.trim());
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);
      if (override?.format) {
        params.set("format", override.format);
      } else {
        params.set("page", String(override?.page ?? page));
        params.set("pageSize", String(override?.pageSize ?? pageSize));
      }
      return params.toString();
    },
    [search, category, severity, actorId, entityType, entityId, dateFrom, dateTo, page, pageSize],
  );

  const loadAudit = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) {
      setLoading(true);
      setErr(null);
    }
    try {
      const qs = buildQueryString();
      const res = await fetch(`${getApiUrl()}/api/v1/audit?${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = (await res.json().catch(() => null)) as AuditTrailResponse & {
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        if (!silent) setErr(body?.error?.message ?? `Failed to load audit trail (${res.status})`);
        return;
      }
      setData(body);
    } catch {
      if (!silent) setErr("Network error while loading audit trail.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [buildQueryString]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  useRealtimeRefresh(["audit"], () => loadAudit(true));

  function clearFilters() {
    setSearch("");
    setCategory("ALL");
    setSeverity("ALL");
    setActorId("ALL");
    setEntityType("ALL");
    setEntityId("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  }

  async function handleExport(format: "csv" | "xlsx") {
    const token = getStoredToken();
    if (!token) return;
    setExporting(format);
    setErr(null);
    try {
      const qs = buildQueryString({ format });
      const res = await fetch(`${getApiUrl()}/api/v1/audit/export?${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setErr(`Export failed (${res.status})`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `oysta-audit-trail-${new Date().toISOString().slice(0, 10)}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      void loadAudit();
    } catch {
      setErr("Network error while exporting audit trail.");
    } finally {
      setExporting(null);
    }
  }

  const categoryOptions = useMemo(
    () => [
      { value: "ALL", label: "All Categories" },
      ...Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value, label })),
    ],
    [],
  );

  const actorOptions = useMemo(
    () => [
      { value: "ALL", label: "All Users" },
      ...(data?.filterOptions.actors ?? []).map((a) => ({ value: a.id, label: a.label })),
    ],
    [data],
  );

  const entityTypeOptions = useMemo(
    () => [
      { value: "ALL", label: "All Entities" },
      ...(data?.filterOptions.entityTypes ?? []).map((et) => ({ value: et, label: et })),
    ],
    [data],
  );

  const summary = data?.summary;
  const events = data?.events ?? [];
  const hasActiveFilter =
    search.trim() !== "" ||
    category !== "ALL" ||
    severity !== "ALL" ||
    actorId !== "ALL" ||
    entityType !== "ALL" ||
    entityId !== "" ||
    dateFrom !== "" ||
    dateTo !== "";

  return (
    <AuthGuard requiredPermission="audit:read">
      <main style={{ width: "100%", display: "grid", gap: "1.15rem" }}>
        <div className="oysta-page-header">
          <div>
            <h1 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.45rem", fontWeight: 800 }}>
              Deep Audit Trail &amp; Compliance Log
            </h1>
            <p style={{ margin: "0.2rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.875rem" }}>
              Immutable, tamper-evident log of every user action, before/after field change, approval, price edit, and security event (Africa/Accra).
            </p>
          </div>
          <div className="oysta-page-header-actions">
            <button
              type="button"
              onClick={() => void loadAudit()}
              style={{
                padding: "0.55rem 0.95rem",
                borderRadius: "0.45rem",
                border: "1px solid #CBD5E1",
                backgroundColor: "#FFFFFF",
                color: oystaTheme.colors.navy[900],
                fontWeight: 700,
                cursor: "pointer",
                fontSize: "0.84rem",
              }}
            >
              Refresh
            </button>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleExport("csv")}
              style={{
                padding: "0.55rem 0.95rem",
                borderRadius: "0.45rem",
                border: "1px solid #CBD5E1",
                backgroundColor: "#FFFFFF",
                color: oystaTheme.colors.navy[900],
                fontWeight: 700,
                cursor: exporting ? "wait" : "pointer",
                fontSize: "0.84rem",
              }}
            >
              {exporting === "csv" ? "Exporting..." : "Export CSV"}
            </button>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleExport("xlsx")}
              style={{
                padding: "0.55rem 1.05rem",
                borderRadius: "0.45rem",
                border: "none",
                backgroundColor: oystaTheme.colors.gold[400],
                color: oystaTheme.colors.navy[900],
                fontWeight: 800,
                cursor: exporting ? "wait" : "pointer",
                fontSize: "0.84rem",
              }}
            >
              {exporting === "xlsx" ? "Exporting..." : "Export XLSX"}
            </button>
          </div>
        </div>

        {/* Summary KPI Cards */}
        <section
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
            gap: "0.85rem",
          }}
        >
          <button
            type="button"
            onClick={clearFilters}
            style={{
              textAlign: "left",
              padding: "1rem 1.15rem",
              backgroundColor: "#FFFFFF",
              borderRadius: "0.75rem",
              border: "1px solid #E2E8F0",
              borderTop: `4px solid ${oystaTheme.colors.navy[900]}`,
              cursor: "pointer",
            }}
          >
            <div style={{ fontSize: "0.76rem", fontWeight: 600, color: oystaTheme.colors.status.neutral }}>Total Events</div>
            <div style={{ fontSize: "1.55rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.2rem" }}>
              {fmtInt(summary?.totalAll ?? 0)}
            </div>
            <div style={{ fontSize: "0.73rem", color: oystaTheme.colors.status.neutral }}>
              Showing {fmtInt(summary?.totalFiltered ?? 0)} matching
            </div>
          </button>

          <div
            style={{
              padding: "1rem 1.15rem",
              backgroundColor: "#FFFFFF",
              borderRadius: "0.75rem",
              border: "1px solid #E2E8F0",
              borderTop: "4px solid #0284C7",
            }}
          >
            <div style={{ fontSize: "0.76rem", fontWeight: 600, color: oystaTheme.colors.status.neutral }}>Last 24 Hours</div>
            <div style={{ fontSize: "1.55rem", fontWeight: 800, color: "#0369A1", marginTop: "0.2rem" }}>
              {fmtInt(summary?.last24hCount ?? 0)}
            </div>
            <div style={{ fontSize: "0.73rem", color: oystaTheme.colors.status.neutral }}>Recent activity</div>
          </div>

          <button
            type="button"
            onClick={() => {
              setSeverity("CRITICAL");
              setCategory("ALL");
              setPage(1);
            }}
            style={{
              textAlign: "left",
              padding: "1rem 1.15rem",
              backgroundColor: "#FFFFFF",
              borderRadius: "0.75rem",
              border: "1px solid #E2E8F0",
              borderTop: "4px solid #DC2626",
              cursor: "pointer",
            }}
          >
            <div style={{ fontSize: "0.76rem", fontWeight: 600, color: oystaTheme.colors.status.neutral }}>Critical &amp; High Risk</div>
            <div style={{ fontSize: "1.55rem", fontWeight: 800, color: "#B91C1C", marginTop: "0.2rem" }}>
              {fmtInt(summary?.criticalHighCount ?? 0)}
            </div>
            <div style={{ fontSize: "0.73rem", color: oystaTheme.colors.status.neutral }}>
              {fmtInt(summary?.bySeverity.CRITICAL ?? 0)} critical · {fmtInt(summary?.bySeverity.HIGH ?? 0)} high
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setCategory("AUTH_SECURITY");
              setSeverity("ALL");
              setPage(1);
            }}
            style={{
              textAlign: "left",
              padding: "1rem 1.15rem",
              backgroundColor: "#FFFFFF",
              borderRadius: "0.75rem",
              border: "1px solid #E2E8F0",
              borderTop: `4px solid ${oystaTheme.colors.orange[500]}`,
              cursor: "pointer",
            }}
          >
            <div style={{ fontSize: "0.76rem", fontWeight: 600, color: oystaTheme.colors.status.neutral }}>Failed Logins / PIN</div>
            <div style={{ fontSize: "1.55rem", fontWeight: 800, color: "#C2410C", marginTop: "0.2rem" }}>
              {fmtInt(summary?.failedLoginsCount ?? 0)}
            </div>
            <div style={{ fontSize: "0.73rem", color: oystaTheme.colors.status.neutral }}>Click to filter security</div>
          </button>

          <div
            style={{
              padding: "1rem 1.15rem",
              backgroundColor: "#FFFFFF",
              borderRadius: "0.75rem",
              border: "1px solid #E2E8F0",
              borderTop: "4px solid #16A34A",
            }}
          >
            <div style={{ fontSize: "0.76rem", fontWeight: 600, color: oystaTheme.colors.status.neutral }}>Active Users Logged</div>
            <div style={{ fontSize: "1.55rem", fontWeight: 800, color: "#15803D", marginTop: "0.2rem" }}>
              {fmtInt(summary?.activeActorsCount ?? 0)}
            </div>
            <div style={{ fontSize: "0.73rem", color: oystaTheme.colors.status.neutral }}>Distinct actors</div>
          </div>
        </section>

        {/* Filter Bar */}
        <section
          style={{
            backgroundColor: "#FFFFFF",
            border: "1px solid #E2E8F0",
            borderRadius: "0.75rem",
            padding: "0.9rem",
            display: "grid",
            gap: "0.75rem",
          }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
              gap: "0.65rem",
              alignItems: "center",
            }}
          >
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search action, user, reason, IP, field..."
              style={{
                padding: "0.52rem 0.7rem",
                border: "1px solid #CBD5E1",
                borderRadius: "0.45rem",
                fontSize: "0.84rem",
              }}
            />
            <SearchableSelect
              value={category}
              onChange={(v) => {
                setCategory(v);
                setPage(1);
              }}
              options={categoryOptions}
            />
            <SearchableSelect
              value={severity}
              onChange={(v) => {
                setSeverity(v);
                setPage(1);
              }}
              options={[
                { value: "ALL", label: "All Severities" },
                { value: "CRITICAL", label: "Critical" },
                { value: "HIGH", label: "High" },
                { value: "MEDIUM", label: "Medium" },
                { value: "LOW", label: "Low" },
              ]}
            />
            <SearchableSelect
              value={actorId}
              onChange={(v) => {
                setActorId(v);
                setPage(1);
              }}
              options={actorOptions}
              searchPlaceholder="Search user..."
            />
            <SearchableSelect
              value={entityType}
              onChange={(v) => {
                setEntityType(v);
                setPage(1);
              }}
              options={entityTypeOptions}
              searchPlaceholder="Search entity..."
            />
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.65rem", alignItems: "center" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", fontSize: "0.8rem", fontWeight: 600 }}>
              <span>From:</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                style={{ padding: "0.4rem 0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem", fontSize: "0.8rem" }}
              />
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", fontSize: "0.8rem", fontWeight: 600 }}>
              <span>To:</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
                style={{ padding: "0.4rem 0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem", fontSize: "0.8rem" }}
              />
            </label>

            {entityId && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.4rem",
                  padding: "0.3rem 0.6rem",
                  borderRadius: "999px",
                  backgroundColor: "#E0E7FF",
                  color: "#1E3A8A",
                  fontSize: "0.76rem",
                  fontWeight: 700,
                }}
              >
                Record Timeline: {entityId.slice(0, 8)}…
                <button
                  type="button"
                  onClick={() => {
                    setEntityId("");
                    setPage(1);
                  }}
                  style={{ border: "none", background: "none", color: "#1E3A8A", fontWeight: 800, cursor: "pointer", padding: 0 }}
                >
                  ×
                </button>
              </span>
            )}

            {hasActiveFilter && (
              <button
                type="button"
                onClick={clearFilters}
                style={{
                  padding: "0.4rem 0.75rem",
                  borderRadius: "0.4rem",
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#F8FAFC",
                  color: oystaTheme.colors.navy[900],
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  marginLeft: "auto",
                }}
              >
                Clear Filters
              </button>
            )}
          </div>
        </section>

        {err && (
          <div style={{ backgroundColor: "#FEF2F2", border: "1px solid #FCA5A5", color: "#991B1B", borderRadius: "0.5rem", padding: "0.7rem 0.9rem", fontSize: "0.85rem", fontWeight: 600 }}>
            {err}
          </div>
        )}

        {loading ? (
          <PageLoader label="Loading audit trail..." />
        ) : (
          <div style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "0.75rem", overflow: "hidden" }}>
            <div className="oysta-table-wrap">
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
                <thead>
                  <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                    <th style={{ padding: "0.72rem" }}>Time (Accra)</th>
                    <th style={{ padding: "0.72rem" }}>Severity</th>
                    <th style={{ padding: "0.72rem" }}>Category</th>
                    <th style={{ padding: "0.72rem" }}>Action</th>
                    <th style={{ padding: "0.72rem" }}>Actor</th>
                    <th style={{ padding: "0.72rem" }}>Entity</th>
                    <th style={{ padding: "0.72rem" }}>Field Changes</th>
                    <th style={{ padding: "0.72rem" }}>Reason</th>
                    <th style={{ padding: "0.72rem" }}>IP / Request</th>
                    <th style={{ padding: "0.72rem" }}>Inspect</th>
                  </tr>
                </thead>
                <tbody>
                  {events.length === 0 ? (
                    <tr>
                      <td colSpan={10} style={{ padding: "2rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                        No audit events match your filters.
                      </td>
                    </tr>
                  ) : (
                    events.map((ev) => {
                      const sev = SEVERITY_COLORS[ev.severity];
                      const topChanges = ev.changes.slice(0, 2);
                      return (
                        <tr key={ev.id} style={{ borderTop: "1px solid #E2E8F0", verticalAlign: "top" }}>
                          <td style={{ padding: "0.65rem", whiteSpace: "nowrap", fontFamily: "monospace", fontSize: "0.76rem" }}>
                            {ev.timestampAccra}
                          </td>
                          <td style={{ padding: "0.65rem", whiteSpace: "nowrap" }}>
                            <span
                              style={{
                                display: "inline-block",
                                padding: "0.16rem 0.5rem",
                                borderRadius: "999px",
                                fontSize: "0.7rem",
                                fontWeight: 800,
                                backgroundColor: sev.bg,
                                color: sev.fg,
                                border: `1px solid ${sev.border}`,
                              }}
                            >
                              {ev.severity}
                            </span>
                          </td>
                          <td style={{ padding: "0.65rem", whiteSpace: "nowrap", fontWeight: 600 }}>
                            {CATEGORY_LABELS[ev.category] ?? ev.category}
                          </td>
                          <td style={{ padding: "0.65rem" }}>
                            <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900] }}>{ev.label}</div>
                            <div style={{ fontSize: "0.7rem", color: oystaTheme.colors.status.neutral, fontFamily: "monospace" }}>
                              {ev.action}
                            </div>
                          </td>
                          <td style={{ padding: "0.65rem", whiteSpace: "nowrap" }}>
                            <div style={{ fontWeight: 600 }}>{ev.actorName}</div>
                            {ev.actorRoles.length > 0 && (
                              <div style={{ fontSize: "0.7rem", color: oystaTheme.colors.status.neutral }}>
                                {ev.actorRoles.join(", ")}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: "0.65rem", whiteSpace: "nowrap" }}>
                            <div style={{ fontWeight: 600 }}>{ev.entityType}</div>
                            {ev.entityId && (
                              <div style={{ fontSize: "0.7rem", fontFamily: "monospace", color: oystaTheme.colors.status.neutral }}>
                                {ev.entityId.slice(0, 8)}…
                              </div>
                            )}
                          </td>
                          <td style={{ padding: "0.65rem", maxWidth: "260px" }}>
                            {ev.changeCount === 0 ? (
                              <span style={{ color: oystaTheme.colors.status.neutral }}>—</span>
                            ) : (
                              <div style={{ display: "grid", gap: "0.2rem" }}>
                                <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "#0369A1" }}>
                                  {ev.changeCount} field{ev.changeCount === 1 ? "" : "s"}
                                </span>
                                {topChanges.map((c) => (
                                  <div
                                    key={c.field}
                                    style={{
                                      fontSize: "0.72rem",
                                      color: "#334155",
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                    }}
                                    title={`${c.field}: ${formatValue(c.before)} → ${formatValue(c.after)}`}
                                  >
                                    <strong>{c.field}:</strong>{" "}
                                    {c.changeType === "ADDED"
                                      ? formatValue(c.after)
                                      : `${formatValue(c.before)} → ${formatValue(c.after)}`}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: "0.65rem", maxWidth: "220px", fontSize: "0.78rem", color: "#334155" }}>
                            {ev.reason ?? "—"}
                          </td>
                          <td style={{ padding: "0.65rem", whiteSpace: "nowrap", fontFamily: "monospace", fontSize: "0.72rem" }}>
                            <div>{ev.ipAddress ?? "—"}</div>
                            {ev.requestId && (
                              <div style={{ color: oystaTheme.colors.status.neutral }}>
                                {ev.requestId.slice(0, 8)}…
                              </div>
                            )}
                          </td>
                          <td style={{ padding: "0.65rem", whiteSpace: "nowrap" }}>
                            <button
                              type="button"
                              onClick={() => {
                                setShowRawJson(false);
                                setSelectedEvent(ev);
                              }}
                              style={{
                                padding: "0.3rem 0.65rem",
                                borderRadius: "0.38rem",
                                border: "1px solid #C7D2FE",
                                backgroundColor: "#EEF2FF",
                                color: "#1E3A8A",
                                fontSize: "0.75rem",
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <Pagination
              totalItems={data?.pagination.total ?? 0}
              page={data?.pagination.page ?? page}
              pageSize={data?.pagination.pageSize ?? pageSize}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next);
                setPage(1);
              }}
            />
          </div>
        )}

        <Modal
          open={Boolean(selectedEvent)}
          onClose={() => setSelectedEvent(null)}
          maxWidth="880px"
          ariaLabel="Inspect Audit Event"
        >
          {selectedEvent && (
            <div style={{ padding: "1.35rem", display: "grid", gap: "1rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem", flexWrap: "wrap" }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                    {selectedEvent.label}
                  </h2>
                  <p style={{ margin: "0.2rem 0 0", fontSize: "0.78rem", fontFamily: "monospace", color: oystaTheme.colors.status.neutral }}>
                    {selectedEvent.action} · Event ID: {selectedEvent.id}
                  </p>
                </div>
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                  {selectedEvent.entityId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEntityId(selectedEvent.entityId ?? "");
                        setEntityType(selectedEvent.entityType);
                        setSelectedEvent(null);
                        setPage(1);
                      }}
                      style={{
                        padding: "0.38rem 0.75rem",
                        borderRadius: "0.4rem",
                        border: "1px solid #C7D2FE",
                        backgroundColor: "#EEF2FF",
                        color: "#1E3A8A",
                        fontSize: "0.76rem",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      Filter Full History for This Record
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedEvent(null)}
                    style={{
                      padding: "0.38rem 0.75rem",
                      borderRadius: "0.4rem",
                      border: "1px solid #CBD5E1",
                      backgroundColor: "#F8FAFC",
                      fontWeight: 700,
                      cursor: "pointer",
                      fontSize: "0.78rem",
                    }}
                  >
                    Close
                  </button>
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                  gap: "0.65rem",
                  backgroundColor: "#F8FAFC",
                  border: "1px solid #E2E8F0",
                  borderRadius: "0.6rem",
                  padding: "0.85rem",
                  fontSize: "0.78rem",
                }}
              >
                <div><strong>Accra Time:</strong> {selectedEvent.timestampAccra}</div>
                <div><strong>UTC Time:</strong> <span style={{ fontFamily: "monospace" }}>{selectedEvent.createdAt}</span></div>
                <div><strong>Severity:</strong> {selectedEvent.severity}</div>
                <div><strong>Category:</strong> {CATEGORY_LABELS[selectedEvent.category] ?? selectedEvent.category}</div>
                <div><strong>Actor:</strong> {selectedEvent.actorName}{selectedEvent.actorUsername ? ` (${selectedEvent.actorUsername})` : ""}</div>
                <div><strong>Roles:</strong> {selectedEvent.actorRoles.join(", ") || "—"}</div>
                <div><strong>Entity:</strong> {selectedEvent.entityType}</div>
                <div><strong>Entity ID:</strong> <span style={{ fontFamily: "monospace" }}>{selectedEvent.entityId ?? "—"}</span></div>
                <div><strong>IP Address:</strong> <span style={{ fontFamily: "monospace" }}>{selectedEvent.ipAddress ?? "—"}</span></div>
                <div><strong>Request ID:</strong> <span style={{ fontFamily: "monospace" }}>{selectedEvent.requestId ?? "—"}</span></div>
                <div style={{ gridColumn: "1 / -1" }}>
                  <strong>HTTP Endpoint:</strong>{" "}
                  <span style={{ fontFamily: "monospace" }}>
                    {selectedEvent.httpMeta ? `${selectedEvent.httpMeta.httpMethod} ${selectedEvent.httpMeta.httpPath}` : "—"}
                  </span>
                </div>
                {selectedEvent.httpMeta?.userAgent && (
                  <div style={{ gridColumn: "1 / -1" }}>
                    <strong>User Agent:</strong>{" "}
                    <span style={{ color: oystaTheme.colors.status.neutral }}>{selectedEvent.httpMeta.userAgent}</span>
                  </div>
                )}
                <div style={{ gridColumn: "1 / -1" }}>
                  <strong>Reason:</strong> {selectedEvent.reason ?? "—"}
                </div>
                <div style={{ gridColumn: "1 / -1" }}>
                  <strong>SHA-256 Integrity Checksum:</strong>{" "}
                  <span style={{ fontFamily: "monospace", fontSize: "0.72rem", wordBreak: "break-all", color: "#065F46" }}>
                    {selectedEvent.checksum}
                  </span>
                </div>
              </div>

              <div>
                <h3 style={{ margin: "0 0 0.5rem", fontSize: "0.95rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                  Field-by-Field Changes ({selectedEvent.changeCount})
                </h3>
                {selectedEvent.changes.length === 0 ? (
                  <p style={{ margin: 0, fontSize: "0.82rem", color: oystaTheme.colors.status.neutral }}>
                    No structured field differences recorded for this event.
                  </p>
                ) : (
                  <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.55rem" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8rem" }}>
                      <thead>
                        <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                          <th style={{ padding: "0.55rem 0.65rem" }}>Field</th>
                          <th style={{ padding: "0.55rem 0.65rem" }}>Change</th>
                          <th style={{ padding: "0.55rem 0.65rem" }}>Before</th>
                          <th style={{ padding: "0.55rem 0.65rem" }}>After</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedEvent.changes.map((c) => {
                          const badgeBg =
                            c.changeType === "ADDED" ? "#DCFCE7" : c.changeType === "REMOVED" ? "#FEE2E2" : "#DBEAFE";
                          const badgeFg =
                            c.changeType === "ADDED" ? "#166534" : c.changeType === "REMOVED" ? "#991B1B" : "#1E40AF";
                          return (
                            <tr key={c.field} style={{ borderTop: "1px solid #E2E8F0" }}>
                              <td style={{ padding: "0.55rem 0.65rem", fontFamily: "monospace", fontWeight: 700 }}>{c.field}</td>
                              <td style={{ padding: "0.55rem 0.65rem" }}>
                                <span style={{ padding: "0.14rem 0.45rem", borderRadius: "999px", fontSize: "0.68rem", fontWeight: 800, backgroundColor: badgeBg, color: badgeFg }}>
                                  {c.changeType}
                                </span>
                              </td>
                              <td style={{ padding: "0.55rem 0.65rem", fontFamily: "monospace", color: "#991B1B", wordBreak: "break-word" }}>
                                {formatValue(c.before)}
                              </td>
                              <td style={{ padding: "0.55rem 0.65rem", fontFamily: "monospace", color: "#166534", wordBreak: "break-word" }}>
                                {formatValue(c.after)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowRawJson((p) => !p)}
                  style={{
                    padding: "0.35rem 0.7rem",
                    borderRadius: "0.4rem",
                    border: "1px solid #CBD5E1",
                    backgroundColor: "#F8FAFC",
                    fontSize: "0.78rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {showRawJson ? "Hide Raw JSON" : "Show Raw Before / After JSON"}
                </button>
                {showRawJson && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: "0.75rem", marginTop: "0.6rem" }}>
                    <div>
                      <div style={{ fontSize: "0.74rem", fontWeight: 700, marginBottom: "0.25rem", color: "#991B1B" }}>Before JSON</div>
                      <pre style={{ margin: 0, padding: "0.65rem", borderRadius: "0.45rem", backgroundColor: "#0F172A", color: "#F8FAFC", fontSize: "0.72rem", overflowX: "auto" }}>
                        {JSON.stringify(selectedEvent.beforeJson, null, 2)}
                      </pre>
                    </div>
                    <div>
                      <div style={{ fontSize: "0.74rem", fontWeight: 700, marginBottom: "0.25rem", color: "#166534" }}>After JSON</div>
                      <pre style={{ margin: 0, padding: "0.65rem", borderRadius: "0.45rem", backgroundColor: "#0F172A", color: "#F8FAFC", fontSize: "0.72rem", overflowX: "auto" }}>
                        {JSON.stringify(selectedEvent.afterJson, null, 2)}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </Modal>
      </main>
    </AuthGuard>
  );
}
