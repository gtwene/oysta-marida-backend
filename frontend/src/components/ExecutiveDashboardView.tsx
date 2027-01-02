"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Decimal } from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import {
  DonutBreakdownChart,
  DualBarTrendChart,
  HorizontalRankChart,
  StackedActivityChart,
} from "./AnalyticsCharts";
import { AuthGuard } from "./AuthGuard";
import { Modal } from "./Modal";
import { AddVariantModal, CopyToOutletModal, CreateMenuProductModal } from "./OutletVariantModal";
import { PackCostCalculator } from "./PackCostCalculator";
import { PageLoader } from "./PageLoader";
import { Pagination } from "./Pagination";
import { RecipeMarginModal, type MarginDetailRow } from "./RecipeMarginModal";
import { SearchableSelect } from "./SearchableSelect";
import type { MyAnalyticsResponse } from "../lib/analytics-types";
import { useRealtimeRefresh } from "../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken, getStoredUser } from "../lib/auth-client";
import { fmtGhs, fmtInt, fmtMoney, fmtQty } from "../lib/format";

interface InventoryDetailRow {
  itemId: string;
  code: string;
  name: string;
  category: string;
  baseUnit: string;
  packName: string;
  locationId: string | null;
  locationCode: string;
  locationName?: string;
  stockStage?: string;
  outletCode: string;
  bookQty: string;
  freeQty: string;
  unitCostGhs: string | null;
  costStatus: string;
  totalValueGhs: string;
  stockStatus: string;
  isSample: boolean;
}

interface ExecutiveDetailResponse {
  asOf: string;
  summary: {
    totalInventoryValueGhs: string;
    totalTrackedItems: number;
    outOfStockCount: number;
    uncostedCount: number;
    totalMenuMarginItems: number;
    costedMenuItems?: number;
  };
  inventoryRows: InventoryDetailRow[];
  marginRows: MarginDetailRow[];
}

const CHART_COLORS = ["#282050", "#D89040", "#DFC16B", "#302870", "#10B981", "#6366F1", "#EC4899"];

function StatusBadge({ label }: { label: string }) {
  const isOk = label === "OK" || label === "MOVING_AVG" || label === "APPROVED";
  const isWarn = label === "REORDER_NOW" || label === "REPRICE" || label === "CHECK" || label === "WATCH" || label === "RE_ENGINEER_PORTION";
  const bg = isOk ? "#DCFCE7" : isWarn ? "#FEF3C7" : "#FEE2E2";
  const fg = isOk ? "#166534" : isWarn ? "#92400E" : "#991B1B";
  return (
    <span
      style={{
        display: "inline-block",
        padding: "0.18rem 0.55rem",
        borderRadius: "999px",
        fontSize: "0.74rem",
        fontWeight: 700,
        backgroundColor: bg,
        color: fg,
      }}
    >
      {label}
    </span>
  );
}

export type ExecutiveDashboardViewMode = "overview" | "inventory" | "margins";

export function ExecutiveDashboardView({
  view = "overview",
  headerExtra,
}: {
  view?: ExecutiveDashboardViewMode;
  headerExtra?: ReactNode;
}) {
  const router = useRouter();
  const isOverview = view === "overview";
  const isInventoryView = view === "inventory";
  const isMarginsView = view === "margins";

  const [exec, setExec] = useState<ExecutiveDetailResponse | null>(null);
  const [analytics, setAnalytics] = useState<MyAnalyticsResponse | null>(null);
  const [analyticsDays, setAnalyticsDays] = useState<14 | 30 | 90>(30);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"inventory" | "margins">(view === "margins" ? "margins" : "inventory");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [canManageItems, setCanManageItems] = useState(false);
  const [canEditBalance, setCanEditBalance] = useState(false);
  const [canBulkClearQty, setCanBulkClearQty] = useState(false);
  const [canEditRecipes, setCanEditRecipes] = useState(false);
  const [showBulkClearModal, setShowBulkClearModal] = useState(false);
  const [bulkClearLocationId, setBulkClearLocationId] = useState("ALL");
  const [bulkClearReason, setBulkClearReason] = useState("Resetting book quantities before entering verified stock figures");
  const [bulkClearConfirmed, setBulkClearConfirmed] = useState(false);
  const [clearingBulkQty, setClearingBulkQty] = useState(false);
  const [marginOutletFilter, setMarginOutletFilter] = useState("ALL");
  const [marginCategoryFilter, setMarginCategoryFilter] = useState("ALL");
  const [marginGroupFilter, setMarginGroupFilter] = useState<"ALL" | "COCKTAILS" | "DRINKS" | "KITCHEN">("ALL");
  const [invStageFilter, setInvStageFilter] = useState<"ALL" | "SUB_STORE_1_BULK" | "SUB_STORE_2_PROCESSED" | "SUB_STORE_3_OPERATING">("ALL");
  const [invLocationFilter, setInvLocationFilter] = useState("ALL");
  const [invCategoryFilter, setInvCategoryFilter] = useState("ALL");
  const [selectedMarginVariantId, setSelectedMarginVariantId] = useState<string | null>(null);
  const [marginModalEditMode, setMarginModalEditMode] = useState(false);
  const [copySourceRow, setCopySourceRow] = useState<MarginDetailRow | null>(null);
  const [addVariantRow, setAddVariantRow] = useState<MarginDetailRow | null>(null);
  const [showCreateProductModal, setShowCreateProductModal] = useState(false);
  const [inlinePriceVariantId, setInlinePriceVariantId] = useState<string | null>(null);
  const [inlinePriceValue, setInlinePriceValue] = useState("");
  const [savingInlinePrice, setSavingInlinePrice] = useState(false);
  const [approvingVariantId, setApprovingVariantId] = useState<string | null>(null);
  const [editingRow, setEditingRow] = useState<InventoryDetailRow | null>(null);
  const [editQty, setEditQty] = useState("");
  const [editCost, setEditCost] = useState("");
  const [clearCostFlag, setClearCostFlag] = useState(false);
  const [editReason, setEditReason] = useState("Executive stock/cost adjustment");
  const [savingAdjust, setSavingAdjust] = useState(false);
  const [toast, setToast] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const tableSectionRef = useRef<HTMLDivElement>(null);

  function drillDown(targetTab: "inventory" | "margins", targetStatus: string, targetSearch = "") {
    setTab(targetTab);
    setStatusFilter(targetStatus);
    setSearch(targetSearch);
    setPage(1);
    setTimeout(() => {
      tableSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 30);
  }

  function openEditModal(row: InventoryDetailRow) {
    setEditingRow(row);
    const numQty = Number(row.bookQty);
    setEditQty(
      Number.isFinite(numQty)
        ? Number.isInteger(numQty)
          ? String(Math.round(numQty))
          : String(numQty)
        : row.bookQty,
    );
    if (row.unitCostGhs !== null && row.unitCostGhs !== "") {
      try {
        const d = new Decimal(row.unitCostGhs);
        setEditCost(d.decimalPlaces() <= 2 ? d.toFixed(2) : d.toString());
      } catch {
        setEditCost(row.unitCostGhs);
      }
    } else {
      setEditCost("");
    }
    setClearCostFlag(false);
    setEditReason("Executive stock/cost adjustment");
    setToast(null);
  }

  async function handleSaveInlinePrice(row: MarginDetailRow) {
    const token = getStoredToken();
    if (!token) return;
    const cleaned = inlinePriceValue.trim();
    const num = Number(cleaned);
    if (!cleaned || !Number.isFinite(num) || num <= 0) {
      setToast({ kind: "error", text: "Enter a valid selling price greater than 0." });
      return;
    }
    setSavingInlinePrice(true);
    setToast(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/recipes/variants/${row.variantId}/price`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          sellingPriceGhs: cleaned,
          reason: `Selling price update for ${row.item} from Dashboard`,
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        throw new Error(body?.error?.message ?? `Failed to update price (${res.status})`);
      }
      setInlinePriceVariantId(null);
      setInlinePriceValue("");
      setToast({ kind: "success", text: `Updated selling price for ${row.item} to GHS ${fmtMoney(num)}.` });
      await loadExecutiveDetail();
    } catch (err) {
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not update selling price.",
      });
    } finally {
      setSavingInlinePrice(false);
    }
  }

  async function handleApproveMargin(row: MarginDetailRow) {
    const token = getStoredToken();
    if (!token || !row.totalCostGhs) return;
    if (row.status !== "CHECK" && row.status !== "WATCH") return;
    setApprovingVariantId(row.variantId);
    setToast(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/recipes/variants/${row.variantId}/approve-margin`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          sellingPriceGhs: row.sellingPriceGhs,
          totalCostGhs: row.totalCostGhs,
          originalStatus: row.status,
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        throw new Error(body?.error?.message ?? `Could not confirm status (${res.status})`);
      }
      setToast({
        kind: "success",
        text: `Marked ${row.item} (${row.outlet}) as OK. It will automatically re-check if cost or price changes.`,
      });
      await loadExecutiveDetail();
    } catch (err) {
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not mark item as OK.",
      });
    } finally {
      setApprovingVariantId(null);
    }
  }

  async function handleSaveAdjustment(e: FormEvent) {
    e.preventDefault();
    if (!editingRow) return;
    const token = getStoredToken();
    if (!token) return;

    setSavingAdjust(true);
    setToast(null);
    try {
      const payload: {
        requestId: string;
        itemId: string;
        locationId?: string | null;
        targetBookQty?: string;
        targetUnitCost?: string | null;
        clearUnitCost?: boolean;
        reason: string;
      } = {
        requestId: crypto.randomUUID(),
        itemId: editingRow.itemId,
        locationId: editingRow.locationId,
        clearUnitCost: clearCostFlag,
        reason: editReason.trim() || "Executive stock/cost adjustment",
      };
      if (editingRow.locationId && editQty.trim() !== "") {
        payload.targetBookQty = editQty.trim();
      }
      if (!clearCostFlag && editCost.trim() !== "") {
        payload.targetUnitCost = editCost.trim();
      }

      const res = await fetch(`${getApiUrl()}/api/v1/inventory/adjust-balance`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        throw new Error(body?.error?.message ?? `Adjustment failed (${res.status})`);
      }
      setToast({
        kind: "success",
        text: `Updated ${editingRow.name} (${editingRow.locationCode})${clearCostFlag ? " — cost cleared to UNCOSTED" : ""}.`,
      });
      setEditingRow(null);
      await loadExecutiveDetail();
    } catch (err) {
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not save adjustment.",
      });
    } finally {
      setSavingAdjust(false);
    }
  }

  const loadExecutiveDetail = useCallback(async (daysOverride?: 14 | 30 | 90, silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    const days = daysOverride ?? analyticsDays;
    if (!silent) setLoading(true);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [execRes, analyticsRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/reports/executive-detail`, { headers }),
        fetch(`${getApiUrl()}/api/v1/reports/my-analytics?days=${days}`, { headers }),
      ]);
      if (execRes.ok) {
        const d = (await execRes.json()) as ExecutiveDetailResponse;
        setExec(d);
      }
      if (analyticsRes.ok) {
        const a = (await analyticsRes.json()) as MyAnalyticsResponse;
        setAnalytics(a);
      }
    } catch {
      // handled by empty state
    } finally {
      if (!silent) setLoading(false);
    }
  }, [analyticsDays]);

  useRealtimeRefresh(
    ["dashboard", "inventory", "sales", "recipes", "margins", "finance", "exceptions", "audit"],
    () => loadExecutiveDetail(undefined, true),
  );

  useEffect(() => {
    const u = getStoredUser();
    setCanManageItems(
      Boolean(u?.roles.includes("ADMIN")) ||
        Boolean(u?.permissions.includes("*")) ||
        Boolean(u?.permissions.includes("masters:write")),
    );
    const adjustRoles = new Set(["ADMIN", "CEO", "COO", "FINANCE", "COSTING_ADMIN", "STOREKEEPER"]);
    setCanEditBalance(
      Boolean(u?.roles.some((r) => adjustRoles.has(r))) ||
        Boolean(u?.permissions.includes("*")) ||
        Boolean(u?.permissions.includes("masters:write")) ||
        Boolean(u?.permissions.includes("counts:approve")),
    );
    const recipeRoles = new Set(["ADMIN", "CEO", "COO", "FINANCE", "COSTING_ADMIN", "EXECUTIVE_CHEF", "STOREKEEPER"]);
    setCanEditRecipes(
      Boolean(u?.roles.some((r) => recipeRoles.has(r))) ||
        Boolean(u?.permissions.includes("*")) ||
        Boolean(u?.permissions.includes("recipes:write")) ||
        Boolean(u?.permissions.includes("masters:write")),
    );
    const bulkClearRoles = new Set(["ADMIN", "CEO", "COO", "FINANCE"]);
    setCanBulkClearQty(
      Boolean(u?.roles.some((r) => bulkClearRoles.has(r))) ||
        Boolean(u?.permissions.includes("*")),
    );
    void loadExecutiveDetail();
  }, [loadExecutiveDetail]);

  async function handleBulkClearBookQty(e: FormEvent) {
    e.preventDefault();
    if (!bulkClearConfirmed) return;
    const token = getStoredToken();
    if (!token) return;
    setClearingBulkQty(true);
    setToast(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/inventory/clear-book-qty`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          locationId: bulkClearLocationId === "ALL" ? null : bulkClearLocationId,
          reason: bulkClearReason.trim() || "Resetting book quantities before entering verified stock figures",
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        clearedCount?: number;
        totalValueClearedGhs?: string;
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        throw new Error(body?.error?.message ?? `Failed to clear book quantities (${res.status})`);
      }
      const cleared = body?.clearedCount ?? 0;
      setShowBulkClearModal(false);
      setBulkClearConfirmed(false);
      setToast({
        kind: "success",
        text:
          cleared > 0
            ? `Cleared Book Qty to 0 for ${fmtInt(cleared)} balance line(s) (GHS ${fmtMoney(body?.totalValueClearedGhs ?? "0")}). Unit costs and recipes remain intact.`
            : "All Book Quantities in the selected scope were already 0.",
      });
      await loadExecutiveDetail();
    } catch (err) {
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not clear Book Quantities.",
      });
    } finally {
      setClearingBulkQty(false);
    }
  }

  async function handleDeactivateItem(itemId: string, code: string) {
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${getApiUrl()}/api/v1/masters/items/${itemId}/deactivate`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ reason: `Deactivated ${code} from Command Center` }),
    });
    if (res.ok) {
      await loadExecutiveDetail();
    }
  }

  async function handleExport(format: "csv" | "xlsx") {
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${getApiUrl()}/api/v1/reports/export?format=${format}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `oysta-sales-export.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const inventoryLocations = Array.from(
    new Map(
      (exec?.inventoryRows ?? [])
        .filter((r) => Boolean(r.locationId))
        .map((r) => [r.locationId!, r.locationCode]),
    ).entries(),
  )
    .map(([id, code]) => ({ id, code }))
    .sort((a, b) => a.code.localeCompare(b.code));

  const invRowsAll = exec?.inventoryRows ?? [];
  const invStageLabel =
    invStageFilter === "SUB_STORE_1_BULK"
      ? "Main Store (Sub-store 1)"
      : invStageFilter === "SUB_STORE_2_PROCESSED"
        ? "Sub-store 2 (Processed)"
        : invStageFilter === "SUB_STORE_3_OPERATING"
          ? "Sub-store 3 (Operating Units)"
          : "All Stores";

  const invStageCounts = {
    ALL: invRowsAll.length,
    SUB_STORE_1_BULK: invRowsAll.filter((r) => r.stockStage === "SUB_STORE_1_BULK").length,
    SUB_STORE_2_PROCESSED: invRowsAll.filter((r) => r.stockStage === "SUB_STORE_2_PROCESSED").length,
    SUB_STORE_3_OPERATING: invRowsAll.filter((r) => r.stockStage === "SUB_STORE_3_OPERATING").length,
  };

  const invLocationOptions = Array.from(
    invRowsAll
      .filter((r) => invStageFilter === "ALL" || r.stockStage === invStageFilter)
      .reduce((map, r) => {
        const key = r.locationCode;
        const cur = map.get(key) ?? { code: key, name: r.locationName ?? key, count: 0 };
        cur.count += 1;
        map.set(key, cur);
        return map;
      }, new Map<string, { code: string; name: string; count: number }>())
      .values(),
  ).sort((a, b) => a.name.localeCompare(b.name));

  const invCategoryOptions = Array.from(
    invRowsAll
      .filter((r) => {
        if (invStageFilter !== "ALL" && r.stockStage !== invStageFilter) return false;
        if (invLocationFilter !== "ALL" && r.locationCode !== invLocationFilter) return false;
        return true;
      })
      .reduce((map, r) => {
        map.set(r.category, (map.get(r.category) ?? 0) + 1);
        return map;
      }, new Map<string, number>())
      .entries(),
  )
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => a.category.localeCompare(b.category));

  const q = search.trim().toLowerCase();
  const filteredInventory = invRowsAll.filter((r) => {
    if (invStageFilter !== "ALL" && r.stockStage !== invStageFilter) return false;
    if (invLocationFilter !== "ALL" && r.locationCode !== invLocationFilter) return false;
    if (invCategoryFilter !== "ALL" && r.category !== invCategoryFilter) return false;
    const matchText =
      !q ||
      r.name.toLowerCase().includes(q) ||
      r.code.toLowerCase().includes(q) ||
      r.category.toLowerCase().includes(q) ||
      r.locationCode.toLowerCase().includes(q) ||
      (r.locationName ?? "").toLowerCase().includes(q);
    const matchStatus =
      statusFilter === "ALL"
        ? true
        : statusFilter === "UNCOSTED"
          ? r.costStatus === "UNCOSTED" || r.unitCostGhs === null
          : r.stockStatus === statusFilter;
    return matchText && matchStatus;
  });

  const marginOutlets = Array.from(new Set((exec?.marginRows ?? []).map((r) => r.outlet))).sort();
  const marginCategories = Array.from(new Set((exec?.marginRows ?? []).map((r) => r.category))).sort();

  const cocktailCount = (exec?.marginRows ?? []).filter((r) => /^(cocktail|mocktail)$/i.test(r.category)).length;
  const barDrinkCount = (exec?.marginRows ?? []).filter((r) => /^drinks/i.test(r.category)).length;
  const kitchenCount = (exec?.marginRows ?? []).filter((r) => !/^(cocktail|mocktail|drinks)/i.test(r.category)).length;

  const filteredMargins = (exec?.marginRows ?? []).filter((r) => {
    const matchText =
      !q ||
      r.item.toLowerCase().includes(q) ||
      r.code.toLowerCase().includes(q) ||
      r.outlet.toLowerCase().includes(q) ||
      r.outletName.toLowerCase().includes(q) ||
      r.category.toLowerCase().includes(q);
    const matchStatus = statusFilter === "ALL" || r.status === statusFilter;
    const matchOutlet = marginOutletFilter === "ALL" || r.outlet === marginOutletFilter;
    const matchCategory = marginCategoryFilter === "ALL" || r.category === marginCategoryFilter;
    const matchGroup =
      marginGroupFilter === "ALL"
        ? true
        : marginGroupFilter === "COCKTAILS"
          ? /^(cocktail|mocktail)$/i.test(r.category)
          : marginGroupFilter === "DRINKS"
            ? /^drinks/i.test(r.category)
            : !/^(cocktail|mocktail|drinks)/i.test(r.category);
    return matchText && matchStatus && matchOutlet && matchCategory && matchGroup;
  });

  const hasActiveInventoryFilters = Boolean(
    search.trim() ||
      statusFilter !== "ALL" ||
      invStageFilter !== "ALL" ||
      invLocationFilter !== "ALL" ||
      invCategoryFilter !== "ALL",
  );
  const hasActiveMarginFilters = Boolean(
    search.trim() ||
      statusFilter !== "ALL" ||
      marginOutletFilter !== "ALL" ||
      marginCategoryFilter !== "ALL" ||
      marginGroupFilter !== "ALL",
  );
  const hasActiveFilters = tab === "inventory" ? hasActiveInventoryFilters : hasActiveMarginFilters;

  function resetCurrentFilters() {
    setSearch("");
    setStatusFilter("ALL");
    setPage(1);
    if (tab === "inventory") {
      setInvStageFilter("ALL");
      setInvLocationFilter("ALL");
      setInvCategoryFilter("ALL");
    } else {
      setMarginOutletFilter("ALL");
      setMarginCategoryFilter("ALL");
      setMarginGroupFilter("ALL");
    }
  }

  const selectedMarginRow = selectedMarginVariantId
    ? ((exec?.marginRows ?? []).find((r) => r.variantId === selectedMarginVariantId) ?? null)
    : null;

  // Chart 1: Stock Value by Location
  const locationTotalsMap = new Map<string, number>();
  for (const r of exec?.inventoryRows ?? []) {
    const val = Number(r.totalValueGhs) || 0;
    locationTotalsMap.set(r.locationCode, (locationTotalsMap.get(r.locationCode) ?? 0) + val);
  }
  const locationBars = Array.from(locationTotalsMap.entries())
    .map(([location, value]) => ({ location, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 7);
  const maxLocationVal = Math.max(...locationBars.map((b) => b.value), 1);

  // Chart 2: Stock Value by Category (Donut)
  const categoryTotalsMap = new Map<string, number>();
  for (const r of exec?.inventoryRows ?? []) {
    const val = Number(r.totalValueGhs) || 0;
    categoryTotalsMap.set(r.category, (categoryTotalsMap.get(r.category) ?? 0) + val);
  }
  const categorySlices = Array.from(categoryTotalsMap.entries())
    .map(([category, value]) => ({ category, value }))
    .sort((a, b) => b.value - a.value);
  const totalCategoryVal = categorySlices.reduce((sum, s) => sum + s.value, 0);

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;

  // Menu & Bar Margin Health counts for Donut chart
  const marginStatusCounts = (exec?.marginRows ?? []).reduce(
    (acc, r) => {
      if (r.status === "OK" || r.status === "APPROVED") acc.ok += 1;
      else if (r.status === "WATCH") acc.watch += 1;
      else if (r.status === "CHECK") acc.check += 1;
      else if (r.status === "REPRICE" || r.status === "RE_ENGINEER_PORTION") acc.reprice += 1;
      else acc.uncosted += 1;
      return acc;
    },
    { ok: 0, watch: 0, check: 0, reprice: 0, uncosted: 0 },
  );

  const stageTotalVal = (analytics?.stockHealth.stageBreakdown ?? []).reduce(
    (sum, s) => sum + (Number(s.totalValueGhs) || 0),
    0,
  );
  const execData = analytics?.executive ?? null;
  const totalGovernanceQueue = execData
    ? execData.governance.pendingApprovals +
      execData.governance.pendingPos +
      (analytics?.operations.openStockouts ?? 0)
    : 0;

  return (
    <AuthGuard requiredPermission="reports:read">
      <main style={{ width: "100%", display: "grid", gap: "1.25rem" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "1rem" }}>
          <div>
            <h1 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.6rem", fontWeight: 800, margin: 0 }}>
              {isInventoryView
                ? "Every Item in Store & Bar"
                : isMarginsView
                  ? "Every Dish & Drink Profit Margin"
                  : analytics?.persona.dashboardTitle ?? "Dashboard"}
            </h1>
            <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.9rem", marginTop: "0.25rem" }}>
              {isInventoryView
                ? "Live stock balances, unit costs, valuation, and quick adjustments across every store and bar location."
                : isMarginsView
                  ? "Selling prices, live recipe ingredient costs, packaging, gross profit margins, and menu setup across all outlets."
                  : analytics?.persona.dashboardSubtitle ??
                    "Live store & bar inventory valuation, unit costs, and gross profit margins"}
            </p>
          </div>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
            {isOverview && headerExtra}
            {isOverview && (
              <>
                <div
                  role="group"
                  aria-label="Analytics time window"
                  style={{
                    display: "inline-flex",
                    backgroundColor: "#E2E8F0",
                    padding: "0.2rem",
                    borderRadius: "0.5rem",
                    gap: "0.15rem",
                  }}
                >
                  {([14, 30, 90] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setAnalyticsDays(d)}
                      style={{
                        padding: "0.35rem 0.65rem",
                        borderRadius: "0.38rem",
                        border: "none",
                        fontSize: "0.78rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        backgroundColor: analyticsDays === d ? oystaTheme.colors.navy[900] : "transparent",
                        color: analyticsDays === d ? "#FFFFFF" : oystaTheme.colors.navy[900],
                      }}
                    >
                      {d}D
                    </button>
                  ))}
                </div>
                <Link
                  href="/reports/historical"
                  style={{
                    padding: "0.55rem 0.9rem",
                    borderRadius: "0.5rem",
                    backgroundColor: oystaTheme.colors.navy[700],
                    color: "#fff",
                    fontWeight: 600,
                    textDecoration: "none",
                    fontSize: "0.85rem",
                  }}
                >
                  Historical Reports
                </Link>
                <Link
                  href="/finance"
                  style={{
                    padding: "0.55rem 0.9rem",
                    borderRadius: "0.5rem",
                    backgroundColor: oystaTheme.colors.navy[900],
                    color: "#fff",
                    fontWeight: 600,
                    textDecoration: "none",
                    fontSize: "0.85rem",
                  }}
                >
                  Finance &amp; Payables
                </Link>
                <Link
                  href="/costing/butchery"
                  style={{
                    padding: "0.55rem 0.9rem",
                    borderRadius: "0.5rem",
                    backgroundColor: oystaTheme.colors.orange[500],
                    color: "#fff",
                    fontWeight: 600,
                    textDecoration: "none",
                    fontSize: "0.85rem",
                  }}
                >
                  Bulk Yield &amp; Margin
                </Link>
              </>
            )}
            <button
              type="button"
              onClick={() => void handleExport("csv")}
              style={{
                padding: "0.55rem 0.9rem",
                borderRadius: "0.5rem",
                backgroundColor: "#FFFFFF",
                color: oystaTheme.colors.navy[900],
                fontWeight: 600,
                border: "1px solid #CBD5E1",
                cursor: "pointer",
                fontSize: "0.85rem",
              }}
            >
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => void handleExport("xlsx")}
              style={{
                padding: "0.55rem 0.9rem",
                borderRadius: "0.5rem",
                backgroundColor: oystaTheme.colors.gold[500],
                color: oystaTheme.colors.navy[950],
                fontWeight: 700,
                border: "none",
                cursor: "pointer",
                fontSize: "0.85rem",
              }}
            >
              Export XLSX
            </button>
          </div>
        </header>

        {toast && (
          <div
            className="oysta-toast"
            style={{
              padding: "0.75rem 1rem",
              borderRadius: "0.6rem",
              backgroundColor: toast.kind === "success" ? "#ECFDF5" : "#FEF2F2",
              border: `1px solid ${toast.kind === "success" ? "#A7F3D0" : "#FECACA"}`,
              color: toast.kind === "success" ? "#065F46" : "#991B1B",
              fontWeight: 600,
              fontSize: "0.86rem",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "0.5rem",
            }}
          >
            <span>{toast.text}</span>
            <button type="button" onClick={() => setToast(null)} style={{ background: "none", border: "none", cursor: "pointer", fontWeight: 700, color: "inherit" }}>✕</button>
          </div>
        )}

        {loading ? (
          <PageLoader
            label={
              isInventoryView
                ? "Loading store & bar inventory..."
                : isMarginsView
                  ? "Loading dish & drink profit margins..."
                  : "Loading executive inventory & margin data..."
            }
          />
        ) : (
          <>
            {(isOverview || isInventoryView) && (
              <section className="oysta-kpi-grid">
              <button
                type="button"
                onClick={() => drillDown("inventory", "ALL", "")}
                style={{
                  textAlign: "left",
                  cursor: "pointer",
                  backgroundColor: tab === "inventory" && statusFilter === "ALL" ? "#F8FAFC" : "#FFFFFF",
                  padding: "1.1rem",
                  borderRadius: "0.85rem",
                  border: `1px solid ${tab === "inventory" && statusFilter === "ALL" ? oystaTheme.colors.navy[900] : "#E2E8F0"}`,
                  borderTop: `4px solid ${oystaTheme.colors.navy[900]}`,
                  boxShadow: "0 1px 3px rgba(15,23,42,0.05)",
                }}
              >
                <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Total Stock Value</div>
                <div style={{ fontSize: "1.55rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.25rem", fontVariantNumeric: "tabular-nums" }}>
                  {fmtGhs(exec?.summary.totalInventoryValueGhs ?? "0.00")}
                </div>
                <div style={{ fontSize: "0.76rem", color: oystaTheme.colors.orange[600], marginTop: "0.25rem", fontWeight: 600 }}>
                  {fmtInt(exec?.summary.totalTrackedItems ?? 0)} tracked items · View breakdown ↓
                </div>
              </button>

              <button
                type="button"
                onClick={() => drillDown("inventory", "OUT", "")}
                style={{
                  textAlign: "left",
                  cursor: "pointer",
                  backgroundColor: tab === "inventory" && statusFilter === "OUT" ? "#FEF2F2" : "#FFFFFF",
                  padding: "1.1rem",
                  borderRadius: "0.85rem",
                  border: `1px solid ${tab === "inventory" && statusFilter === "OUT" ? "#DC2626" : "#E2E8F0"}`,
                  borderTop: "4px solid #DC2626",
                  boxShadow: "0 1px 3px rgba(15,23,42,0.05)",
                }}
              >
                <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Out of Stock Items</div>
                <div style={{ fontSize: "1.55rem", fontWeight: 800, color: (exec?.summary.outOfStockCount ?? 0) > 0 ? "#DC2626" : oystaTheme.colors.navy[900], marginTop: "0.25rem" }}>
                  {fmtInt(exec?.summary.outOfStockCount ?? 0)}
                </div>
                <div style={{ fontSize: "0.76rem", color: oystaTheme.colors.status.neutral, marginTop: "0.25rem" }}>
                  Requires reorder / count · View ↓
                </div>
              </button>

              <button
                type="button"
                onClick={() => drillDown("inventory", "UNCOSTED", "")}
                style={{
                  textAlign: "left",
                  cursor: "pointer",
                  backgroundColor: tab === "inventory" && statusFilter === "UNCOSTED" ? "#FFFBEB" : "#FFFFFF",
                  padding: "1.1rem",
                  borderRadius: "0.85rem",
                  border: `1px solid ${tab === "inventory" && statusFilter === "UNCOSTED" ? oystaTheme.colors.gold[500] : "#E2E8F0"}`,
                  borderTop: `4px solid ${oystaTheme.colors.gold[500]}`,
                  boxShadow: "0 1px 3px rgba(15,23,42,0.05)",
                }}
              >
                <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Uncosted Items</div>
                <div style={{ fontSize: "1.55rem", fontWeight: 800, color: (exec?.summary.uncostedCount ?? 0) > 0 ? "#D97706" : oystaTheme.colors.navy[900], marginTop: "0.25rem" }}>
                  {fmtInt(exec?.summary.uncostedCount ?? 0)}
                </div>
                <div style={{ fontSize: "0.76rem", color: oystaTheme.colors.status.neutral, marginTop: "0.25rem" }}>
                  Missing approved cost · View ↓
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isInventoryView) {
                    router.push("/dashboard/margins");
                  } else {
                    drillDown("margins", "ALL", "");
                  }
                }}
                style={{
                  textAlign: "left",
                  cursor: "pointer",
                  backgroundColor: tab === "margins" ? "#ECFDF5" : "#FFFFFF",
                  padding: "1.1rem",
                  borderRadius: "0.85rem",
                  border: `1px solid ${tab === "margins" ? "#10B981" : "#E2E8F0"}`,
                  borderTop: "4px solid #10B981",
                  boxShadow: "0 1px 3px rgba(15,23,42,0.05)",
                }}
              >
                <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Menu &amp; Bar Costed</div>
                <div style={{ fontSize: "1.55rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.25rem" }}>
                  {fmtInt(exec?.summary.costedMenuItems ?? 0)} / {fmtInt(exec?.summary.totalMenuMarginItems ?? 0)}
                </div>
                <div style={{ fontSize: "0.76rem", color: oystaTheme.colors.status.neutral, marginTop: "0.25rem" }}>
                  As of {exec?.asOf ? new Date(exec.asOf).toLocaleTimeString() : "..."} · View margins {isInventoryView ? "→" : "↓"}
                </div>
              </button>
              </section>
            )}

            {/* Company-Wide Financial & Operations KPI Row */}
            {isOverview && execData && (
              <section className="oysta-kpi-grid">
                <Link
                  href="/reports/historical"
                  style={{
                    textDecoration: "none",
                    textAlign: "left",
                    backgroundColor: "#FFFFFF",
                    padding: "1.1rem",
                    borderRadius: "0.85rem",
                    border: "1px solid #E2E8F0",
                    borderTop: "4px solid #302870",
                    boxShadow: "0 1px 3px rgba(15,23,42,0.05)",
                    display: "block",
                  }}
                >
                  <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>
                    Net Sales ({analyticsDays}d)
                  </div>
                  <div style={{ fontSize: "1.5rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.25rem", fontVariantNumeric: "tabular-nums" }}>
                    {fmtGhs(execData.netSalesGhs)}
                  </div>
                  <div style={{ fontSize: "0.76rem", color: "#059669", marginTop: "0.25rem", fontWeight: 600 }}>
                    Std GP: {execData.standardGpPct !== null ? `${execData.standardGpPct}%` : "N/A"} · {fmtInt(execData.salesReportCount)} report(s)
                  </div>
                </Link>

                <Link
                  href="/reports/historical"
                  style={{
                    textDecoration: "none",
                    textAlign: "left",
                    backgroundColor: "#FFFFFF",
                    padding: "1.1rem",
                    borderRadius: "0.85rem",
                    border: "1px solid #E2E8F0",
                    borderTop: "4px solid #D89040",
                    boxShadow: "0 1px 3px rgba(15,23,42,0.05)",
                    display: "block",
                  }}
                >
                  <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>
                    Wastage Losses ({analyticsDays}d)
                  </div>
                  <div style={{ fontSize: "1.5rem", fontWeight: 800, color: Number(analytics?.operations.wasteValue30dGhs ?? 0) > 0 ? "#B45309" : oystaTheme.colors.navy[900], marginTop: "0.25rem", fontVariantNumeric: "tabular-nums" }}>
                    {fmtGhs(analytics?.operations.wasteValue30dGhs ?? "0.00")}
                  </div>
                  <div style={{ fontSize: "0.76rem", color: oystaTheme.colors.status.neutral, marginTop: "0.25rem" }}>
                    {fmtInt(analytics?.operations.wasteEvents30d ?? 0)} waste event(s) logged
                  </div>
                </Link>

                <Link
                  href="/finance"
                  style={{
                    textDecoration: "none",
                    textAlign: "left",
                    backgroundColor: "#FFFFFF",
                    padding: "1.1rem",
                    borderRadius: "0.85rem",
                    border: "1px solid #E2E8F0",
                    borderTop: "4px solid #DC2626",
                    boxShadow: "0 1px 3px rgba(15,23,42,0.05)",
                    display: "block",
                  }}
                >
                  <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>
                    Payables Outstanding
                  </div>
                  <div style={{ fontSize: "1.5rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.25rem", fontVariantNumeric: "tabular-nums" }}>
                    {fmtGhs(execData.payables.totalOutstandingGhs)}
                  </div>
                  <div style={{ fontSize: "0.76rem", color: execData.payables.overdueInvoiceCount > 0 ? "#DC2626" : oystaTheme.colors.status.neutral, marginTop: "0.25rem", fontWeight: execData.payables.overdueInvoiceCount > 0 ? 700 : 500 }}>
                    {fmtInt(execData.payables.overdueInvoiceCount)} overdue ({fmtGhs(execData.payables.overdueOutstandingGhs)})
                  </div>
                </Link>

                <Link
                  href="/exceptions"
                  style={{
                    textDecoration: "none",
                    textAlign: "left",
                    backgroundColor: "#FFFFFF",
                    padding: "1.1rem",
                    borderRadius: "0.85rem",
                    border: "1px solid #E2E8F0",
                    borderTop: `4px solid ${oystaTheme.colors.gold[500]}`,
                    boxShadow: "0 1px 3px rgba(15,23,42,0.05)",
                    display: "block",
                  }}
                >
                  <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>
                    Exceptions &amp; Approvals
                  </div>
                  <div style={{ fontSize: "1.5rem", fontWeight: 800, color: totalGovernanceQueue > 0 ? "#B45309" : oystaTheme.colors.navy[900], marginTop: "0.25rem" }}>
                    {fmtInt(totalGovernanceQueue)}
                  </div>
                  <div style={{ fontSize: "0.76rem", color: oystaTheme.colors.status.neutral, marginTop: "0.25rem" }}>
                    {fmtInt(execData.governance.pendingApprovals)} approvals · {fmtInt(analytics?.operations.openStockouts ?? 0)} stockouts · {fmtInt(execData.governance.pendingPos)} POs
                  </div>
                </Link>
              </section>
            )}

            {/* Executive Analytics Charts Grid */}
            {isOverview && execData && (
              <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 310px), 1fr))", gap: "1rem" }}>
                <div style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                  <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.85rem" }}>
                    Sales &amp; Gross Profit Trend (14 Days)
                  </div>
                  <DualBarTrendChart
                    data={execData.salesTrend.map((d) => ({
                      date: d.date,
                      primaryValue: Number(d.netSalesGhs) || 0,
                      secondaryValue: Math.max(0, Number(d.standardGpGhs) || 0),
                      meta: `${d.reportCount} sales report(s)`,
                    }))}
                    primaryLabel="Net Sales"
                    secondaryLabel="Standard GP"
                    emptyText="No posted POS sales reports in the last 14 days yet."
                  />
                </div>

                <div style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                  <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.85rem" }}>
                    Outlet Revenue &amp; Margin Performance ({analyticsDays}d)
                  </div>
                  <HorizontalRankChart
                    items={execData.outletPerformance.map((o) => ({
                      key: o.outletId,
                      label: `${o.outletName} (${o.outletCode})`,
                      value: Number(o.netSalesGhs) || 0,
                      valueLabel: fmtGhs(o.netSalesGhs),
                      subtitle: `GP: ${o.standardGpPct !== null ? `${o.standardGpPct}%` : "N/A"} (${fmtGhs(o.standardGpGhs)}) · ${o.reportCount} report(s)`,
                      badge:
                        o.openStockouts > 0
                          ? { text: `${o.openStockouts} stockout${o.openStockouts === 1 ? "" : "s"}`, bg: "#FEE2E2", fg: "#991B1B" }
                          : undefined,
                      onClick: () => {
                        setMarginOutletFilter(o.outletCode);
                        drillDown("margins", "ALL", "");
                      },
                    }))}
                    emptyText="No outlet sales data yet."
                  />
                </div>

                <div style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                  <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.85rem" }}>
                    3-Stage Stock Chain Valuation (GHS)
                  </div>
                  <HorizontalRankChart
                    items={(analytics?.stockHealth.stageBreakdown ?? []).map((s, idx) => {
                      const val = Number(s.totalValueGhs) || 0;
                      const share = stageTotalVal > 0 ? ((val / stageTotalVal) * 100).toFixed(1) : "0.0";
                      return {
                        key: s.stage,
                        label: s.label,
                        value: val,
                        valueLabel: `${fmtGhs(val)}`,
                        subtitle: `${fmtInt(s.itemCount)} balance line(s) · ${share}% of stock value (zero double counting)`,
                        color: ["#282050", "#D89040", "#10B981"][idx % 3],
                      };
                    })}
                    emptyText="No stock balances recorded yet."
                  />
                </div>

                <div style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                  <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.85rem" }}>
                    Menu &amp; Bar Margin Health
                  </div>
                  <DonutBreakdownChart
                    centerLabel="Items"
                    centerValue={fmtInt(exec?.summary.totalMenuMarginItems ?? 0)}
                    emptyText="No menu or bar items loaded yet."
                    slices={[
                      { key: "OK", label: "OK", value: marginStatusCounts.ok, color: "#10B981", onClick: () => drillDown("margins", "OK", "") },
                      { key: "WATCH", label: "Watch", value: marginStatusCounts.watch, color: "#DFC16B", onClick: () => drillDown("margins", "WATCH", "") },
                      { key: "CHECK", label: "Check", value: marginStatusCounts.check, color: "#D89040", onClick: () => drillDown("margins", "CHECK", "") },
                      { key: "REPRICE", label: "Reprice", value: marginStatusCounts.reprice, color: "#DC2626", onClick: () => drillDown("margins", "REPRICE", "") },
                      { key: "UNCOSTED", label: "Uncosted", value: marginStatusCounts.uncosted, color: "#94A3B8", onClick: () => drillDown("margins", "UNCOSTED", "") },
                    ]}
                  />
                </div>
              </section>
            )}

            {/* Analytics Graphs */}
            {isOverview && (
              <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: "1rem" }}>
              <div style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.9rem" }}>
                  Stock Value by Location (GHS)
                </div>
                {locationBars.length === 0 ? (
                  <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.875rem" }}>No location stock data yet.</p>
                ) : (
                  <div style={{ display: "grid", gap: "0.7rem" }}>
                    {locationBars.map((bar, i) => {
                      const pct = Math.max((bar.value / maxLocationVal) * 100, 3);
                      return (
                        <button
                          key={bar.location}
                          type="button"
                          onClick={() => drillDown("inventory", "ALL", bar.location)}
                          style={{ display: "grid", gap: "0.25rem", background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.82rem", fontWeight: 600 }}>
                            <span style={{ color: oystaTheme.colors.navy[900] }}>{bar.location}</span>
                            <span style={{ color: oystaTheme.colors.navy[700], fontVariantNumeric: "tabular-nums" }}>
                              {fmtGhs(bar.value)}
                            </span>
                          </div>
                          <div style={{ height: "10px", backgroundColor: "#F1F5F9", borderRadius: "999px", overflow: "hidden" }}>
                            <div
                              className="oysta-bar-fill"
                              style={{
                                width: `${pct}%`,
                                height: "100%",
                                borderRadius: "999px",
                                backgroundColor: CHART_COLORS[i % CHART_COLORS.length],
                              }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.9rem" }}>
                  Inventory Share by Category
                </div>
                {categorySlices.length === 0 ? (
                  <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.875rem" }}>No category valuation data yet.</p>
                ) : (
                  <div style={{ display: "flex", alignItems: "center", gap: "1.5rem", flexWrap: "wrap" }}>
                    <svg width="136" height="136" viewBox="0 0 136 136" style={{ flexShrink: 0 }}>
                      <circle cx="68" cy="68" r={radius} fill="none" stroke="#F1F5F9" strokeWidth="18" />
                      {totalCategoryVal > 0 &&
                        categorySlices.map((slice, idx) => {
                          const fraction = slice.value / totalCategoryVal;
                          const dash = fraction * circumference;
                          const dashOffset = -cumulativeOffset;
                          cumulativeOffset += dash;
                          return (
                            <circle
                              key={slice.category}
                              cx="68"
                              cy="68"
                              r={radius}
                              fill="none"
                              stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                              strokeWidth="18"
                              strokeDasharray={`${dash} ${circumference - dash}`}
                              strokeDashoffset={dashOffset}
                              transform="rotate(-90 68 68)"
                            />
                          );
                        })}
                      <text x="68" y="65" textAnchor="middle" fontSize="11" fontWeight="600" fill="#64748B">
                        Total
                      </text>
                      <text x="68" y="81" textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#0F172A">
                        {fmtGhs(totalCategoryVal)}
                      </text>
                    </svg>

                    <div style={{ display: "grid", gap: "0.45rem", flex: 1, minWidth: "160px" }}>
                      {categorySlices.slice(0, 6).map((slice, idx) => {
                        const pct = totalCategoryVal > 0 ? ((slice.value / totalCategoryVal) * 100).toFixed(1) : "0.0";
                        return (
                          <button
                            key={slice.category}
                            type="button"
                            onClick={() => drillDown("inventory", "ALL", slice.category)}
                            style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.82rem", background: "none", border: "none", padding: "0.15rem 0", cursor: "pointer", textAlign: "left" }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                              <span style={{ width: "10px", height: "10px", borderRadius: "999px", backgroundColor: CHART_COLORS[idx % CHART_COLORS.length], display: "inline-block" }} />
                              <span style={{ color: oystaTheme.colors.navy[900], fontWeight: 600 }}>{slice.category}</span>
                            </div>
                            <span style={{ color: oystaTheme.colors.status.neutral, fontVariantNumeric: "tabular-nums" }}>
                              {pct}% ({fmtGhs(slice.value)})
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </section>
            )}

            {/* Activity Pulse, Waste, Payables Ageing & Live Company Governance */}
            {isOverview && execData && (
              <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 310px), 1fr))", gap: "1rem" }}>
                <div style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
                  <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem", marginBottom: "0.85rem" }}>
                    14-Day Company Stock Activity Pulse
                  </div>
                  <StackedActivityChart data={analytics?.activityTrend ?? []} />
                </div>

                <div style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)", display: "grid", gap: "1.1rem", alignContent: "start" }}>
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.65rem" }}>
                      <span style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "0.98rem" }}>
                        Supplier Payables Ageing
                      </span>
                      <Link href="/finance" style={{ fontSize: "0.78rem", fontWeight: 700, color: oystaTheme.colors.orange[600], textDecoration: "none" }}>
                        Open Finance →
                      </Link>
                    </div>
                    <HorizontalRankChart
                      items={execData.payables.ageingBuckets.map((b, idx) => ({
                        key: b.bucket,
                        label: `${b.bucket} (${b.count})`,
                        value: Number(b.amountGhs) || 0,
                        valueLabel: fmtGhs(b.amountGhs),
                        color: ["#10B981", "#DFC16B", "#D89040", "#EA580C", "#DC2626"][idx % 5],
                      }))}
                    />
                  </div>

                  <div>
                    <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "0.95rem", marginBottom: "0.55rem" }}>
                      Wastage Breakdown ({analyticsDays}d)
                    </div>
                    <HorizontalRankChart
                      items={(analytics?.operations.wasteByType ?? []).map((w) => ({
                        key: w.wasteType,
                        label: w.wasteType.replace(/_/g, " "),
                        value: Number(w.valueGhs) || w.eventCount,
                        valueLabel: w.valueGhs !== null ? fmtGhs(w.valueGhs) : `${fmtInt(w.eventCount)} event(s)`,
                        subtitle: `${fmtInt(w.eventCount)} event(s) · Qty: ${w.totalQty}`,
                        color: "#D97706",
                      }))}
                      emptyText="No wastage events logged in this period."
                    />
                  </div>
                </div>

                {analytics?.persona.hasAuditAccess && (
                  <div style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)", display: "grid", gap: "0.85rem", alignContent: "start" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem" }}>
                        Company Governance &amp; Live Activity
                      </span>
                      <Link href="/audit" style={{ fontSize: "0.78rem", fontWeight: 700, color: oystaTheme.colors.orange[600], textDecoration: "none" }}>
                        Full Audit Trail →
                      </Link>
                    </div>

                    {execData.governance.pendingPasswordResets > 0 && (
                      <Link
                        href="/admin/users"
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "0.6rem",
                          padding: "0.65rem 0.8rem",
                          borderRadius: "0.6rem",
                          backgroundColor: "#FFFBEB",
                          border: "1px solid #FCD34D",
                          borderLeft: "4px solid #D97706",
                          color: "#92400E",
                          fontSize: "0.82rem",
                          fontWeight: 700,
                          textDecoration: "none",
                        }}
                      >
                        <span>
                          {execData.governance.pendingPasswordResets} employee password reset request
                          {execData.governance.pendingPasswordResets === 1 ? "" : "s"} waiting — Reset in Users &amp; Locations →
                        </span>
                      </Link>
                    )}

                    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "0.55rem" }}>
                      <div style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "0.55rem", padding: "0.55rem 0.7rem" }}>
                        <div style={{ fontSize: "0.72rem", color: "#64748B", fontWeight: 600 }}>Active Users</div>
                        <div style={{ fontSize: "1.15rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>{fmtInt(execData.governance.activeUsers)}</div>
                      </div>
                      <div style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "0.55rem", padding: "0.55rem 0.7rem" }}>
                        <div style={{ fontSize: "0.72rem", color: "#64748B", fontWeight: 600 }}>Outlets / Locations</div>
                        <div style={{ fontSize: "1.15rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                          {fmtInt(execData.governance.activeOutlets)} / {fmtInt(execData.governance.activeLocations)}
                        </div>
                      </div>
                      <div style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "0.55rem", padding: "0.55rem 0.7rem" }}>
                        <div style={{ fontSize: "0.72rem", color: "#64748B", fontWeight: 600 }}>Active Stock Items</div>
                        <div style={{ fontSize: "1.15rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>{fmtInt(execData.governance.activeItems)}</div>
                      </div>
                      <div style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "0.55rem", padding: "0.55rem 0.7rem" }}>
                        <div style={{ fontSize: "0.72rem", color: "#64748B", fontWeight: 600 }}>Counts to Review</div>
                        <div style={{ fontSize: "1.15rem", fontWeight: 800, color: execData.governance.submittedCounts > 0 ? "#B45309" : oystaTheme.colors.navy[900] }}>
                          {fmtInt(execData.governance.submittedCounts)}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "grid", gap: "0.45rem" }}>
                      {execData.recentActivity.length === 0 ? (
                        <p style={{ margin: 0, fontSize: "0.84rem", color: oystaTheme.colors.status.neutral }}>
                          No recent audit activity yet.
                        </p>
                      ) : (
                        execData.recentActivity.slice(0, 6).map((act) => (
                          <div
                            key={act.id}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "0.5rem",
                              padding: "0.48rem 0.65rem",
                              borderRadius: "0.45rem",
                              backgroundColor: "#F8FAFC",
                              border: "1px solid #E2E8F0",
                              fontSize: "0.78rem",
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {act.action.replace(/_/g, " ")}
                              </div>
                              <div style={{ color: "#64748B", fontSize: "0.72rem" }}>
                                {act.actorName} · {act.entityType}
                              </div>
                            </div>
                            <span style={{ color: "#64748B", fontSize: "0.7rem", whiteSpace: "nowrap" }}>
                              {new Date(act.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}

            <section
              ref={tableSectionRef}
              aria-label={tab === "inventory" ? "Inventory table filters" : "Profit margin table filters"}
              style={{
                scrollMarginTop: "80px",
                backgroundColor: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "0.95rem",
                boxShadow: "0 1px 3px rgba(15,23,42,0.05)",
                overflow: "hidden",
              }}
            >
              {/* Band 1: Header Strip */}
              <div
                style={{
                  backgroundColor: "#F8FAFC",
                  borderBottom: "1px solid #E2E8F0",
                  padding: "0.8rem 1.1rem",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.75rem",
                }}
              >
                {isOverview ? (
                  <div
                    role="tablist"
                    aria-label="Data view switcher"
                    style={{
                      backgroundColor: "#E2E8F0",
                      padding: "0.25rem",
                      borderRadius: "0.65rem",
                      display: "inline-flex",
                      flexWrap: "wrap",
                      gap: "0.25rem",
                    }}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === "inventory"}
                      onClick={() => {
                        setTab("inventory");
                        setStatusFilter("ALL");
                        setPage(1);
                      }}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.45rem",
                        padding: "0.48rem 0.9rem",
                        borderRadius: "0.48rem",
                        border: "none",
                        fontSize: "0.82rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        backgroundColor: tab === "inventory" ? oystaTheme.colors.navy[900] : "transparent",
                        color: tab === "inventory" ? "#FFFFFF" : oystaTheme.colors.navy[900],
                        boxShadow: tab === "inventory" ? "0 1px 3px rgba(40,32,80,0.22)" : "none",
                      }}
                    >
                      <span>Every Item in Store &amp; Bar</span>
                      <span
                        style={{
                          padding: "0.1rem 0.45rem",
                          borderRadius: "999px",
                          fontSize: "0.72rem",
                          fontWeight: 700,
                          fontVariantNumeric: "tabular-nums",
                          backgroundColor: tab === "inventory" ? "rgba(255,255,255,0.18)" : "rgba(40,32,80,0.1)",
                          color: tab === "inventory" ? "#FFFFFF" : oystaTheme.colors.navy[900],
                        }}
                      >
                        {fmtInt(filteredInventory.length)}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === "margins"}
                      onClick={() => {
                        setTab("margins");
                        setStatusFilter("ALL");
                        setPage(1);
                      }}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.45rem",
                        padding: "0.48rem 0.9rem",
                        borderRadius: "0.48rem",
                        border: "none",
                        fontSize: "0.82rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        backgroundColor: tab === "margins" ? oystaTheme.colors.navy[900] : "transparent",
                        color: tab === "margins" ? "#FFFFFF" : oystaTheme.colors.navy[900],
                        boxShadow: tab === "margins" ? "0 1px 3px rgba(40,32,80,0.22)" : "none",
                      }}
                    >
                      <span>Every Dish &amp; Drink Profit Margin</span>
                      <span
                        style={{
                          padding: "0.1rem 0.45rem",
                          borderRadius: "999px",
                          fontSize: "0.72rem",
                          fontWeight: 700,
                          fontVariantNumeric: "tabular-nums",
                          backgroundColor: tab === "margins" ? "rgba(255,255,255,0.18)" : "rgba(40,32,80,0.1)",
                          color: tab === "margins" ? "#FFFFFF" : oystaTheme.colors.navy[900],
                        }}
                      >
                        {fmtInt(filteredMargins.length)}
                      </span>
                    </button>
                  </div>
                ) : (
                  <div style={{ display: "inline-flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "0.9rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                      {tab === "inventory" ? "Store & Bar Inventory" : "Menu & Bar Margins"}
                    </span>
                    <span
                      style={{
                        padding: "0.16rem 0.55rem",
                        borderRadius: "999px",
                        fontSize: "0.74rem",
                        fontWeight: 700,
                        fontVariantNumeric: "tabular-nums",
                        backgroundColor: "#E2E8F0",
                        color: oystaTheme.colors.navy[900],
                      }}
                    >
                      {tab === "inventory"
                        ? `${fmtInt(filteredInventory.length)} of ${fmtInt(invRowsAll.length)} items`
                        : `${fmtInt(filteredMargins.length)} of ${fmtInt(exec?.marginRows.length ?? 0)} dishes & drinks`}
                    </span>
                  </div>
                )}

                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                  {hasActiveFilters && (
                    <>
                      <span
                        style={{
                          padding: "0.28rem 0.6rem",
                          borderRadius: "999px",
                          backgroundColor: "#FEF3C7",
                          border: "1px solid #FDE68A",
                          fontSize: "0.76rem",
                          fontWeight: 600,
                          color: "#475569",
                          fontVariantNumeric: "tabular-nums",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Showing{" "}
                        {tab === "inventory"
                          ? `${fmtInt(filteredInventory.length)} of ${fmtInt(invRowsAll.length)}`
                          : `${fmtInt(filteredMargins.length)} of ${fmtInt(exec?.marginRows.length ?? 0)}`}
                      </span>
                      <button
                        type="button"
                        onClick={resetCurrentFilters}
                        style={{
                          padding: "0.45rem 0.78rem",
                          borderRadius: "0.5rem",
                          border: "1px solid #CBD5E1",
                          backgroundColor: "#FFFFFF",
                          color: "#334155",
                          fontSize: "0.8rem",
                          fontWeight: 600,
                          cursor: "pointer",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Reset Filters
                      </button>
                    </>
                  )}
                  {tab === "inventory" && canBulkClearQty && (
                    <button
                      type="button"
                      onClick={() => {
                        setBulkClearLocationId("ALL");
                        setBulkClearReason("Resetting book quantities before entering verified stock figures");
                        setBulkClearConfirmed(false);
                        setShowBulkClearModal(true);
                      }}
                      style={{
                        padding: "0.46rem 0.85rem",
                        borderRadius: "0.5rem",
                        border: "1px solid #FECACA",
                        backgroundColor: "#FEF2F2",
                        color: "#B91C1C",
                        fontSize: "0.8rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      Clear All Book Qty
                    </button>
                  )}
                  {tab === "margins" && canEditRecipes && (
                    <button
                      type="button"
                      onClick={() => setShowCreateProductModal(true)}
                      style={{
                        padding: "0.48rem 0.9rem",
                        borderRadius: "0.5rem",
                        border: "none",
                        backgroundColor: oystaTheme.colors.orange[500],
                        color: "#FFFFFF",
                        fontSize: "0.82rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      + Add Menu / Bar Item
                    </button>
                  )}
                </div>
              </div>

              {/* Band 2: Store Stage / Menu Group Strip */}
              <div
                style={{
                  padding: "0.85rem 1.1rem 0.75rem",
                  borderBottom: "1px solid #F1F5F9",
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                }}
              >
                <span
                  style={{
                    fontSize: "0.7rem",
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "#64748B",
                    marginRight: "0.25rem",
                    whiteSpace: "nowrap",
                  }}
                >
                  {tab === "inventory" ? "Store Stage" : "Menu Group"}
                </span>

                {tab === "inventory" ? (
                  <div className="oysta-pill-strip" style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
                    {(
                      [
                        { id: "ALL", label: "All Stores", count: invStageCounts.ALL },
                        { id: "SUB_STORE_1_BULK", label: "Main Store · Sub-store 1", count: invStageCounts.SUB_STORE_1_BULK },
                        { id: "SUB_STORE_2_PROCESSED", label: "Sub-store 2 · Processed", count: invStageCounts.SUB_STORE_2_PROCESSED },
                        { id: "SUB_STORE_3_OPERATING", label: "Sub-store 3 · Operating Units", count: invStageCounts.SUB_STORE_3_OPERATING },
                      ] as const
                    ).map((pill) => {
                      const active = invStageFilter === pill.id;
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => {
                            setInvStageFilter(pill.id);
                            setInvLocationFilter("ALL");
                            setInvCategoryFilter("ALL");
                            setPage(1);
                          }}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.4rem",
                            padding: "0.42rem 0.8rem",
                            borderRadius: "999px",
                            border: `1px solid ${active ? oystaTheme.colors.navy[900] : "#CBD5E1"}`,
                            backgroundColor: active ? oystaTheme.colors.navy[900] : "#F8FAFC",
                            color: active ? "#FFFFFF" : oystaTheme.colors.navy[900],
                            fontSize: "0.79rem",
                            fontWeight: 700,
                            cursor: "pointer",
                            boxShadow: active ? "0 2px 6px rgba(40,32,80,0.16)" : "none",
                          }}
                        >
                          <span>{pill.label}</span>
                          <span
                            style={{
                              padding: "0.08rem 0.42rem",
                              borderRadius: "999px",
                              fontSize: "0.7rem",
                              fontWeight: 700,
                              fontVariantNumeric: "tabular-nums",
                              backgroundColor: active ? "rgba(255,255,255,0.2)" : "#E2E8F0",
                              color: active ? "#FFFFFF" : "#334155",
                            }}
                          >
                            {fmtInt(pill.count)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="oysta-pill-strip" style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
                    {(
                      [
                        { id: "ALL", label: "All", count: exec?.marginRows.length ?? 0 },
                        { id: "COCKTAILS", label: "Cocktails & Mocktails", count: cocktailCount },
                        { id: "DRINKS", label: "Drinks / Bar", count: barDrinkCount },
                        { id: "KITCHEN", label: "Kitchen Dishes", count: kitchenCount },
                      ] as const
                    ).map((pill) => {
                      const active = marginGroupFilter === pill.id;
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => {
                            setMarginGroupFilter(pill.id);
                            setMarginCategoryFilter("ALL");
                            setPage(1);
                          }}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.4rem",
                            padding: "0.42rem 0.8rem",
                            borderRadius: "999px",
                            border: `1px solid ${active ? oystaTheme.colors.navy[900] : "#CBD5E1"}`,
                            backgroundColor: active ? oystaTheme.colors.navy[900] : "#F8FAFC",
                            color: active ? "#FFFFFF" : oystaTheme.colors.navy[900],
                            fontSize: "0.79rem",
                            fontWeight: 700,
                            cursor: "pointer",
                            boxShadow: active ? "0 2px 6px rgba(40,32,80,0.16)" : "none",
                          }}
                        >
                          <span>{pill.label}</span>
                          <span
                            style={{
                              padding: "0.08rem 0.42rem",
                              borderRadius: "999px",
                              fontSize: "0.7rem",
                              fontWeight: 700,
                              fontVariantNumeric: "tabular-nums",
                              backgroundColor: active ? "rgba(255,255,255,0.2)" : "#E2E8F0",
                              color: active ? "#FFFFFF" : "#334155",
                            }}
                          >
                            {fmtInt(pill.count)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Band 3: Unified 4-Column Responsive Filter Grid */}
              <div
                style={{
                  padding: "0.85rem 1.1rem 1rem",
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 210px), 1fr))",
                  gap: "0.75rem",
                  alignItems: "end",
                }}
              >
                <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.74rem", fontWeight: 700, color: "#475569" }}>
                  <span>Search</span>
                  <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#64748B"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      style={{ position: "absolute", left: "0.7rem", pointerEvents: "none" }}
                    >
                      <circle cx="11" cy="11" r="8" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                    <input
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(1);
                      }}
                      placeholder={
                        tab === "inventory"
                          ? "Item, code, category, or location..."
                          : "Dish, drink, code, or outlet..."
                      }
                      style={{
                        height: "44px",
                        padding: "0.55rem 2rem 0.55rem 2.2rem",
                        borderRadius: "0.5rem",
                        fontSize: "0.875rem",
                      }}
                    />
                    {search.length > 0 && (
                      <button
                        type="button"
                        aria-label="Clear search"
                        onClick={() => {
                          setSearch("");
                          setPage(1);
                        }}
                        style={{
                          position: "absolute",
                          right: "0.45rem",
                          width: "24px",
                          height: "24px",
                          borderRadius: "999px",
                          border: "none",
                          backgroundColor: "#E2E8F0",
                          color: "#334155",
                          fontSize: "0.78rem",
                          fontWeight: 700,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          lineHeight: 1,
                        }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                </label>

                {tab === "inventory" ? (
                  <>
                    <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.74rem", fontWeight: 700, color: "#475569" }}>
                      <span>Location · {invStageLabel}</span>
                      <SearchableSelect
                        value={invLocationFilter}
                        onChange={(v) => {
                          setInvLocationFilter(v);
                          setInvCategoryFilter("ALL");
                          setPage(1);
                        }}
                        placeholder={`All locations in ${invStageLabel}`}
                        searchPlaceholder="Search location..."
                        options={[
                          { value: "ALL", label: `All Locations (${invLocationOptions.length})` },
                          ...invLocationOptions.map((l) => ({
                            value: l.code,
                            label: `${l.name} (${fmtInt(l.count)})`,
                            keywords: `${l.code} ${l.name}`,
                          })),
                        ]}
                      />
                    </label>
                    <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.74rem", fontWeight: 700, color: "#475569" }}>
                      <span>Category · {invStageLabel}</span>
                      <SearchableSelect
                        value={invCategoryFilter}
                        onChange={(v) => {
                          setInvCategoryFilter(v);
                          setPage(1);
                        }}
                        placeholder={`All categories in ${invStageLabel}`}
                        searchPlaceholder="Search category..."
                        options={[
                          { value: "ALL", label: `All Categories (${invCategoryOptions.length})` },
                          ...invCategoryOptions.map((c) => ({
                            value: c.category,
                            label: `${c.category} (${fmtInt(c.count)})`,
                            keywords: c.category,
                          })),
                        ]}
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.74rem", fontWeight: 700, color: "#475569" }}>
                      <span>Outlet</span>
                      <SearchableSelect
                        value={marginOutletFilter}
                        onChange={(v) => {
                          setMarginOutletFilter(v);
                          setPage(1);
                        }}
                        placeholder="All Outlets"
                        searchPlaceholder="Filter outlet..."
                        options={[
                          { value: "ALL", label: "All Outlets" },
                          ...marginOutlets.map((o) => ({ value: o, label: o })),
                        ]}
                      />
                    </label>
                    <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.74rem", fontWeight: 700, color: "#475569" }}>
                      <span>Category</span>
                      <SearchableSelect
                        value={marginCategoryFilter}
                        onChange={(v) => {
                          setMarginCategoryFilter(v);
                          setPage(1);
                        }}
                        placeholder="All Categories"
                        searchPlaceholder="Filter category..."
                        options={[
                          { value: "ALL", label: "All Categories" },
                          ...marginCategories.map((c) => ({ value: c, label: c })),
                        ]}
                      />
                    </label>
                  </>
                )}

                <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.74rem", fontWeight: 700, color: "#475569" }}>
                  <span>{tab === "inventory" ? "Stock / Cost Status" : "Margin Status"}</span>
                  <SearchableSelect
                    value={statusFilter}
                    onChange={(v) => {
                      setStatusFilter(v);
                      setPage(1);
                    }}
                    placeholder="All Statuses"
                    searchPlaceholder="Filter status..."
                    options={
                      tab === "inventory"
                        ? [
                            { value: "ALL", label: "All Statuses" },
                            { value: "OK", label: "In Stock (OK)" },
                            { value: "REORDER_NOW", label: "Reorder Now" },
                            { value: "OUT", label: "Out of Stock" },
                            { value: "UNCOSTED", label: "Uncosted" },
                          ]
                        : [
                            { value: "ALL", label: "All Statuses" },
                            { value: "OK", label: "Healthy (OK)" },
                            { value: "REPRICE", label: "Reprice Needed" },
                            { value: "WATCH", label: "Watch" },
                            { value: "CHECK", label: "Check" },
                            { value: "RE_ENGINEER_PORTION", label: "Re-engineer Portion" },
                            { value: "UNCOSTED", label: "Uncosted" },
                          ]
                    }
                  />
                </label>
              </div>
            </section>

            <div style={{ overflowX: "auto", backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "0.85rem", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
              {tab === "inventory" ? (
                <>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
                    <thead>
                      <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                        <th style={{ padding: "0.75rem" }}>Code</th>
                        <th style={{ padding: "0.75rem" }}>Item</th>
                        <th style={{ padding: "0.75rem" }}>Category</th>
                        <th style={{ padding: "0.75rem" }}>Location</th>
                        <th style={{ padding: "0.75rem" }}>Book Qty</th>
                        <th style={{ padding: "0.75rem" }}>Unit Cost (GHS)</th>
                        <th style={{ padding: "0.75rem" }}>Total Value (GHS)</th>
                        <th style={{ padding: "0.75rem" }}>Cost / Stock Status</th>
                        {(canManageItems || canEditBalance) && <th style={{ padding: "0.75rem" }}>Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredInventory.length === 0 ? (
                        <tr>
                          <td colSpan={canManageItems || canEditBalance ? 9 : 8} style={{ padding: "2rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                            No inventory items match your filter.
                          </td>
                        </tr>
                      ) : (
                        filteredInventory.slice((page - 1) * pageSize, page * pageSize).map((r, idx) => (
                          <tr key={`${r.itemId}-${r.locationCode}-${idx}`} style={{ borderTop: "1px solid #E2E8F0" }}>
                            <td style={{ padding: "0.7rem", fontFamily: "monospace" }}>{r.code}</td>
                            <td style={{ padding: "0.7rem", fontWeight: 700 }}>{r.name}</td>
                            <td style={{ padding: "0.7rem" }}>{r.category}</td>
                            <td style={{ padding: "0.7rem" }}>{r.locationCode}</td>
                            <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>{fmtQty(r.bookQty)} {r.baseUnit}</td>
                            <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>
                              {r.unitCostGhs !== null ? fmtMoney(r.unitCostGhs) : <StatusBadge label="UNCOSTED" />}
                            </td>
                            <td style={{ padding: "0.7rem", fontWeight: 700, whiteSpace: "nowrap" }}>{fmtMoney(r.totalValueGhs)}</td>
                            <td style={{ padding: "0.7rem", display: "flex", gap: "0.35rem", alignItems: "center" }}>
                              <StatusBadge label={r.costStatus} />
                              <StatusBadge label={r.stockStatus} />
                            </td>
                            {(canManageItems || canEditBalance) && (
                              <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>
                                <div style={{ display: "inline-flex", gap: "0.35rem", alignItems: "center" }}>
                                  {canEditBalance && (
                                    <button
                                      type="button"
                                      onClick={() => openEditModal(r)}
                                      style={{
                                        padding: "0.3rem 0.6rem",
                                        borderRadius: "0.35rem",
                                        backgroundColor: "#E0E7FF",
                                        color: "#1E3A8A",
                                        border: "1px solid #C7D2FE",
                                        fontSize: "0.78rem",
                                        fontWeight: 600,
                                        cursor: "pointer",
                                      }}
                                    >
                                      Edit
                                    </button>
                                  )}
                                  {canManageItems && (
                                    <button
                                      type="button"
                                      onClick={() => void handleDeactivateItem(r.itemId, r.code)}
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
                                      Remove
                                    </button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                  <Pagination
                    totalItems={filteredInventory.length}
                    page={page}
                    pageSize={pageSize}
                    onPageChange={setPage}
                    onPageSizeChange={setPageSize}
                  />
                </>
              ) : (
                <>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
                    <thead>
                      <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                        <th style={{ padding: "0.75rem" }}>Code</th>
                        <th style={{ padding: "0.75rem" }}>Outlet</th>
                        <th style={{ padding: "0.75rem" }}>Menu / Bar Item</th>
                        <th style={{ padding: "0.75rem" }}>Sell Price (GHS)</th>
                        <th style={{ padding: "0.75rem" }}>Ing. Cost (GHS)</th>
                        <th style={{ padding: "0.75rem" }}>Packaging Cost (GHS)</th>
                        <th style={{ padding: "0.75rem" }}>Total Cost (GHS)</th>
                        <th style={{ padding: "0.75rem" }}>GP / Unit (GHS)</th>
                        <th style={{ padding: "0.75rem" }}>GP %</th>
                        <th style={{ padding: "0.75rem" }}>Status</th>
                        <th style={{ padding: "0.75rem" }}>Recipe</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMargins.length === 0 ? (
                        <tr>
                          <td colSpan={11} style={{ padding: "2rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                            No menu or bar margin records match your filter.
                          </td>
                        </tr>
                      ) : (
                        filteredMargins.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                          <tr key={r.variantId} style={{ borderTop: "1px solid #E2E8F0" }}>
                            <td style={{ padding: "0.7rem", fontFamily: "monospace", fontSize: "0.8rem" }}>{r.code}</td>
                            <td style={{ padding: "0.7rem", fontWeight: 700, whiteSpace: "nowrap" }}>{r.outlet}</td>
                            <td style={{ padding: "0.7rem" }}>
                              <button
                                type="button"
                                onClick={() => {
                                  setMarginModalEditMode(false);
                                  setSelectedMarginVariantId(r.variantId);
                                }}
                                style={{
                                  border: "none",
                                  background: "none",
                                  padding: 0,
                                  textAlign: "left",
                                  fontWeight: 700,
                                  color: oystaTheme.colors.navy[900],
                                  cursor: "pointer",
                                  textDecoration: "underline",
                                  textDecorationColor: "#CBD5E1",
                                }}
                              >
                                {r.item}
                              </button>
                              <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.status.neutral, marginTop: "0.1rem" }}>
                                {r.category}
                              </div>
                            </td>
                            <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>
                              {inlinePriceVariantId === r.variantId ? (
                                <div style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                                  <input
                                    autoFocus
                                    value={inlinePriceValue}
                                    onChange={(e) => setInlinePriceValue(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        void handleSaveInlinePrice(r);
                                      } else if (e.key === "Escape") {
                                        setInlinePriceVariantId(null);
                                        setInlinePriceValue("");
                                      }
                                    }}
                                    inputMode="decimal"
                                    placeholder="0.00"
                                    style={{ width: "86px", padding: "0.28rem 0.45rem", fontSize: "0.82rem" }}
                                  />
                                  <button
                                    type="button"
                                    disabled={savingInlinePrice}
                                    onClick={() => void handleSaveInlinePrice(r)}
                                    style={{
                                      padding: "0.28rem 0.5rem",
                                      borderRadius: "0.35rem",
                                      border: "none",
                                      backgroundColor: oystaTheme.colors.navy[900],
                                      color: "#FFFFFF",
                                      fontSize: "0.74rem",
                                      fontWeight: 700,
                                      cursor: savingInlinePrice ? "wait" : "pointer",
                                    }}
                                  >
                                    {savingInlinePrice ? "..." : "Save"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setInlinePriceVariantId(null);
                                      setInlinePriceValue("");
                                    }}
                                    aria-label="Cancel price edit"
                                    style={{
                                      padding: "0.28rem 0.45rem",
                                      borderRadius: "0.35rem",
                                      border: "1px solid #CBD5E1",
                                      backgroundColor: "#FFFFFF",
                                      fontSize: "0.74rem",
                                      fontWeight: 700,
                                      cursor: "pointer",
                                    }}
                                  >
                                    ×
                                  </button>
                                </div>
                              ) : (
                                <div style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                                  {Number(r.sellingPriceGhs) > 0 ? (
                                    <span>{fmtMoney(r.sellingPriceGhs)}</span>
                                  ) : (
                                    <span style={{ color: "#92400E", fontWeight: 600 }}>Not set</span>
                                  )}
                                  {canEditRecipes && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setInlinePriceVariantId(r.variantId);
                                        setInlinePriceValue(Number(r.sellingPriceGhs) > 0 ? r.sellingPriceGhs : "");
                                      }}
                                      style={{
                                        padding: "0.18rem 0.45rem",
                                        borderRadius: "0.3rem",
                                        border: "1px solid #CBD5E1",
                                        backgroundColor: "#F8FAFC",
                                        color: oystaTheme.colors.navy[900],
                                        fontSize: "0.7rem",
                                        fontWeight: 700,
                                        cursor: "pointer",
                                      }}
                                    >
                                      {Number(r.sellingPriceGhs) > 0 ? "Edit" : "Set"}
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>
                              {r.ingredientCostGhs !== null ? fmtMoney(r.ingredientCostGhs) : "—"}
                            </td>
                            <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>{fmtMoney(r.packagingCostGhs)}</td>
                            <td style={{ padding: "0.7rem", whiteSpace: "nowrap", fontWeight: 600 }}>
                              {r.totalCostGhs !== null ? fmtMoney(r.totalCostGhs) : "—"}
                            </td>
                            <td style={{ padding: "0.7rem", fontWeight: 700, color: r.gpPerUnitGhs !== null ? (Number(r.gpPerUnitGhs) >= 0 ? oystaTheme.colors.status.ok : "#DC2626") : oystaTheme.colors.status.neutral, whiteSpace: "nowrap" }}>
                              {r.gpPerUnitGhs !== null ? fmtMoney(r.gpPerUnitGhs) : "N/A"}
                            </td>
                            <td style={{ padding: "0.7rem", fontWeight: 700, whiteSpace: "nowrap" }}>
                              {r.gpPct !== null ? `${r.gpPct}%` : "N/A"}
                            </td>
                            <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>
                              <div style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", flexWrap: "nowrap" }}>
                                <StatusBadge label={r.status} />
                                {(r.status === "CHECK" || r.status === "WATCH") && canEditRecipes && r.totalCostGhs !== null && (
                                  <button
                                    type="button"
                                    disabled={approvingVariantId === r.variantId}
                                    onClick={() => void handleApproveMargin(r)}
                                    title="Confirm this price & recipe are okay and mark status as OK"
                                    style={{
                                      padding: "0.18rem 0.48rem",
                                      borderRadius: "0.35rem",
                                      border: "1px solid #16A34A",
                                      backgroundColor: "#F0FDF4",
                                      color: "#15803D",
                                      fontSize: "0.7rem",
                                      fontWeight: 700,
                                      cursor: approvingVariantId === r.variantId ? "wait" : "pointer",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {approvingVariantId === r.variantId ? "..." : "Mark OK"}
                                  </button>
                                )}
                                {r.marginVerified && (
                                  <span
                                    title={`Verified OK${r.marginVerifiedBy ? ` by ${r.marginVerifiedBy}` : ""}`}
                                    style={{ fontSize: "0.7rem", fontWeight: 700, color: "#15803D", whiteSpace: "nowrap" }}
                                  >
                                    ✓ Verified
                                  </span>
                                )}
                              </div>
                            </td>
                            <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>
                              <button
                                type="button"
                                onClick={() => {
                                  setMarginModalEditMode(r.recipeStatus === "NO_RECIPE" && canEditRecipes);
                                  setSelectedMarginVariantId(r.variantId);
                                }}
                                style={{
                                  padding: "0.3rem 0.65rem",
                                  borderRadius: "0.4rem",
                                  border: r.recipeStatus === "NO_RECIPE" ? `1px solid ${oystaTheme.colors.orange[500]}` : "1px solid #C7D2FE",
                                  backgroundColor: r.recipeStatus === "NO_RECIPE" ? "#FFF7ED" : "#E0E7FF",
                                  color: r.recipeStatus === "NO_RECIPE" ? "#9A3412" : "#1E3A8A",
                                  fontSize: "0.76rem",
                                  fontWeight: 700,
                                  cursor: "pointer",
                                }}
                              >
                                {r.recipeStatus === "NO_RECIPE" ? "+ Link Recipe" : `Recipe (${r.ingredientCount})`}
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                  <Pagination
                    totalItems={filteredMargins.length}
                    page={page}
                    pageSize={pageSize}
                    onPageChange={setPage}
                    onPageSizeChange={setPageSize}
                  />
                </>
              )}
            </div>
          </>
        )}

        <Modal
          open={!!editingRow}
          onClose={() => setEditingRow(null)}
          disableClose={savingAdjust}
          maxWidth="520px"
          ariaLabel="Edit or clear quantity and cost"
        >
          {editingRow && (
            <form
              onSubmit={handleSaveAdjustment}
              style={{
                padding: "1.35rem",
                display: "grid",
                gap: "0.95rem",
                border: "none",
                boxShadow: "none",
                animation: "none",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem" }}>
                <div>
                  <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.18rem", fontWeight: 800 }}>
                    Edit / Clear Qty &amp; Cost
                  </h2>
                  <div style={{ fontSize: "0.82rem", color: oystaTheme.colors.status.neutral, marginTop: "0.15rem" }}>
                    {editingRow.name} ({editingRow.code}) · {editingRow.locationCode}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingRow(null)}
                  style={{ border: "1px solid #CBD5E1", backgroundColor: "#F8FAFC", borderRadius: "0.4rem", padding: "0.3rem 0.65rem", fontWeight: 700, cursor: "pointer" }}
                >
                  Close
                </button>
              </div>

              <div style={{ display: "grid", gap: "0.3rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                    Book Qty ({editingRow.baseUnit})
                  </span>
                  {editingRow.locationId && (
                    <button
                      type="button"
                      onClick={() => setEditQty("0")}
                      style={{ background: "none", border: "none", color: "#DC2626", fontWeight: 700, fontSize: "0.78rem", cursor: "pointer", padding: 0 }}
                    >
                      Clear to 0
                    </button>
                  )}
                </div>
                <input
                  value={editQty}
                  onChange={(e) => setEditQty(e.target.value)}
                  disabled={!editingRow.locationId}
                  inputMode="decimal"
                  placeholder="0"
                  style={{ padding: "0.6rem 0.75rem" }}
                />
                {!editingRow.locationId && (
                  <span style={{ fontSize: "0.74rem", color: oystaTheme.colors.status.neutral }}>
                    {editingRow.locationCode === "NONE"
                      ? "No location balance yet (already 0)."
                      : "Refresh page to enable location balance edit."}
                  </span>
                )}
              </div>

              <PackCostCalculator
                key={`${editingRow.itemId}-${editingRow.locationCode}`}
                baseUnit={editingRow.baseUnit}
                onApplyUnitCost={(cost) => {
                  setEditCost(cost);
                  setClearCostFlag(false);
                }}
              />

              <div style={{ display: "grid", gap: "0.3rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                    Unit Cost (GHS per {editingRow.baseUnit})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setClearCostFlag(true);
                      setEditCost("");
                    }}
                    style={{ background: "none", border: "none", color: "#D97706", fontWeight: 700, fontSize: "0.78rem", cursor: "pointer", padding: 0 }}
                  >
                    Clear Cost (UNCOSTED)
                  </button>
                </div>
                <input
                  value={editCost}
                  onChange={(e) => {
                    setEditCost(e.target.value);
                    if (e.target.value.trim() !== "") setClearCostFlag(false);
                  }}
                  inputMode="decimal"
                  placeholder={clearCostFlag ? "Will be cleared to UNCOSTED" : "e.g. 0.05"}
                  style={{ padding: "0.6rem 0.75rem", backgroundColor: clearCostFlag ? "#FFFBEB" : "#FFFFFF" }}
                />
              </div>

              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                <span>Reason (recorded in audit log)</span>
                <input
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  required
                  style={{ padding: "0.6rem 0.75rem" }}
                />
              </label>

              <div style={{ fontSize: "0.76rem", color: oystaTheme.colors.status.neutral, backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0", padding: "0.55rem 0.75rem", borderRadius: "0.45rem" }}>
                Adjustments post as an immutable <strong>COUNT_ADJUSTMENT</strong> ledger event and versioned cost update so audit history stays intact.
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                <button
                  type="button"
                  onClick={() => {
                    if (editingRow.locationId) setEditQty("0");
                    setEditCost("");
                    setClearCostFlag(true);
                  }}
                  style={{
                    padding: "0.5rem 0.85rem",
                    borderRadius: "0.45rem",
                    border: "1px solid #FCA5A5",
                    backgroundColor: "#FEF2F2",
                    color: "#991B1B",
                    fontWeight: 700,
                    fontSize: "0.82rem",
                    cursor: "pointer",
                  }}
                >
                  Clear Both (0 &amp; Uncosted)
                </button>
                <button
                  type="submit"
                  disabled={savingAdjust}
                  style={{
                    padding: "0.55rem 1.15rem",
                    borderRadius: "0.45rem",
                    border: "none",
                    backgroundColor: oystaTheme.colors.navy[900],
                    color: "#FFFFFF",
                    fontWeight: 700,
                    fontSize: "0.85rem",
                    cursor: savingAdjust ? "wait" : "pointer",
                  }}
                >
                  {savingAdjust ? "Saving..." : "Save Adjustment"}
                </button>
              </div>
            </form>
          )}
        </Modal>

        <RecipeMarginModal
          row={selectedMarginRow}
          canEdit={canEditRecipes}
          initialEditMode={marginModalEditMode}
          onClose={() => {
            setSelectedMarginVariantId(null);
            setMarginModalEditMode(false);
          }}
          onSaved={async (variantId, message) => {
            setToast({ kind: "success", text: message });
            setMarginModalEditMode(false);
            await loadExecutiveDetail();
            setSelectedMarginVariantId(variantId);
          }}
          onCopyToOutlet={(row) => {
            setSelectedMarginVariantId(null);
            setCopySourceRow(row);
          }}
          onAddVariant={(row) => {
            setSelectedMarginVariantId(null);
            setAddVariantRow(row);
          }}
          onApproveMargin={handleApproveMargin}
          approvingMargin={Boolean(selectedMarginRow && approvingVariantId === selectedMarginRow.variantId)}
        />

        <CopyToOutletModal
          sourceRow={copySourceRow}
          allProductVariants={
            copySourceRow
              ? (exec?.marginRows ?? []).filter((r) => r.productId === copySourceRow.productId)
              : []
          }
          existingOutletCodesForName={
            copySourceRow
              ? Array.from(
                  new Set(
                    (exec?.marginRows ?? [])
                      .filter(
                        (r) =>
                          r.category === copySourceRow.category &&
                          r.item.replace(/\s*\([^)]*\)$/, "").toLowerCase() ===
                            copySourceRow.item.replace(/\s*\([^)]*\)$/, "").toLowerCase(),
                      )
                      .map((r) => r.outlet),
                  ),
                )
              : []
          }
          onClose={() => setCopySourceRow(null)}
          onSuccess={async (message) => {
            setToast({ kind: "success", text: message });
            await loadExecutiveDetail();
          }}
        />

        <AddVariantModal
          sourceRow={addVariantRow}
          onClose={() => setAddVariantRow(null)}
          onSuccess={async (message) => {
            setToast({ kind: "success", text: message });
            await loadExecutiveDetail();
          }}
        />

        <CreateMenuProductModal
          open={showCreateProductModal}
          onClose={() => setShowCreateProductModal(false)}
          onSuccess={async (message) => {
            setToast({ kind: "success", text: message });
            await loadExecutiveDetail();
          }}
        />

        <Modal
          open={showBulkClearModal}
          onClose={() => setShowBulkClearModal(false)}
          disableClose={clearingBulkQty}
          maxWidth="480px"
          ariaLabel="Clear all book quantities"
        >
          <div style={{ padding: "1.35rem", display: "grid", gap: "0.95rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem" }}>
              <div>
                <h2 style={{ margin: 0, color: "#991B1B", fontSize: "1.18rem", fontWeight: 800 }}>
                  Clear All Book Qty to 0
                </h2>
                <p style={{ margin: "0.2rem 0 0", fontSize: "0.82rem", color: oystaTheme.colors.status.neutral }}>
                  Posts immutable <strong>COUNT_ADJUSTMENT</strong> ledger events to reset quantities to 0. <strong>Unit Costs and recipes stay intact.</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkClearModal(false)}
                disabled={clearingBulkQty}
                style={{ border: "1px solid #CBD5E1", backgroundColor: "#F8FAFC", borderRadius: "0.4rem", padding: "0.3rem 0.65rem", fontWeight: 700, cursor: "pointer" }}
              >
                Close
              </button>
            </div>

            <form onSubmit={handleBulkClearBookQty} style={{ display: "grid", gap: "0.85rem", padding: 0 }}>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                <span>Location Scope</span>
                <SearchableSelect
                  value={bulkClearLocationId}
                  onChange={setBulkClearLocationId}
                  placeholder="All Locations"
                  searchPlaceholder="Search location..."
                  options={[
                    { value: "ALL", label: "All Locations" },
                    ...inventoryLocations.map((loc) => ({ value: loc.id, label: loc.code })),
                  ]}
                />
              </label>

              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                <span>Reason (recorded in audit log)</span>
                <input
                  value={bulkClearReason}
                  onChange={(e) => setBulkClearReason(e.target.value)}
                  required
                  style={{ padding: "0.55rem 0.7rem" }}
                />
              </label>

              <label
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: "0.55rem",
                  backgroundColor: "#FEF2F2",
                  border: "1px solid #FCA5A5",
                  borderRadius: "0.5rem",
                  padding: "0.65rem 0.75rem",
                  fontSize: "0.82rem",
                  color: "#7F1D1D",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={bulkClearConfirmed}
                  onChange={(e) => setBulkClearConfirmed(e.target.checked)}
                  style={{ marginTop: "0.1rem" }}
                />
                <span>I confirm I want to reset Book Qty to 0 for the selected scope.</span>
              </label>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.55rem" }}>
                <button
                  type="button"
                  onClick={() => setShowBulkClearModal(false)}
                  disabled={clearingBulkQty}
                  style={{ padding: "0.5rem 0.9rem", borderRadius: "0.45rem", border: "1px solid #CBD5E1", backgroundColor: "#FFFFFF", fontWeight: 700, cursor: "pointer" }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!bulkClearConfirmed || clearingBulkQty}
                  style={{
                    padding: "0.55rem 1.15rem",
                    borderRadius: "0.45rem",
                    border: "none",
                    backgroundColor: !bulkClearConfirmed ? "#FCA5A5" : "#DC2626",
                    color: "#FFFFFF",
                    fontWeight: 700,
                    cursor: !bulkClearConfirmed ? "not-allowed" : clearingBulkQty ? "wait" : "pointer",
                  }}
                >
                  {clearingBulkQty ? "Clearing..." : "Clear Book Qty to 0"}
                </button>
              </div>
            </form>
          </div>
        </Modal>
      </main>
    </AuthGuard>
  );
}
