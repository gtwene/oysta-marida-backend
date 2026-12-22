"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { useRealtimeRefresh } from "../../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken, getStoredUser } from "../../../lib/auth-client";
import { fmtGhs, fmtInt, fmtQty } from "../../../lib/format";

interface BalanceRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  category?: string;
  baseUnit: string;
  locationId: string;
  locationCode: string;
  stockStage?: string;
  bookQty: string;
  usableQty: string;
  reservedQty: string;
  freeQty: string;
  avgUnitCost: string;
  asOf: string;
}

interface StageLocEntry {
  locationId: string;
  code: string;
  name: string;
  qty: string;
  valueGhs: string;
}

interface ChainRow {
  itemId: string;
  code: string;
  name: string;
  category: string;
  baseUnit: string;
  handlingMode: "PASS_THROUGH" | "PROCESSED";
  defaultPackName: string | null;
  defaultPackBaseUnits: string | null;
  stage1: { qty: string; valueGhs: string; locations: StageLocEntry[] };
  stage2: { qty: string; valueGhs: string; locations: StageLocEntry[] };
  stage3: { qty: string; valueGhs: string; locations: StageLocEntry[] };
  totalQty: string;
  totalValueGhs: string;
}

interface ChainSummary {
  stage1ValueGhs: string;
  stage2ValueGhs: string;
  stage3ValueGhs: string;
  totalValueGhs: string;
  itemCount: number;
}

interface CategoryBreakdownRow {
  category: string;
  group?: "FOOD_STORE" | "BEVERAGE_BAR" | "OTHER";
  isCoreStoreCategory: boolean;
  itemCount: number;
  stage1ValueGhs: string;
  stage2ValueGhs: string;
  stage3ValueGhs: string;
  totalValueGhs: string;
}

interface DailyStockRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  category?: string;
  baseUnit: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  stockStage: string;
  openingQty: string;
  receiptsQty: string;
  transfersInQty: string;
  transfersOutQty: string;
  salesUsageQty: string;
  wasteLossQty: string;
  wasteLossValueGhs: string;
  countAdjQty: string;
  closingQty: string;
  closingValueGhs: string;
}

interface LocationOption {
  id: string;
  code: string;
  name: string;
  stockStage?: string;
}

export default function TabletStockPage() {
  const [tab, setTab] = useState<"chain" | "balances" | "daily">("chain");
  const [rows, setRows] = useState<BalanceRow[]>([]);
  const [chainRows, setChainRows] = useState<ChainRow[]>([]);
  const [chainSummary, setChainSummary] = useState<ChainSummary | null>(null);
  const [byCategory, setByCategory] = useState<CategoryBreakdownRow[]>([]);
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [dailyRows, setDailyRows] = useState<DailyStockRow[]>([]);
  const [dailySummary, setDailySummary] = useState<{ totalWasteLossGhs: string; totalClosingValueGhs: string } | null>(null);
  const [dailyDate, setDailyDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dailyLocationId, setDailyLocationId] = useState("");
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [modeFilter, setModeFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [canDelete, setCanDelete] = useState(false);

  const loadAll = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const [balRes, chainRes, locRes, dailyRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/inventory/balances`, { headers }),
        fetch(`${getApiUrl()}/api/v1/inventory/chain`, { headers }),
        fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
        fetch(
          `${getApiUrl()}/api/v1/inventory/daily-stock?date=${encodeURIComponent(dailyDate)}${dailyLocationId ? `&locationId=${encodeURIComponent(dailyLocationId)}` : ""}`,
          { headers },
        ),
      ]);
      if (balRes.ok) {
        const data = (await balRes.json()) as { balances?: BalanceRow[] };
        setRows(data.balances ?? []);
      }
      if (chainRes.ok) {
        const data = (await chainRes.json()) as {
          summary: ChainSummary;
          byCategory?: CategoryBreakdownRow[];
          rows: ChainRow[];
        };
        setChainSummary(data.summary);
        setByCategory(data.byCategory ?? []);
        setChainRows(data.rows ?? []);
      }
      if (locRes.ok) {
        const data = (await locRes.json()) as { locations?: LocationOption[] };
        setLocations(data.locations ?? []);
      }
      if (dailyRes.ok) {
        const data = (await dailyRes.json()) as {
          summary: { totalWasteLossGhs: string; totalClosingValueGhs: string };
          rows: DailyStockRow[];
        };
        setDailySummary(data.summary);
        setDailyRows(data.rows ?? []);
      }
    } catch {
      if (!silent) setError("Offline or API unreachable.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [dailyDate, dailyLocationId]);

  useEffect(() => {
    const u = getStoredUser();
    setCanDelete(
      Boolean(u?.roles.includes("ADMIN")) ||
        Boolean(u?.permissions.includes("*")) ||
        Boolean(u?.permissions.includes("masters:write")),
    );
    void loadAll();
  }, [loadAll]);

  useRealtimeRefresh(["inventory", "stock"], () => loadAll(true));

  const filteredChain = useMemo(() => {
    const q = search.trim().toLowerCase();
    return chainRows.filter((r) => {
      if (categoryFilter !== "ALL" && r.category !== categoryFilter) return false;
      if (modeFilter !== "ALL" && r.handlingMode !== modeFilter) return false;
      if (q) {
        return (
          r.code.toLowerCase().includes(q) ||
          r.name.toLowerCase().includes(q) ||
          r.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [chainRows, search, modeFilter, categoryFilter]);

  const filteredBalances = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (categoryFilter !== "ALL" && r.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        r.itemCode.toLowerCase().includes(q) ||
        r.itemName.toLowerCase().includes(q) ||
        r.locationCode.toLowerCase().includes(q) ||
        (r.category ?? "").toLowerCase().includes(q)
      );
    });
  }, [rows, search, categoryFilter]);

  const filteredDaily = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dailyRows.filter((r) => {
      if (categoryFilter !== "ALL" && r.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        r.itemCode.toLowerCase().includes(q) ||
        r.itemName.toLowerCase().includes(q) ||
        r.locationCode.toLowerCase().includes(q) ||
        (r.category ?? "").toLowerCase().includes(q)
      );
    });
  }, [dailyRows, search, categoryFilter]);

  async function handleRemoveItem(itemId: string, itemCode: string) {
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${getApiUrl()}/api/v1/masters/items/${itemId}/deactivate`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ reason: `Removed ${itemCode} from stock view` }),
    });
    if (res.ok) {
      await loadAll();
    } else {
      setError("Failed to remove item.");
    }
  }

  return (
    <AuthGuard>
      <div style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "1rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
          <div>
            <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 800 }}>
              3-Stage Stock Chain &amp; Daily Stock
            </h2>
            <p style={{ margin: "0.15rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.84rem" }}>
              Sub-store 1 (Bulk/Receiving) → Sub-store 2 (Processed/Portioned) → Sub-store 3 (Operating Units) with zero double counting.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            style={{
              padding: "0.45rem 0.9rem",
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

        {/* Summary KPI Cards for 3-stage zero double counting */}
        {chainSummary && (
          <div className="oysta-kpi-grid">
            <div style={{ padding: "0.85rem", borderRadius: "0.6rem", border: "1px solid #E2E8F0", borderTop: `4px solid ${oystaTheme.colors.navy[900]}`, backgroundColor: "#F8FAFC" }}>
              <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Sub-store 1 · Bulk</div>
              <div style={{ fontSize: "1.2rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>{fmtGhs(chainSummary.stage1ValueGhs)}</div>
            </div>
            <div style={{ padding: "0.85rem", borderRadius: "0.6rem", border: "1px solid #E2E8F0", borderTop: `4px solid ${oystaTheme.colors.gold[500]}`, backgroundColor: "#F8FAFC" }}>
              <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Sub-store 2 · Processed</div>
              <div style={{ fontSize: "1.2rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>{fmtGhs(chainSummary.stage2ValueGhs)}</div>
            </div>
            <div style={{ padding: "0.85rem", borderRadius: "0.6rem", border: "1px solid #E2E8F0", borderTop: `4px solid ${oystaTheme.colors.orange[500]}`, backgroundColor: "#F8FAFC" }}>
              <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Sub-store 3 · Operating Units</div>
              <div style={{ fontSize: "1.2rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>{fmtGhs(chainSummary.stage3ValueGhs)}</div>
            </div>
            <div style={{ padding: "0.85rem", borderRadius: "0.6rem", border: "1px solid #BBF7D0", borderTop: `4px solid ${oystaTheme.colors.status.ok}`, backgroundColor: "#F0FDF4" }}>
              <div style={{ fontSize: "0.75rem", color: "#166534", fontWeight: 700 }}>Combined Value (No Double Count)</div>
              <div style={{ fontSize: "1.2rem", fontWeight: 800, color: "#166534" }}>{fmtGhs(chainSummary.totalValueGhs)}</div>
            </div>
          </div>
        )}

        {/* All 18 Standard Categories across Sub-store 1, Sub-store 2 & Sub-store 3 */}
        {byCategory.length > 0 && (() => {
          const foodCats = byCategory.filter((c) => c.group === "FOOD_STORE");
          const bevCats = byCategory.filter((c) => c.group === "BEVERAGE_BAR");
          const otherCats = byCategory.filter((c) => c.group !== "FOOD_STORE" && c.group !== "BEVERAGE_BAR");

          const renderPill = (c: CategoryBreakdownRow) => {
            const active = categoryFilter === c.category;
            return (
              <button
                key={c.category}
                type="button"
                onClick={() => {
                  setCategoryFilter(active ? "ALL" : c.category);
                  setPage(1);
                }}
                style={{
                  padding: "0.42rem 0.7rem",
                  borderRadius: "0.5rem",
                  border: `1px solid ${active ? oystaTheme.colors.orange[500] : c.itemCount > 0 ? "#94A3B8" : "#E2E8F0"}`,
                  backgroundColor: active ? "#FFF7ED" : c.itemCount > 0 ? "#FFFFFF" : "#F8FAFC",
                  color: active ? oystaTheme.colors.orange[600] : oystaTheme.colors.navy[900],
                  fontSize: "0.76rem",
                  fontWeight: 600,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <strong>{c.category}</strong> ({fmtInt(c.itemCount)})
                <div style={{ fontSize: "0.68rem", color: oystaTheme.colors.status.neutral }}>
                  S1: {fmtGhs(c.stage1ValueGhs)} · S2: {fmtGhs(c.stage2ValueGhs)} · S3: {fmtGhs(c.stage3ValueGhs)}
                </div>
              </button>
            );
          };

          return (
            <div style={{ display: "grid", gap: "0.6rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                <div style={{ fontSize: "0.82rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                  Store Categories — Sub-store 1, Sub-store 2 &amp; Sub-store 3 (click to filter)
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter("ALL");
                    setPage(1);
                  }}
                  style={{
                    padding: "0.3rem 0.7rem",
                    borderRadius: "0.45rem",
                    border: `1px solid ${categoryFilter === "ALL" ? oystaTheme.colors.navy[900] : "#CBD5E1"}`,
                    backgroundColor: categoryFilter === "ALL" ? oystaTheme.colors.navy[900] : "#FFFFFF",
                    color: categoryFilter === "ALL" ? "#FFFFFF" : oystaTheme.colors.navy[900],
                    fontSize: "0.76rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  All Categories ({chainRows.length})
                </button>
              </div>

              {foodCats.length > 0 && (
                <div style={{ display: "grid", gap: "0.3rem" }}>
                  <div style={{ fontSize: "0.72rem", fontWeight: 700, color: oystaTheme.colors.status.neutral, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    Food &amp; Store ({foodCats.length})
                  </div>
                  <div className="oysta-pill-strip">
                    {foodCats.map(renderPill)}
                  </div>
                </div>
              )}

              {bevCats.length > 0 && (
                <div style={{ display: "grid", gap: "0.3rem" }}>
                  <div style={{ fontSize: "0.72rem", fontWeight: 700, color: oystaTheme.colors.status.neutral, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    Beverages &amp; Bar ({bevCats.length})
                  </div>
                  <div className="oysta-pill-strip">
                    {bevCats.map(renderPill)}
                  </div>
                </div>
              )}

              {otherCats.length > 0 && (
                <div style={{ display: "grid", gap: "0.3rem" }}>
                  <div style={{ fontSize: "0.72rem", fontWeight: 700, color: oystaTheme.colors.status.neutral, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    Other Operating Categories ({otherCats.length})
                  </div>
                  <div className="oysta-pill-strip">
                    {otherCats.map(renderPill)}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Tabs & Filters */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.65rem" }}>
          <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
            {[
              { id: "chain" as const, label: `3-Stage Chain (${filteredChain.length})` },
              { id: "balances" as const, label: `Balances by Location (${filteredBalances.length})` },
              { id: "daily" as const, label: `Daily Stock & Losses (${filteredDaily.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setPage(1);
                }}
                style={{
                  padding: "0.5rem 0.9rem",
                  borderRadius: "0.45rem",
                  border: "none",
                  fontWeight: 700,
                  cursor: "pointer",
                  backgroundColor: tab === t.id ? oystaTheme.colors.navy[900] : "#E2E8F0",
                  color: tab === t.id ? "#fff" : oystaTheme.colors.navy[900],
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="oysta-filter-bar" style={{ width: "100%" }}>
            {tab === "daily" && (
              <>
                <input
                  type="date"
                  value={dailyDate}
                  onChange={(e) => {
                    setDailyDate(e.target.value);
                    setPage(1);
                  }}
                  style={{ padding: "0.42rem 0.6rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
                />
                <div style={{ minWidth: "200px" }}>
                  <SearchableSelect
                    value={dailyLocationId}
                    onChange={(v) => {
                      setDailyLocationId(v);
                      setPage(1);
                    }}
                    placeholder="All Locations"
                    options={[
                      { value: "", label: "All Locations" },
                      ...locations.map((l) => ({
                        value: l.id,
                        label: `${l.name} (${l.code})`,
                        keywords: `${l.code} ${l.name}`,
                      })),
                    ]}
                  />
                </div>
              </>
            )}
            <div style={{ minWidth: "200px" }}>
              <SearchableSelect
                value={categoryFilter}
                onChange={(v) => {
                  setCategoryFilter(v);
                  setPage(1);
                }}
                placeholder="All Categories"
                searchPlaceholder="Search category..."
                options={[
                  { value: "ALL", label: "All Categories" },
                  ...byCategory.map((c) => ({
                    value: c.category,
                    label: `${c.category} (${c.itemCount})`,
                    keywords: c.category,
                  })),
                ]}
              />
            </div>
            {tab === "chain" && (
              <div style={{ minWidth: "165px" }}>
                <SearchableSelect
                  value={modeFilter}
                  onChange={(v) => {
                    setModeFilter(v);
                    setPage(1);
                  }}
                  options={[
                    { value: "ALL", label: "All Flow Paths" },
                    { value: "PASS_THROUGH", label: "Pass-Through" },
                    { value: "PROCESSED", label: "Processed" },
                  ]}
                />
              </div>
            )}
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search code, item, location..."
              style={{ padding: "0.45rem 0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem", minWidth: "190px" }}
            />
          </div>
        </div>

        {loading && <PageLoader label="Loading stock chain & daily figures..." />}
        {error && <p style={{ color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{error}</p>}

        {!loading && tab === "chain" && (
          <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.6rem" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
              <thead>
                <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                  <th style={{ padding: "0.65rem" }}>Item</th>
                  <th style={{ padding: "0.65rem" }}>Flow</th>
                  <th style={{ padding: "0.65rem" }}>Sub-store 1 (Bulk)</th>
                  <th style={{ padding: "0.65rem" }}>Sub-store 2 (Processed)</th>
                  <th style={{ padding: "0.65rem" }}>Sub-store 3 (Units)</th>
                  <th style={{ padding: "0.65rem" }}>Combined Total</th>
                </tr>
              </thead>
              <tbody>
                {filteredChain.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                      No items match your filter.
                    </td>
                  </tr>
                ) : (
                  filteredChain.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                    <tr key={r.itemId} style={{ borderBottom: "1px solid #E2E8F0" }}>
                      <td style={{ padding: "0.6rem" }}>
                        <div style={{ fontWeight: 700 }}>{r.name}</div>
                        <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontFamily: "monospace" }}>
                          {r.code} · {r.baseUnit}
                        </div>
                      </td>
                      <td style={{ padding: "0.6rem" }}>
                        <span
                          style={{
                            padding: "0.18rem 0.5rem",
                            borderRadius: "999px",
                            fontSize: "0.72rem",
                            fontWeight: 700,
                            backgroundColor: r.handlingMode === "PROCESSED" ? "#FEF3C7" : "#E0E7FF",
                            color: r.handlingMode === "PROCESSED" ? "#92400E" : "#1E3A8A",
                          }}
                        >
                          {r.handlingMode === "PROCESSED" ? "Processed" : "Pass-Through"}
                        </span>
                      </td>
                      <td style={{ padding: "0.6rem", whiteSpace: "nowrap" }}>
                        <strong>{fmtQty(r.stage1.qty)}</strong> {r.baseUnit}
                        <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral }}>{fmtGhs(r.stage1.valueGhs)}</div>
                      </td>
                      <td style={{ padding: "0.6rem", whiteSpace: "nowrap" }}>
                        <strong>{fmtQty(r.stage2.qty)}</strong> {r.baseUnit}
                        <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral }}>{fmtGhs(r.stage2.valueGhs)}</div>
                      </td>
                      <td style={{ padding: "0.6rem" }}>
                        <strong>{fmtQty(r.stage3.qty)}</strong> {r.baseUnit}
                        <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral }}>{fmtGhs(r.stage3.valueGhs)}</div>
                        {r.stage3.locations.length > 0 && (
                          <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.navy[700] }}>
                            {r.stage3.locations.map((l) => `${l.code}: ${fmtQty(l.qty)}`).join(", ")}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "0.6rem", fontWeight: 800, color: "#166534", whiteSpace: "nowrap" }}>
                        <div>{fmtQty(r.totalQty)} {r.baseUnit}</div>
                        <div>{fmtGhs(r.totalValueGhs)}</div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <Pagination totalItems={filteredChain.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
          </div>
        )}

        {!loading && tab === "balances" && (
          <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.6rem" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
              <thead>
                <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                  <th style={{ padding: "0.6rem" }}>Code</th>
                  <th style={{ padding: "0.6rem" }}>Item</th>
                  <th style={{ padding: "0.6rem" }}>Location</th>
                  <th style={{ padding: "0.6rem" }}>Book Qty</th>
                  <th style={{ padding: "0.6rem" }}>Free Qty</th>
                  <th style={{ padding: "0.6rem" }}>Avg Cost</th>
                  {canDelete && <th style={{ padding: "0.6rem" }}>Action</th>}
                </tr>
              </thead>
              <tbody>
                {filteredBalances.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                  <tr key={`${r.itemId}-${r.locationId}`} style={{ borderBottom: "1px solid #E2E8F0" }}>
                    <td style={{ padding: "0.6rem", fontFamily: "monospace" }}>{r.itemCode}</td>
                    <td style={{ padding: "0.6rem", fontWeight: 600 }}>{r.itemName}</td>
                    <td style={{ padding: "0.6rem" }}>{r.locationCode}</td>
                    <td style={{ padding: "0.6rem", whiteSpace: "nowrap" }}>{fmtQty(r.bookQty)} {r.baseUnit}</td>
                    <td style={{ padding: "0.6rem", fontWeight: 600, whiteSpace: "nowrap" }}>{fmtQty(r.freeQty)} {r.baseUnit}</td>
                    <td style={{ padding: "0.6rem", whiteSpace: "nowrap" }}>{fmtGhs(r.avgUnitCost)}</td>
                    {canDelete && (
                      <td style={{ padding: "0.6rem" }}>
                        <button
                          type="button"
                          onClick={() => void handleRemoveItem(r.itemId, r.itemCode)}
                          style={{ padding: "0.28rem 0.55rem", borderRadius: "0.35rem", backgroundColor: "#FEE2E2", color: "#991B1B", border: "1px solid #FCA5A5", fontSize: "0.76rem", fontWeight: 600, cursor: "pointer" }}
                        >
                          Deactivate
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination totalItems={filteredBalances.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
          </div>
        )}

        {!loading && tab === "daily" && (
          <div style={{ display: "grid", gap: "0.75rem" }}>
            {dailySummary && (
              <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", fontSize: "0.86rem" }}>
                <span>Daily Closing Value: <strong>{fmtGhs(dailySummary.totalClosingValueGhs)}</strong></span>
                <span style={{ color: oystaTheme.colors.status.danger }}>
                  Spoilage / Waste Losses ({dailyDate}): <strong>{fmtGhs(dailySummary.totalWasteLossGhs)}</strong>
                </span>
              </div>
            )}
            <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.6rem" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
                <thead>
                  <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                    <th style={{ padding: "0.6rem" }}>Item</th>
                    <th style={{ padding: "0.6rem" }}>Location</th>
                    <th style={{ padding: "0.6rem" }}>Open</th>
                    <th style={{ padding: "0.6rem" }}>Rcpt</th>
                    <th style={{ padding: "0.6rem" }}>In</th>
                    <th style={{ padding: "0.6rem" }}>Out</th>
                    <th style={{ padding: "0.6rem" }}>Sales/Use</th>
                    <th style={{ padding: "0.6rem" }}>Waste/Loss</th>
                    <th style={{ padding: "0.6rem" }}>Adj</th>
                    <th style={{ padding: "0.6rem" }}>Closing</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDaily.length === 0 ? (
                    <tr>
                      <td colSpan={10} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                        No stock movements recorded for {dailyDate}.
                      </td>
                    </tr>
                  ) : (
                    filteredDaily.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                      <tr key={`${r.itemId}-${r.locationId}`} style={{ borderBottom: "1px solid #E2E8F0" }}>
                        <td style={{ padding: "0.55rem", fontWeight: 600 }}>{r.itemName} <span style={{ fontSize: "0.72rem", color: "#64748B" }}>({r.baseUnit})</span></td>
                        <td style={{ padding: "0.55rem" }}>{r.locationCode}</td>
                        <td style={{ padding: "0.55rem", whiteSpace: "nowrap" }}>{fmtQty(r.openingQty)}</td>
                        <td style={{ padding: "0.55rem", whiteSpace: "nowrap" }}>{fmtQty(r.receiptsQty)}</td>
                        <td style={{ padding: "0.55rem", whiteSpace: "nowrap" }}>{fmtQty(r.transfersInQty)}</td>
                        <td style={{ padding: "0.55rem", whiteSpace: "nowrap" }}>{fmtQty(r.transfersOutQty)}</td>
                        <td style={{ padding: "0.55rem", whiteSpace: "nowrap" }}>{fmtQty(r.salesUsageQty)}</td>
                        <td style={{ padding: "0.55rem", whiteSpace: "nowrap", color: Number(r.wasteLossQty) > 0 ? "#B91C1C" : undefined, fontWeight: Number(r.wasteLossQty) > 0 ? 700 : 400 }}>
                          {fmtQty(r.wasteLossQty)}{Number(r.wasteLossValueGhs) > 0 ? ` (${fmtGhs(r.wasteLossValueGhs)})` : ""}
                        </td>
                        <td style={{ padding: "0.55rem", whiteSpace: "nowrap" }}>{fmtQty(r.countAdjQty)}</td>
                        <td style={{ padding: "0.55rem", fontWeight: 700, whiteSpace: "nowrap" }}>{fmtQty(r.closingQty)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              <Pagination totalItems={filteredDaily.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </div>
          </div>
        )}
      </div>
    </AuthGuard>
  );
}
