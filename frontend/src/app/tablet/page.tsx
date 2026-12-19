"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { oystaTheme } from "@oysta/ui";
import { PageLoader } from "../../components/PageLoader";
import { getApiUrl, getStoredToken } from "../../lib/auth-client";
import { fmtQty } from "../../lib/format";
import { tabletDb } from "../../lib/offline/db";
import { flushOutbox } from "../../lib/offline/sync";

interface BalancePreview {
  itemCode: string;
  itemName: string;
  locationCode: string;
  freeQty: string;
  baseUnit: string;
}

interface RequisitionPreview {
  id: string;
  requisitionNumber: string;
  locationName: string;
  status: string;
  neededByDate: string;
}

export default function TabletHomePage() {
  const [loading, setLoading] = useState(true);
  const [syncResult, setSyncResult] = useState<string | null>(null);
  const [pendingOutbox, setPendingOutbox] = useState(0);
  const [balances, setBalances] = useState<BalancePreview[]>([]);
  const [requisitions, setRequisitions] = useState<RequisitionPreview[]>([]);

  const loadOverview = useCallback(async () => {
    const token = getStoredToken();
    setLoading(true);
    try {
      const queued = await tabletDb.outbox.where("status").anyOf(["QUEUED_OFFLINE", "SYNCING"]).count();
      setPendingOutbox(queued);

      if (!token) return;
      const headers = { Authorization: `Bearer ${token}` };
      const [balRes, reqRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/inventory/balances`, { headers }),
        fetch(`${getApiUrl()}/api/v1/inventory/requisitions`, { headers }),
      ]);
      if (balRes.ok) {
        const d = (await balRes.json()) as { balances?: BalancePreview[] };
        setBalances((d.balances ?? []).slice(0, 6));
      }
      if (reqRes.ok) {
        const d = (await reqRes.json()) as { requisitions?: RequisitionPreview[] };
        setRequisitions((d.requisitions ?? []).filter((r) => r.status === "SUBMITTED").slice(0, 5));
      }
    } catch {
      // offline fallback
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function handleSyncNow() {
    const token = getStoredToken();
    if (!token) return;
    try {
      const res = await flushOutbox(getApiUrl(), token);
      setSyncResult(`Synced: ${res.posted} posted, ${res.rejected} rejected`);
      await loadOverview();
    } catch {
      setSyncResult("Sync deferred — offline or server unreachable");
    }
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
        <div>
          <h1 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.5rem", fontWeight: 800, margin: 0 }}>
            Today&apos;s Operations Overview
          </h1>
          <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.88rem", marginTop: "0.2rem" }}>
            Live shift summary — select an action from the left sidebar to record stock or requests.
          </p>
        </div>
        <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", alignItems: "center" }}>
          <Link
            href="/tablet/availability"
            style={{
              padding: "0.55rem 0.95rem",
              borderRadius: "0.5rem",
              backgroundColor: oystaTheme.colors.orange[500],
              color: "#fff",
              fontWeight: 700,
              fontSize: "0.88rem",
              textDecoration: "none",
              display: "inline-flex",
              alignItems: "center",
            }}
          >
            Check Food Availability
          </Link>
          <button
            type="button"
            onClick={() => void handleSyncNow()}
            style={{
              padding: "0.55rem 0.95rem",
              borderRadius: "0.5rem",
              backgroundColor: oystaTheme.colors.navy[800],
              color: "#fff",
              fontWeight: 600,
              border: "none",
              cursor: "pointer",
            }}
          >
            Sync Outbox Now ({pendingOutbox})
          </button>
        </div>
      </div>

      {syncResult && <p style={{ margin: 0, fontWeight: 600, color: oystaTheme.colors.navy[800] }}>{syncResult}</p>}

      {loading ? (
        <PageLoader label="Loading shift overview..." />
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "1rem" }}>
          <section style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1.02rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
              Pending Kitchen / Outlet Requests ({requisitions.length})
            </h2>
            {requisitions.length === 0 ? (
              <p style={{ margin: 0, color: oystaTheme.colors.status.neutral, fontSize: "0.88rem" }}>
                No pending requests right now.
              </p>
            ) : (
              <div style={{ display: "grid", gap: "0.5rem" }}>
                {requisitions.map((r) => (
                  <div key={r.id} style={{ padding: "0.6rem 0.75rem", backgroundColor: "#F8FAFC", borderRadius: "0.5rem", border: "1px solid #E2E8F0", fontSize: "0.85rem" }}>
                    <strong>{r.requisitionNumber}</strong> · {r.locationName} (Needed {r.neededByDate})
                  </div>
                ))}
              </div>
            )}
          </section>

          <section style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1.02rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
              Stock Snapshot ({balances.length} shown)
            </h2>
            {balances.length === 0 ? (
              <p style={{ margin: 0, color: oystaTheme.colors.status.neutral, fontSize: "0.88rem" }}>
                No stock balances recorded for your location yet.
              </p>
            ) : (
              <div style={{ display: "grid", gap: "0.5rem" }}>
                {balances.map((b, i) => (
                  <div key={`${b.itemCode}-${b.locationCode}-${i}`} style={{ display: "flex", justifyContent: "space-between", padding: "0.55rem 0.75rem", backgroundColor: "#F8FAFC", borderRadius: "0.5rem", border: "1px solid #E2E8F0", fontSize: "0.85rem" }}>
                    <span><strong>{b.itemName}</strong> ({b.locationCode})</span>
                    <span style={{ fontWeight: 700, whiteSpace: "nowrap" }}>{fmtQty(b.freeQty)} {b.baseUnit}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
