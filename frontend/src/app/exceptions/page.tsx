"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../components/AuthGuard";
import { PageLoader } from "../../components/PageLoader";
import { useRealtimeRefresh } from "../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken } from "../../lib/auth-client";

interface ExceptionsResponse {
  counts: {
    pendingApprovals: number;
    pendingPos: number;
    countVariances: number;
    uncostedLines: number;
    openStockouts: number;
  };
  pendingApprovals: Array<{ id: string; entityType: string; entityId: string; reason: string | null }>;
}

export default function ExceptionsQueuePage() {
  const [data, setData] = useState<ExceptionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);

  async function loadExceptions(silent = false) {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/reports/exceptions`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setData((await res.json()) as ExceptionsResponse);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    void loadExceptions();
  }, []);

  useRealtimeRefresh(["exceptions", "inventory", "finance"], () => loadExceptions(true));

  async function decide(id: string, decision: "APPROVED" | "REJECTED") {
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${getApiUrl()}/api/v1/approvals/${id}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ decision, reason: `${decision} via Manager Exceptions Queue` }),
    });
    const body = (await res.json()) as { error?: { message: string } };
    if (!res.ok) {
      setMsg(body.error?.message ?? "Decision failed");
      return;
    }
    setMsg(`Approval ${decision}`);
    await loadExceptions();
  }

  const cards = [
    { key: "pendingApprovals", label: "Pending Approvals", count: data?.counts.pendingApprovals ?? 0 },
    { key: "countVariances", label: "Stock Count Variances Awaiting Approval", count: data?.counts.countVariances ?? 0 },
    { key: "uncostedLines", label: "Uncosted Sales Lines", count: data?.counts.uncostedLines ?? 0 },
    { key: "pendingPos", label: "POs Awaiting Approval / Clearance", count: data?.counts.pendingPos ?? 0 },
    { key: "openStockouts", label: "Open Stockout Incidents", count: data?.counts.openStockouts ?? 0 },
  ];

  return (
    <AuthGuard requiredPermission="approvals:read">
      <main style={{ width: "100%", fontFamily: "system-ui, sans-serif", display: "grid", gap: "1.25rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h1 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.5rem", fontWeight: 700 }}>
            Manager Exceptions Queue
          </h1>
          <Link href="/" style={{ color: oystaTheme.colors.navy[700], fontWeight: 600 }}>
            ← Back to Portal
          </Link>
        </div>

        {msg && <p style={{ fontWeight: 600, color: oystaTheme.colors.navy[800] }}>{msg}</p>}

        {loading ? (
          <PageLoader label="Loading exceptions & approvals..." />
        ) : (
          <div style={{ display: "grid", gap: "0.75rem" }}>
            {cards.map((cat) => (
              <div key={cat.key} style={{ padding: "1rem 1.25rem", borderRadius: "0.5rem", backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>{cat.label}</span>
                <span style={{ padding: "0.2rem 0.65rem", borderRadius: "999px", backgroundColor: oystaTheme.colors.gold[100], color: oystaTheme.colors.navy[900], fontWeight: 700 }}>
                  {cat.count}
                </span>
              </div>
            ))}
          </div>
        )}

        {(data?.pendingApprovals.length ?? 0) > 0 && (
          <section style={{ display: "grid", gap: "0.5rem" }}>
            <h2 style={{ fontSize: "1.1rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>Actionable Approvals</h2>
            {data?.pendingApprovals.map((a) => (
              <div key={a.id} style={{ padding: "0.85rem 1rem", backgroundColor: "#fff", border: "1px solid #E2E8F0", borderRadius: "0.5rem", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <strong>{a.entityType}</strong> — {a.reason ?? a.entityId}
                </div>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <button type="button" onClick={() => void decide(a.id, "APPROVED")} style={{ padding: "0.4rem 0.75rem", backgroundColor: oystaTheme.colors.status.ok, color: "#fff", border: "none", borderRadius: "0.35rem", cursor: "pointer" }}>
                    Approve
                  </button>
                  <button type="button" onClick={() => void decide(a.id, "REJECTED")} style={{ padding: "0.4rem 0.75rem", backgroundColor: oystaTheme.colors.status.danger, color: "#fff", border: "none", borderRadius: "0.35rem", cursor: "pointer" }}>
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </section>
        )}
      </main>
    </AuthGuard>
  );
}
