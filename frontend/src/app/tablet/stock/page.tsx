"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { getApiUrl, getStoredToken, getStoredUser } from "../../../lib/auth-client";

interface BalanceRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit: string;
  locationId: string;
  locationCode: string;
  bookQty: string;
  usableQty: string;
  reservedQty: string;
  freeQty: string;
  avgUnitCost: string;
  asOf: string;
}

export default function TabletStockPage() {
  const [rows, setRows] = useState<BalanceRow[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [canDelete, setCanDelete] = useState(false);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.itemCode.toLowerCase().includes(q) ||
        r.itemName.toLowerCase().includes(q) ||
        r.locationCode.toLowerCase().includes(q),
    );
  }, [rows, search]);

  const loadBalances = useCallback(async () => {
    const token = getStoredToken();
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/inventory/balances`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setError("Failed to load stock balances.");
        return;
      }
      const data = (await res.json()) as { balances?: BalanceRow[] };
      setRows(data.balances ?? []);
    } catch {
      setError("Offline or API unreachable.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const u = getStoredUser();
    setCanDelete(
      Boolean(u?.roles.includes("ADMIN")) ||
        Boolean(u?.permissions.includes("*")) ||
        Boolean(u?.permissions.includes("masters:write")),
    );
    void loadBalances();
  }, [loadBalances]);

  async function handleRemoveItem(itemId: string, itemCode: string) {
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${getApiUrl()}/api/v1/masters/items/${itemId}/deactivate`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ reason: `Removed ${itemCode} from tablet stock view` }),
    });
    if (res.ok) {
      await loadBalances();
    } else {
      setError("Failed to remove item.");
    }
  }

  return (
    <AuthGuard loginPath="/tablet/pin">
      <div style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
          <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700 }}>
            Current Stock Balances ({filteredRows.length})
          </h2>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search code, item, location..."
              style={{ padding: "0.42rem 0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem", minWidth: "200px" }}
            />
            <button
              type="button"
              onClick={() => void loadBalances()}
              style={{
                padding: "0.45rem 0.8rem",
                borderRadius: "0.4rem",
                backgroundColor: oystaTheme.colors.navy[800],
                color: "#fff",
                fontWeight: 600,
                border: "none",
                cursor: "pointer",
              }}
            >
              Refresh
            </button>
          </div>
        </div>

        {loading && <PageLoader label="Loading stock balances..." />}
        {error && <p style={{ color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{error}</p>}

        {!loading && filteredRows.length === 0 && (
          <p style={{ color: oystaTheme.colors.status.neutral }}>
            No stock balances found for your assigned location(s) yet.
          </p>
        )}

        {filteredRows.length > 0 && (
          <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.6rem" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
              <thead>
                <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                  <th style={{ padding: "0.6rem" }}>Code</th>
                  <th style={{ padding: "0.6rem" }}>Item</th>
                  <th style={{ padding: "0.6rem" }}>Location</th>
                  <th style={{ padding: "0.6rem" }}>Book Qty</th>
                  <th style={{ padding: "0.6rem" }}>Free Qty</th>
                  {canDelete && <th style={{ padding: "0.6rem" }}>Action</th>}
                </tr>
              </thead>
              <tbody>
                {filteredRows.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                  <tr key={`${r.itemId}-${r.locationId}`} style={{ borderBottom: "1px solid #E2E8F0" }}>
                    <td style={{ padding: "0.6rem", fontFamily: "monospace" }}>{r.itemCode}</td>
                    <td style={{ padding: "0.6rem", fontWeight: 600 }}>{r.itemName}</td>
                    <td style={{ padding: "0.6rem" }}>{r.locationCode}</td>
                    <td style={{ padding: "0.6rem" }}>{r.bookQty} {r.baseUnit}</td>
                    <td style={{ padding: "0.6rem", fontWeight: 600 }}>{r.freeQty} {r.baseUnit}</td>
                    {canDelete && (
                      <td style={{ padding: "0.6rem" }}>
                        <button
                          type="button"
                          onClick={() => void handleRemoveItem(r.itemId, r.itemCode)}
                          style={{
                            padding: "0.3rem 0.6rem",
                            borderRadius: "0.35rem",
                            backgroundColor: "#FEE2E2",
                            color: "#991B1B",
                            border: "1px solid #FCA5A5",
                            fontSize: "0.78rem",
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          Delete
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              totalItems={filteredRows.length}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </div>
        )}
      </div>
    </AuthGuard>
  );
}
