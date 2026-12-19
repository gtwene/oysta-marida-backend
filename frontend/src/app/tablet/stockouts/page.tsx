"use client";

import { useEffect, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";
import { enqueueAndSyncIfOnline } from "../../../lib/offline/sync";

interface OutletOption {
  id: string;
  code: string;
  name: string;
}

export default function StockoutsPage() {
  const [outlets, setOutlets] = useState<OutletOption[]>([]);
  const [outletId, setOutletId] = useState("");
  const [productName, setProductName] = useState("");
  const [reason, setReason] = useState("Supplier late delivery");
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) return;
    fetch(`${getApiUrl()}/api/v1/masters/outlets`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { outlets?: OutletOption[] } | null) => {
        const list = d?.outlets ?? [];
        setOutlets(list);
        if (list.length > 0) setOutletId(list[0]!.id);
      })
      .catch(() => undefined);
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);

    if (!outletId) {
      setErrorMsg("Select an outlet.");
      return;
    }
    if (productName.trim().length < 2) {
      setErrorMsg("Enter the unavailable product or item name.");
      return;
    }
    if (reason.trim().length < 3) {
      setErrorMsg("Enter a reason.");
      return;
    }

    setSubmitting(true);
    try {
      const now = new Date().toISOString();
      const result = await enqueueAndSyncIfOnline(
        "STOCKOUT",
        now.slice(0, 10),
        {
          outletId,
          productName: productName.trim(),
          startedAt: now,
          reason: reason.trim(),
        },
        getApiUrl(),
        getStoredToken(),
      );
      if (result.status === "REJECTED") {
        setErrorMsg(result.errorMessage ?? "Stockout log rejected.");
        return;
      }
      setStatusMsg(
        result.status === "POSTED"
          ? `Stockout incident logged! ID: ${result.requestId}`
          : `Queued offline (${result.status}) — ID: ${result.requestId}`,
      );
      setProductName("");
    } catch {
      setErrorMsg("Failed to log stockout incident.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthGuard loginPath="/tablet/pin" requiredPermission="stockouts:create">
      <form onSubmit={handleSubmit} style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}>
        <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700, margin: 0 }}>
          Daily Check &amp; Stockout Log
        </h2>
        <label style={{ display: "grid", gap: "0.25rem" }}>
          <span>Outlet</span>
          <SearchableSelect
            value={outletId}
            onChange={setOutletId}
            required
            placeholder={outlets.length === 0 ? "No outlets assigned" : "Select outlet..."}
            searchPlaceholder="Search outlet..."
            options={outlets.map((o) => ({
              value: o.id,
              label: `${o.name} (${o.code})`,
              keywords: `${o.code} ${o.name}`,
            }))}
          />
        </label>
        <label style={{ display: "grid", gap: "0.25rem" }}>
          <span>Unavailable Menu Product / Item</span>
          <input value={productName} onChange={(e) => setProductName(e.target.value)} required placeholder="e.g. Grilled Goat Platter" style={{ padding: "0.65rem" }} />
        </label>
        <label style={{ display: "grid", gap: "0.25rem" }}>
          <span>Reason</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} required style={{ padding: "0.65rem" }} />
        </label>
        <button
          type="submit"
          disabled={submitting || !outletId}
          style={{
            padding: "0.85rem",
            borderRadius: "0.5rem",
            backgroundColor: oystaTheme.colors.status.danger,
            color: "#fff",
            fontWeight: 700,
            border: "none",
            cursor: submitting || !outletId ? "not-allowed" : "pointer",
            opacity: submitting || !outletId ? 0.6 : 1,
          }}
        >
          {submitting ? "Logging..." : "Log Stockout Incident"}
        </button>
        {statusMsg && <p style={{ color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{statusMsg}</p>}
        {errorMsg && <p style={{ color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{errorMsg}</p>}
      </form>
    </AuthGuard>
  );
}
