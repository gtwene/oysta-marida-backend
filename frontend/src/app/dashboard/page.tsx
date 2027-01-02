"use client";

import { useEffect, useState } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../components/AuthGuard";
import { ExecutiveDashboardView } from "../../components/ExecutiveDashboardView";
import { OperationsDashboardView } from "../../components/OperationsDashboardView";
import { PageLoader } from "../../components/PageLoader";
import { getStoredUser, type ClientAuthUser } from "../../lib/auth-client";

export default function DashboardPage() {
  const [user, setUser] = useState<ClientAuthUser | null>(null);
  const [ready, setReady] = useState(false);
  const [dashMode, setDashMode] = useState<"executive" | "operations">("executive");

  useEffect(() => {
    const stored = getStoredUser();
    setUser(stored);
    if (stored) {
      const hasExec =
        stored.roles.includes("ADMIN") ||
        stored.permissions.includes("*") ||
        stored.permissions.includes("reports:read");
      setDashMode(hasExec ? "executive" : "operations");
    }
    setReady(true);
  }, []);

  if (!ready || !user) {
    return (
      <AuthGuard>
        <PageLoader label="Loading your dashboard..." />
      </AuthGuard>
    );
  }

  const hasExecutiveAccess =
    user.roles.includes("ADMIN") ||
    user.permissions.includes("*") ||
    user.permissions.includes("reports:read");

  const canToggleOpsView =
    hasExecutiveAccess &&
    (user.roles.includes("ADMIN") ||
      user.roles.includes("COO") ||
      user.roles.includes("PROCUREMENT"));

  const modeToggle = canToggleOpsView ? (
    <div
      role="tablist"
      aria-label="Dashboard perspective"
      style={{
        display: "inline-flex",
        backgroundColor: "#E2E8F0",
        padding: "0.2rem",
        borderRadius: "0.5rem",
        gap: "0.15rem",
      }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={dashMode === "executive"}
        onClick={() => setDashMode("executive")}
        style={{
          padding: "0.35rem 0.72rem",
          borderRadius: "0.38rem",
          border: "none",
          fontSize: "0.78rem",
          fontWeight: 700,
          cursor: "pointer",
          backgroundColor: dashMode === "executive" ? oystaTheme.colors.navy[900] : "transparent",
          color: dashMode === "executive" ? "#FFFFFF" : oystaTheme.colors.navy[900],
          whiteSpace: "nowrap",
        }}
      >
        Executive
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={dashMode === "operations"}
        onClick={() => setDashMode("operations")}
        style={{
          padding: "0.35rem 0.72rem",
          borderRadius: "0.38rem",
          border: "none",
          fontSize: "0.78rem",
          fontWeight: 700,
          cursor: "pointer",
          backgroundColor: dashMode === "operations" ? oystaTheme.colors.orange[500] : "transparent",
          color: dashMode === "operations" ? "#FFFFFF" : oystaTheme.colors.navy[900],
          whiteSpace: "nowrap",
        }}
      >
        Operations
      </button>
    </div>
  ) : null;

  if (hasExecutiveAccess && dashMode === "executive") {
    return <ExecutiveDashboardView view="overview" headerExtra={modeToggle} />;
  }

  return <OperationsDashboardView headerExtra={modeToggle} />;
}
