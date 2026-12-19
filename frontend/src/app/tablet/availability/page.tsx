"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { oystaTheme } from "@oysta/ui";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { getApiUrl, getStoredToken, getStoredUser } from "../../../lib/auth-client";
import { fmtInt, fmtQty, fmtQtyCompact } from "../../../lib/format";

type Verdict =
  | "AVAILABLE_IN_UNIT"
  | "IN_MAIN_STORE_READY"
  | "IN_MAIN_STORE_BULK"
  | "OUT_OF_STOCK"
  | "UNMAPPED";

interface OutletOption {
  id: string;
  code: string;
  name: string;
}

interface IngredientProofLine {
  itemId: string;
  itemCode: string;
  itemName: string;
  category: string;
  baseUnit: string;
  qtyPerServing: string;
  subStore3Qty: string;
  subStore2Qty: string;
  subStore1Qty: string;
  totalQty: string;
  isLimiting: boolean;
}

interface DishAvailability {
  productId: string;
  productCode: string;
  productName: string;
  category: string;
  saleUnit: string;
  outletId: string;
  outletCode: string;
  outletName: string;
  verdict: Verdict;
  unitServings: number;
  readyStoreServings: number;
  allStoreServings: number;
  limitingItemId: string | null;
  limitingItemName: string | null;
  ingredients: IngredientProofLine[];
}

interface ItemAvailability {
  itemId: string;
  itemCode: string;
  itemName: string;
  category: string;
  baseUnit: string;
  handlingMode: string;
  subStore3Qty: string;
  subStore2Qty: string;
  subStore1Qty: string;
  totalQty: string;
  status: "IN_UNIT" | "IN_MAIN_STORE_READY" | "IN_MAIN_STORE_BULK" | "OUT_OF_STOCK";
}

interface AvailabilityResponse {
  checkedAt: string;
  outlets: OutletOption[];
  summary: {
    totalDishes: number;
    availableInUnit: number;
    inMainStoreReady: number;
    inMainStoreBulk: number;
    outOfStock: number;
    unmapped: number;
  };
  dishes: DishAvailability[];
  items: ItemAvailability[];
}

const VERDICT_META: Record<
  Verdict,
  {
    bg: string;
    border: string;
    text: string;
    shortLabel: string;
    describe: (d: DishAvailability) => string;
  }
> = {
  AVAILABLE_IN_UNIT: {
    bg: "#ECFDF5",
    border: "#A7F3D0",
    text: "#065F46",
    shortLabel: "Available in Kitchen / Bar",
    describe: (d) => `YES — Kitchen/Bar can make ${fmtInt(d.unitServings)}`,
  },
  IN_MAIN_STORE_READY: {
    bg: "#FFFBEB",
    border: "#FDE68A",
    text: "#92400E",
    shortLabel: "In Main Store (Ready)",
    describe: (d) => `IN MAIN STORE (Portioned) — ${fmtInt(d.readyStoreServings)} ready to collect`,
  },
  IN_MAIN_STORE_BULK: {
    bg: "#FFF7ED",
    border: "#FED7AA",
    text: "#9A3412",
    shortLabel: "In Main Store (Bulk)",
    describe: (d) => `IN MAIN STORE (Bulk) — ${fmtInt(d.allStoreServings)} in bulk store`,
  },
  OUT_OF_STOCK: {
    bg: "#FEF2F2",
    border: "#FECACA",
    text: "#991B1B",
    shortLabel: "Confirmed Out of Stock",
    describe: () => "CONFIRMED OUT OF STOCK — 0 available",
  },
  UNMAPPED: {
    bg: "#F1F5F9",
    border: "#CBD5E1",
    text: "#475569",
    shortLabel: "No Recipe Linked",
    describe: () => "No Recipe Linked — Cannot verify",
  },
};

const ITEM_STATUS_META: Record<
  ItemAvailability["status"],
  { bg: string; border: string; text: string; label: string }
> = {
  IN_UNIT: { bg: "#ECFDF5", border: "#A7F3D0", text: "#065F46", label: "In Kitchen / Bar" },
  IN_MAIN_STORE_READY: { bg: "#FFFBEB", border: "#FDE68A", text: "#92400E", label: "In Main Store (Portioned)" },
  IN_MAIN_STORE_BULK: { bg: "#FFF7ED", border: "#FED7AA", text: "#9A3412", label: "In Main Store (Bulk)" },
  OUT_OF_STOCK: { bg: "#FEF2F2", border: "#FECACA", text: "#991B1B", label: "Out of Stock (All Stores)" },
};

function generateRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function CashierAvailabilityPage() {
  const [data, setData] = useState<AvailabilityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"dishes" | "items">("dishes");
  const [outletId, setOutletId] = useState<string>("");
  const [verdictFilter, setVerdictFilter] = useState<string>("ALL");
  const [search, setSearch] = useState<string>("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedDish, setSelectedDish] = useState<DishAvailability | null>(null);
  const [loggingId, setLoggingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [canLogStockout, setCanLogStockout] = useState(false);

  useEffect(() => {
    const user = getStoredUser();
    if (!user) return;
    setCanLogStockout(
      user.roles.includes("ADMIN") ||
        user.permissions.includes("*") ||
        user.permissions.includes("stockouts:create"),
    );
  }, []);

  const loadAvailability = useCallback(async (selectedOutlet: string) => {
    const token = getStoredToken();
    if (!token) {
      setError("Please sign in to check live food and drink availability.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (selectedOutlet) params.set("outletId", selectedOutlet);
      const qs = params.toString();
      const res = await fetch(
        `${getApiUrl()}/api/v1/stockouts/menu-availability${qs ? `?${qs}` : ""}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        throw new Error(body?.error?.message ?? body?.message ?? `Request failed (${res.status})`);
      }
      const json = (await res.json()) as AvailabilityResponse;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load availability data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAvailability(outletId);
  }, [loadAvailability, outletId]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, verdictFilter, search, outletId]);

  const outletOptions = useMemo(() => {
    const base = [{ value: "", label: "All Outlets", keywords: "all outlets" }];
    const dynamic = (data?.outlets ?? []).map((o) => ({
      value: o.id,
      label: `${o.name} (${o.code})`,
      keywords: `${o.name} ${o.code}`,
    }));
    return [...base, ...dynamic];
  }, [data?.outlets]);

  const verdictOptions = useMemo(
    () => [
      { value: "ALL", label: "All Verdicts", keywords: "all" },
      { value: "AVAILABLE_IN_UNIT", label: "Available in Kitchen / Bar", keywords: "yes ready unit available" },
      { value: "IN_MAIN_STORE_ANY", label: "In Main Store (Any)", keywords: "main store issue portion bulk" },
      { value: "IN_MAIN_STORE_READY", label: "In Main Store — Ready (Sub-store 2)", keywords: "sub-store 2 portioned processed" },
      { value: "IN_MAIN_STORE_BULK", label: "In Main Store — Bulk (Sub-store 1)", keywords: "sub-store 1 bulk" },
      { value: "OUT_OF_STOCK", label: "Confirmed Out of Stock", keywords: "zero out confirmed missing" },
      { value: "UNMAPPED", label: "No Recipe Linked / Unmapped", keywords: "unmapped missing recipe" },
    ],
    [],
  );

  const filteredDishes = useMemo(() => {
    const rows = data?.dishes ?? [];
    const q = search.trim().toLowerCase();
    return rows.filter((d) => {
      if (verdictFilter === "IN_MAIN_STORE_ANY") {
        if (d.verdict !== "IN_MAIN_STORE_READY" && d.verdict !== "IN_MAIN_STORE_BULK") return false;
      } else if (verdictFilter !== "ALL" && d.verdict !== verdictFilter) {
        return false;
      }
      if (!q) return true;
      return (
        d.productName.toLowerCase().includes(q) ||
        d.productCode.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q) ||
        d.outletName.toLowerCase().includes(q) ||
        (d.limitingItemName ?? "").toLowerCase().includes(q)
      );
    });
  }, [data?.dishes, search, verdictFilter]);

  const filteredItems = useMemo(() => {
    const rows = data?.items ?? [];
    const q = search.trim().toLowerCase();
    return rows.filter((i) => {
      if (verdictFilter === "AVAILABLE_IN_UNIT" && i.status !== "IN_UNIT") return false;
      if (verdictFilter === "IN_MAIN_STORE_ANY" && i.status !== "IN_MAIN_STORE_READY" && i.status !== "IN_MAIN_STORE_BULK") return false;
      if (verdictFilter === "IN_MAIN_STORE_READY" && i.status !== "IN_MAIN_STORE_READY") return false;
      if (verdictFilter === "IN_MAIN_STORE_BULK" && i.status !== "IN_MAIN_STORE_BULK") return false;
      if (verdictFilter === "OUT_OF_STOCK" && i.status !== "OUT_OF_STOCK") return false;
      if (verdictFilter === "UNMAPPED") return false;
      if (!q) return true;
      return (
        i.itemName.toLowerCase().includes(q) ||
        i.itemCode.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q)
      );
    });
  }, [data?.items, search, verdictFilter]);

  const pagedDishes = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredDishes.slice(start, start + pageSize);
  }, [filteredDishes, page, pageSize]);

  const pagedItems = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredItems.slice(start, start + pageSize);
  }, [filteredItems, page, pageSize]);

  async function handleLogStockout(dish: DishAvailability) {
    const token = getStoredToken();
    if (!token) return;
    setLoggingId(dish.productId);
    setToast(null);
    try {
      const reason =
        dish.verdict === "OUT_OF_STOCK"
          ? `Cashier verified out of stock across all stores (Limiting: ${dish.limitingItemName ?? "Unknown"})`
          : `Cashier verified missing in Kitchen/Bar — available in Main Store (${dish.limitingItemName ?? "Unknown"})`;

      const res = await fetch(`${getApiUrl()}/api/v1/stockouts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          requestId: generateRequestId(),
          outletId: dish.outletId,
          itemId: dish.limitingItemId ?? undefined,
          productName: dish.productName,
          startedAt: new Date().toISOString(),
          reason,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        throw new Error(body?.error?.message ?? body?.message ?? `Failed to log stockout (${res.status})`);
      }
      setToast({
        kind: "success",
        text: `Stockout incident logged for "${dish.productName}" at ${dish.outletName}.`,
      });
    } catch (err) {
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not log stockout incident.",
      });
    } finally {
      setLoggingId(null);
    }
  }

  const summary = data?.summary;
  const mainStoreCount = (summary?.inMainStoreReady ?? 0) + (summary?.inMainStoreBulk ?? 0);

  return (
    <div style={{ display: "grid", gap: "1.2rem" }}>
      {/* Header */}
      <div className="oysta-page-header">
        <div>
          <h1 style={{ margin: 0, fontSize: "1.45rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
            Check Food &amp; Drink Availability
          </h1>
          <p style={{ margin: "0.25rem 0 0", fontSize: "0.9rem", color: oystaTheme.colors.status.neutral }}>
            Verify if kitchen or bar staff claims are true — checks live stock across Kitchen/Bar, Portioned Store, and Bulk Main Store.
          </p>
        </div>
        <div className="oysta-page-header-actions">
          {data?.checkedAt && (
            <span style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral }}>
              Live as of {new Date(data.checkedAt).toLocaleTimeString()}
            </span>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAvailability(outletId)}
            style={{
              padding: "0.55rem 0.95rem",
              borderRadius: "0.5rem",
              backgroundColor: oystaTheme.colors.navy[900],
              color: "#FFFFFF",
              fontWeight: 600,
              fontSize: "0.85rem",
              border: "none",
              cursor: loading ? "wait" : "pointer",
              opacity: loading ? 0.7 : 1,
            }}
          >
            {loading ? "Refreshing..." : "Refresh Live Stock"}
          </button>
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div
          className="oysta-toast"
          style={{
            padding: "0.8rem 1rem",
            borderRadius: "0.6rem",
            backgroundColor: toast.kind === "success" ? "#ECFDF5" : "#FEF2F2",
            border: `1px solid ${toast.kind === "success" ? "#A7F3D0" : "#FECACA"}`,
            color: toast.kind === "success" ? "#065F46" : "#991B1B",
            fontWeight: 600,
            fontSize: "0.88rem",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.75rem",
          }}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            style={{ background: "none", border: "none", cursor: "pointer", fontWeight: 700, color: "inherit" }}
          >
            ✕
          </button>
        </div>
      )}

      {error && (
        <div
          style={{
            padding: "0.9rem 1rem",
            borderRadius: "0.6rem",
            backgroundColor: "#FEF2F2",
            border: "1px solid #FECACA",
            color: "#991B1B",
            fontWeight: 600,
            fontSize: "0.9rem",
          }}
        >
          {error}
        </div>
      )}

      {/* 4 Summary KPI Cards (Clickable Filters) */}
      <div className="oysta-kpi-grid">
        {[
          {
            key: "AVAILABLE_IN_UNIT",
            title: "Available in Kitchen / Bar",
            count: summary?.availableInUnit ?? 0,
            sub: "Kitchen/Bar CAN serve now",
            accent: "#059669",
            bg: "#ECFDF5",
          },
          {
            key: "IN_MAIN_STORE_ANY",
            title: "In Main Store (Needs Issue)",
            count: mainStoreCount,
            sub: "Sub-store 1/2 HAS stock — collect it",
            accent: "#D97706",
            bg: "#FFFBEB",
          },
          {
            key: "OUT_OF_STOCK",
            title: "Confirmed Out of Stock",
            count: summary?.outOfStock ?? 0,
            sub: "0 stock across all 3 stores",
            accent: "#DC2626",
            bg: "#FEF2F2",
          },
          {
            key: "UNMAPPED",
            title: "Unmapped / No Recipe",
            count: summary?.unmapped ?? 0,
            sub: "Missing recipe or item link",
            accent: "#475569",
            bg: "#F8FAFC",
          },
        ].map((card) => {
          const active = verdictFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => {
                setActiveTab("dishes");
                setVerdictFilter((prev) => (prev === card.key ? "ALL" : card.key));
              }}
              style={{
                textAlign: "left",
                backgroundColor: active ? card.bg : "#FFFFFF",
                border: `1px solid ${active ? card.accent : "#E2E8F0"}`,
                borderTop: `4px solid ${card.accent}`,
                borderRadius: "0.75rem",
                padding: "1rem 1.1rem",
                cursor: "pointer",
                display: "grid",
                gap: "0.25rem",
                boxShadow: active ? `0 4px 12px ${card.bg}` : "0 1px 2px rgba(15,23,42,0.04)",
              }}
            >
              <span style={{ fontSize: "0.78rem", fontWeight: 700, color: card.accent, textTransform: "uppercase", letterSpacing: "0.03em" }}>
                {card.title}
              </span>
              <span style={{ fontSize: "1.75rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                {fmtInt(card.count)}
              </span>
              <span style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral }}>
                {card.sub}
              </span>
            </button>
          );
        })}
      </div>

      {/* Controls Bar */}
      <div
        style={{
          backgroundColor: "#FFFFFF",
          border: "1px solid #E2E8F0",
          borderRadius: "0.75rem",
          padding: "0.95rem 1rem",
          display: "grid",
          gap: "0.85rem",
        }}
      >
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", borderBottom: "1px solid #E2E8F0", paddingBottom: "0.7rem" }}>
          <button
            type="button"
            onClick={() => setActiveTab("dishes")}
            style={{
              padding: "0.48rem 0.95rem",
              borderRadius: "0.45rem",
              border: "none",
              fontWeight: 700,
              fontSize: "0.86rem",
              cursor: "pointer",
              backgroundColor: activeTab === "dishes" ? oystaTheme.colors.navy[900] : "#F1F5F9",
              color: activeTab === "dishes" ? "#FFFFFF" : oystaTheme.colors.navy[900],
            }}
          >
            Menu Dishes &amp; Drinks ({filteredDishes.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("items")}
            style={{
              padding: "0.48rem 0.95rem",
              borderRadius: "0.45rem",
              border: "none",
              fontWeight: 700,
              fontSize: "0.86rem",
              cursor: "pointer",
              backgroundColor: activeTab === "items" ? oystaTheme.colors.navy[900] : "#F1F5F9",
              color: activeTab === "items" ? "#FFFFFF" : oystaTheme.colors.navy[900],
            }}
          >
            Raw &amp; Portioned Ingredients ({filteredItems.length})
          </button>
        </div>

        <div className="oysta-filter-bar">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search dish, drink, or ingredient..."
            style={{
              width: "100%",
              padding: "0.6rem 0.8rem",
              borderRadius: "0.5rem",
              border: "1px solid #CBD5E1",
              fontSize: "0.88rem",
              backgroundColor: "#FFFFFF",
              color: oystaTheme.colors.navy[900],
              minHeight: "2.45rem",
            }}
          />
          <SearchableSelect
            options={outletOptions}
            value={outletId}
            onChange={setOutletId}
            placeholder="Filter by outlet..."
            searchPlaceholder="Search outlet..."
          />
          <SearchableSelect
            options={verdictOptions}
            value={verdictFilter}
            onChange={setVerdictFilter}
            placeholder="Filter by verdict..."
            searchPlaceholder="Search verdict..."
          />
        </div>
      </div>

      {/* Content */}
      {loading && !data ? (
        <PageLoader label="Checking live stock across Kitchen/Bar & Main Store..." />
      ) : activeTab === "dishes" ? (
        <section style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "0.75rem", overflow: "hidden" }}>
          <div className="oysta-table-wrap">
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
              <thead>
                <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                  <th style={{ padding: "0.75rem 0.9rem" }}>Dish / Drink</th>
                  <th style={{ padding: "0.75rem 0.9rem" }}>Outlet</th>
                  <th style={{ padding: "0.75rem 0.9rem" }}>Verification Verdict</th>
                  <th style={{ padding: "0.75rem 0.9rem" }}>Limiting Ingredient</th>
                  <th style={{ padding: "0.75rem 0.9rem", textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pagedDishes.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ padding: "2rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                      No dishes or drinks match your filters.
                    </td>
                  </tr>
                ) : (
                  pagedDishes.map((dish) => {
                    const meta = VERDICT_META[dish.verdict];
                    const canLog =
                      canLogStockout &&
                      (dish.verdict === "OUT_OF_STOCK" ||
                        dish.verdict === "IN_MAIN_STORE_READY" ||
                        dish.verdict === "IN_MAIN_STORE_BULK");
                    return (
                      <tr key={dish.productId} style={{ borderBottom: "1px solid #E2E8F0" }}>
                        <td style={{ padding: "0.75rem 0.9rem" }}>
                          <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900] }}>{dish.productName}</div>
                          <div style={{ fontSize: "0.76rem", color: oystaTheme.colors.status.neutral }}>
                            {dish.productCode} · {dish.category}
                          </div>
                        </td>
                        <td style={{ padding: "0.75rem 0.9rem", whiteSpace: "nowrap", color: oystaTheme.colors.navy[900] }}>
                          {dish.outletName}
                        </td>
                        <td style={{ padding: "0.75rem 0.9rem" }}>
                          <span
                            style={{
                              display: "inline-block",
                              padding: "0.28rem 0.65rem",
                              borderRadius: "999px",
                              backgroundColor: meta.bg,
                              border: `1px solid ${meta.border}`,
                              color: meta.text,
                              fontWeight: 700,
                              fontSize: "0.78rem",
                            }}
                          >
                            {meta.describe(dish)}
                          </span>
                        </td>
                        <td style={{ padding: "0.75rem 0.9rem", color: oystaTheme.colors.navy[900] }}>
                          {dish.limitingItemName ? (
                            <span style={{ fontWeight: 600 }}>{dish.limitingItemName}</span>
                          ) : (
                            <span style={{ color: oystaTheme.colors.status.neutral }}>—</span>
                          )}
                        </td>
                        <td style={{ padding: "0.75rem 0.9rem", textAlign: "right", whiteSpace: "nowrap" }}>
                          <div style={{ display: "inline-flex", gap: "0.45rem", flexWrap: "wrap", justifyContent: "flex-end" }}>
                            <button
                              type="button"
                              onClick={() => setSelectedDish(dish)}
                              style={{
                                padding: "0.38rem 0.7rem",
                                borderRadius: "0.4rem",
                                border: "1px solid #CBD5E1",
                                backgroundColor: "#FFFFFF",
                                color: oystaTheme.colors.navy[900],
                                fontWeight: 600,
                                fontSize: "0.78rem",
                                cursor: "pointer",
                              }}
                            >
                              Inspect Proof
                            </button>
                            {canLog && (
                              <button
                                type="button"
                                disabled={loggingId === dish.productId}
                                onClick={() => void handleLogStockout(dish)}
                                style={{
                                  padding: "0.38rem 0.7rem",
                                  borderRadius: "0.4rem",
                                  border: "none",
                                  backgroundColor: dish.verdict === "OUT_OF_STOCK" ? "#DC2626" : "#D97706",
                                  color: "#FFFFFF",
                                  fontWeight: 600,
                                  fontSize: "0.78rem",
                                  cursor: loggingId === dish.productId ? "wait" : "pointer",
                                  opacity: loggingId === dish.productId ? 0.7 : 1,
                                }}
                              >
                                {loggingId === dish.productId ? "Logging..." : "Log Stockout"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            totalItems={filteredDishes.length}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </section>
      ) : (
        <section style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "0.75rem", overflow: "hidden" }}>
          <div className="oysta-table-wrap">
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
              <thead>
                <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                  <th style={{ padding: "0.75rem 0.9rem" }}>Ingredient / Item</th>
                  <th style={{ padding: "0.75rem 0.9rem" }}>Category</th>
                  <th style={{ padding: "0.75rem 0.9rem", textAlign: "right" }}>Kitchen / Bar (Sub 3)</th>
                  <th style={{ padding: "0.75rem 0.9rem", textAlign: "right" }}>Portioned (Sub 2)</th>
                  <th style={{ padding: "0.75rem 0.9rem", textAlign: "right" }}>Bulk Store (Sub 1)</th>
                  <th style={{ padding: "0.75rem 0.9rem" }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {pagedItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: "2rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                      No ingredients match your filters.
                    </td>
                  </tr>
                ) : (
                  pagedItems.map((item) => {
                    const meta = ITEM_STATUS_META[item.status];
                    return (
                      <tr key={item.itemId} style={{ borderBottom: "1px solid #E2E8F0" }}>
                        <td style={{ padding: "0.75rem 0.9rem" }}>
                          <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900] }}>{item.itemName}</div>
                          <div style={{ fontSize: "0.76rem", color: oystaTheme.colors.status.neutral }}>
                            {item.itemCode} · Unit: {item.baseUnit}
                          </div>
                        </td>
                        <td style={{ padding: "0.75rem 0.9rem", color: oystaTheme.colors.navy[900] }}>{item.category}</td>
                        <td style={{ padding: "0.75rem 0.9rem", textAlign: "right", fontWeight: 700, whiteSpace: "nowrap", color: Number(item.subStore3Qty) > 0 ? "#065F46" : "#991B1B" }}>
                          {fmtQty(item.subStore3Qty)} {item.baseUnit}
                        </td>
                        <td style={{ padding: "0.75rem 0.9rem", textAlign: "right", fontWeight: 600, whiteSpace: "nowrap", color: Number(item.subStore2Qty) > 0 ? "#92400E" : oystaTheme.colors.status.neutral }}>
                          {fmtQty(item.subStore2Qty)} {item.baseUnit}
                        </td>
                        <td style={{ padding: "0.75rem 0.9rem", textAlign: "right", fontWeight: 600, whiteSpace: "nowrap", color: Number(item.subStore1Qty) > 0 ? "#9A3412" : oystaTheme.colors.status.neutral }}>
                          {fmtQty(item.subStore1Qty)} {item.baseUnit}
                        </td>
                        <td style={{ padding: "0.75rem 0.9rem" }}>
                          <span
                            style={{
                              display: "inline-block",
                              padding: "0.25rem 0.6rem",
                              borderRadius: "999px",
                              backgroundColor: meta.bg,
                              border: `1px solid ${meta.border}`,
                              color: meta.text,
                              fontWeight: 700,
                              fontSize: "0.75rem",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {meta.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            totalItems={filteredItems.length}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </section>
      )}

      {/* Ingredient Proof Modal */}
      {selectedDish && (
        <div
          className="oysta-modal-backdrop"
          onClick={() => setSelectedDish(null)}
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(15, 23, 42, 0.55)",
            zIndex: 80,
            display: "grid",
            placeItems: "center",
            padding: "1rem",
          }}
        >
          <div
            className="oysta-modal-card"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: "780px",
              maxHeight: "90vh",
              overflowY: "auto",
              backgroundColor: "#FFFFFF",
              borderRadius: "0.85rem",
              boxShadow: "0 20px 50px rgba(15, 23, 42, 0.25)",
              display: "grid",
            }}
          >
            <div style={{ padding: "1.1rem 1.25rem", borderBottom: "1px solid #E2E8F0", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem" }}>
              <div>
                <h2 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                  {selectedDish.productName}
                </h2>
                <div style={{ fontSize: "0.82rem", color: oystaTheme.colors.status.neutral, marginTop: "0.15rem" }}>
                  {selectedDish.productCode} · {selectedDish.outletName} · {selectedDish.category}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDish(null)}
                style={{
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#F8FAFC",
                  color: oystaTheme.colors.navy[900],
                  borderRadius: "0.4rem",
                  padding: "0.3rem 0.65rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>

            <div style={{ padding: "1.1rem 1.25rem", display: "grid", gap: "1rem" }}>
              {(() => {
                const meta = VERDICT_META[selectedDish.verdict];
                let explanation = "";
                if (selectedDish.verdict === "AVAILABLE_IN_UNIT") {
                  explanation = `Kitchen/Bar already has every ingredient needed to prepare up to ${selectedDish.unitServings} serving(s) right now. Claim of "finished" does not match current stock.`;
                } else if (selectedDish.verdict === "IN_MAIN_STORE_READY") {
                  explanation = `Kitchen/Bar (Sub-store 3) is out of "${selectedDish.limitingItemName ?? "an ingredient"}", but Main Store (Portioned / Sub-store 2) has enough stock ready for up to ${selectedDish.readyStoreServings} serving(s). Ask the kitchen/bar to collect it.`;
                } else if (selectedDish.verdict === "IN_MAIN_STORE_BULK") {
                  explanation = `Kitchen/Bar and Portioned Store are out of "${selectedDish.limitingItemName ?? "an ingredient"}", but Main Store Bulk (Sub-store 1) has enough stock for up to ${selectedDish.allStoreServings} serving(s). Request issuing/portioning from Main Store.`;
                } else if (selectedDish.verdict === "OUT_OF_STOCK") {
                  explanation = `Confirmed out of stock: "${selectedDish.limitingItemName ?? "a required ingredient"}" has 0 usable stock across Kitchen/Bar, Portioned Store, and Bulk Store.`;
                } else {
                  explanation = "This item does not have a linked recipe or matching finished stock item yet, so availability cannot be automatically verified.";
                }
                return (
                  <div
                    style={{
                      padding: "0.85rem 1rem",
                      borderRadius: "0.6rem",
                      backgroundColor: meta.bg,
                      border: `1px solid ${meta.border}`,
                      color: meta.text,
                      fontWeight: 600,
                      fontSize: "0.9rem",
                    }}
                  >
                    <div style={{ fontWeight: 800, marginBottom: "0.2rem" }}>{meta.describe(selectedDish)}</div>
                    <div style={{ fontWeight: 500 }}>{explanation}</div>
                  </div>
                );
              })()}

              {selectedDish.ingredients.length === 0 ? (
                <p style={{ margin: 0, color: oystaTheme.colors.status.neutral, fontSize: "0.88rem" }}>
                  No linked ingredients found. Please ask Costing Admin / Chef to link a recipe or matching drink item.
                </p>
              ) : (
                <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.6rem" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                    <thead>
                      <tr style={{ backgroundColor: "#F8FAFC", borderBottom: "1px solid #E2E8F0", textAlign: "left" }}>
                        <th style={{ padding: "0.65rem 0.75rem" }}>Ingredient</th>
                        <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Needed / Serving</th>
                        <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Kitchen / Bar (Sub 3)</th>
                        <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Portioned (Sub 2)</th>
                        <th style={{ padding: "0.65rem 0.75rem", textAlign: "right" }}>Bulk Store (Sub 1)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedDish.ingredients.map((ing) => (
                        <tr
                          key={ing.itemId}
                          style={{
                            borderBottom: "1px solid #E2E8F0",
                            backgroundColor: ing.isLimiting ? "#FEF2F2" : "#FFFFFF",
                          }}
                        >
                          <td style={{ padding: "0.65rem 0.75rem" }}>
                            <div style={{ fontWeight: ing.isLimiting ? 800 : 600, color: oystaTheme.colors.navy[900] }}>
                              {ing.itemName} {ing.isLimiting ? "(Limiting)" : ""}
                            </div>
                            <div style={{ fontSize: "0.74rem", color: oystaTheme.colors.status.neutral }}>
                              {ing.itemCode}
                            </div>
                          </td>
                          <td style={{ padding: "0.65rem 0.75rem", textAlign: "right", whiteSpace: "nowrap" }}>
                            {fmtQtyCompact(ing.qtyPerServing, 4)} {ing.baseUnit}
                          </td>
                          <td style={{ padding: "0.65rem 0.75rem", textAlign: "right", fontWeight: 700, whiteSpace: "nowrap", color: Number(ing.subStore3Qty) > 0 ? "#065F46" : "#991B1B" }}>
                            {fmtQty(ing.subStore3Qty)} {ing.baseUnit}
                          </td>
                          <td style={{ padding: "0.65rem 0.75rem", textAlign: "right", fontWeight: 600, whiteSpace: "nowrap", color: Number(ing.subStore2Qty) > 0 ? "#92400E" : oystaTheme.colors.status.neutral }}>
                            {fmtQty(ing.subStore2Qty)} {ing.baseUnit}
                          </td>
                          <td style={{ padding: "0.65rem 0.75rem", textAlign: "right", fontWeight: 600, whiteSpace: "nowrap", color: Number(ing.subStore1Qty) > 0 ? "#9A3412" : oystaTheme.colors.status.neutral }}>
                            {fmtQty(ing.subStore1Qty)} {ing.baseUnit}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {canLogStockout &&
                (selectedDish.verdict === "OUT_OF_STOCK" ||
                  selectedDish.verdict === "IN_MAIN_STORE_READY" ||
                  selectedDish.verdict === "IN_MAIN_STORE_BULK") && (
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      disabled={loggingId === selectedDish.productId}
                      onClick={() => void handleLogStockout(selectedDish)}
                      style={{
                        padding: "0.55rem 1rem",
                        borderRadius: "0.5rem",
                        border: "none",
                        backgroundColor: selectedDish.verdict === "OUT_OF_STOCK" ? "#DC2626" : "#D97706",
                        color: "#FFFFFF",
                        fontWeight: 700,
                        fontSize: "0.86rem",
                        cursor: loggingId === selectedDish.productId ? "wait" : "pointer",
                      }}
                    >
                      {loggingId === selectedDish.productId ? "Logging..." : "Log Confirmed Stockout Incident"}
                    </button>
                  </div>
                )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
