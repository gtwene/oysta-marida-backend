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
  const [stageFilter, setStageFilter] = useState<"ALL" | "SUB_STORE_1_BULK" | "SUB_STORE_2_PROCESSED" | "SUB_STORE_3_OPERATING">("ALL");
  const [stageLocationId, setStageLocationId] = useState("ALL");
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

  const stageLabel =
    stageFilter === "SUB_STORE_1_BULK"
      ? "Main Store (Sub-store 1)"
      : stageFilter === "SUB_STORE_2_PROCESSED"
        ? "Sub-store 2 (Processed)"
        : stageFilter === "SUB_STORE_3_OPERATING"
          ? "Sub-store 3 (Operating Units)"
          : "All Sub-stores";

  const stageLocations = useMemo(() => {
    if (stageFilter === "ALL") return locations;
    return locations.filter((l) => l.stockStage === stageFilter);
  }, [locations, stageFilter]);

  function selectStage(nextStage: "ALL" | "SUB_STORE_1_BULK" | "SUB_STORE_2_PROCESSED" | "SUB_STORE_3_OPERATING") {
    setStageFilter(nextStage);
    setStageLocationId("ALL");
    setCategoryFilter("ALL");
    setDailyLocationId("");
    setPage(1);
  }

  function selectStageLocation(nextLocId: string) {
    setStageLocationId(nextLocId);
    setCategoryFilter("ALL");
    setDailyLocationId(nextLocId === "ALL" ? "" : nextLocId);
    setPage(1);
  }

  const stageCategoryOptions = useMemo(() => {
    const map = new Map<string, { category: string; itemCount: number; value: number }>();

    if (stageFilter === "ALL" && stageLocationId === "ALL") {
      for (const c of byCategory) {
        map.set(c.category, {
          category: c.category,
          itemCount: c.itemCount,
          value: Number(c.totalValueGhs) || 0,
        });
      }
    } else {
      for (const r of chainRows) {
        const stageObj =
          stageFilter === "SUB_STORE_1_BULK"
            ? r.stage1
            : stageFilter === "SUB_STORE_2_PROCESSED"
              ? r.stage2
              : stageFilter === "SUB_STORE_3_OPERATING"
                ? r.stage3
                : null;

        const matchingLocs = stageObj
          ? stageLocationId === "ALL"
            ? stageObj.locations
            : stageObj.locations.filter((l) => l.locationId === stageLocationId)
          : [...r.stage1.locations, ...r.stage2.locations, ...r.stage3.locations].filter(
              (l) => stageLocationId === "ALL" || l.locationId === stageLocationId,
            );

        if (matchingLocs.length === 0) continue;
        const val = matchingLocs.reduce((sum, l) => sum + (Number(l.valueGhs) || 0), 0);
        const cur = map.get(r.category) ?? { category: r.category, itemCount: 0, value: 0 };
        cur.itemCount += 1;
        cur.value += val;
        map.set(r.category, cur);
      }

      // Include zero-balance categories for Main Store / All so admins can still pick any category
      if (map.size === 0) {
        for (const c of byCategory) {
          map.set(c.category, {
            category: c.category,
            itemCount: c.itemCount,
            value:
              stageFilter === "SUB_STORE_1_BULK"
                ? Number(c.stage1ValueGhs) || 0
                : stageFilter === "SUB_STORE_2_PROCESSED"
                  ? Number(c.stage2ValueGhs) || 0
                  : stageFilter === "SUB_STORE_3_OPERATING"
                    ? Number(c.stage3ValueGhs) || 0
                    : Number(c.totalValueGhs) || 0,
          });
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => a.category.localeCompare(b.category));
  }, [byCategory, chainRows, stageFilter, stageLocationId]);

  const filteredChain = useMemo(() => {
    const q = search.trim().toLowerCase();
    return chainRows.filter((r) => {
      if (stageFilter !== "ALL" || stageLocationId !== "ALL") {
        const stageObj =
          stageFilter === "SUB_STORE_1_BULK"
            ? r.stage1
            : stageFilter === "SUB_STORE_2_PROCESSED"
              ? r.stage2
              : stageFilter === "SUB_STORE_3_OPERATING"
                ? r.stage3
                : null;
        const locs = stageObj
          ? stageObj.locations
          : [...r.stage1.locations, ...r.stage2.locations, ...r.stage3.locations];
        const hasMatch =
          stageLocationId === "ALL"
            ? locs.length > 0
            : locs.some((l) => l.locationId === stageLocationId);
        if (!hasMatch) return false;
      }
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
  }, [chainRows, search, modeFilter, categoryFilter, stageFilter, stageLocationId]);

  const filteredBalances = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (stageFilter !== "ALL" && r.stockStage !== stageFilter) return false;
      if (stageLocationId !== "ALL" && r.locationId !== stageLocationId) return false;
      if (categoryFilter !== "ALL" && r.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        r.itemCode.toLowerCase().includes(q) ||
        r.itemName.toLowerCase().includes(q) ||
        r.locationCode.toLowerCase().includes(q) ||
        (r.category ?? "").toLowerCase().includes(q)
      );
    });
  }, [rows, search, categoryFilter, stageFilter, stageLocationId]);

  const filteredDaily = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dailyRows.filter((r) => {
      if (stageFilter !== "ALL" && r.stockStage !== stageFilter) return false;
      if (stageLocationId !== "ALL" && r.locationId !== stageLocationId) return false;
      if (categoryFilter !== "ALL" && r.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        r.itemCode.toLowerCase().includes(q) ||
        r.itemName.toLowerCase().includes(q) ||
        r.locationCode.toLowerCase().includes(q) ||
        (r.category ?? "").toLowerCase().includes(q)
      );
    });
  }, [dailyRows, search, categoryFilter, stageFilter, stageLocationId]);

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
            {locations.length > 0 && (
              <p style={{ margin: "0.25rem 0 0", color: oystaTheme.colors.navy[700], fontSize: "0.78rem", fontWeight: 600 }}>
                Viewing stock for:{" "}
                {locations.length <= 3
                  ? locations.map((l) => l.name).join(", ")
                  : `All ${fmtInt(locations.length)} locations in your scope`}
              </p>
            )}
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

        {!loading && locations.length === 0 && (
          <div
            style={{
              padding: "0.75rem 0.95rem",
              borderRadius: "0.55rem",
              backgroundColor: "#FFFBEB",
              border: "1px solid #FDE68A",
              color: "#92400E",
              fontSize: "0.85rem",
              fontWeight: 700,
            }}
          >
            No store or kitchen locations are assigned to your account yet. Ask Super Admin to assign your Outlet or
            Location Scope under Users &amp; Locations, then sign out and sign back in.
          </div>
        )}

        {/* Clickable Store Stage KPI Cards */}
        {chainSummary && (
          <div className="oysta-kpi-grid">
            <button
              type="button"
              onClick={() => selectStage(stageFilter === "SUB_STORE_1_BULK" ? "ALL" : "SUB_STORE_1_BULK")}
              style={{
                textAlign: "left",
                cursor: "pointer",
                padding: "0.85rem",
                borderRadius: "0.6rem",
                border: `1px solid ${stageFilter === "SUB_STORE_1_BULK" ? oystaTheme.colors.navy[900] : "#E2E8F0"}`,
                borderTop: `4px solid ${oystaTheme.colors.navy[900]}`,
                backgroundColor: stageFilter === "SUB_STORE_1_BULK" ? "#EEF2FF" : "#F8FAFC",
              }}
            >
              <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 700 }}>Main Store · Sub-store 1 (Bulk)</div>
              <div style={{ fontSize: "1.2rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>{fmtGhs(chainSummary.stage1ValueGhs)}</div>
              <div style={{ fontSize: "0.7rem", color: stageFilter === "SUB_STORE_1_BULK" ? oystaTheme.colors.navy[900] : "#64748B", marginTop: "0.15rem", fontWeight: 600 }}>
                {stageFilter === "SUB_STORE_1_BULK" ? "Selected — see categories ↓" : "Click to see categories ↓"}
              </div>
            </button>

            <button
              type="button"
              onClick={() => selectStage(stageFilter === "SUB_STORE_2_PROCESSED" ? "ALL" : "SUB_STORE_2_PROCESSED")}
              style={{
                textAlign: "left",
                cursor: "pointer",
                padding: "0.85rem",
                borderRadius: "0.6rem",
                border: `1px solid ${stageFilter === "SUB_STORE_2_PROCESSED" ? oystaTheme.colors.gold[500] : "#E2E8F0"}`,
                borderTop: `4px solid ${oystaTheme.colors.gold[500]}`,
                backgroundColor: stageFilter === "SUB_STORE_2_PROCESSED" ? "#FFFBEB" : "#F8FAFC",
              }}
            >
              <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 700 }}>Sub-store 2 · Processed</div>
              <div style={{ fontSize: "1.2rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>{fmtGhs(chainSummary.stage2ValueGhs)}</div>
              <div style={{ fontSize: "0.7rem", color: stageFilter === "SUB_STORE_2_PROCESSED" ? "#92400E" : "#64748B", marginTop: "0.15rem", fontWeight: 600 }}>
                {stageFilter === "SUB_STORE_2_PROCESSED" ? "Selected — see categories ↓" : "Click to see categories ↓"}
              </div>
            </button>

            <button
              type="button"
              onClick={() => selectStage(stageFilter === "SUB_STORE_3_OPERATING" ? "ALL" : "SUB_STORE_3_OPERATING")}
              style={{
                textAlign: "left",
                cursor: "pointer",
                padding: "0.85rem",
                borderRadius: "0.6rem",
                border: `1px solid ${stageFilter === "SUB_STORE_3_OPERATING" ? oystaTheme.colors.orange[500] : "#E2E8F0"}`,
                borderTop: `4px solid ${oystaTheme.colors.orange[500]}`,
                backgroundColor: stageFilter === "SUB_STORE_3_OPERATING" ? "#FFF7ED" : "#F8FAFC",
              }}
            >
              <div style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral, fontWeight: 700 }}>Sub-store 3 · Operating Units</div>
              <div style={{ fontSize: "1.2rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>{fmtGhs(chainSummary.stage3ValueGhs)}</div>
              <div style={{ fontSize: "0.7rem", color: stageFilter === "SUB_STORE_3_OPERATING" ? oystaTheme.colors.orange[600] : "#64748B", marginTop: "0.15rem", fontWeight: 600 }}>
                {stageFilter === "SUB_STORE_3_OPERATING" ? "Selected — see categories ↓" : "Click to see categories ↓"}
              </div>
            </button>

            <button
              type="button"
              onClick={() => selectStage("ALL")}
              style={{
                textAlign: "left",
                cursor: "pointer",
                padding: "0.85rem",
                borderRadius: "0.6rem",
                border: `1px solid ${stageFilter === "ALL" ? oystaTheme.colors.status.ok : "#BBF7D0"}`,
                borderTop: `4px solid ${oystaTheme.colors.status.ok}`,
                backgroundColor: stageFilter === "ALL" ? "#DCFCE7" : "#F0FDF4",
              }}
            >
              <div style={{ fontSize: "0.75rem", color: "#166534", fontWeight: 700 }}>All Sub-stores (No Double Count)</div>
              <div style={{ fontSize: "1.2rem", fontWeight: 800, color: "#166534" }}>{fmtGhs(chainSummary.totalValueGhs)}</div>
              <div style={{ fontSize: "0.7rem", color: "#166534", marginTop: "0.15rem", fontWeight: 600 }}>
                {stageFilter === "ALL" ? `Showing all (${fmtInt(chainSummary.itemCount)} items)` : "Click to show all stores"}
              </div>
            </button>
          </div>
        )}

        {/* Cascading Store -> Location & Categories Dropdown Panel */}
        <section
          style={{
            backgroundColor: stageFilter === "ALL" ? "#F8FAFC" : "#FFFFFF",
            border: `1px solid ${stageFilter === "ALL" ? "#E2E8F0" : oystaTheme.colors.navy[700]}40`,
            borderLeft: `4px solid ${
              stageFilter === "SUB_STORE_1_BULK"
                ? oystaTheme.colors.navy[900]
                : stageFilter === "SUB_STORE_2_PROCESSED"
                  ? oystaTheme.colors.gold[500]
                  : stageFilter === "SUB_STORE_3_OPERATING"
                    ? oystaTheme.colors.orange[500]
                    : "#94A3B8"
            }`,
            borderRadius: "0.7rem",
            padding: "0.85rem 1rem",
            display: "grid",
            gap: "0.7rem",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <div style={{ fontSize: "0.86rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
              {stageFilter === "ALL"
                ? "Browse by Store & Category"
                : `${stageLabel} — Select Location & Category`}
            </div>
            {(stageFilter !== "ALL" || stageLocationId !== "ALL" || categoryFilter !== "ALL") && (
              <button
                type="button"
                onClick={() => selectStage("ALL")}
                style={{
                  padding: "0.28rem 0.65rem",
                  borderRadius: "0.4rem",
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#FFFFFF",
                  color: "#475569",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Reset Store Filters
              </button>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.7rem" }}>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.78rem", fontWeight: 600, color: "#334155" }}>
              <span>Store Level</span>
              <SearchableSelect
                value={stageFilter}
                onChange={(v) =>
                  selectStage(
                    v as "ALL" | "SUB_STORE_1_BULK" | "SUB_STORE_2_PROCESSED" | "SUB_STORE_3_OPERATING",
                  )
                }
                options={[
                  { value: "ALL", label: "All Sub-stores (Combined)" },
                  { value: "SUB_STORE_1_BULK", label: "Main Store (Sub-store 1 · Bulk)" },
                  { value: "SUB_STORE_2_PROCESSED", label: "Sub-store 2 · Processed & Portioned" },
                  { value: "SUB_STORE_3_OPERATING", label: "Sub-store 3 · Operating Units" },
                ]}
              />
            </label>

            {stageFilter !== "ALL" && (
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.78rem", fontWeight: 600, color: "#334155" }}>
                <span>Location under {stageLabel}</span>
                <SearchableSelect
                  value={stageLocationId}
                  onChange={selectStageLocation}
                  placeholder={`All locations in ${stageLabel}`}
                  options={[
                    { value: "ALL", label: `All Locations (${stageLocations.length})` },
                    ...stageLocations.map((l) => ({
                      value: l.id,
                      label: `${l.name} (${l.code})`,
                      keywords: `${l.code} ${l.name}`,
                    })),
                  ]}
                />
              </label>
            )}

            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.78rem", fontWeight: 600, color: "#334155" }}>
              <span>Categories under {stageLabel}</span>
              <SearchableSelect
                value={categoryFilter}
                onChange={(v) => {
                  setCategoryFilter(v);
                  setPage(1);
                }}
                placeholder="All Categories"
                searchPlaceholder="Search category..."
                options={[
                  { value: "ALL", label: `All Categories (${stageCategoryOptions.length})` },
                  ...stageCategoryOptions.map((c) => ({
                    value: c.category,
                    label: `${c.category} (${fmtInt(c.itemCount)} items · ${fmtGhs(c.value)})`,
                    keywords: c.category,
                  })),
                ]}
              />
            </label>
          </div>

          {stageFilter === "ALL" && (
            <div style={{ fontSize: "0.74rem", color: "#64748B" }}>
              Click <strong>Main Store</strong>, <strong>Sub-store 2</strong>, or <strong>Sub-store 3</strong> above to view that store&apos;s locations and categories dropdown.
            </div>
          )}
        </section>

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
                <div style={{ minWidth: 0, flex: "1 1 160px" }}>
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
            <div style={{ minWidth: 0, flex: "1 1 160px" }}>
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
              <div style={{ minWidth: 0, flex: "1 1 150px" }}>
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
              style={{ padding: "0.45rem 0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem", minWidth: 0, flex: "1 1 160px" }}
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
