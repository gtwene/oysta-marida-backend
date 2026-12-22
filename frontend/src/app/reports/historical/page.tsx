"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { useRealtimeRefresh } from "../../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken, getStoredUser } from "../../../lib/auth-client";
import { fmtGhs, fmtInt, fmtMoney, fmtQty } from "../../../lib/format";

interface MonthlySnapshotResponse {
  month: string;
  monthLabel: string;
  periodStart: string;
  periodEnd: string;
  periodStatus: string;
  certifiedAt: string | null;
  generatedAt: string;
  outletScope: { id: string | null; name: string };
  outlets: Array<{ id: string; code: string; name: string }>;
  availableMonths: Array<{ month: string; label: string }>;
  summary: {
    openingCarriedForwardGhs: string;
    openingsInMonthGhs: string;
    openingTotalGhs: string;
    receiptsValueGhs: string;
    transfersInValueGhs: string;
    transfersOutValueGhs: string;
    consumptionValueGhs: string;
    wasteValueGhs: string;
    returnsValueGhs: string;
    closingValueGhs: string;
    netSalesGhs: string;
    salesReportCount: number;
    standardCogsGhs: string;
    standardGpGhs: string;
    standardGpPct: string | null;
    actualCogsGhs: string;
    actualGpGhs: string;
    actualGpPct: string | null;
    costVarianceGhs: string;
    uncostedSalesLines: number;
    activeBalanceRows: number;
    wasteEventCount: number;
    stockoutCount: number;
    estimatedLostRevenueGhs: string;
  };
  stageBreakdown: {
    stage1ValueGhs: string;
    stage2ValueGhs: string;
    stage3ValueGhs: string;
    combinedClosingValueGhs: string;
  };
  trend: Array<{
    month: string;
    label: string;
    receiptsValueGhs: string;
    netSalesGhs: string;
    wasteValueGhs: string;
    closingValueGhs: string;
  }>;
  byCategory: Array<{
    category: string;
    group: "FOOD_STORE" | "BEVERAGE_BAR" | "OTHER";
    itemCount: number;
    openingValueGhs: string;
    receiptsValueGhs: string;
    wasteValueGhs: string;
    stage1ValueGhs: string;
    stage2ValueGhs: string;
    stage3ValueGhs: string;
    closingValueGhs: string;
  }>;
  inventoryRows: Array<{
    itemId: string;
    itemCode: string;
    itemName: string;
    category: string;
    baseUnit: string;
    locationId: string;
    locationCode: string;
    locationName: string;
    stockStage: string;
    openingQty: string;
    openingValueGhs: string;
    openingsInMonthQty: string;
    receiptsQty: string;
    receiptsValueGhs: string;
    transfersInQty: string;
    transfersOutQty: string;
    consumptionQty: string;
    wasteQty: string;
    wasteValueGhs: string;
    returnsQty: string;
    countAdjQty: string;
    closingQty: string;
    closingUnitCostGhs: string;
    closingValueGhs: string;
  }>;
  salesByOutlet: Array<{
    outletId: string;
    outletCode: string;
    outletName: string;
    reportCount: number;
    netSalesGhs: string;
    standardCogsGhs: string;
    standardGpGhs: string;
    standardGpPct: string | null;
  }>;
  salesReports: Array<{
    id: string;
    businessDate: string;
    outletId: string;
    outletName: string;
    shift: string;
    channel: string;
    reportRef: string;
    reportedTotalGhs: string;
    status: string;
    uncostedLines: number;
  }>;
  wasteEvents: Array<{
    id: string;
    businessDate: string;
    itemCode: string;
    itemName: string;
    baseUnit: string;
    locationCode: string;
    locationName: string;
    baseQty: string;
    wasteType: string;
    reason: string;
  }>;
  stockoutIncidents: Array<{
    id: string;
    startedAt: string;
    outletName: string;
    productName: string;
    itemName: string | null;
    estimatedLostUnits: string;
    estimatedLostRevenueGhs: string;
    reason: string;
    status: string;
  }>;
}

function getDefaultMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export default function HistoricalReportsPage() {
  const [month, setMonth] = useState<string>(() => getDefaultMonth());
  const [outletId, setOutletId] = useState<string>("");
  const [report, setReport] = useState<MonthlySnapshotResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<"xlsx" | "csv" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"inventory" | "categories" | "sales" | "risk">("inventory");
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [canExport, setCanExport] = useState(false);

  useEffect(() => {
    const u = getStoredUser();
    setCanExport(
      Boolean(u?.roles.includes("ADMIN")) ||
        Boolean(u?.permissions.includes("*")) ||
        Boolean(u?.permissions.includes("reports:export")),
    );
  }, []);

  const loadSnapshot = useCallback(async (selectedMonth: string, selectedOutlet: string, silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const params = new URLSearchParams({ month: selectedMonth });
      if (selectedOutlet) params.set("outletId", selectedOutlet);
      const res = await fetch(`${getApiUrl()}/api/v1/reports/monthly-snapshot?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        if (!silent) throw new Error(body?.error?.message ?? `Failed to load report (${res.status})`);
        return;
      }
      const data = (await res.json()) as MonthlySnapshotResponse;
      setReport(data);
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : "Could not load historical report.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot(month, outletId);
  }, [loadSnapshot, month, outletId]);

  useRealtimeRefresh(["reports", "inventory", "sales", "finance"], () => loadSnapshot(month, outletId, true));

  useEffect(() => {
    setPage(1);
  }, [tab, search, catFilter, month, outletId]);

  async function handleExport(format: "xlsx" | "csv") {
    const token = getStoredToken();
    if (!token) return;
    setExporting(format);
    setError(null);
    try {
      const params = new URLSearchParams({ month, format });
      if (outletId) params.set("outletId", outletId);
      const res = await fetch(`${getApiUrl()}/api/v1/reports/monthly-snapshot/export?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? "Export failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `oysta-monthly-snapshot-${month}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(null);
    }
  }

  const filteredInventory = useMemo(() => {
    const rows = report?.inventoryRows ?? [];
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (catFilter !== "ALL" && r.category !== catFilter) return false;
      if (!q) return true;
      return (
        r.itemName.toLowerCase().includes(q) ||
        r.itemCode.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.locationCode.toLowerCase().includes(q)
      );
    });
  }, [report?.inventoryRows, search, catFilter]);

  const filteredCategories = useMemo(() => {
    const rows = report?.byCategory ?? [];
    const q = search.trim().toLowerCase();
    return rows.filter((c) => (!q ? true : c.category.toLowerCase().includes(q)));
  }, [report?.byCategory, search]);

  const maxTrendVal = useMemo(() => {
    const pts = report?.trend ?? [];
    let max = 1;
    for (const p of pts) {
      max = Math.max(
        max,
        Number(p.closingValueGhs),
        Number(p.receiptsValueGhs),
        Number(p.netSalesGhs),
        Number(p.wasteValueGhs),
      );
    }
    return max;
  }, [report?.trend]);

  const varianceNum = Number(report?.summary.costVarianceGhs ?? 0);
  const isCertified = report?.periodStatus === "CERTIFIED_LOCKED";

  return (
    <AuthGuard requiredPermission="reports:read">
      <main style={{ width: "100%", display: "grid", gap: "1.15rem" }}>
        <style>{`
          @media print {
            .oysta-sidebar-desktop,
            .oysta-no-print,
            header {
              display: none !important;
            }
            .oysta-app-main {
              margin-left: 0 !important;
            }
            body {
              background: #fff !important;
            }
          }
        `}</style>

        {/* Header */}
        <div className="oysta-page-header">
          <div>
            <h1 style={{ margin: 0, fontSize: "1.5rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
              Historical Monthly Reports
            </h1>
            <p style={{ margin: "0.2rem 0 0", fontSize: "0.88rem", color: oystaTheme.colors.status.neutral }}>
              Exact month-end snapshot reconstructed from the immutable ledger — unaffected by later price changes.
            </p>
          </div>
          <div className="oysta-page-header-actions oysta-no-print">
            {canExport && (
              <>
                <button
                  type="button"
                  disabled={exporting !== null || loading}
                  onClick={() => void handleExport("xlsx")}
                  style={{
                    padding: "0.55rem 0.95rem",
                    borderRadius: "0.5rem",
                    backgroundColor: oystaTheme.colors.gold[500],
                    color: oystaTheme.colors.navy[950],
                    fontWeight: 700,
                    fontSize: "0.84rem",
                    border: "none",
                    cursor: exporting ? "wait" : "pointer",
                  }}
                >
                  {exporting === "xlsx" ? "Exporting..." : "Export Excel (.xlsx)"}
                </button>
                <button
                  type="button"
                  disabled={exporting !== null || loading}
                  onClick={() => void handleExport("csv")}
                  style={{
                    padding: "0.55rem 0.95rem",
                    borderRadius: "0.5rem",
                    backgroundColor: "#FFFFFF",
                    color: oystaTheme.colors.navy[900],
                    fontWeight: 600,
                    fontSize: "0.84rem",
                    border: "1px solid #CBD5E1",
                    cursor: exporting ? "wait" : "pointer",
                  }}
                >
                  {exporting === "csv" ? "Exporting..." : "Export CSV"}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              style={{
                padding: "0.55rem 0.95rem",
                borderRadius: "0.5rem",
                backgroundColor: oystaTheme.colors.navy[900],
                color: "#FFFFFF",
                fontWeight: 600,
                fontSize: "0.84rem",
                border: "none",
                cursor: "pointer",
              }}
            >
              Print / Save PDF
            </button>
          </div>
        </div>

        {/* Month & Outlet Controls */}
        <section
          className="oysta-no-print"
          style={{
            backgroundColor: "#FFFFFF",
            border: "1px solid #E2E8F0",
            borderRadius: "0.75rem",
            padding: "0.95rem 1rem",
            display: "grid",
            gap: "0.75rem",
          }}
        >
          <div className="oysta-filter-bar">
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.78rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
              <span>Select Month</span>
              <input
                type="month"
                value={month}
                onChange={(e) => {
                  if (e.target.value) setMonth(e.target.value);
                }}
                style={{ padding: "0.55rem 0.7rem", minHeight: "44px" }}
              />
            </label>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.78rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
              <span>Outlet Scope</span>
              <SearchableSelect
                value={outletId}
                onChange={setOutletId}
                placeholder="All Outlets (Consolidated)"
                searchPlaceholder="Search outlet..."
                options={[
                  { value: "", label: "All Outlets (Consolidated)", keywords: "all consolidated" },
                  ...(report?.outlets ?? []).map((o) => ({
                    value: o.id,
                    label: `${o.name} (${o.code})`,
                    keywords: `${o.name} ${o.code}`,
                  })),
                ]}
              />
            </label>
          </div>

          {report && report.availableMonths.length > 0 && (
            <div style={{ display: "grid", gap: "0.3rem" }}>
              <span style={{ fontSize: "0.72rem", fontWeight: 700, color: oystaTheme.colors.status.neutral, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                Quick Jump — Months with Activity
              </span>
              <div className="oysta-pill-strip">
                {report.availableMonths.map((am) => {
                  const active = am.month === month;
                  return (
                    <button
                      key={am.month}
                      type="button"
                      onClick={() => setMonth(am.month)}
                      style={{
                        padding: "0.38rem 0.78rem",
                        borderRadius: "999px",
                        border: `1px solid ${active ? oystaTheme.colors.orange[500] : "#CBD5E1"}`,
                        backgroundColor: active ? oystaTheme.colors.orange[500] : "#F8FAFC",
                        color: active ? "#FFFFFF" : oystaTheme.colors.navy[900],
                        fontSize: "0.78rem",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      {am.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {error && (
          <div className="oysta-toast" style={{ padding: "0.85rem 1rem", borderRadius: "0.6rem", backgroundColor: "#FEF2F2", border: "1px solid #FECACA", color: "#991B1B", fontWeight: 600 }}>
            {error}
          </div>
        )}

        {loading ? (
          <PageLoader label={`Reconstructing ${month} historical snapshot...`} />
        ) : report ? (
          <>
            {/* Status & Data Completeness Banner */}
            <div
              style={{
                padding: "0.7rem 1rem",
                borderRadius: "0.65rem",
                border: `1px solid ${isCertified ? "#A7F3D0" : "#FDE68A"}`,
                backgroundColor: isCertified ? "#ECFDF5" : "#FFFBEB",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.5rem",
                fontSize: "0.84rem",
              }}
            >
              <div>
                <strong style={{ color: isCertified ? "#065F46" : "#92400E" }}>
                  {report.monthLabel} · {report.outletScope.name}
                </strong>{" "}
                <span style={{ color: oystaTheme.colors.status.neutral }}>
                  ({report.periodStart} to {report.periodEnd})
                </span>
              </div>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
                <span
                  style={{
                    padding: "0.2rem 0.65rem",
                    borderRadius: "999px",
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    backgroundColor: isCertified ? "#D1FAE5" : "#FEF3C7",
                    color: isCertified ? "#065F46" : "#92400E",
                  }}
                >
                  {isCertified ? "CERTIFIED & LOCKED" : "OPEN — NOT YET CERTIFIED"}
                </span>
                {report.summary.uncostedSalesLines > 0 && (
                  <span style={{ padding: "0.2rem 0.65rem", borderRadius: "999px", fontSize: "0.74rem", fontWeight: 700, backgroundColor: "#FEE2E2", color: "#991B1B" }}>
                    {fmtInt(report.summary.uncostedSalesLines)} uncosted sales line(s)
                  </span>
                )}
              </div>
            </div>

            {/* 6 Animated KPI Cards */}
            <section className="oysta-kpi-grid">
              <div style={{ backgroundColor: "#FFFFFF", padding: "1.05rem", borderRadius: "0.8rem", border: "1px solid #E2E8F0", borderTop: `4px solid ${oystaTheme.colors.navy[900]}` }}>
                <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 700 }}>Closing Stock Value</div>
                <div style={{ fontSize: "1.4rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.2rem" }}>
                  {fmtGhs(report.stageBreakdown.combinedClosingValueGhs)}
                </div>
                <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.status.neutral, marginTop: "0.25rem" }}>
                  S1: {fmtGhs(report.stageBreakdown.stage1ValueGhs)} · S2: {fmtGhs(report.stageBreakdown.stage2ValueGhs)} · S3: {fmtGhs(report.stageBreakdown.stage3ValueGhs)}
                </div>
              </div>

              <div style={{ backgroundColor: "#FFFFFF", padding: "1.05rem", borderRadius: "0.8rem", border: "1px solid #E2E8F0", borderTop: `4px solid ${oystaTheme.colors.gold[500]}` }}>
                <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 700 }}>Purchases (GRN Receipts)</div>
                <div style={{ fontSize: "1.4rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.2rem" }}>
                  {fmtGhs(report.summary.receiptsValueGhs)}
                </div>
                <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.status.neutral, marginTop: "0.25rem" }}>
                  Opening Total: {fmtGhs(report.summary.openingTotalGhs)}
                </div>
              </div>

              <div style={{ backgroundColor: "#FFFFFF", padding: "1.05rem", borderRadius: "0.8rem", border: "1px solid #E2E8F0", borderTop: "4px solid #10B981" }}>
                <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 700 }}>Net Sales &amp; Actual GP</div>
                <div style={{ fontSize: "1.4rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.2rem" }}>
                  {fmtGhs(report.summary.netSalesGhs)}
                </div>
                <div style={{ fontSize: "0.72rem", color: "#065F46", marginTop: "0.25rem", fontWeight: 600 }}>
                  GP: {fmtGhs(report.summary.actualGpGhs)} ({report.summary.actualGpPct !== null ? `${report.summary.actualGpPct}%` : "N/A"})
                </div>
              </div>

              <div style={{ backgroundColor: "#FFFFFF", padding: "1.05rem", borderRadius: "0.8rem", border: "1px solid #E2E8F0", borderTop: `4px solid ${oystaTheme.colors.orange[500]}` }}>
                <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 700 }}>Actual COGS &amp; Variance</div>
                <div style={{ fontSize: "1.4rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.2rem" }}>
                  {fmtGhs(report.summary.actualCogsGhs)}
                </div>
                <div style={{ fontSize: "0.72rem", color: varianceNum > 0 ? "#B91C1C" : "#065F46", marginTop: "0.25rem", fontWeight: 600 }}>
                  Var: {fmtGhs(report.summary.costVarianceGhs)} ({varianceNum > 0 ? "Adverse" : varianceNum < 0 ? "Favourable" : "On target"})
                </div>
              </div>

              <div style={{ backgroundColor: "#FFFFFF", padding: "1.05rem", borderRadius: "0.8rem", border: "1px solid #E2E8F0", borderTop: "4px solid #DC2626" }}>
                <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 700 }}>Wastage / Spoilage Losses</div>
                <div style={{ fontSize: "1.4rem", fontWeight: 800, color: Number(report.summary.wasteValueGhs) > 0 ? "#B91C1C" : oystaTheme.colors.navy[900], marginTop: "0.2rem" }}>
                  {fmtGhs(report.summary.wasteValueGhs)}
                </div>
                <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.status.neutral, marginTop: "0.25rem" }}>
                  {fmtInt(report.summary.wasteEventCount)} recorded waste event(s)
                </div>
              </div>

              <div style={{ backgroundColor: "#FFFFFF", padding: "1.05rem", borderRadius: "0.8rem", border: "1px solid #E2E8F0", borderTop: "4px solid #6366F1" }}>
                <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 700 }}>Stockout Incidents</div>
                <div style={{ fontSize: "1.4rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.2rem" }}>
                  {fmtInt(report.summary.stockoutCount)}
                </div>
                <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.status.neutral, marginTop: "0.25rem" }}>
                  Est. lost rev: {fmtGhs(report.summary.estimatedLostRevenueGhs)}
                </div>
              </div>
            </section>

            {/* 6-Month Rolling Trend */}
            <section style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "0.8rem", padding: "1.1rem 1.2rem", display: "grid", gap: "0.8rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                <h2 style={{ margin: 0, fontSize: "1rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                  6-Month Rolling Trend (click any month to inspect)
                </h2>
                <div style={{ display: "flex", gap: "0.85rem", fontSize: "0.75rem", fontWeight: 600, flexWrap: "wrap" }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}><span style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: "#282050" }} /> Closing Stock</span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}><span style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: "#D89040" }} /> Receipts</span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}><span style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: "#10B981" }} /> Net Sales</span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}><span style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: "#DC2626" }} /> Waste</span>
                </div>
              </div>

              <div style={{ display: "grid", gap: "0.65rem" }}>
                {report.trend.map((pt) => {
                  const isSelected = pt.month === month;
                  const bars = [
                    { label: "Closing", val: Number(pt.closingValueGhs), color: "#282050" },
                    { label: "Receipts", val: Number(pt.receiptsValueGhs), color: "#D89040" },
                    { label: "Sales", val: Number(pt.netSalesGhs), color: "#10B981" },
                    { label: "Waste", val: Number(pt.wasteValueGhs), color: "#DC2626" },
                  ];
                  return (
                    <button
                      key={pt.month}
                      type="button"
                      onClick={() => setMonth(pt.month)}
                      style={{
                        textAlign: "left",
                        border: `1px solid ${isSelected ? oystaTheme.colors.orange[500] : "#E2E8F0"}`,
                        backgroundColor: isSelected ? "#FFF7ED" : "#F8FAFC",
                        borderRadius: "0.55rem",
                        padding: "0.6rem 0.75rem",
                        cursor: "pointer",
                        display: "grid",
                        gap: "0.35rem",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.4rem" }}>
                        <strong style={{ color: oystaTheme.colors.navy[900], fontSize: "0.84rem" }}>
                          {pt.label} {isSelected ? "· Selected" : ""}
                        </strong>
                        <span style={{ fontSize: "0.74rem", color: oystaTheme.colors.status.neutral }}>
                          Close {fmtGhs(pt.closingValueGhs)} · Rcpt {fmtGhs(pt.receiptsValueGhs)} · Sales {fmtGhs(pt.netSalesGhs)} · Waste {fmtGhs(pt.wasteValueGhs)}
                        </span>
                      </div>
                      <div style={{ display: "grid", gap: "0.2rem" }}>
                        {bars.map((b) =>
                          b.val > 0 ? (
                            <div key={b.label} style={{ height: "6px", backgroundColor: "#E2E8F0", borderRadius: "999px", overflow: "hidden" }}>
                              <div
                                className="oysta-bar-fill"
                                style={{
                                  width: `${Math.max((b.val / maxTrendVal) * 100, 2)}%`,
                                  height: "100%",
                                  backgroundColor: b.color,
                                  borderRadius: "999px",
                                }}
                              />
                            </div>
                          ) : null,
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Tabs & Search */}
            <div className="oysta-no-print" style={{ display: "grid", gap: "0.7rem" }}>
              <div className="oysta-pill-strip">
                {[
                  { id: "inventory" as const, label: `Inventory Snapshot (${fmtInt(filteredInventory.length)})` },
                  { id: "categories" as const, label: `Categories (${fmtInt(filteredCategories.length)})` },
                  { id: "sales" as const, label: `Sales & Outlets (${fmtInt(report.salesReports.length)})` },
                  { id: "risk" as const, label: `Waste & Stockouts (${fmtInt(report.wasteEvents.length + report.stockoutIncidents.length)})` },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    style={{
                      padding: "0.5rem 0.9rem",
                      borderRadius: "0.45rem",
                      border: "none",
                      fontWeight: 700,
                      fontSize: "0.84rem",
                      cursor: "pointer",
                      backgroundColor: tab === t.id ? oystaTheme.colors.navy[900] : "#E2E8F0",
                      color: tab === t.id ? "#FFFFFF" : oystaTheme.colors.navy[900],
                    }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {(tab === "inventory" || tab === "categories") && (
                <div className="oysta-filter-bar">
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search item, code, category, location..."
                    style={{ padding: "0.55rem 0.75rem", minHeight: "44px" }}
                  />
                  {tab === "inventory" && (
                    <SearchableSelect
                      value={catFilter}
                      onChange={setCatFilter}
                      placeholder="All Categories"
                      searchPlaceholder="Search category..."
                      options={[
                        { value: "ALL", label: "All Categories" },
                        ...report.byCategory.map((c) => ({
                          value: c.category,
                          label: `${c.category} (${c.itemCount})`,
                          keywords: c.category,
                        })),
                      ]}
                    />
                  )}
                </div>
              )}
            </div>

            {/* Tab Content */}
            {tab === "inventory" && (
              <section style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "0.75rem", overflow: "hidden" }}>
                <div className="oysta-table-wrap">
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
                    <thead>
                      <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                        <th style={{ padding: "0.7rem" }}>Item</th>
                        <th style={{ padding: "0.7rem" }}>Location</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Opening</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Receipts</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Trf In</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Trf Out</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Usage</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Waste</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Adj</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Closing Qty</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Closing Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredInventory.length === 0 ? (
                        <tr>
                          <td colSpan={11} style={{ padding: "2rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                            No inventory activity recorded for {report.monthLabel}.
                          </td>
                        </tr>
                      ) : (
                        filteredInventory.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                          <tr key={`${r.itemId}-${r.locationId}`} style={{ borderTop: "1px solid #E2E8F0" }}>
                            <td style={{ padding: "0.62rem 0.7rem" }}>
                              <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900] }}>{r.itemName}</div>
                              <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.status.neutral }}>
                                {r.itemCode} · {r.category} · {r.baseUnit}
                              </div>
                            </td>
                            <td style={{ padding: "0.62rem 0.7rem", whiteSpace: "nowrap" }}>{r.locationCode}</td>
                            <td style={{ padding: "0.62rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtQty(r.openingQty)}</td>
                            <td style={{ padding: "0.62rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtQty(r.receiptsQty)}</td>
                            <td style={{ padding: "0.62rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtQty(r.transfersInQty)}</td>
                            <td style={{ padding: "0.62rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtQty(r.transfersOutQty)}</td>
                            <td style={{ padding: "0.62rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtQty(r.consumptionQty)}</td>
                            <td style={{ padding: "0.62rem 0.7rem", textAlign: "right", whiteSpace: "nowrap", color: Number(r.wasteQty) > 0 ? "#B91C1C" : undefined, fontWeight: Number(r.wasteQty) > 0 ? 700 : 400 }}>{fmtQty(r.wasteQty)}</td>
                            <td style={{ padding: "0.62rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtQty(r.countAdjQty)}</td>
                            <td style={{ padding: "0.62rem 0.7rem", textAlign: "right", whiteSpace: "nowrap", fontWeight: 700 }}>{fmtQty(r.closingQty)}</td>
                            <td style={{ padding: "0.62rem 0.7rem", textAlign: "right", whiteSpace: "nowrap", fontWeight: 700, color: "#166534" }}>{fmtGhs(r.closingValueGhs)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <Pagination totalItems={filteredInventory.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
              </section>
            )}

            {tab === "categories" && (
              <section style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "0.75rem", overflow: "hidden" }}>
                <div className="oysta-table-wrap">
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                    <thead>
                      <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                        <th style={{ padding: "0.7rem" }}>Category</th>
                        <th style={{ padding: "0.7rem" }}>Items</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Opening (GHS)</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Receipts (GHS)</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Waste (GHS)</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Sub-store 1</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Sub-store 2</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Sub-store 3</th>
                        <th style={{ padding: "0.7rem", textAlign: "right" }}>Total Closing</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCategories.slice((page - 1) * pageSize, page * pageSize).map((c) => (
                        <tr key={c.category} style={{ borderTop: "1px solid #E2E8F0" }}>
                          <td style={{ padding: "0.65rem 0.7rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>{c.category}</td>
                          <td style={{ padding: "0.65rem 0.7rem" }}>{fmtInt(c.itemCount)}</td>
                          <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtMoney(c.openingValueGhs)}</td>
                          <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtMoney(c.receiptsValueGhs)}</td>
                          <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap", color: Number(c.wasteValueGhs) > 0 ? "#B91C1C" : undefined }}>{fmtMoney(c.wasteValueGhs)}</td>
                          <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtMoney(c.stage1ValueGhs)}</td>
                          <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtMoney(c.stage2ValueGhs)}</td>
                          <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtMoney(c.stage3ValueGhs)}</td>
                          <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap", fontWeight: 800, color: "#166534" }}>{fmtGhs(c.closingValueGhs)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination totalItems={filteredCategories.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
              </section>
            )}

            {tab === "sales" && (
              <div style={{ display: "grid", gap: "1rem" }}>
                <section style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "0.75rem", overflow: "hidden" }}>
                  <div style={{ padding: "0.8rem 1rem", borderBottom: "1px solid #E2E8F0", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                    Sales by Outlet — {report.monthLabel}
                  </div>
                  <div className="oysta-table-wrap">
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                      <thead>
                        <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Outlet</th>
                          <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Reports</th>
                          <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Net Sales</th>
                          <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Std COGS</th>
                          <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Std GP</th>
                          <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Std GP %</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.salesByOutlet.length === 0 ? (
                          <tr><td colSpan={6} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>No posted sales reports for {report.monthLabel}.</td></tr>
                        ) : (
                          report.salesByOutlet.map((o) => (
                            <tr key={o.outletId} style={{ borderTop: "1px solid #E2E8F0" }}>
                              <td style={{ padding: "0.65rem 0.75rem", fontWeight: 700 }}>{o.outletName} ({o.outletCode})</td>
                              <td style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>{fmtInt(o.reportCount)}</td>
                              <td style={{ padding: "0.65rem 0.75rem", textAlign: "right", fontWeight: 700, whiteSpace: "nowrap" }}>{fmtGhs(o.netSalesGhs)}</td>
                              <td style={{ padding: "0.65rem 0.75rem", textAlign: "right", whiteSpace: "nowrap" }}>{fmtGhs(o.standardCogsGhs)}</td>
                              <td style={{ padding: "0.65rem 0.75rem", textAlign: "right", whiteSpace: "nowrap", color: "#065F46", fontWeight: 700 }}>{fmtGhs(o.standardGpGhs)}</td>
                              <td style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>{o.standardGpPct !== null ? `${o.standardGpPct}%` : "N/A"}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "0.75rem", overflow: "hidden" }}>
                  <div className="oysta-table-wrap">
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                      <thead>
                        <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Date</th>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Ref</th>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Outlet</th>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Channel</th>
                          <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Reported Total</th>
                          <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Uncosted</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.salesReports.length === 0 ? (
                          <tr><td colSpan={6} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>No sales reports in this month.</td></tr>
                        ) : (
                          report.salesReports.slice((page - 1) * pageSize, page * pageSize).map((sr) => (
                            <tr key={sr.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                              <td style={{ padding: "0.62rem 0.75rem", whiteSpace: "nowrap" }}>{sr.businessDate}</td>
                              <td style={{ padding: "0.62rem 0.75rem", fontFamily: "monospace", fontWeight: 600 }}>{sr.reportRef}</td>
                              <td style={{ padding: "0.62rem 0.75rem" }}>{sr.outletName}</td>
                              <td style={{ padding: "0.62rem 0.75rem" }}>{sr.channel} · {sr.shift}</td>
                              <td style={{ padding: "0.62rem 0.75rem", textAlign: "right", fontWeight: 700, whiteSpace: "nowrap" }}>{fmtGhs(sr.reportedTotalGhs)}</td>
                              <td style={{ padding: "0.62rem 0.75rem", textAlign: "right", color: sr.uncostedLines > 0 ? "#B91C1C" : undefined }}>{fmtInt(sr.uncostedLines)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  <Pagination totalItems={report.salesReports.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
                </section>
              </div>
            )}

            {tab === "risk" && (
              <div style={{ display: "grid", gap: "1rem" }}>
                <section style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "0.75rem", overflow: "hidden" }}>
                  <div style={{ padding: "0.8rem 1rem", borderBottom: "1px solid #E2E8F0", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                    Wastage Events ({fmtInt(report.wasteEvents.length)})
                  </div>
                  <div className="oysta-table-wrap">
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                      <thead>
                        <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Date</th>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Item</th>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Location</th>
                          <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Qty</th>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Type</th>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.wasteEvents.length === 0 ? (
                          <tr><td colSpan={6} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>No waste events in {report.monthLabel}.</td></tr>
                        ) : (
                          report.wasteEvents.map((w) => (
                            <tr key={w.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                              <td style={{ padding: "0.62rem 0.75rem", whiteSpace: "nowrap" }}>{w.businessDate}</td>
                              <td style={{ padding: "0.62rem 0.75rem", fontWeight: 600 }}>{w.itemName}</td>
                              <td style={{ padding: "0.62rem 0.75rem" }}>{w.locationCode}</td>
                              <td style={{ padding: "0.62rem 0.75rem", textAlign: "right", whiteSpace: "nowrap", fontWeight: 700, color: "#B91C1C" }}>{fmtQty(w.baseQty)} {w.baseUnit}</td>
                              <td style={{ padding: "0.62rem 0.75rem" }}>{w.wasteType}</td>
                              <td style={{ padding: "0.62rem 0.75rem" }}>{w.reason}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "0.75rem", overflow: "hidden" }}>
                  <div style={{ padding: "0.8rem 1rem", borderBottom: "1px solid #E2E8F0", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                    Stockout Incidents ({fmtInt(report.stockoutIncidents.length)})
                  </div>
                  <div className="oysta-table-wrap">
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                      <thead>
                        <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Started</th>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Outlet</th>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Product</th>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Limiting Item</th>
                          <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Est. Lost Rev</th>
                          <th style={{ padding: "0.65rem 0.75rem" }}>Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.stockoutIncidents.length === 0 ? (
                          <tr><td colSpan={6} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>No stockout incidents in {report.monthLabel}.</td></tr>
                        ) : (
                          report.stockoutIncidents.map((s) => (
                            <tr key={s.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                              <td style={{ padding: "0.62rem 0.75rem", whiteSpace: "nowrap" }}>{s.startedAt.slice(0, 10)}</td>
                              <td style={{ padding: "0.62rem 0.75rem" }}>{s.outletName}</td>
                              <td style={{ padding: "0.62rem 0.75rem", fontWeight: 600 }}>{s.productName}</td>
                              <td style={{ padding: "0.62rem 0.75rem" }}>{s.itemName ?? "—"}</td>
                              <td style={{ padding: "0.62rem 0.75rem", textAlign: "right", whiteSpace: "nowrap", fontWeight: 700 }}>{fmtGhs(s.estimatedLostRevenueGhs)}</td>
                              <td style={{ padding: "0.62rem 0.75rem" }}>{s.reason}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            )}
          </>
        ) : null}
      </main>
    </AuthGuard>
  );
}
