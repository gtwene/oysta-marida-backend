"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { oystaTheme } from "@oysta/ui";
import {
  DonutBreakdownChart,
  HorizontalRankChart,
  StackedActivityChart,
} from "./AnalyticsCharts";
import { AuthGuard } from "./AuthGuard";
import { PageLoader } from "./PageLoader";
import { useRealtimeRefresh } from "../hooks/useRealtimeRefresh";
import type { MyAnalyticsResponse } from "../lib/analytics-types";
import { getApiUrl, getStoredToken, getStoredUser, type ClientAuthUser } from "../lib/auth-client";
import { fmtInt, fmtQtyCompact } from "../lib/format";
import { flushOutbox, getOfflineQueueSummary } from "../lib/offline/sync";

const QUICK_ACTIONS: Array<{
  href: string;
  label: string;
  permission: string | null;
  primary?: boolean;
}> = [
  { href: "/ops/availability", label: "Check Food Availability", permission: "availability:read" },
  { href: "/ops/receive", label: "Receive Goods (GRN)", permission: "receipts:create" },
  { href: "/ops/portioning", label: "Portion / Break Down", permission: "transfers:create" },
  { href: "/ops/transfer", label: "Transfer / Issue", permission: "transfers:create" },
  { href: "/ops/requisitions", label: "Request Items", permission: "stockouts:create" },
  { href: "/ops/count", label: "Blinded Stock Count", permission: "counts:create" },
  { href: "/ops/sales", label: "Daily Sales Close", permission: "sales:create" },
  { href: "/ops/waste", label: "Record Wastage", permission: "waste:create" },
  { href: "/ops/stockouts", label: "Log Stockout", permission: "stockouts:create" },
];

export function OperationsDashboardView({ headerExtra }: { headerExtra?: ReactNode }) {
  const [user, setUser] = useState<ClientAuthUser | null>(null);
  const [analytics, setAnalytics] = useState<MyAnalyticsResponse | null>(null);
  const [windowDays, setWindowDays] = useState<14 | 30>(30);
  const [loading, setLoading] = useState(true);
  const [offlineFallback, setOfflineFallback] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);
  const [pendingOutbox, setPendingOutbox] = useState(0);

  const loadDashboard = useCallback(async (daysOverride?: 14 | 30, silent = false) => {
    const days = daysOverride ?? windowDays;
    if (!silent) {
      setLoading(true);
      setOfflineFallback(false);
    }
    try {
      const summary = await getOfflineQueueSummary();
      setPendingOutbox(summary.pendingCount);

      const token = getStoredToken();
      if (!token) return;
      const res = await fetch(`${getApiUrl()}/api/v1/reports/my-analytics?days=${days}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        if (!silent) setOfflineFallback(true);
        return;
      }
      const data = (await res.json()) as MyAnalyticsResponse;
      setAnalytics(data);
      setOfflineFallback(false);
    } catch {
      if (!silent) setOfflineFallback(true);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [windowDays]);

  useRealtimeRefresh(
    ["dashboard", "inventory", "stock", "availability", "sales"],
    () => loadDashboard(undefined, true),
  );

  useEffect(() => {
    setUser(getStoredUser());
    void loadDashboard();
  }, [loadDashboard]);

  async function handleSyncNow() {
    const token = getStoredToken();
    if (!token) return;
    try {
      const res = await flushOutbox(getApiUrl(), token);
      setSyncResult(`Synced: ${res.posted} posted, ${res.rejected} rejected`);
      await loadDashboard();
    } catch {
      setSyncResult("Sync deferred — offline or server unreachable");
    }
  }

  const roles = user?.roles ?? [];
  const isBarAttendant = roles.includes("BAR_ATTENDANT");
  const isPureStorekeeper =
    roles.includes("STOREKEEPER") &&
    !roles.some((r) =>
      ["ADMIN", "CHEF", "CASHIER", "BAR_ATTENDANT", "OUTLET_SUPERVISOR", "HOUSEKEEPING"].includes(r),
    );
  const isCashier = roles.includes("CASHIER") && !isPureStorekeeper && !isBarAttendant;
  const isChef = roles.includes("CHEF") && !isPureStorekeeper && !isBarAttendant && !isCashier;

  const permittedActions = QUICK_ACTIONS.filter(
    (action) =>
      !action.permission ||
      roles.includes("ADMIN") ||
      Boolean(user?.permissions.includes("*")) ||
      Boolean(user?.permissions.includes(action.permission)),
  ).map((action) => {
    if (isBarAttendant) {
      if (action.href === "/ops/sales") {
        return { ...action, label: "+ Punch In Bar Sales", primary: true };
      }
      return { ...action, primary: false };
    }
    if (isCashier) {
      if (action.href === "/ops/sales") {
        return { ...action, label: "+ Quick Sales Punch-In", primary: true };
      }
      return { ...action, primary: false };
    }
    if (isPureStorekeeper) {
      if (action.href === "/ops/requisitions") {
        return { ...action, label: "Incoming Stock Requests", primary: true };
      }
      return { ...action, primary: false };
    }
    if (isChef) {
      if (action.href === "/ops/availability") {
        return { ...action, label: "Check Kitchen Availability", primary: true };
      }
      return { ...action, primary: false };
    }
    return action.href === "/ops/availability" ? { ...action, primary: true } : action;
  });

  if (isBarAttendant || isCashier) {
    permittedActions.sort((a, b) => {
      if (a.href === "/ops/sales") return -1;
      if (b.href === "/ops/sales") return 1;
      return 0;
    });
  } else if (isPureStorekeeper) {
    permittedActions.sort((a, b) => {
      if (a.href === "/ops/requisitions") return -1;
      if (b.href === "/ops/requisitions") return 1;
      return 0;
    });
  }

  const heroBanner = isBarAttendant
    ? {
        title: "Ready to punch in drinks sold?",
        subtitle: "Tap cocktails, mocktails, bottled drinks, wines, and spirits — live Sub-store 3 stock is checked automatically.",
        ctaLabel: "Open Bar Sales Punch-In →",
        ctaHref: "/ops/sales",
      }
    : isCashier
      ? {
          title: "Ready to punch in shift sales?",
          subtitle: "Out-of-stock dishes and drinks are blocked automatically so you can request missing stock on the spot.",
          ctaLabel: "Open Quick Sales Punch-In →",
          ctaHref: "/ops/sales",
        }
      : isPureStorekeeper
        ? {
            title:
              (analytics?.operations.pendingRequisitions ?? 0) > 0
                ? `${fmtInt(analytics?.operations.pendingRequisitions ?? 0)} pending kitchen / bar request${(analytics?.operations.pendingRequisitions ?? 0) === 1 ? "" : "s"} awaiting stock`
                : "Main Store is caught up on incoming requests",
            subtitle: "Receive requested items via GRN, portion if needed, report unavailable items to management, and issue stock.",
            ctaLabel: "Open Incoming Requests →",
            ctaHref: "/ops/requisitions",
          }
        : isChef
          ? {
              title: "Kitchen Readiness & Daily Prep",
              subtitle: "Check dish ingredient stock before service, request missing items from Main Store, and track kitchen waste.",
              ctaLabel: "Check Food Availability →",
              ctaHref: "/ops/availability",
            }
          : null;

  const sh = analytics?.stockHealth;
  const ops = analytics?.operations;

  const watchlistCard = (
    <div style={{ backgroundColor: "#FFFFFF", padding: "1.2rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", display: "grid", gap: "0.7rem", alignContent: "start" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
        <h2 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
          {isCashier ? "Unavailable / Low-Stock Menu Watchlist" : "Low-Stock & Out-of-Stock Watchlist"}
        </h2>
        <Link href="/ops/stock" style={{ fontSize: "0.78rem", fontWeight: 700, color: oystaTheme.colors.orange[600], textDecoration: "none", whiteSpace: "nowrap" }}>
          Full Stock →
        </Link>
      </div>
      {(sh?.lowStockWatchlist ?? []).length === 0 ? (
        <p style={{ margin: 0, fontSize: "0.86rem", color: "#059669", fontWeight: 600 }}>
          All stocked items in your scope are above reorder levels.
        </p>
      ) : (
        <div style={{ display: "grid", gap: "0.45rem" }}>
          {(sh?.lowStockWatchlist ?? []).map((w) => (
            <div
              key={`${w.itemId}-${w.locationId}`}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.6rem",
                padding: "0.55rem 0.7rem",
                borderRadius: "0.5rem",
                backgroundColor: "#F8FAFC",
                border: "1px solid #E2E8F0",
                fontSize: "0.82rem",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {w.itemName}
                </div>
                <div style={{ fontSize: "0.74rem", color: "#64748B" }}>
                  {w.locationName} · Qty {fmtQtyCompact(w.bookQty)} / Reorder {fmtQtyCompact(w.reorderLevel)} {w.baseUnit}
                </div>
              </div>
              <span
                style={{
                  padding: "0.14rem 0.5rem",
                  borderRadius: "999px",
                  fontSize: "0.7rem",
                  fontWeight: 800,
                  backgroundColor: w.status === "OUT" ? "#FEE2E2" : "#FEF3C7",
                  color: w.status === "OUT" ? "#991B1B" : "#92400E",
                  whiteSpace: "nowrap",
                }}
              >
                {w.status === "OUT" ? "OUT" : "LOW"}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const requisitionsCard = (
    <div style={{ backgroundColor: "#FFFFFF", padding: "1.2rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", display: "grid", gap: "0.65rem", alignContent: "start" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
        <h2 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
          {isPureStorekeeper
            ? `Incoming Kitchen / Outlet Requests (${fmtInt(ops?.pendingRequisitions ?? 0)})`
            : `Pending Store Requests (${fmtInt(ops?.pendingRequisitions ?? 0)})`}
        </h2>
        <Link href="/ops/requisitions" style={{ fontSize: "0.78rem", fontWeight: 700, color: oystaTheme.colors.orange[600], textDecoration: "none", whiteSpace: "nowrap" }}>
          View All →
        </Link>
      </div>
      {(ops?.recentRequisitions ?? []).length === 0 ? (
        <p style={{ margin: 0, color: oystaTheme.colors.status.neutral, fontSize: "0.86rem" }}>
          No pending requests right now.
        </p>
      ) : (
        <div style={{ display: "grid", gap: "0.45rem" }}>
          {(ops?.recentRequisitions ?? []).map((r) => (
            <Link
              key={r.id}
              href={`/ops/requisitions?req=${r.id}`}
              style={{
                padding: "0.55rem 0.7rem",
                backgroundColor: "#F8FAFC",
                borderRadius: "0.5rem",
                border: "1px solid #E2E8F0",
                fontSize: "0.82rem",
                display: "flex",
                justifyContent: "space-between",
                gap: "0.5rem",
                flexWrap: "wrap",
                textDecoration: "none",
                color: "inherit",
              }}
            >
              <span>
                <strong>{r.requisitionNumber}</strong> · {r.locationName} ({r.lineCount} item{r.lineCount === 1 ? "" : "s"})
              </span>
              <span style={{ color: "#64748B", fontWeight: 600 }}>Needed {r.neededByDate}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );

  const stockoutsCard = (
    <div style={{ backgroundColor: "#FFFFFF", padding: "1.2rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", display: "grid", gap: "0.65rem", alignContent: "start" }}>
      <h2 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
        Stockouts &amp; Waste Summary ({windowDays}d)
      </h2>
      <HorizontalRankChart
        items={(ops?.stockoutsByOutlet ?? []).map((s) => ({
          key: s.outletCode,
          label: `${s.outletName} (${s.outletCode})`,
          value: s.incidentCount,
          valueLabel: `${fmtInt(s.incidentCount)} incident(s)`,
          badge:
            s.openCount > 0
              ? { text: `${s.openCount} open`, bg: "#FEE2E2", fg: "#991B1B" }
              : { text: "Resolved", bg: "#DCFCE7", fg: "#166534" },
          color: "#DC2626",
        }))}
        emptyText="No stockout incidents recorded in this window."
      />
      {(ops?.wasteByType ?? []).length > 0 && (
        <div style={{ paddingTop: "0.35rem", borderTop: "1px solid #E2E8F0" }}>
          <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "#475569", marginBottom: "0.4rem" }}>
            Waste by Type
          </div>
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            {(ops?.wasteByType ?? []).map((w) => (
              <span
                key={w.wasteType}
                style={{
                  padding: "0.2rem 0.55rem",
                  borderRadius: "999px",
                  backgroundColor: "#FEF3C7",
                  color: "#92400E",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                }}
              >
                {w.wasteType.replace(/_/g, " ")}: {fmtInt(w.eventCount)}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <AuthGuard>
      <div style={{ display: "grid", gap: "1.2rem" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "0.75rem" }}>
          <div>
            <h1 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.5rem", fontWeight: 800, margin: 0 }}>
              {analytics?.persona.dashboardTitle ?? "Operations Dashboard"}
            </h1>
            <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.88rem", marginTop: "0.2rem", marginBottom: 0 }}>
              {analytics?.persona.dashboardSubtitle ??
                "Live shift overview, stock health, movement trends, and pending requests for your role."}
            </p>
          </div>

          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
            {headerExtra}
            <div
              role="group"
              aria-label="Dashboard time range"
              style={{
                display: "inline-flex",
                backgroundColor: "#E2E8F0",
                padding: "0.2rem",
                borderRadius: "0.5rem",
                gap: "0.15rem",
              }}
            >
              {([14, 30] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setWindowDays(d)}
                  style={{
                    padding: "0.35rem 0.65rem",
                    borderRadius: "0.38rem",
                    border: "none",
                    fontSize: "0.78rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    backgroundColor: windowDays === d ? oystaTheme.colors.navy[900] : "transparent",
                    color: windowDays === d ? "#FFFFFF" : oystaTheme.colors.navy[900],
                  }}
                >
                  {d}D
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleSyncNow()}
              style={{
                padding: "0.52rem 0.9rem",
                borderRadius: "0.5rem",
                backgroundColor: oystaTheme.colors.navy[800],
                color: "#fff",
                fontWeight: 600,
                fontSize: "0.82rem",
                border: "none",
                cursor: "pointer",
              }}
            >
              Sync Outbox ({fmtInt(pendingOutbox)})
            </button>
          </div>
        </header>

        {syncResult && (
          <p style={{ margin: 0, fontWeight: 600, fontSize: "0.86rem", color: oystaTheme.colors.navy[800] }}>
            {syncResult}
          </p>
        )}

        {heroBanner && (
          <section
            style={{
              background: "linear-gradient(135deg, #282050 0%, #3A2E6F 100%)",
              color: "#FFFFFF",
              borderRadius: "0.9rem",
              padding: "1.1rem 1.25rem",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "0.9rem",
              boxShadow: "0 10px 24px -10px rgba(40, 32, 80, 0.45)",
            }}
          >
            <div style={{ display: "grid", gap: "0.2rem" }}>
              <div style={{ fontSize: "1.08rem", fontWeight: 800 }}>
                {heroBanner.title}
              </div>
              <div style={{ fontSize: "0.84rem", color: "#E2E8F0" }}>
                {heroBanner.subtitle}
              </div>
            </div>
            <Link
              href={heroBanner.ctaHref}
              style={{
                padding: "0.66rem 1.15rem",
                borderRadius: "0.55rem",
                backgroundColor: oystaTheme.colors.orange[500],
                color: "#FFFFFF",
                fontWeight: 800,
                fontSize: "0.88rem",
                textDecoration: "none",
                whiteSpace: "nowrap",
              }}
            >
              {heroBanner.ctaLabel}
            </Link>
          </section>
        )}

        {/* Permission-Filtered Quick Actions Bar */}
        {permittedActions.length > 0 && (
          <section className="oysta-pill-strip" style={{ alignItems: "center" }}>
            {permittedActions.map((a) => (
              <Link
                key={a.href}
                href={a.href}
                style={{
                  padding: "0.5rem 0.85rem",
                  borderRadius: "0.5rem",
                  backgroundColor: a.primary ? oystaTheme.colors.orange[500] : "#FFFFFF",
                  color: a.primary ? "#FFFFFF" : oystaTheme.colors.navy[900],
                  border: a.primary ? "none" : "1px solid #CBD5E1",
                  fontWeight: 700,
                  fontSize: "0.82rem",
                  textDecoration: "none",
                  whiteSpace: "nowrap",
                  flex: "0 0 auto",
                }}
              >
                {a.label}
              </Link>
            ))}
          </section>
        )}

        {loading ? (
          <PageLoader label="Loading your analytics dashboard..." />
        ) : offlineFallback && !analytics ? (
          <section
            style={{
              backgroundColor: "#FFFBEB",
              border: "1px solid #FCD34D",
              borderRadius: "0.85rem",
              padding: "1.25rem",
              color: "#92400E",
              fontSize: "0.88rem",
              fontWeight: 600,
            }}
          >
            Unable to load live analytics right now (offline or server unreachable). You can still record entries using the quick actions above — they will save locally and sync automatically when online.
          </section>
        ) : (
          <>
            {/* 4 Scoped KPI Cards */}
            <section className="oysta-kpi-grid">
              <div style={{ backgroundColor: "#FFFFFF", padding: "1.05rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", borderTop: "4px solid #10B981", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Healthy Stock Lines</div>
                <div style={{ fontSize: "1.5rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.25rem" }}>
                  {fmtInt(sh?.okCount ?? 0)} / {fmtInt(sh?.totalLines ?? 0)}
                </div>
                <div style={{ fontSize: "0.75rem", color: "#059669", marginTop: "0.2rem", fontWeight: 600 }}>
                  In stock above reorder level
                </div>
              </div>

              <div style={{ backgroundColor: "#FFFFFF", padding: "1.05rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", borderTop: "4px solid #DC2626", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Low / Out of Stock</div>
                <div style={{ fontSize: "1.5rem", fontWeight: 800, color: (sh?.outOfStockCount ?? 0) + (sh?.reorderCount ?? 0) > 0 ? "#DC2626" : oystaTheme.colors.navy[900], marginTop: "0.25rem" }}>
                  {fmtInt((sh?.outOfStockCount ?? 0) + (sh?.reorderCount ?? 0))}
                </div>
                <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, marginTop: "0.2rem" }}>
                  {fmtInt(sh?.outOfStockCount ?? 0)} out · {fmtInt(sh?.reorderCount ?? 0)} reorder soon
                </div>
              </div>

              <div style={{ backgroundColor: "#FFFFFF", padding: "1.05rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", borderTop: `4px solid ${oystaTheme.colors.navy[900]}`, boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>
                  {isPureStorekeeper ? "Incoming Store Requests" : "Pending Store Requests"}
                </div>
                <div style={{ fontSize: "1.5rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.25rem" }}>
                  {fmtInt(ops?.pendingRequisitions ?? 0)}
                </div>
                <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, marginTop: "0.2rem" }}>
                  Submitted requisitions in scope
                </div>
              </div>

              <div style={{ backgroundColor: "#FFFFFF", padding: "1.05rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", borderTop: `4px solid ${oystaTheme.colors.gold[500]}`, boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Open Stockouts &amp; Waste</div>
                <div style={{ fontSize: "1.5rem", fontWeight: 800, color: (ops?.openStockouts ?? 0) > 0 ? "#B45309" : oystaTheme.colors.navy[900], marginTop: "0.25rem" }}>
                  {fmtInt(ops?.openStockouts ?? 0)}
                </div>
                <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, marginTop: "0.2rem" }}>
                  Open stockouts · {fmtInt(ops?.wasteEvents30d ?? 0)} waste ({windowDays}d)
                </div>
              </div>
            </section>

            {/* Storekeeper prioritizes Incoming Requests + 3-Stage Chain above graphs */}
            {isPureStorekeeper && (
              <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: "1rem" }}>
                {requisitionsCard}
                <div style={{ backgroundColor: "#FFFFFF", padding: "1.2rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                  <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.8rem" }}>
                    3-Stage Store Chain Snapshot
                  </div>
                  <HorizontalRankChart
                    items={(sh?.stageBreakdown ?? []).map((s, idx) => ({
                      key: s.stage,
                      label: s.label,
                      value: s.itemCount,
                      valueLabel: `${fmtInt(s.itemCount)} item(s)`,
                      color: ["#282050", "#D89040", "#10B981"][idx % 3],
                    }))}
                    emptyText="No locations assigned to your scope."
                  />
                </div>
              </section>
            )}

            {/* Interactive Graphs Grid */}
            <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: "1rem" }}>
              <div style={{ backgroundColor: "#FFFFFF", padding: "1.2rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.8rem" }}>
                  Stock Health Breakdown
                </div>
                <DonutBreakdownChart
                  centerLabel="Lines"
                  centerValue={fmtInt(sh?.totalLines ?? 0)}
                  emptyText="No stock balances in your scope yet."
                  slices={[
                    { key: "ok", label: "In Stock (OK)", value: sh?.okCount ?? 0, color: "#10B981" },
                    { key: "reorder", label: "Reorder Soon", value: sh?.reorderCount ?? 0, color: "#DFC16B" },
                    { key: "out", label: "Out of Stock", value: sh?.outOfStockCount ?? 0, color: "#DC2626" },
                  ]}
                />
              </div>

              <div style={{ backgroundColor: "#FFFFFF", padding: "1.2rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.8rem" }}>
                  14-Day Operations Activity Trend
                </div>
                <StackedActivityChart data={analytics?.activityTrend ?? []} />
              </div>

              {!isPureStorekeeper && (
                <div style={{ backgroundColor: "#FFFFFF", padding: "1.2rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                  <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.8rem" }}>
                    3-Stage Store Chain Snapshot
                  </div>
                  <HorizontalRankChart
                    items={(sh?.stageBreakdown ?? []).map((s, idx) => ({
                      key: s.stage,
                      label: s.label,
                      value: s.itemCount,
                      valueLabel: `${fmtInt(s.itemCount)} item(s)`,
                      color: ["#282050", "#D89040", "#10B981"][idx % 3],
                    }))}
                    emptyText="No locations assigned to your scope."
                  />
                </div>
              )}

              <div style={{ backgroundColor: "#FFFFFF", padding: "1.2rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.8rem" }}>
                  Category Stock Overview
                </div>
                <HorizontalRankChart
                  items={(sh?.categoryCounts ?? []).slice(0, 6).map((c) => ({
                    key: c.category,
                    label: c.category,
                    value: c.okCount + c.lowOrOutCount,
                    valueLabel: `${fmtInt(c.okCount)} OK`,
                    badge:
                      c.lowOrOutCount > 0
                        ? { text: `${fmtInt(c.lowOrOutCount)} low/out`, bg: "#FEE2E2", fg: "#991B1B" }
                        : { text: "Healthy", bg: "#DCFCE7", fg: "#166534" },
                  }))}
                  emptyText="No categories available in your scope yet."
                />
              </div>
            </section>

            {/* Actionable Watchlists */}
            <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: "1rem" }}>
              {watchlistCard}
              <div style={{ display: "grid", gap: "1rem", alignContent: "start" }}>
                {!isPureStorekeeper && requisitionsCard}
                {stockoutsCard}
              </div>
            </section>
          </>
        )}
      </div>
    </AuthGuard>
  );
}
