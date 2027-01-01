"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { inferStockStage } from "../../../components/LocationPicker";
import { Modal } from "../../../components/Modal";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { useRealtimeRefresh } from "../../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken, getStoredUser, type ClientAuthUser } from "../../../lib/auth-client";
import { fmtGhs, fmtInt } from "../../../lib/format";

interface OutletOption {
  id: string;
  code: string;
  name: string;
  parentOutletId?: string | null;
}

interface LocationOption {
  id: string;
  code: string;
  name: string;
  outletId?: string | null;
  stockStage?: string;
  locationType?: string;
}

interface RecipeIngredientPreview {
  itemId?: string | null;
  itemName: string;
  quantity: string;
  unit: string;
  baseUnit?: string;
  isOptionalGarnish: boolean;
  availableQty?: string | null;
  isOutOfStock?: boolean;
}

interface MissingIngredientInfo {
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit: string;
  requiredPerServing?: string;
  requiredQty?: string;
  availableQty: string;
  shortageQty: string;
}

interface RequiredIngredientInfo {
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit: string;
  qtyPerServing: string;
  availableQty: string;
}

interface CatalogProduct {
  id: string;
  code: string;
  name: string;
  category: string;
  outletId: string;
  outletCode?: string;
  outletName?: string;
  inheritedFromParent?: boolean;
  recipeVersionId: string | null;
  recipeLineCount: number;
  recipeType?: string | null;
  recipeIngredients?: RecipeIngredientPreview[];
  variants: Array<{
    id: string;
    code: string;
    name: string;
    netPrice: string;
    grossPrice: string;
    stockLocationId?: string | null;
    availableServings?: number | null;
    isOutOfStock?: boolean;
    missingIngredients?: MissingIngredientInfo[];
    requiredIngredients?: RequiredIngredientInfo[];
  }>;
}

interface SalesReportSummaryItem {
  productName: string;
  variantName: string;
  category: string;
  quantitySold: string;
  netRevenue: string;
}

interface SalesReportRow {
  id: string;
  reportRef: string;
  outletId?: string;
  outletName: string;
  outletCode: string;
  businessDate: string;
  shift: string;
  channel: string;
  reportedTotal: string;
  status: string;
  lineCount: number;
  uncostedCount: number;
  postedAt?: string | null;
  itemsSummary?: SalesReportSummaryItem[];
}

interface LineDraft {
  variantId: string;
  quantitySold: string;
  netRevenue: string;
}

interface PunchCardItem {
  variantId: string;
  variantCode: string;
  variantName: string;
  productId: string;
  productName: string;
  category: string;
  outletId: string;
  outletCode: string;
  outletName: string;
  inheritedFromParent: boolean;
  netPrice: number;
  recipeLineCount: number;
  recipeIngredients: RecipeIngredientPreview[];
  stockLocationId: string | null;
  availableServings: number | null;
  isOutOfStock: boolean;
  missingIngredients: MissingIngredientInfo[];
  requiredIngredients: RequiredIngredientInfo[];
}

interface InsufficientStockState {
  message: string;
  locationId: string | null;
  missingIngredients: MissingIngredientInfo[];
}

function fmtCompactQty(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "0";
  if (Math.abs(n) >= 100) return Math.round(n).toLocaleString();
  if (Number.isInteger(n)) return String(n);
  return Number(n.toFixed(2)).toString();
}

const BEVERAGE_CATEGORY_RE = /drink|cocktail|mocktail|wine|spirit|beer|soda|water|juice|beverage/i;

const CATEGORY_ORDER = [
  "ALL",
  "Cocktail",
  "Mocktail",
  "Drinks - Bottled",
  "Drinks - Wine",
  "Drinks - Spirits",
];

function getDefaultShift(): string {
  const hour = new Date().getHours();
  return hour < 15 ? "AM" : "PM";
}

function generateAutoReportRef(outletCode: string, dateStr: string): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const prefix = outletCode === "HOOCH" ? "BAR" : outletCode || "POS";
  return `${prefix}-${dateStr.replace(/-/g, "")}-${hh}${mm}-${suffix}`;
}

export default function TabletSalesClosePage() {
  const [user, setUser] = useState<ClientAuthUser | null>(null);
  const [outlets, setOutlets] = useState<OutletOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [catalog, setCatalog] = useState<CatalogProduct[]>([]);
  const [reports, setReports] = useState<SalesReportRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [mode, setMode] = useState<"punch" | "pos">("punch");
  const initRef = useRef(false);
  const catalogReqRef = useRef(0);

  // "ALL" shows items across every outlet/department in scope
  const [outletId, setOutletId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [businessDate, setBusinessDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [shift, setShift] = useState<string>(() => getDefaultShift());
  const [channel, setChannel] = useState("DINE_IN");
  const [reportRef, setReportRef] = useState("");

  // Quick Punch-In state
  const [activeCategory, setActiveCategory] = useState<string>("ALL");
  const [stockFilter, setStockFilter] = useState<"ALL" | "IN_STOCK" | "OUT_OF_STOCK">("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [cartQty, setCartQty] = useState<Record<string, number>>({});
  const [ingredientsModalVariantId, setIngredientsModalVariantId] = useState<string | null>(null);
  const [insufficientStockError, setInsufficientStockError] = useState<InsufficientStockState | null>(null);
  const [requestingKey, setRequestingKey] = useState<string | null>(null);
  const [requestedByItemId, setRequestedByItemId] = useState<Record<string, { reqNumber: string; requestedAt: string }>>({});

  // Classic POS Close Table state
  const [lines, setLines] = useState<LineDraft[]>([{ variantId: "", quantitySold: "1", netRevenue: "0.00" }]);

  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const isBarAttendant = Boolean(user?.roles.includes("BAR_ATTENDANT"));

  const outletIdRef = useRef(outletId);
  const locationIdRef = useRef(locationId);
  outletIdRef.current = outletId;
  locationIdRef.current = locationId;

  const fetchCatalog = useCallback(async (targetOutletId: string, targetLocationId: string) => {
    const token = getStoredToken();
    if (!token) return;
    const reqId = ++catalogReqRef.current;
    const params = new URLSearchParams();
    if (targetOutletId && targetOutletId !== "ALL" && targetLocationId) {
      params.set("locationId", targetLocationId);
    }
    const qs = params.toString();
    const res = await fetch(`${getApiUrl()}/api/v1/sales/catalog${qs ? `?${qs}` : ""}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok && reqId === catalogReqRef.current) {
      const d = (await res.json()) as { products?: CatalogProduct[] };
      setCatalog(d.products ?? []);
    }
  }, []);

  const loadAll = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const currentOutletId = outletIdRef.current;
      const currentLocationId = locationIdRef.current;
      const catParams = new URLSearchParams();
      if (currentOutletId && currentOutletId !== "ALL" && currentLocationId) {
        catParams.set("locationId", currentLocationId);
      }
      const catQs = catParams.toString();

      const [outRes, locRes, catRes, repRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/masters/outlets`, { headers }),
        fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
        fetch(`${getApiUrl()}/api/v1/sales/catalog${catQs ? `?${catQs}` : ""}`, { headers }),
        fetch(`${getApiUrl()}/api/v1/sales/reports`, { headers }),
      ]);

      let fetchedOutlets: OutletOption[] = [];
      let fetchedLocations: LocationOption[] = [];

      if (outRes.ok) {
        const d = (await outRes.json()) as { outlets?: OutletOption[] };
        fetchedOutlets = d.outlets ?? [];
        setOutlets(fetchedOutlets);
      }
      if (locRes.ok) {
        const d = (await locRes.json()) as { locations?: LocationOption[] };
        fetchedLocations = d.locations ?? [];
        setLocations(fetchedLocations);
      }
      let nextOutletId = currentOutletId;
      let nextLocationId = currentLocationId;
      if (!initRef.current && fetchedOutlets.length > 0) {
        initRef.current = true;
        const currentUser = getStoredUser();
        const isBar = Boolean(currentUser?.roles.includes("BAR_ATTENDANT"));
        setMode("punch");

        if (isBar) {
          const hooch = fetchedOutlets.find((o) => o.code === "HOOCH") ?? fetchedOutlets[0]!;
          nextOutletId = hooch.id;
          setOutletId(hooch.id);
          setChannel("BAR");
          const hoochBarLoc =
            fetchedLocations.find((l) => l.code === "HOOCH-BAR") ??
            fetchedLocations.find((l) => l.outletId === hooch.id) ??
            fetchedLocations.find((l) => l.stockStage === "SUB_STORE_3_OPERATING") ??
            fetchedLocations[0];
          if (hoochBarLoc) {
            nextLocationId = hoochBarLoc.id;
            setLocationId(hoochBarLoc.id);
          }
        } else if (fetchedOutlets.length > 1) {
          // Admins & multi-outlet managers see all departments by default
          nextOutletId = "ALL";
          setOutletId("ALL");
          const firstSub3 =
            fetchedLocations.find((l) => l.stockStage === "SUB_STORE_3_OPERATING") ??
            fetchedLocations[0];
          if (firstSub3) {
            nextLocationId = firstSub3.id;
            setLocationId(firstSub3.id);
          }
        } else {
          const single = fetchedOutlets[0]!;
          nextOutletId = single.id;
          setOutletId(single.id);
          const matchingLoc =
            fetchedLocations.find((l) => l.outletId === single.id && l.stockStage === "SUB_STORE_3_OPERATING") ??
            fetchedLocations.find((l) => l.outletId === single.id) ??
            fetchedLocations.find((l) => l.stockStage === "SUB_STORE_3_OPERATING") ??
            fetchedLocations[0];
          if (matchingLoc) {
            nextLocationId = matchingLoc.id;
            setLocationId(matchingLoc.id);
          }
        }
      }

      if (catRes.ok) {
        const d = (await catRes.json()) as { products?: CatalogProduct[] };
        setCatalog(d.products ?? []);
      }
      if (repRes.ok) {
        const d = (await repRes.json()) as { reports?: SalesReportRow[] };
        setReports(d.reports ?? []);
      }

      if (
        (nextOutletId !== currentOutletId || nextLocationId !== currentLocationId) &&
        nextOutletId &&
        nextOutletId !== "ALL" &&
        nextLocationId
      ) {
        await fetchCatalog(nextOutletId, nextLocationId);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [fetchCatalog]);

  useEffect(() => {
    const u = getStoredUser();
    setUser(u);
    if (u?.roles.includes("BAR_ATTENDANT")) {
      setMode("punch");
      setChannel("BAR");
    }
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!initRef.current) return;
    void fetchCatalog(outletId, locationId);
  }, [outletId, locationId, fetchCatalog]);

  useRealtimeRefresh(["sales", "recipes", "inventory", "stock", "availability", "margins"], () => loadAll(true));

  const selectedOutlet = useMemo(
    () => (outletId && outletId !== "ALL" ? outlets.find((o) => o.id === outletId) ?? null : null),
    [outlets, outletId],
  );

  const outletMap = useMemo(() => new Map(outlets.map((o) => [o.id, o])), [outlets]);

  const isAllDepartments = outletId === "ALL";
  const isBarMode = isBarAttendant || selectedOutlet?.code === "HOOCH";

  const findLocationForOutlet = useCallback(
    (targetOutletId: string): LocationOption | undefined => {
      return (
        locations.find((l) => l.outletId === targetOutletId && l.stockStage === "SUB_STORE_3_OPERATING") ??
        locations.find((l) => l.outletId === targetOutletId)
      );
    },
    [locations],
  );

  function selectOutlet(nextOutletId: string) {
    setOutletId(nextOutletId);
    setActiveCategory("ALL");
    setInsufficientStockError(null);
    if (nextOutletId !== "ALL") {
      const matchingLoc = findLocationForOutlet(nextOutletId);
      if (matchingLoc) setLocationId(matchingLoc.id);
      const o = outletMap.get(nextOutletId);
      if (o?.code === "HOOCH") setChannel("BAR");
    }
  }

  function switchMode(nextMode: "punch" | "pos") {
    setMode(nextMode);
    setErr(null);
    setMsg(null);
    setInsufficientStockError(null);
    if (nextMode === "pos" && outletId === "ALL" && outlets.length > 0) {
      const first = outlets[0]!;
      selectOutlet(first.id);
    }
  }

  // Variant counts per outlet (for the Department filter pills)
  const outletCounts = useMemo(() => {
    let totalAll = 0;
    const byOutlet = new Map<string, number>();
    const namesByOutlet = new Map<string, Set<string>>();

    for (const p of catalog) {
      const count = p.variants.length;
      totalAll += count;
      byOutlet.set(p.outletId, (byOutlet.get(p.outletId) ?? 0) + count);
      if (!namesByOutlet.has(p.outletId)) namesByOutlet.set(p.outletId, new Set());
      namesByOutlet.get(p.outletId)!.add(p.name.trim().toLowerCase());
    }

    // For child outlets (e.g. HOOCH -> TAY), include non-duplicate parent beverage items in count
    for (const o of outlets) {
      if (!o.parentOutletId) continue;
      const existingNames = namesByOutlet.get(o.id) ?? new Set<string>();
      let inheritedCount = 0;
      for (const p of catalog) {
        if (p.outletId === o.parentOutletId && BEVERAGE_CATEGORY_RE.test(p.category)) {
          if (!existingNames.has(p.name.trim().toLowerCase())) {
            inheritedCount += p.variants.length;
          }
        }
      }
      if (inheritedCount > 0) {
        byOutlet.set(o.id, (byOutlet.get(o.id) ?? 0) + inheritedCount);
      }
    }

    return { totalAll, byOutlet };
  }, [catalog, outlets]);

  // All sellable items across all departments (used by cart/ticket lookup so switching tabs keeps selected items!)
  const allPunchItems = useMemo<PunchCardItem[]>(() => {
    const list: PunchCardItem[] = [];
    for (const p of catalog) {
      const o = outletMap.get(p.outletId);
      for (const v of p.variants) {
        list.push({
          variantId: v.id,
          variantCode: v.code,
          variantName: v.name,
          productId: p.id,
          productName: p.name,
          category: p.category,
          outletId: p.outletId,
          outletCode: p.outletCode || o?.code || "",
          outletName: p.outletName || o?.name || "",
          inheritedFromParent: Boolean(p.inheritedFromParent),
          netPrice: Number(v.netPrice) || 0,
          recipeLineCount: p.recipeLineCount,
          recipeIngredients: p.recipeIngredients ?? [],
          stockLocationId: v.stockLocationId ?? null,
          availableServings: v.availableServings ?? null,
          isOutOfStock: Boolean(v.isOutOfStock),
          missingIngredients: v.missingIngredients ?? [],
          requiredIngredients: v.requiredIngredients ?? [],
        });
      }
    }
    return list;
  }, [catalog, outletMap]);

  // Items visible for the active department filter
  const punchItems = useMemo<PunchCardItem[]>(() => {
    if (!outletId || outletId === "ALL") {
      return allPunchItems;
    }

    const activeOutlet = outletMap.get(outletId);
    const parentId = activeOutlet?.parentOutletId ?? null;
    const directItems = allPunchItems.filter((item) => item.outletId === outletId);
    const directNormNames = new Set(directItems.map((i) => i.productName.trim().toLowerCase()));

    const inheritedItems = parentId
      ? allPunchItems
          .filter(
            (item) =>
              item.outletId === parentId &&
              BEVERAGE_CATEGORY_RE.test(item.category) &&
              !directNormNames.has(item.productName.trim().toLowerCase()),
          )
          .map((item) => ({ ...item, inheritedFromParent: true }))
      : [];

    return [...directItems, ...inheritedItems];
  }, [allPunchItems, outletId, outletMap]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    map.set("ALL", punchItems.length);
    for (const item of punchItems) {
      map.set(item.category, (map.get(item.category) ?? 0) + 1);
    }
    const keys = Array.from(map.keys()).sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a);
      const ib = CATEGORY_ORDER.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b);
    });
    return keys.map((key) => ({ key, count: map.get(key) ?? 0 }));
  }, [punchItems]);

  const deductLocations = useMemo(() => {
    const stage3 = locations.filter((l) => inferStockStage(l) === "SUB_STORE_3_OPERATING");
    const list = stage3.length > 0 ? stage3 : locations;
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [locations]);

  const punchItemByVariantId = useMemo(
    () => new Map(allPunchItems.map((i) => [i.variantId, i])),
    [allPunchItems],
  );

  const ingredientsModalItem = ingredientsModalVariantId
    ? punchItemByVariantId.get(ingredientsModalVariantId) ?? null
    : null;

  // Live cross-item ingredient consumption from the current ticket
  const consumedByLocItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const [variantId, qty] of Object.entries(cartQty)) {
      if (!qty || qty <= 0) continue;
      const item = punchItemByVariantId.get(variantId);
      if (!item || !item.stockLocationId) continue;
      for (const ri of item.requiredIngredients) {
        const key = `${item.stockLocationId}:${ri.itemId}`;
        map.set(key, (map.get(key) ?? 0) + qty * (Number(ri.qtyPerServing) || 0));
      }
    }
    return map;
  }, [cartQty, punchItemByVariantId]);

  const getLiveStockState = useCallback(
    (item: PunchCardItem) => {
      if (item.availableServings === null || !item.stockLocationId || item.requiredIngredients.length === 0) {
        return {
          isOutOfStock: item.isOutOfStock,
          maxTotalQty: null as number | null,
          remainingCanAdd: null as number | null,
          limitingIngredient: null as RequiredIngredientInfo | null,
        };
      }
      if (item.isOutOfStock) {
        return {
          isOutOfStock: true,
          maxTotalQty: 0,
          remainingCanAdd: 0,
          limitingIngredient: null as RequiredIngredientInfo | null,
        };
      }
      const thisQty = cartQty[item.variantId] ?? 0;
      let minMax = Number.POSITIVE_INFINITY;
      let limiting: RequiredIngredientInfo | null = null;
      for (const ri of item.requiredIngredients) {
        const perServing = Number(ri.qtyPerServing) || 0;
        if (perServing <= 0) continue;
        const key = `${item.stockLocationId}:${ri.itemId}`;
        const totalUsed = consumedByLocItem.get(key) ?? 0;
        const usedByOthers = Math.max(0, totalUsed - thisQty * perServing);
        const availForThis = Math.max(0, (Number(ri.availableQty) || 0) - usedByOthers);
        const maxHere = Math.floor((availForThis + 1e-9) / perServing);
        if (maxHere < minMax) {
          minMax = maxHere;
          limiting = ri;
        }
      }
      const maxTotalQty = Number.isFinite(minMax) ? Math.max(0, minMax) : null;
      const remainingCanAdd = maxTotalQty === null ? null : Math.max(0, maxTotalQty - thisQty);
      return {
        isOutOfStock: false,
        maxTotalQty,
        remainingCanAdd,
        limitingIngredient: remainingCanAdd === 0 ? limiting : null,
      };
    },
    [cartQty, consumedByLocItem],
  );

  const outOfStockPunchItems = useMemo(
    () => punchItems.filter((item) => item.isOutOfStock),
    [punchItems],
  );

  const outOfStockUniqueByLoc = useMemo(() => {
    const groups = new Map<string, Map<string, MissingIngredientInfo>>();
    for (const item of outOfStockPunchItems) {
      const targetLocId =
        item.stockLocationId ??
        (outletId !== "ALL" && locationId ? locationId : findLocationForOutlet(item.outletId)?.id ?? null);
      if (!targetLocId) continue;
      if (!groups.has(targetLocId)) groups.set(targetLocId, new Map());
      const locMap = groups.get(targetLocId)!;
      for (const m of item.missingIngredients) {
        if (!locMap.has(m.itemId)) locMap.set(m.itemId, m);
      }
    }
    return groups;
  }, [outOfStockPunchItems, outletId, locationId, findLocationForOutlet]);

  const totalUniqueMissingCount = useMemo(() => {
    let count = 0;
    for (const m of outOfStockUniqueByLoc.values()) count += m.size;
    return count;
  }, [outOfStockUniqueByLoc]);

  const effectiveSelectedOnly = selectedOnly && Object.values(cartQty).some((v) => v > 0);

  const filteredPunchItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return punchItems.filter((item) => {
      if (effectiveSelectedOnly && !((cartQty[item.variantId] ?? 0) > 0)) return false;
      if (stockFilter === "IN_STOCK" && item.isOutOfStock) return false;
      if (stockFilter === "OUT_OF_STOCK" && !item.isOutOfStock) return false;
      if (activeCategory !== "ALL" && item.category !== activeCategory) return false;
      if (!q) return true;
      return (
        item.productName.toLowerCase().includes(q) ||
        item.variantName.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.variantCode.toLowerCase().includes(q) ||
        item.outletCode.toLowerCase().includes(q) ||
        item.outletName.toLowerCase().includes(q) ||
        item.missingIngredients.some((m) => m.itemName.toLowerCase().includes(q))
      );
    });
  }, [punchItems, activeCategory, searchQuery, effectiveSelectedOnly, cartQty, stockFilter]);

  const ticketLines = useMemo(() => {
    const out: Array<{ item: PunchCardItem; qty: number; subtotal: number }> = [];
    for (const [variantId, qty] of Object.entries(cartQty)) {
      if (!qty || qty <= 0) continue;
      const item = punchItemByVariantId.get(variantId);
      if (!item) continue;
      out.push({ item, qty, subtotal: qty * item.netPrice });
    }
    return out;
  }, [cartQty, punchItemByVariantId]);

  const ticketTotalUnits = useMemo(
    () => ticketLines.reduce((sum, l) => sum + l.qty, 0),
    [ticketLines],
  );

  const ticketTotalGhs = useMemo(
    () => ticketLines.reduce((sum, l) => sum + l.subtotal, 0),
    [ticketLines],
  );

  const variantOptions = useMemo(() => {
    return punchItems.map((item) => {
      const stockTag = item.isOutOfStock
        ? " · [OUT OF STOCK]"
        : item.availableServings !== null
          ? ` · [${fmtInt(item.availableServings)} left]`
          : "";
      return {
        value: item.variantId,
        label: `${item.productName} — ${item.variantName} (${fmtGhs(item.netPrice)})${stockTag}`,
        keywords: `${item.variantCode} ${item.productName} ${item.variantName} ${item.category} ${item.outletCode} ${item.isOutOfStock ? "out of stock" : ""}`,
        netPrice: item.netPrice.toFixed(2),
      };
    });
  }, [punchItems]);

  const posLineIssues = useMemo(() => {
    const issues: Array<{
      idx: number;
      item: PunchCardItem;
      qty: number;
      reason: string;
      missing: MissingIngredientInfo[];
      targetLocationId: string | null;
    }> = [];
    lines.forEach((row, idx) => {
      if (!row.variantId) return;
      const item = punchItemByVariantId.get(row.variantId);
      if (!item) return;
      const qty = Number(row.quantitySold) || 0;
      const targetLoc = item.stockLocationId ?? (locationId || findLocationForOutlet(item.outletId)?.id || null);
      if (item.isOutOfStock) {
        issues.push({
          idx,
          item,
          qty,
          reason: "Out of stock in Sub-store 3",
          missing: item.missingIngredients,
          targetLocationId: targetLoc,
        });
      } else if (item.availableServings !== null && qty > item.availableServings) {
        const shortIngs: MissingIngredientInfo[] = item.requiredIngredients
          .filter((ri) => (Number(ri.qtyPerServing) || 0) * qty > (Number(ri.availableQty) || 0))
          .map((ri) => {
            const reqTotal = (Number(ri.qtyPerServing) || 0) * qty;
            const avail = Number(ri.availableQty) || 0;
            return {
              itemId: ri.itemId,
              itemCode: ri.itemCode,
              itemName: ri.itemName,
              baseUnit: ri.baseUnit,
              requiredPerServing: ri.qtyPerServing,
              requiredQty: reqTotal.toString(),
              availableQty: avail.toString(),
              shortageQty: Math.max(0, reqTotal - avail).toString(),
            };
          });
        issues.push({
          idx,
          item,
          qty,
          reason: `Only ${fmtInt(item.availableServings)} available (entered ${qty})`,
          missing: shortIngs,
          targetLocationId: targetLoc,
        });
      }
    });
    return issues;
  }, [lines, punchItemByVariantId, locationId, findLocationForOutlet]);

  const computedPosTotal = useMemo(
    () => lines.reduce((acc, l) => acc + (Number(l.netRevenue) || 0), 0),
    [lines],
  );

  const todayReports = useMemo(() => {
    return reports.filter((r) => {
      if (r.businessDate !== businessDate) return false;
      if (outletId && outletId !== "ALL" && r.outletId && r.outletId !== outletId) return false;
      return true;
    });
  }, [reports, businessDate, outletId]);

  const todayTotals = useMemo(() => {
    let totalGhs = 0;
    let totalUnits = 0;
    for (const r of todayReports) {
      totalGhs += Number(r.reportedTotal) || 0;
      for (const s of r.itemsSummary ?? []) {
        totalUnits += Number(s.quantitySold) || 0;
      }
    }
    return { totalGhs, totalUnits };
  }, [todayReports]);

  function setItemQty(variantId: string, nextQty: number) {
    const item = punchItemByVariantId.get(variantId);
    const safe = Math.max(0, Math.floor(nextQty));
    if (item && safe > 0) {
      const stockState = getLiveStockState(item);
      if (stockState.isOutOfStock) {
        return;
      }
      const clamped = stockState.maxTotalQty !== null ? Math.min(safe, stockState.maxTotalQty) : safe;
      setInsufficientStockError(null);
      setCartQty((prev) => {
        if (clamped <= 0) {
          const copy = { ...prev };
          delete copy[variantId];
          return copy;
        }
        return { ...prev, [variantId]: clamped };
      });
      return;
    }
    setInsufficientStockError(null);
    setCartQty((prev) => {
      if (safe === 0) {
        const copy = { ...prev };
        delete copy[variantId];
        return copy;
      }
      return { ...prev, [variantId]: safe };
    });
  }

  async function requestMissingIngredients(
    targetLocationId: string,
    missing: Array<{
      itemId: string;
      itemName: string;
      baseUnit: string;
      requiredPerServing?: string;
      shortageQty?: string;
    }>,
    contextLabel: string,
    key: string,
  ) {
    const token = getStoredToken();
    if (!token) return;
    if (!targetLocationId) {
      setErr("Cannot determine which Sub-store 3 location to request stock for.");
      return;
    }
    const deduped = Array.from(new Map(missing.map((m) => [m.itemId, m])).values());
    if (deduped.length === 0) {
      setErr("No missing ingredient IDs found to request.");
      return;
    }

    setErr(null);
    setMsg(null);
    setRequestingKey(key);
    try {
      const lines = deduped.map((m) => {
        const perServing = Number(m.requiredPerServing || 0);
        const shortage = Number(m.shortageQty || 0);
        const rawTarget = Math.max(perServing * 10, shortage, 1);
        const requestedQty =
          m.baseUnit === "PIECE"
            ? String(Math.max(1, Math.ceil(rawTarget)))
            : Number(rawTarget.toFixed(2)).toString();
        return {
          itemId: m.itemId,
          requestedQty,
          unit: m.baseUnit || "PIECE",
        };
      });

      const res = await fetch(`${getApiUrl()}/api/v1/inventory/requisitions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          locationId: targetLocationId,
          neededByDate: businessDate,
          reason: `Urgent stockout on Sales Punch-In — ${contextLabel}`,
          lines,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        requisitionNumber?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setErr(body.error?.message ?? "Failed to send stock request.");
        return;
      }

      const reqNumber = body.requisitionNumber ?? "SUBMITTED";
      const nowIso = new Date().toISOString();
      setRequestedByItemId((prev) => {
        const next = { ...prev };
        for (const m of deduped) {
          next[m.itemId] = { reqNumber, requestedAt: nowIso };
        }
        return next;
      });
      setMsg(
        `Requested ${deduped.map((m) => m.itemName).join(", ")} for immediate replenishment (${reqNumber}).`,
      );
      await loadAll(true);
    } catch {
      setErr("Network error while sending stock request.");
    } finally {
      setRequestingKey(null);
    }
  }

  async function requestAllOutOfStock() {
    if (outOfStockUniqueByLoc.size === 0) return;
    const token = getStoredToken();
    if (!token) return;
    setErr(null);
    setMsg(null);
    setRequestingKey("ALL_OOS");
    try {
      const reqNumbers: string[] = [];
      let requestedCount = 0;
      const nowIso = new Date().toISOString();
      const nextMap: Record<string, { reqNumber: string; requestedAt: string }> = {};

      for (const [locId, itemMap] of outOfStockUniqueByLoc.entries()) {
        const deduped = Array.from(itemMap.values());
        if (deduped.length === 0) continue;
        const lines = deduped.map((m) => {
          const perServing = Number(m.requiredPerServing || 0);
          const shortage = Number(m.shortageQty || 0);
          const rawTarget = Math.max(perServing * 10, shortage, 1);
          const requestedQty =
            m.baseUnit === "PIECE"
              ? String(Math.max(1, Math.ceil(rawTarget)))
              : Number(rawTarget.toFixed(2)).toString();
          return {
            itemId: m.itemId,
            requestedQty,
            unit: m.baseUnit || "PIECE",
          };
        });

        const res = await fetch(`${getApiUrl()}/api/v1/inventory/requisitions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            locationId: locId,
            neededByDate: businessDate,
            reason: `Urgent bulk stockout request from Sales Punch-In (${businessDate})`,
            lines,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          requisitionNumber?: string;
          error?: { message?: string };
        };
        if (!res.ok) {
          setErr(body.error?.message ?? "Failed to send bulk stock request.");
          return;
        }
        const reqNumber = body.requisitionNumber ?? "SUBMITTED";
        reqNumbers.push(reqNumber);
        requestedCount += deduped.length;
        for (const m of deduped) {
          nextMap[m.itemId] = { reqNumber, requestedAt: nowIso };
        }
      }

      setRequestedByItemId((prev) => ({ ...prev, ...nextMap }));
      setMsg(
        `Requested ${fmtInt(requestedCount)} out-of-stock item(s) for replenishment (${reqNumbers.join(", ")}).`,
      );
      await loadAll(true);
    } catch {
      setErr("Network error while sending stock requests.");
    } finally {
      setRequestingKey(null);
    }
  }

  function updateLine(idx: number, patch: Partial<LineDraft>) {
    setLines((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        if (patch.variantId !== undefined || patch.quantitySold !== undefined) {
          const opt = variantOptions.find((o) => o.value === next.variantId);
          const qty = Number(next.quantitySold);
          if (opt && Number.isFinite(qty) && qty > 0 && patch.netRevenue === undefined) {
            next.netRevenue = (qty * Number(opt.netPrice)).toFixed(2);
          }
        }
        return next;
      }),
    );
  }

  async function submitPunchIn() {
    setMsg(null);
    setErr(null);
    setInsufficientStockError(null);
    const token = getStoredToken();
    if (!token) return;
    if (!outletId) {
      setErr("No department or outlet is assigned to your account yet.");
      return;
    }
    if (ticketLines.length === 0) {
      setErr("Tap + Add on at least one in-stock item to punch in.");
      return;
    }

    const oosInTicket = ticketLines.filter((l) => l.item.isOutOfStock);
    if (oosInTicket.length > 0) {
      const first = oosInTicket[0]!.item;
      setInsufficientStockError({
        message: `${oosInTicket.map((l) => l.item.productName).join(", ")} is out of stock in Sub-store 3. Request stock before selling.`,
        locationId: first.stockLocationId ?? (locationId || null),
        missingIngredients: oosInTicket.flatMap((l) => l.item.missingIngredients),
      });
      return;
    }

    setSubmitting(true);
    try {
      // Group lines by outlet when "ALL" is selected so each department gets its own SalesReport
      const groups: Array<{
        grpOutletId: string;
        grpOutletCode: string;
        grpOutletName: string;
        grpLocationId: string | undefined;
        grpLines: typeof ticketLines;
      }> = [];

      if (outletId === "ALL") {
        const byOutlet = new Map<string, typeof ticketLines>();
        for (const l of ticketLines) {
          const existing = byOutlet.get(l.item.outletId) ?? [];
          existing.push(l);
          byOutlet.set(l.item.outletId, existing);
        }
        for (const [grpOutletId, grpLines] of byOutlet.entries()) {
          const o = outletMap.get(grpOutletId);
          const loc = findLocationForOutlet(grpOutletId);
          groups.push({
            grpOutletId,
            grpOutletCode: o?.code || grpLines[0]?.item.outletCode || "POS",
            grpOutletName: o?.name || grpLines[0]?.item.outletName || "Department",
            grpLocationId: loc?.id,
            grpLines,
          });
        }
      } else {
        groups.push({
          grpOutletId: outletId,
          grpOutletCode: selectedOutlet?.code ?? "BAR",
          grpOutletName: selectedOutlet?.name ?? "Department",
          grpLocationId: locationId || undefined,
          grpLines: ticketLines,
        });
      }

      const postedRefs: string[] = [];
      const postedVariantIds = new Set<string>();
      const unmappedAll: string[] = [];
      let totalDeductedCount = 0;
      let totalUnitsPosted = 0;
      let totalGhsPosted = 0;
      let sawInsufficientStock: InsufficientStockState | null = null;
      let otherError: string | null = null;

      for (const grp of groups) {
        const grpTotal = grp.grpLines.reduce((sum, l) => sum + l.subtotal, 0);
        const grpUnits = grp.grpLines.reduce((sum, l) => sum + l.qty, 0);
        const effectiveRef = reportRef.trim()
          ? groups.length > 1
            ? `${reportRef.trim()}-${grp.grpOutletCode}`
            : reportRef.trim()
          : generateAutoReportRef(grp.grpOutletCode, businessDate);

        const res = await fetch(`${getApiUrl()}/api/v1/sales/reports`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            outletId: grp.grpOutletId,
            ...(grp.grpLocationId ? { locationId: grp.grpLocationId, deductStock: true } : {}),
            businessDate,
            shift,
            channel: grp.grpOutletCode === "HOOCH" ? "BAR" : channel,
            reportRef: effectiveRef,
            reportedTotal: grpTotal.toFixed(2),
            lines: grp.grpLines.map((l) => ({
              variantId: l.item.variantId,
              quantitySold: String(l.qty),
              netRevenue: l.subtotal.toFixed(2),
              unitStandardCost: null,
            })),
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          deductedItemsCount?: number;
          unmappedProducts?: string[];
          error?: {
            code?: string;
            message?: string;
            details?: {
              locationId?: string;
              missingIngredients?: MissingIngredientInfo[];
            };
          };
        };

        if (!res.ok) {
          const message = body.error?.message ?? `Failed to record sales for ${grp.grpOutletName}`;
          if (body.error?.code === "INSUFFICIENT_STOCK") {
            sawInsufficientStock = {
              message: `${grp.grpOutletName}: ${message}`,
              locationId: body.error?.details?.locationId ?? grp.grpLocationId ?? null,
              missingIngredients: body.error?.details?.missingIngredients ?? [],
            };
          } else {
            otherError = `${grp.grpOutletName}: ${message}`;
          }
          continue;
        }

        postedRefs.push(`${grp.grpOutletName} (${effectiveRef})`);
        totalDeductedCount += body.deductedItemsCount ?? 0;
        totalUnitsPosted += grpUnits;
        totalGhsPosted += grpTotal;
        for (const l of grp.grpLines) {
          postedVariantIds.add(l.item.variantId);
        }
        if (body.unmappedProducts && body.unmappedProducts.length > 0) {
          unmappedAll.push(...body.unmappedProducts);
        }
      }

      // Remove any groups that succeeded so retrying never double-posts them
      if (postedVariantIds.size > 0) {
        setCartQty((prev) => {
          const next = { ...prev };
          for (const vid of postedVariantIds) delete next[vid];
          return next;
        });
      }
      await loadAll(true);

      if (sawInsufficientStock) {
        setInsufficientStockError(sawInsufficientStock);
        if (postedRefs.length > 0) {
          setMsg(
            `Partially posted ${fmtInt(totalUnitsPosted)} item${totalUnitsPosted === 1 ? "" : "s"} (${fmtGhs(totalGhsPosted)}) for ${postedRefs.join(", ")}. Remaining item(s) stayed in your ticket.`,
          );
        }
        return;
      }

      if (otherError) {
        setErr(otherError);
        if (postedRefs.length > 0) {
          setMsg(
            `Posted ${fmtInt(totalUnitsPosted)} item${totalUnitsPosted === 1 ? "" : "s"} (${fmtGhs(totalGhsPosted)}) for ${postedRefs.join(", ")}.`,
          );
        }
        return;
      }

      const unmappedNote = unmappedAll.length > 0 ? ` Unmapped: ${unmappedAll.join(", ")}.` : "";
      const unitLabel = isBarMode ? "drink" : "item";

      setMsg(
        `Recorded ${fmtInt(totalUnitsPosted)} ${unitLabel}${totalUnitsPosted === 1 ? "" : "s"} (${fmtGhs(totalGhsPosted)}) for ${postedRefs.join(", ")}. Deducted ${totalDeductedCount} stock item(s) from Sub-store 3.${unmappedNote}`,
      );
      setCartQty({});
      setReportRef("");
    } catch {
      setErr("Network error while saving sales.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePosSubmit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    setInsufficientStockError(null);
    const token = getStoredToken();
    if (!token) return;
    if (!outletId || outletId === "ALL" || !reportRef.trim()) {
      setErr("Outlet and POS Report Reference are required.");
      return;
    }
    const validLines = lines.filter((l) => l.variantId && Number(l.quantitySold) > 0);
    if (validLines.length === 0) {
      setErr("Add at least one sold product line.");
      return;
    }
    if (posLineIssues.length > 0) {
      setErr("Cannot post sales: one or more selected items are out of stock or exceed Sub-store 3 stock. Request stock first.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/sales/reports`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          outletId,
          ...(locationId ? { locationId, deductStock: true } : {}),
          businessDate,
          shift,
          channel,
          reportRef: reportRef.trim(),
          reportedTotal: computedPosTotal.toFixed(2),
          lines: validLines.map((l) => ({
            variantId: l.variantId,
            quantitySold: l.quantitySold,
            netRevenue: Number(l.netRevenue).toFixed(2),
            unitStandardCost: null,
          })),
        }),
      });
      const body = (await res.json()) as {
        deductedItemsCount?: number;
        unmappedProducts?: string[];
        error?: {
          code?: string;
          message: string;
          details?: {
            locationId?: string;
            missingIngredients?: MissingIngredientInfo[];
          };
        };
      };
      if (!res.ok) {
        if (body.error?.code === "INSUFFICIENT_STOCK") {
          setInsufficientStockError({
            message: body.error.message,
            locationId: body.error.details?.locationId ?? (locationId || null),
            missingIngredients: body.error.details?.missingIngredients ?? [],
          });
          await loadAll(true);
        } else {
          setErr(body.error?.message ?? "Failed to post daily sales close");
        }
        return;
      }
      const unmappedNote =
        body.unmappedProducts && body.unmappedProducts.length > 0
          ? ` | Unmapped (no stock link): ${body.unmappedProducts.join(", ")}`
          : "";
      setMsg(
        `Posted Daily Sales Close ${reportRef} (${fmtGhs(computedPosTotal)}). Deducted ${body.deductedItemsCount ?? 0} stock item(s) from Sub-store 3.${unmappedNote}`,
      );
      setReportRef("");
      setLines([{ variantId: "", quantitySold: "1", netRevenue: "0.00" }]);
      await loadAll(true);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthGuard requiredPermission="sales:create">
      <div style={{ display: "grid", gap: "1.1rem" }}>
        {/* Header & Mode Switcher */}
        <header
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.85rem",
          }}
        >
          <div>
            <h1
              style={{
                margin: 0,
                color: oystaTheme.colors.navy[900],
                fontSize: "1.5rem",
                fontWeight: 800,
                letterSpacing: "-0.02em",
              }}
            >
              {mode === "punch"
                ? isBarMode
                  ? "Bar Sales Punch-In"
                  : "Quick Sales Punch-In"
                : "Daily Sales Close & Stock Deduction"}
            </h1>
            <p style={{ margin: "0.2rem 0 0", color: "#64748B", fontSize: "0.85rem" }}>
              {mode === "punch"
                ? isBarMode
                  ? "Tap cocktails, mocktails, and drinks sold during your shift. Prices pull from approved menu pricing."
                  : "Tap dishes, cocktails, packs, or drinks sold. Approved menu prices apply automatically."
                : "Enter sold items from the POS report. Posting deducts bottles or recipe ingredients from Sub-store 3."}
            </p>
          </div>

          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.65rem" }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.55rem",
                padding: "0.38rem 0.78rem",
                borderRadius: "999px",
                backgroundColor: "#FFFFFF",
                border: "1px solid #E2E8F0",
                boxShadow: "0 1px 2px rgba(15,23,42,0.04)",
                fontSize: "0.78rem",
              }}
            >
              <span style={{ color: "#64748B", fontWeight: 600 }}>Today</span>
              <span style={{ color: oystaTheme.colors.navy[900], fontWeight: 800 }}>
                {fmtInt(todayTotals.totalUnits)} sold
              </span>
              <span style={{ color: "#CBD5E1" }}>·</span>
              <span style={{ color: "#047857", fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>
                {fmtGhs(todayTotals.totalGhs)}
              </span>
            </div>

            <div
              role="tablist"
              aria-label="Sales entry mode"
              style={{
                display: "inline-flex",
                backgroundColor: "#F1F5F9",
                border: "1px solid #E2E8F0",
                padding: "0.22rem",
                borderRadius: "0.65rem",
                gap: "0.2rem",
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "punch"}
                onClick={() => switchMode("punch")}
                style={{
                  padding: "0.45rem 0.95rem",
                  borderRadius: "0.48rem",
                  border: "none",
                  fontWeight: 700,
                  fontSize: "0.8rem",
                  cursor: "pointer",
                  backgroundColor: mode === "punch" ? oystaTheme.colors.orange[500] : "transparent",
                  color: mode === "punch" ? "#FFFFFF" : oystaTheme.colors.navy[900],
                  boxShadow: mode === "punch" ? "0 1px 4px rgba(216,144,64,0.35)" : "none",
                  transition: "all 0.15s ease",
                }}
              >
                Quick Punch-In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "pos"}
                onClick={() => switchMode("pos")}
                style={{
                  padding: "0.45rem 0.95rem",
                  borderRadius: "0.48rem",
                  border: "none",
                  fontWeight: 700,
                  fontSize: "0.8rem",
                  cursor: "pointer",
                  backgroundColor: mode === "pos" ? oystaTheme.colors.navy[900] : "transparent",
                  color: mode === "pos" ? "#FFFFFF" : oystaTheme.colors.navy[900],
                  boxShadow: mode === "pos" ? "0 1px 4px rgba(30,27,75,0.28)" : "none",
                  transition: "all 0.15s ease",
                }}
              >
                POS Close Table
              </button>
            </div>
          </div>
        </header>

        {/* Feedback banners */}
        {msg && (
          <div
            role="status"
            style={{
              padding: "0.78rem 1rem",
              borderRadius: "0.7rem",
              backgroundColor: "#ECFDF5",
              border: "1px solid #86EFAC",
              color: "#166534",
              fontWeight: 600,
              fontSize: "0.86rem",
            }}
          >
            {msg}
          </div>
        )}
        {err && (
          <div
            role="alert"
            style={{
              padding: "0.78rem 1rem",
              borderRadius: "0.7rem",
              backgroundColor: "#FEF2F2",
              border: "1px solid #FCA5A5",
              color: "#991B1B",
              fontWeight: 600,
              fontSize: "0.86rem",
            }}
          >
            {err}
          </div>
        )}

        {loading ? (
          <PageLoader label="Loading departments, dishes, drinks & sales history..." />
        ) : mode === "punch" ? (
          <>
            {/* Sleek Uniform Shift Controls Bar */}
            <section
              style={{
                backgroundColor: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "0.85rem",
                boxShadow: "0 1px 3px rgba(15,23,42,0.04)",
                overflow: "visible",
              }}
            >
              <div
                style={{
                  padding: "0.9rem 1.05rem",
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 160px), 1fr))",
                  gap: "0.75rem",
                  alignItems: "end",
                }}
              >
                {outlets.length <= 1 && selectedOutlet ? (
                  <div style={{ display: "grid", gap: "0.3rem" }}>
                    <span
                      style={{
                        fontSize: "0.68rem",
                        fontWeight: 800,
                        color: "#64748B",
                        textTransform: "uppercase",
                        letterSpacing: "0.05em",
                      }}
                    >
                      Department / Outlet
                    </span>
                    <div
                      style={{
                        height: "40px",
                        padding: "0 0.75rem",
                        borderRadius: "0.5rem",
                        backgroundColor: "#F8FAFC",
                        color: oystaTheme.colors.navy[900],
                        fontWeight: 700,
                        fontSize: "0.84rem",
                        border: "1px solid #E2E8F0",
                        display: "flex",
                        alignItems: "center",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {selectedOutlet.name} ({selectedOutlet.code})
                    </div>
                  </div>
                ) : (
                  <label style={{ display: "grid", gap: "0.3rem" }}>
                    <span
                      style={{
                        fontSize: "0.68rem",
                        fontWeight: 800,
                        color: "#64748B",
                        textTransform: "uppercase",
                        letterSpacing: "0.05em",
                      }}
                    >
                      Department / Outlet
                    </span>
                    <SearchableSelect
                      value={outletId}
                      onChange={selectOutlet}
                      options={[
                        {
                          value: "ALL",
                          label: "All Departments (Auto-route)",
                          keywords: "all departments outlets everything",
                        },
                        ...outlets.map((o) => ({
                          value: o.id,
                          label: `${o.name} (${o.code})`,
                          keywords: `${o.code} ${o.name}`,
                        })),
                      ]}
                    />
                  </label>
                )}

                <div style={{ display: "grid", gap: "0.3rem" }}>
                  <span
                    style={{
                      fontSize: "0.68rem",
                      fontWeight: 800,
                      color: "#64748B",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Deduct Stock From
                  </span>
                  {isAllDepartments ? (
                    <div
                      style={{
                        height: "40px",
                        padding: "0 0.75rem",
                        borderRadius: "0.5rem",
                        backgroundColor: "#F8FAFC",
                        color: "#475569",
                        fontWeight: 600,
                        fontSize: "0.82rem",
                        border: "1px solid #E2E8F0",
                        display: "flex",
                        alignItems: "center",
                      }}
                    >
                      Auto-matched per department
                    </div>
                  ) : deductLocations.length === 1 && deductLocations[0]?.id === locationId ? (
                    <div
                      style={{
                        height: "40px",
                        padding: "0 0.75rem",
                        borderRadius: "0.5rem",
                        backgroundColor: "#F8FAFC",
                        color: oystaTheme.colors.navy[900],
                        fontWeight: 700,
                        fontSize: "0.84rem",
                        border: "1px solid #E2E8F0",
                        display: "flex",
                        alignItems: "center",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {deductLocations[0].name} ({deductLocations[0].code})
                    </div>
                  ) : (
                    <SearchableSelect
                      value={locationId}
                      onChange={setLocationId}
                      placeholder="Select kitchen / bar..."
                      searchPlaceholder="Search location..."
                      options={deductLocations.map((loc) => ({
                        value: loc.id,
                        label: `${loc.name} (${loc.code})`,
                        keywords: `${loc.code} ${loc.name}`,
                      }))}
                    />
                  )}
                </div>

                <label style={{ display: "grid", gap: "0.3rem" }}>
                  <span
                    style={{
                      fontSize: "0.68rem",
                      fontWeight: 800,
                      color: "#64748B",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Business Date
                  </span>
                  <input
                    type="date"
                    value={businessDate}
                    onChange={(e) => setBusinessDate(e.target.value)}
                    style={{
                      height: "40px",
                      padding: "0 0.7rem",
                      border: "1px solid #CBD5E1",
                      borderRadius: "0.5rem",
                      fontSize: "0.84rem",
                      color: oystaTheme.colors.navy[900],
                      fontWeight: 600,
                      backgroundColor: "#FFFFFF",
                    }}
                  />
                </label>

                <div style={{ display: "grid", gap: "0.3rem" }}>
                  <span
                    style={{
                      fontSize: "0.68rem",
                      fontWeight: 800,
                      color: "#64748B",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Shift
                  </span>
                  <div
                    style={{
                      height: "40px",
                      display: "flex",
                      backgroundColor: "#F1F5F9",
                      border: "1px solid #E2E8F0",
                      borderRadius: "0.5rem",
                      padding: "0.2rem",
                      gap: "0.2rem",
                    }}
                  >
                    {(["AM", "PM", "ALL"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setShift(s)}
                        style={{
                          flex: 1,
                          borderRadius: "0.38rem",
                          border: "none",
                          backgroundColor: shift === s ? oystaTheme.colors.navy[900] : "transparent",
                          color: shift === s ? "#FFFFFF" : "#475569",
                          fontWeight: 700,
                          fontSize: "0.78rem",
                          cursor: "pointer",
                        }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                <label style={{ display: "grid", gap: "0.3rem" }}>
                  <span
                    style={{
                      fontSize: "0.68rem",
                      fontWeight: 800,
                      color: "#64748B",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Shift Ref (Optional)
                  </span>
                  <input
                    placeholder="Auto-generated"
                    value={reportRef}
                    onChange={(e) => setReportRef(e.target.value)}
                    style={{
                      height: "40px",
                      padding: "0 0.7rem",
                      border: "1px solid #CBD5E1",
                      borderRadius: "0.5rem",
                      fontSize: "0.84rem",
                      backgroundColor: "#FFFFFF",
                    }}
                  />
                </label>
              </div>

              <div
                style={{
                  borderTop: "1px solid #F1F5F9",
                  backgroundColor: "#FAFCFF",
                  padding: "0.55rem 1.05rem",
                  borderRadius: "0 0 0.85rem 0.85rem",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                }}
              >
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.45rem",
                    fontSize: "0.8rem",
                    fontWeight: 600,
                    color: "#334155",
                  }}
                >
                  <span
                    style={{
                      width: "8px",
                      height: "8px",
                      borderRadius: "999px",
                      backgroundColor: "#16A34A",
                      display: "inline-block",
                    }}
                  />
                  Sub-store 3 stock check &amp; auto-deduction enforced — out-of-stock items are blocked until restocked.
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                  <span
                    style={{
                      padding: "0.14rem 0.55rem",
                      borderRadius: "999px",
                      fontSize: "0.7rem",
                      fontWeight: 800,
                      backgroundColor: "#DCFCE7",
                      color: "#166534",
                    }}
                  >
                    Strict Stock Lock ON
                  </span>
                  <Link
                    href="/ops/requisitions"
                    style={{
                      fontSize: "0.78rem",
                      fontWeight: 700,
                      color: oystaTheme.colors.navy[900],
                      textDecoration: "none",
                    }}
                  >
                    View Store Requests →
                  </Link>
                </div>
              </div>
            </section>

            {/* Department / Outlet Pills (Admins & Multi-Outlet Managers) */}
            {outlets.length > 1 && (
              <section className="oysta-pill-strip" style={{ alignItems: "center" }}>
                <span style={{ fontSize: "0.7rem", fontWeight: 800, color: "#64748B", textTransform: "uppercase", letterSpacing: "0.05em", marginRight: "0.2rem", flex: "0 0 auto" }}>
                  Departments:
                </span>
                <button
                  type="button"
                  onClick={() => selectOutlet("ALL")}
                  style={{
                    padding: "0.4rem 0.85rem",
                    borderRadius: "999px",
                    border: isAllDepartments ? "none" : "1px solid #CBD5E1",
                    backgroundColor: isAllDepartments ? oystaTheme.colors.orange[500] : "#FFFFFF",
                    color: isAllDepartments ? "#FFFFFF" : oystaTheme.colors.navy[900],
                    fontSize: "0.78rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  All ({fmtInt(outletCounts.totalAll)})
                </button>
                {outlets.map((o) => {
                  const active = outletId === o.id;
                  const count = outletCounts.byOutlet.get(o.id) ?? 0;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => selectOutlet(o.id)}
                      style={{
                        padding: "0.4rem 0.85rem",
                        borderRadius: "999px",
                        border: active ? "none" : "1px solid #CBD5E1",
                        backgroundColor: active ? oystaTheme.colors.orange[500] : "#FFFFFF",
                        color: active ? "#FFFFFF" : oystaTheme.colors.navy[900],
                        fontSize: "0.78rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {o.name} ({fmtInt(count)})
                    </button>
                  );
                })}
              </section>
            )}

            {/* Unified Search & Category Filter Card */}
            <section
              style={{
                backgroundColor: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "0.85rem",
                padding: "0.85rem 1rem",
                display: "grid",
                gap: "0.75rem",
                boxShadow: "0 1px 3px rgba(15,23,42,0.03)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
                <div style={{ position: "relative", flex: "1 1 180px", minWidth: 0 }}>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#94A3B8"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{
                      position: "absolute",
                      left: "0.75rem",
                      top: "50%",
                      transform: "translateY(-50%)",
                      width: "16px",
                      height: "16px",
                      pointerEvents: "none",
                    }}
                  >
                    <circle cx="11" cy="11" r="8" />
                    <path d="m21 21-4.3-4.3" />
                  </svg>
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      isBarMode
                        ? "Search cocktails, mocktails, beer, wine, spirits..."
                        : "Search dishes, cocktails, drinks, packs, or department..."
                    }
                    style={{
                      width: "100%",
                      height: "40px",
                      padding: searchQuery ? "0 3.8rem 0 2.3rem" : "0 0.85rem 0 2.3rem",
                      borderRadius: "0.55rem",
                      border: "1px solid #CBD5E1",
                      backgroundColor: "#F8FAFC",
                      fontSize: "0.88rem",
                      color: oystaTheme.colors.navy[900],
                    }}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      style={{
                        position: "absolute",
                        right: "0.55rem",
                        top: "50%",
                        transform: "translateY(-50%)",
                        border: "none",
                        background: "#E2E8F0",
                        color: "#334155",
                        fontSize: "0.72rem",
                        fontWeight: 700,
                        padding: "0.2rem 0.45rem",
                        borderRadius: "0.35rem",
                        cursor: "pointer",
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div
                  role="group"
                  aria-label="Filter by stock availability"
                  style={{
                    display: "inline-flex",
                    backgroundColor: "#F1F5F9",
                    border: "1px solid #E2E8F0",
                    padding: "0.18rem",
                    borderRadius: "0.55rem",
                    gap: "0.16rem",
                  }}
                >
                  {(
                    [
                      { key: "ALL", label: "All" },
                      { key: "IN_STOCK", label: "In Stock" },
                      { key: "OUT_OF_STOCK", label: `Out of Stock (${fmtInt(outOfStockPunchItems.length)})` },
                    ] as const
                  ).map((opt) => {
                    const active = stockFilter === opt.key;
                    const isOos = opt.key === "OUT_OF_STOCK" && outOfStockPunchItems.length > 0;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setStockFilter(opt.key)}
                        style={{
                          padding: "0.35rem 0.65rem",
                          borderRadius: "0.42rem",
                          border: "none",
                          fontSize: "0.75rem",
                          fontWeight: 700,
                          cursor: "pointer",
                          whiteSpace: "nowrap",
                          backgroundColor: active
                            ? isOos
                              ? "#DC2626"
                              : oystaTheme.colors.navy[900]
                            : "transparent",
                          color: active ? "#FFFFFF" : isOos ? "#B91C1C" : "#475569",
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {totalUniqueMissingCount > 0 && (
                  <button
                    type="button"
                    disabled={requestingKey === "ALL_OOS"}
                    onClick={() => void requestAllOutOfStock()}
                    style={{
                      height: "36px",
                      padding: "0 0.85rem",
                      borderRadius: "0.5rem",
                      border: "1px solid #DC2626",
                      backgroundColor: "#FEF2F2",
                      color: "#991B1B",
                      fontSize: "0.76rem",
                      fontWeight: 800,
                      cursor: requestingKey === "ALL_OOS" ? "wait" : "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {requestingKey === "ALL_OOS"
                      ? "Sending Request..."
                      : `Request All Out-of-Stock (${fmtInt(totalUniqueMissingCount)} item${totalUniqueMissingCount === 1 ? "" : "s"})`}
                  </button>
                )}

                {ticketLines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedOnly((v) => !v)}
                    style={{
                      height: "40px",
                      padding: "0 0.9rem",
                      borderRadius: "0.55rem",
                      border: effectiveSelectedOnly
                        ? `1px solid ${oystaTheme.colors.orange[500]}`
                        : "1px solid #CBD5E1",
                      backgroundColor: effectiveSelectedOnly ? "#FFF7ED" : "#FFFFFF",
                      color: effectiveSelectedOnly ? "#C2410C" : oystaTheme.colors.navy[900],
                      fontSize: "0.8rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {effectiveSelectedOnly
                      ? `Showing Selected (${fmtInt(ticketLines.length)})`
                      : `Selected (${fmtInt(ticketLines.length)})`}
                  </button>
                )}

                <span style={{ fontSize: "0.78rem", color: "#64748B", fontWeight: 600, whiteSpace: "nowrap" }}>
                  {fmtInt(filteredPunchItems.length)} item(s)
                </span>
              </div>

              <div className="oysta-pill-strip" style={{ alignItems: "center" }}>
                {categoryCounts.map(({ key, count }) => {
                  const active = activeCategory === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setActiveCategory(key)}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.38rem",
                        padding: "0.38rem 0.72rem",
                        borderRadius: "999px",
                        border: active ? "1px solid transparent" : "1px solid #E2E8F0",
                        backgroundColor: active ? oystaTheme.colors.navy[900] : "#F8FAFC",
                        color: active ? "#FFFFFF" : "#334155",
                        fontSize: "0.77rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                        boxShadow: active ? "0 2px 6px rgba(30,27,75,0.18)" : "none",
                      }}
                    >
                      <span>{key === "ALL" ? (isBarMode ? "All Drinks" : "All Items") : key}</span>
                      <span
                        style={{
                          padding: "0.06rem 0.4rem",
                          borderRadius: "999px",
                          fontSize: "0.68rem",
                          fontWeight: 800,
                          backgroundColor: active ? "rgba(255,255,255,0.18)" : "#E2E8F0",
                          color: active ? "#FFFFFF" : "#475569",
                        }}
                      >
                        {fmtInt(count)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Main 2-Column Punch-In Layout */}
            <section className="oysta-sales-layout">
              {/* Left: Menu & Drink Grid */}
              <div style={{ minWidth: 0 }}>
                {filteredPunchItems.length === 0 ? (
                  <div
                    style={{
                      backgroundColor: "#FFFFFF",
                      border: "1px solid #E2E8F0",
                      borderRadius: "0.85rem",
                      padding: "2.5rem 1.25rem",
                      textAlign: "center",
                      color: "#64748B",
                      fontSize: "0.9rem",
                    }}
                  >
                    No items match this department or search filter.
                  </div>
                ) : (
                  <div className="oysta-sales-card-grid">
                    {filteredPunchItems.map((item) => {
                      const qty = cartQty[item.variantId] ?? 0;
                      const isSelected = qty > 0;
                      const stockState = getLiveStockState(item);
                      const isOos = stockState.isOutOfStock;
                      const cardLocId =
                        item.stockLocationId ??
                        (outletId !== "ALL" && locationId ? locationId : findLocationForOutlet(item.outletId)?.id ?? null);
                      const allMissingRequested =
                        item.missingIngredients.length > 0 &&
                        item.missingIngredients.every((m) => Boolean(requestedByItemId[m.itemId]));
                      const firstReqInfo =
                        item.missingIngredients.map((m) => requestedByItemId[m.itemId]).find(Boolean) ?? null;
                      const addDisabled = stockState.remainingCanAdd === 0;
                      const canRequestMoreFromCard =
                        !isOos &&
                        stockState.remainingCanAdd === 0 &&
                        Boolean(stockState.limitingIngredient) &&
                        Boolean(cardLocId);

                      return (
                        <article
                          key={item.variantId}
                          style={{
                            backgroundColor: isOos ? "#FFFBFB" : isSelected ? "#FFFDF5" : "#FFFFFF",
                            border: isOos
                              ? "1px solid #FCA5A5"
                              : isSelected
                                ? `2px solid ${oystaTheme.colors.orange[500]}`
                                : "1px solid #E2E8F0",
                            borderRadius: "0.85rem",
                            padding: "0.95rem",
                            display: "flex",
                            flexDirection: "column",
                            justifyContent: "space-between",
                            gap: "0.75rem",
                            boxShadow: isSelected
                              ? "0 8px 18px rgba(216, 144, 64, 0.14)"
                              : "0 1px 3px rgba(15,23,42,0.04)",
                            transition: "box-shadow 0.15s ease, border-color 0.15s ease",
                          }}
                        >
                          <div style={{ display: "grid", gap: "0.42rem" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", flexWrap: "wrap" }}>
                                <span
                                  style={{
                                    fontSize: "0.66rem",
                                    fontWeight: 700,
                                    padding: "0.14rem 0.5rem",
                                    borderRadius: "999px",
                                    backgroundColor: "#EEF2FF",
                                    color: oystaTheme.colors.navy[800],
                                  }}
                                >
                                  {item.category}
                                </span>
                                {(outlets.length > 1 || item.inheritedFromParent) && item.outletCode && (
                                  <span
                                    style={{
                                      fontSize: "0.63rem",
                                      fontWeight: 700,
                                      padding: "0.12rem 0.4rem",
                                      borderRadius: "999px",
                                      backgroundColor: item.outletCode === "HOOCH" ? "#FEF3C7" : "#F1F5F9",
                                      color: item.outletCode === "HOOCH" ? "#92400E" : "#475569",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {item.outletCode}
                                  </span>
                                )}
                              </div>
                              {isOos ? (
                                <span
                                  style={{
                                    fontSize: "0.64rem",
                                    fontWeight: 800,
                                    padding: "0.14rem 0.48rem",
                                    borderRadius: "999px",
                                    backgroundColor: "#FEE2E2",
                                    color: "#991B1B",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  Out of Stock
                                </span>
                              ) : isSelected ? (
                                <span
                                  style={{
                                    fontSize: "0.68rem",
                                    fontWeight: 800,
                                    padding: "0.12rem 0.48rem",
                                    borderRadius: "999px",
                                    backgroundColor: oystaTheme.colors.orange[500],
                                    color: "#FFFFFF",
                                    fontVariantNumeric: "tabular-nums",
                                  }}
                                >
                                  {qty}×
                                </span>
                              ) : item.availableServings !== null ? (
                                <span
                                  style={{
                                    fontSize: "0.64rem",
                                    fontWeight: 800,
                                    padding: "0.12rem 0.45rem",
                                    borderRadius: "999px",
                                    backgroundColor:
                                      stockState.remainingCanAdd === 0
                                        ? "#FEE2E2"
                                        : (stockState.remainingCanAdd ?? item.availableServings) <= 5
                                          ? "#FEF3C7"
                                          : "#DCFCE7",
                                    color:
                                      stockState.remainingCanAdd === 0
                                        ? "#991B1B"
                                        : (stockState.remainingCanAdd ?? item.availableServings) <= 5
                                          ? "#92400E"
                                          : "#166534",
                                    fontVariantNumeric: "tabular-nums",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {stockState.remainingCanAdd === 0
                                    ? "0 more"
                                    : `${fmtInt(stockState.remainingCanAdd ?? item.availableServings)} left`}
                                </span>
                              ) : null}
                            </div>

                            <div
                              style={{
                                fontWeight: 800,
                                color: isOos ? "#7F1D1D" : "#0F172A",
                                fontSize: "0.96rem",
                                lineHeight: 1.28,
                              }}
                            >
                              {item.productName}
                            </div>

                            {item.variantName !== "Standard" && (
                              <span
                                style={{
                                  justifySelf: "start",
                                  fontSize: "0.7rem",
                                  fontWeight: 700,
                                  padding: "0.12rem 0.45rem",
                                  borderRadius: "0.35rem",
                                  backgroundColor: "#FEF3C7",
                                  color: "#92400E",
                                }}
                              >
                                {item.variantName}
                              </span>
                            )}

                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem", paddingTop: "0.1rem" }}>
                              {item.netPrice > 0 ? (
                                <span
                                  style={{
                                    fontWeight: 800,
                                    color: isOos ? "#64748B" : "#047857",
                                    fontSize: "1rem",
                                    fontVariantNumeric: "tabular-nums",
                                  }}
                                >
                                  {fmtGhs(item.netPrice)}
                                </span>
                              ) : (
                                <span
                                  style={{
                                    fontSize: "0.7rem",
                                    fontWeight: 700,
                                    padding: "0.12rem 0.45rem",
                                    borderRadius: "0.35rem",
                                    backgroundColor: "#FEE2E2",
                                    color: "#991B1B",
                                  }}
                                >
                                  Price not set
                                </span>
                              )}

                              {(item.recipeLineCount > 0 ||
                                item.missingIngredients.length > 0 ||
                                item.requiredIngredients.length > 0) && (
                                <button
                                  type="button"
                                  title="View ingredients and Sub-store 3 stock status"
                                  onClick={() => setIngredientsModalVariantId(item.variantId)}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "0.24rem",
                                    border: isOos ? "1px solid #FECACA" : "1px solid #E2E8F0",
                                    background: isOos ? "#FEE2E2" : "#F1F5F9",
                                    color: isOos ? "#991B1B" : "#475569",
                                    borderRadius: "999px",
                                    padding: "0.18rem 0.54rem",
                                    fontSize: "0.68rem",
                                    fontWeight: 700,
                                    cursor: "pointer",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  <span>
                                    {item.recipeLineCount > 0
                                      ? `${fmtInt(item.recipeLineCount)} ingredients`
                                      : isOos && item.missingIngredients.length > 0
                                        ? `${fmtInt(item.missingIngredients.length)} missing`
                                        : `${fmtInt(item.requiredIngredients.length)} ingredients`}
                                  </span>
                                  <span aria-hidden="true" style={{ fontSize: "0.72rem", lineHeight: 1 }}>
                                    ›
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Out-of-stock cards block punch-in completely and show immediate Request Stock Now */}
                          {isOos ? (
                            <div style={{ display: "grid", gap: "0.35rem" }}>
                              {allMissingRequested && firstReqInfo ? (
                                <div
                                  style={{
                                    width: "100%",
                                    minHeight: "38px",
                                    padding: "0.35rem 0.6rem",
                                    borderRadius: "0.55rem",
                                    border: "1px solid #86EFAC",
                                    backgroundColor: "#ECFDF5",
                                    color: "#166534",
                                    fontSize: "0.74rem",
                                    fontWeight: 800,
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    gap: "0.4rem",
                                  }}
                                >
                                  <span>Requested · {firstReqInfo.reqNumber}</span>
                                  {cardLocId && (
                                    <button
                                      type="button"
                                      disabled={requestingKey === item.variantId}
                                      onClick={() =>
                                        void requestMissingIngredients(
                                          cardLocId,
                                          item.missingIngredients,
                                          item.productName,
                                          item.variantId,
                                        )
                                      }
                                      style={{
                                        border: "none",
                                        background: "transparent",
                                        color: "#15803D",
                                        fontSize: "0.68rem",
                                        fontWeight: 800,
                                        textDecoration: "underline",
                                        cursor: "pointer",
                                        padding: 0,
                                      }}
                                    >
                                      Again
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={!cardLocId || item.missingIngredients.length === 0 || requestingKey === item.variantId}
                                  onClick={() => {
                                    if (!cardLocId) return;
                                    void requestMissingIngredients(
                                      cardLocId,
                                      item.missingIngredients,
                                      item.productName,
                                      item.variantId,
                                    );
                                  }}
                                  style={{
                                    width: "100%",
                                    height: "38px",
                                    borderRadius: "0.55rem",
                                    border: "1px solid #DC2626",
                                    backgroundColor: "#FEF2F2",
                                    color: "#991B1B",
                                    fontSize: "0.81rem",
                                    fontWeight: 800,
                                    cursor:
                                      !cardLocId || requestingKey === item.variantId ? "not-allowed" : "pointer",
                                  }}
                                >
                                  {requestingKey === item.variantId
                                    ? "Requesting..."
                                    : "Request Stock Now"}
                                </button>
                              )}
                            </div>
                          ) : qty === 0 ? (
                            <div style={{ display: "grid", gap: "0.3rem" }}>
                              <button
                                type="button"
                                disabled={addDisabled}
                                aria-label={`Add one ${item.productName}`}
                                onClick={() => setItemQty(item.variantId, 1)}
                                style={{
                                  width: "100%",
                                  height: "38px",
                                  borderRadius: "0.55rem",
                                  border: addDisabled ? "1px solid #CBD5E1" : "1px solid #FDBA74",
                                  backgroundColor: addDisabled ? "#F1F5F9" : "#FFF7ED",
                                  color: addDisabled ? "#94A3B8" : "#C2410C",
                                  fontSize: "0.84rem",
                                  fontWeight: 800,
                                  cursor: addDisabled ? "not-allowed" : "pointer",
                                  letterSpacing: "0.01em",
                                }}
                              >
                                {addDisabled ? "Stock Reserved in Ticket" : "+ Add"}
                              </button>
                              {canRequestMoreFromCard && stockState.limitingIngredient && cardLocId && (
                                <button
                                  type="button"
                                  disabled={requestingKey === `MORE-${item.variantId}`}
                                  onClick={() =>
                                    void requestMissingIngredients(
                                      cardLocId,
                                      [
                                        {
                                          itemId: stockState.limitingIngredient!.itemId,
                                          itemName: stockState.limitingIngredient!.itemName,
                                          baseUnit: stockState.limitingIngredient!.baseUnit,
                                          requiredPerServing: stockState.limitingIngredient!.qtyPerServing,
                                        },
                                      ],
                                      `${item.productName} (running out in ticket)`,
                                      `MORE-${item.variantId}`,
                                    )
                                  }
                                  style={{
                                    border: "none",
                                    background: "transparent",
                                    color: "#B91C1C",
                                    fontSize: "0.7rem",
                                    fontWeight: 700,
                                    cursor: "pointer",
                                    textDecoration: "underline",
                                    padding: "0.1rem 0",
                                  }}
                                >
                                  Max stock in ticket · Request More {stockState.limitingIngredient.itemName}
                                </button>
                              )}
                            </div>
                          ) : (
                            <div style={{ display: "grid", gap: "0.3rem" }}>
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  height: "38px",
                                  borderRadius: "0.55rem",
                                  border: `1px solid ${oystaTheme.colors.orange[500]}`,
                                  overflow: "hidden",
                                  backgroundColor: "#FFFFFF",
                                }}
                              >
                                <button
                                  type="button"
                                  aria-label={`Remove one ${item.productName}`}
                                  onClick={() => setItemQty(item.variantId, qty - 1)}
                                  style={{
                                    width: "40px",
                                    height: "100%",
                                    border: "none",
                                    borderRight: "1px solid #FED7AA",
                                    backgroundColor: "#FFF7ED",
                                    color: "#C2410C",
                                    fontSize: "1.15rem",
                                    fontWeight: 800,
                                    cursor: "pointer",
                                  }}
                                >
                                  −
                                </button>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  max={stockState.maxTotalQty ?? undefined}
                                  aria-label={`Quantity sold for ${item.productName} ${item.variantName}`}
                                  value={qty}
                                  onChange={(e) => {
                                    const parsed = parseInt(e.target.value, 10);
                                    setItemQty(item.variantId, Number.isFinite(parsed) ? parsed : 0);
                                  }}
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    height: "100%",
                                    textAlign: "center",
                                    border: "none",
                                    fontWeight: 800,
                                    fontSize: "0.95rem",
                                    color: oystaTheme.colors.navy[900],
                                    backgroundColor: "#FFFFFF",
                                    outline: "none",
                                  }}
                                />
                                <button
                                  type="button"
                                  disabled={addDisabled}
                                  aria-label={`Add one ${item.productName}`}
                                  onClick={() => setItemQty(item.variantId, qty + 1)}
                                  style={{
                                    width: "40px",
                                    height: "100%",
                                    border: "none",
                                    backgroundColor: addDisabled ? "#CBD5E1" : oystaTheme.colors.orange[500],
                                    color: addDisabled ? "#64748B" : "#FFFFFF",
                                    fontSize: "1.15rem",
                                    fontWeight: 800,
                                    cursor: addDisabled ? "not-allowed" : "pointer",
                                  }}
                                >
                                  +
                                </button>
                              </div>
                              {canRequestMoreFromCard && stockState.limitingIngredient && cardLocId && (
                                <button
                                  type="button"
                                  disabled={requestingKey === `MORE-${item.variantId}`}
                                  onClick={() =>
                                    void requestMissingIngredients(
                                      cardLocId,
                                      [
                                        {
                                          itemId: stockState.limitingIngredient!.itemId,
                                          itemName: stockState.limitingIngredient!.itemName,
                                          baseUnit: stockState.limitingIngredient!.baseUnit,
                                          requiredPerServing: stockState.limitingIngredient!.qtyPerServing,
                                        },
                                      ],
                                      `${item.productName} (max stock reached)`,
                                      `MORE-${item.variantId}`,
                                    )
                                  }
                                  style={{
                                    border: "none",
                                    background: "transparent",
                                    color: "#B91C1C",
                                    fontSize: "0.69rem",
                                    fontWeight: 700,
                                    cursor: "pointer",
                                    textDecoration: "underline",
                                    padding: "0.08rem 0",
                                  }}
                                >
                                  Max stock in ticket · Request More
                                </button>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Right: Sticky POS Order Ticket */}
              <aside
                id="oysta-order-ticket"
                className="oysta-sales-ticket"
                style={{
                  backgroundColor: "#FFFFFF",
                  border: "1px solid #CBD5E1",
                  borderRadius: "0.9rem",
                  overflow: "hidden",
                  display: "grid",
                  boxShadow: "0 10px 25px rgba(15,23,42,0.08)",
                }}
              >
                {/* Ticket Header Bar */}
                <div
                  style={{
                    backgroundColor: oystaTheme.colors.navy[900],
                    color: "#FFFFFF",
                    padding: "0.85rem 1.05rem",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "0.5rem",
                    minWidth: 0,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
                    <h2 style={{ margin: 0, fontSize: "0.96rem", fontWeight: 800, color: "#FFFFFF", whiteSpace: "nowrap" }}>
                      Shift Order Ticket
                    </h2>
                    <span
                      style={{
                        padding: "0.1rem 0.5rem",
                        borderRadius: "999px",
                        backgroundColor: oystaTheme.colors.gold[500],
                        color: oystaTheme.colors.navy[900],
                        fontSize: "0.72rem",
                        fontWeight: 800,
                        fontVariantNumeric: "tabular-nums",
                        flexShrink: 0,
                      }}
                    >
                      {fmtInt(ticketTotalUnits)}
                    </span>
                  </div>

                  {ticketLines.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setCartQty({});
                        setSelectedOnly(false);
                        setInsufficientStockError(null);
                      }}
                      style={{
                        border: "1px solid rgba(255,255,255,0.28)",
                        background: "transparent",
                        color: "#FCA5A5",
                        fontSize: "0.72rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        padding: "0.2rem 0.55rem",
                        borderRadius: "0.35rem",
                        flexShrink: 0,
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Ticket Body */}
                <div style={{ padding: "1rem 1.05rem", display: "grid", gap: "0.85rem" }}>
                  {ticketLines.length === 0 ? (
                    <div
                      style={{
                        backgroundColor: "#F8FAFC",
                        border: "1px dashed #CBD5E1",
                        borderRadius: "0.7rem",
                        padding: "1.4rem 1rem",
                        textAlign: "center",
                        display: "grid",
                        gap: "0.4rem",
                        justifyItems: "center",
                      }}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#94A3B8"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        style={{ width: "26px", height: "26px" }}
                      >
                        <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
                        <path d="M8 7h8" />
                        <path d="M8 11h8" />
                        <path d="M8 15h5" />
                      </svg>
                      <div style={{ fontSize: "0.85rem", fontWeight: 700, color: "#334155" }}>
                        Order ticket is empty
                      </div>
                      <p style={{ margin: 0, fontSize: "0.76rem", color: "#64748B", lineHeight: 1.4 }}>
                        Tap <strong>+ Add</strong> on any {isBarMode ? "drink" : "dish or drink"} to start building this shift&apos;s punch-in.
                      </p>
                    </div>
                  ) : (
                    <div style={{ display: "grid", gap: "0.55rem", maxHeight: "340px", overflowY: "auto", paddingRight: "0.15rem" }}>
                      {ticketLines.map(({ item, qty, subtotal }) => {
                        const lineStockState = getLiveStockState(item);
                        const linePlusDisabled = lineStockState.remainingCanAdd === 0;
                        return (
                        <div
                          key={item.variantId}
                          style={{
                            backgroundColor: "#F8FAFC",
                            border: "1px solid #E2E8F0",
                            borderRadius: "0.6rem",
                            padding: "0.6rem 0.7rem",
                            display: "grid",
                            gap: "0.35rem",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.4rem" }}>
                            <div style={{ minWidth: 0 }}>
                              <div
                                style={{
                                  fontWeight: 700,
                                  color: oystaTheme.colors.navy[900],
                                  fontSize: "0.83rem",
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "0.35rem",
                                  flexWrap: "wrap",
                                }}
                              >
                                <span>{item.productName}</span>
                                {outlets.length > 1 && item.outletCode && (
                                  <span
                                    style={{
                                      fontSize: "0.6rem",
                                      fontWeight: 700,
                                      padding: "0.08rem 0.35rem",
                                      borderRadius: "999px",
                                      backgroundColor: "#E2E8F0",
                                      color: "#334155",
                                    }}
                                  >
                                    {item.outletCode}
                                  </span>
                                )}
                              </div>
                              {item.variantName !== "Standard" && (
                                <div style={{ fontSize: "0.7rem", color: "#64748B" }}>{item.variantName}</div>
                              )}
                            </div>
                            <button
                              type="button"
                              aria-label={`Remove ${item.productName}`}
                              onClick={() => setItemQty(item.variantId, 0)}
                              style={{
                                border: "none",
                                background: "none",
                                color: "#94A3B8",
                                fontWeight: 800,
                                cursor: "pointer",
                                fontSize: "0.95rem",
                                padding: "0 0.2rem",
                              }}
                            >
                              ×
                            </button>
                          </div>

                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                              <div
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  border: "1px solid #CBD5E1",
                                  borderRadius: "0.4rem",
                                  overflow: "hidden",
                                  backgroundColor: "#FFFFFF",
                                  height: "26px",
                                }}
                              >
                                <button
                                  type="button"
                                  onClick={() => setItemQty(item.variantId, qty - 1)}
                                  style={{
                                    width: "24px",
                                    height: "100%",
                                    border: "none",
                                    borderRight: "1px solid #E2E8F0",
                                    backgroundColor: "#F8FAFC",
                                    fontWeight: 800,
                                    cursor: "pointer",
                                  }}
                                >
                                  −
                                </button>
                                <span style={{ minWidth: "24px", textAlign: "center", fontWeight: 800, fontSize: "0.8rem" }}>
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  disabled={linePlusDisabled}
                                  onClick={() => setItemQty(item.variantId, qty + 1)}
                                  style={{
                                    width: "24px",
                                    height: "100%",
                                    border: "none",
                                    backgroundColor: linePlusDisabled ? "#CBD5E1" : oystaTheme.colors.navy[900],
                                    color: linePlusDisabled ? "#64748B" : "#FFFFFF",
                                    fontWeight: 800,
                                    cursor: linePlusDisabled ? "not-allowed" : "pointer",
                                  }}
                                >
                                  +
                                </button>
                              </div>
                              <span style={{ fontSize: "0.72rem", color: "#64748B" }}>
                                × {fmtGhs(item.netPrice)}
                              </span>
                            </div>
                            <span style={{ fontWeight: 800, fontSize: "0.85rem", color: oystaTheme.colors.navy[900], fontVariantNumeric: "tabular-nums" }}>
                              {fmtGhs(subtotal)}
                            </span>
                          </div>
                        </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Dashed receipt totals */}
                  <div
                    style={{
                      borderTop: "1.5px dashed #CBD5E1",
                      paddingTop: "0.75rem",
                      display: "grid",
                      gap: "0.35rem",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.82rem", color: "#475569", fontWeight: 600 }}>
                      <span>{isBarMode ? "Drinks / Units" : "Items / Units"}</span>
                      <span style={{ fontVariantNumeric: "tabular-nums" }}>{fmtInt(ticketTotalUnits)}</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", fontSize: "1.12rem", color: oystaTheme.colors.navy[900], fontWeight: 800 }}>
                      <span>Total Sales</span>
                      <span style={{ fontVariantNumeric: "tabular-nums", color: "#047857" }}>
                        {fmtGhs(ticketTotalGhs)}
                      </span>
                    </div>
                  </div>

                  {insufficientStockError && (
                    <div
                      role="alert"
                      style={{
                        backgroundColor: "#FEF2F2",
                        border: "1px solid #FCA5A5",
                        borderRadius: "0.6rem",
                        padding: "0.7rem 0.8rem",
                        display: "grid",
                        gap: "0.55rem",
                      }}
                    >
                      <div style={{ fontSize: "0.78rem", color: "#991B1B", fontWeight: 800, lineHeight: 1.4 }}>
                        Sale Blocked — Out of Stock in Sub-store 3
                      </div>
                      <div style={{ fontSize: "0.75rem", color: "#7F1D1D", lineHeight: 1.4 }}>
                        {insufficientStockError.message}
                      </div>
                      {insufficientStockError.missingIngredients.length > 0 && (
                        <div style={{ display: "grid", gap: "0.2rem", fontSize: "0.72rem", color: "#991B1B", fontWeight: 600 }}>
                          {insufficientStockError.missingIngredients.map((m) => (
                            <div key={m.itemId}>
                              • {m.itemName}: have {fmtCompactQty(m.availableQty)} {m.baseUnit}
                              {m.requiredQty ? `, need ${fmtCompactQty(m.requiredQty)} ${m.baseUnit}` : ""}
                              {m.shortageQty ? ` (short ${fmtCompactQty(m.shortageQty)} ${m.baseUnit})` : ""}
                            </div>
                          ))}
                        </div>
                      )}
                      {insufficientStockError.locationId && insufficientStockError.missingIngredients.length > 0 && (
                        <button
                          type="button"
                          disabled={requestingKey === "SERVER_ERR_REQ"}
                          onClick={() =>
                            void requestMissingIngredients(
                              insufficientStockError.locationId!,
                              insufficientStockError.missingIngredients,
                              "Blocked sale attempt",
                              "SERVER_ERR_REQ",
                            )
                          }
                          style={{
                            padding: "0.55rem 0.8rem",
                            borderRadius: "0.45rem",
                            border: "1px solid #DC2626",
                            backgroundColor: "#FFFFFF",
                            color: "#991B1B",
                            fontSize: "0.8rem",
                            fontWeight: 800,
                            cursor: requestingKey === "SERVER_ERR_REQ" ? "wait" : "pointer",
                          }}
                        >
                          {requestingKey === "SERVER_ERR_REQ"
                            ? "Sending Request..."
                            : "Request Missing Stock Now"}
                        </button>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={submitting || ticketLines.length === 0}
                    onClick={() => void submitPunchIn()}
                    style={{
                      padding: "0.88rem 1rem",
                      borderRadius: "0.65rem",
                      border: "none",
                      backgroundColor: ticketLines.length === 0 ? "#CBD5E1" : oystaTheme.colors.orange[500],
                      color: ticketLines.length === 0 ? "#64748B" : "#FFFFFF",
                      fontSize: "0.94rem",
                      fontWeight: 800,
                      cursor: submitting || ticketLines.length === 0 ? "not-allowed" : "pointer",
                      boxShadow: ticketLines.length === 0 ? "none" : "0 4px 12px rgba(216,144,64,0.35)",
                    }}
                  >
                    {submitting
                      ? "Recording Sales..."
                      : `${isBarMode ? "Post Bar Sales" : "Post Sales"} · ${fmtGhs(ticketTotalGhs)}`}
                  </button>
                </div>
              </aside>
            </section>

            {ticketLines.length > 0 && (
              <div
                className="oysta-mobile-ticket-bar"
                style={{
                  backgroundColor: oystaTheme.colors.navy[900],
                  color: "#FFFFFF",
                  borderRadius: "0.85rem",
                  padding: "0.65rem 0.9rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.75rem",
                  boxShadow: "0 12px 30px rgba(15,23,42,0.32)",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: "0.72rem", color: "#CBD5E1", fontWeight: 600 }}>
                    Ticket: {fmtInt(ticketTotalUnits)} item{ticketTotalUnits === 1 ? "" : "s"}
                  </div>
                  <div style={{ fontSize: "0.95rem", fontWeight: 800, color: "#FFFFFF", fontVariantNumeric: "tabular-nums" }}>
                    {fmtGhs(ticketTotalGhs)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    document.getElementById("oysta-order-ticket")?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                  style={{
                    padding: "0.52rem 0.9rem",
                    borderRadius: "0.5rem",
                    border: "none",
                    backgroundColor: oystaTheme.colors.orange[500],
                    color: "#FFFFFF",
                    fontSize: "0.8rem",
                    fontWeight: 800,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                >
                  Review &amp; Post ↓
                </button>
              </div>
            )}
          </>
        ) : (
          /* Classic POS Close Table */
          <form
            onSubmit={handlePosSubmit}
            style={{ backgroundColor: "#fff", padding: "1.1rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", display: "grid", gap: "0.9rem" }}
          >
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 160px), 1fr))", gap: "0.75rem", alignItems: "end" }}>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Outlet</span>
                <SearchableSelect
                  value={outletId === "ALL" ? outlets[0]?.id ?? "" : outletId}
                  onChange={(v) => {
                    selectOutlet(v);
                    setLines([{ variantId: "", quantitySold: "1", netRevenue: "0.00" }]);
                  }}
                  options={outlets.map((o) => ({ value: o.id, label: `${o.name} (${o.code})`, keywords: `${o.code} ${o.name}` }))}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Deduct Stock From</span>
                <SearchableSelect
                  value={locationId}
                  onChange={setLocationId}
                  placeholder="Select kitchen / bar..."
                  searchPlaceholder="Search location..."
                  options={deductLocations.map((loc) => ({
                    value: loc.id,
                    label: `${loc.name} (${loc.code})`,
                    keywords: `${loc.code} ${loc.name}`,
                  }))}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Business Date</span>
                <input type="date" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} required style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }} />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>POS Report Ref</span>
                <input placeholder="e.g. POS-20261219-PM" value={reportRef} onChange={(e) => setReportRef(e.target.value)} required style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }} />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Shift</span>
                <SearchableSelect
                  value={shift}
                  onChange={setShift}
                  options={[
                    { value: "ALL", label: "Full Day (ALL)" },
                    { value: "AM", label: "Morning (AM)" },
                    { value: "PM", label: "Evening (PM)" },
                  ]}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Channel</span>
                <SearchableSelect
                  value={channel}
                  onChange={setChannel}
                  options={[
                    { value: "DINE_IN", label: "Dine-in / Bar" },
                    { value: "BAR", label: "Bar" },
                    { value: "TAKEAWAY", label: "Takeaway" },
                    { value: "DELIVERY", label: "Delivery" },
                    { value: "CATERING", label: "Catering" },
                  ]}
                />
              </label>
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.5rem",
                padding: "0.55rem 0.75rem",
                borderRadius: "0.5rem",
                backgroundColor: "#F0FDF4",
                border: "1px solid #BBF7D0",
                fontSize: "0.82rem",
                fontWeight: 600,
                color: "#166534",
              }}
            >
              <span>Sub-store 3 stock check &amp; auto-deduction enforced — out-of-stock sales are blocked until restocked.</span>
              <Link href="/ops/requisitions" style={{ color: "#14532D", fontWeight: 800, textDecoration: "none" }}>
                View Store Requests →
              </Link>
            </div>

            {insufficientStockError && (
              <div
                role="alert"
                style={{
                  backgroundColor: "#FEF2F2",
                  border: "1px solid #FCA5A5",
                  borderRadius: "0.6rem",
                  padding: "0.7rem 0.85rem",
                  display: "grid",
                  gap: "0.45rem",
                }}
              >
                <div style={{ fontSize: "0.82rem", color: "#991B1B", fontWeight: 800 }}>
                  {insufficientStockError.message}
                </div>
                {insufficientStockError.locationId && insufficientStockError.missingIngredients.length > 0 && (
                  <button
                    type="button"
                    disabled={requestingKey === "POS_ERR_REQ"}
                    onClick={() =>
                      void requestMissingIngredients(
                        insufficientStockError.locationId!,
                        insufficientStockError.missingIngredients,
                        "POS Close blocked sale",
                        "POS_ERR_REQ",
                      )
                    }
                    style={{
                      justifySelf: "start",
                      padding: "0.45rem 0.8rem",
                      borderRadius: "0.45rem",
                      border: "1px solid #DC2626",
                      backgroundColor: "#FFFFFF",
                      color: "#991B1B",
                      fontSize: "0.78rem",
                      fontWeight: 800,
                      cursor: "pointer",
                    }}
                  >
                    {requestingKey === "POS_ERR_REQ" ? "Requesting..." : "Request Missing Stock Now"}
                  </button>
                )}
              </div>
            )}

            <div style={{ display: "grid", gap: "0.6rem", borderTop: "1px solid #E2E8F0", paddingTop: "0.75rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ color: oystaTheme.colors.navy[900] }}>Sold Items</strong>
                <button
                  type="button"
                  onClick={() => setLines((prev) => [...prev, { variantId: "", quantitySold: "1", netRevenue: "0.00" }])}
                  style={{ padding: "0.35rem 0.75rem", borderRadius: "0.4rem", backgroundColor: "#E2E8F0", border: "none", fontWeight: 600, cursor: "pointer" }}
                >
                  + Add Line
                </button>
              </div>
              {lines.map((row, idx) => {
                const lineIssue = posLineIssues.find((li) => li.idx === idx);
                return (
                <div key={idx} style={{ display: "grid", gap: "0.35rem" }}>
                  <div className="oysta-grid-4">
                    <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem" }}>
                      <span>Product / Variant</span>
                      <SearchableSelect
                        value={row.variantId}
                        onChange={(val) => updateLine(idx, { variantId: val })}
                        placeholder="Select sold drink or dish..."
                        options={variantOptions}
                      />
                    </label>
                    <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem" }}>
                      <span>Qty Sold</span>
                      <input
                        inputMode="decimal"
                        value={row.quantitySold}
                        onChange={(e) => updateLine(idx, { quantitySold: e.target.value })}
                        style={{ padding: "0.55rem", border: `1px solid ${lineIssue ? "#FCA5A5" : "#CBD5E1"}`, borderRadius: "0.4rem" }}
                      />
                    </label>
                    <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem" }}>
                      <span>Net Revenue (GHS)</span>
                      <input
                        inputMode="decimal"
                        value={row.netRevenue}
                        onChange={(e) => updateLine(idx, { netRevenue: e.target.value })}
                        style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={lines.length <= 1}
                      onClick={() => setLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))}
                      style={{ padding: "0.55rem 0.7rem", borderRadius: "0.4rem", backgroundColor: "#FEE2E2", color: "#991B1B", border: "none", fontWeight: 600, cursor: "pointer" }}
                    >
                      ✕
                    </button>
                  </div>
                  {lineIssue && (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "0.5rem",
                        padding: "0.45rem 0.7rem",
                        borderRadius: "0.45rem",
                        backgroundColor: "#FEF2F2",
                        border: "1px solid #FECACA",
                        fontSize: "0.75rem",
                        color: "#991B1B",
                        fontWeight: 600,
                      }}
                    >
                      <span>
                        <strong>{lineIssue.reason}</strong>
                        {lineIssue.missing.length > 0
                          ? ` — Missing: ${lineIssue.missing
                              .map((m) => `${m.itemName} (${fmtCompactQty(m.availableQty)} ${m.baseUnit})`)
                              .join(", ")}`
                          : ""}
                      </span>
                      {lineIssue.targetLocationId && lineIssue.missing.length > 0 && (
                        <button
                          type="button"
                          disabled={requestingKey === `POS-LINE-${idx}`}
                          onClick={() =>
                            void requestMissingIngredients(
                              lineIssue.targetLocationId!,
                              lineIssue.missing,
                              `POS Close: ${lineIssue.item.productName}`,
                              `POS-LINE-${idx}`,
                            )
                          }
                          style={{
                            padding: "0.3rem 0.65rem",
                            borderRadius: "0.38rem",
                            border: "1px solid #DC2626",
                            backgroundColor: "#FFFFFF",
                            color: "#991B1B",
                            fontSize: "0.72rem",
                            fontWeight: 800,
                            cursor: "pointer",
                          }}
                        >
                          {requestingKey === `POS-LINE-${idx}` ? "Requesting..." : "Request Now"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
                );
              })}
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
              <div style={{ fontSize: "1rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                Report Total: {fmtGhs(computedPosTotal)}
              </div>
              <button
                type="submit"
                disabled={submitting || posLineIssues.length > 0}
                style={{
                  padding: "0.75rem 1.4rem",
                  borderRadius: "0.5rem",
                  backgroundColor: posLineIssues.length > 0 ? "#CBD5E1" : oystaTheme.colors.navy[900],
                  color: posLineIssues.length > 0 ? "#64748B" : "#fff",
                  fontWeight: 700,
                  border: "none",
                  cursor: submitting ? "wait" : posLineIssues.length > 0 ? "not-allowed" : "pointer",
                  opacity: submitting ? 0.65 : 1,
                }}
              >
                {submitting
                  ? "Posting Sales & Deducting Stock..."
                  : posLineIssues.length > 0
                    ? "Blocked — Resolve Out-of-Stock Lines"
                    : "Post Daily Sales Close"}
              </button>
            </div>
          </form>
        )}

        {/* Today's Punched-In Sales Feed */}
        <section
          style={{
            backgroundColor: "#FFFFFF",
            border: "1px solid #E2E8F0",
            borderRadius: "0.85rem",
            padding: "1.15rem",
            display: "grid",
            gap: "0.75rem",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <div>
              <h3 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.02rem", fontWeight: 800 }}>
                Today&apos;s Punched-In Sales ({businessDate})
              </h3>
              <p style={{ margin: "0.15rem 0 0", fontSize: "0.8rem", color: "#64748B" }}>
                {fmtInt(todayReports.length)} batch(es) recorded
              </p>
            </div>
            <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
              <span
                style={{
                  padding: "0.3rem 0.7rem",
                  borderRadius: "999px",
                  backgroundColor: "#EEF2FF",
                  color: oystaTheme.colors.navy[900],
                  fontSize: "0.8rem",
                  fontWeight: 800,
                }}
              >
                {fmtInt(todayTotals.totalUnits)} {isBarMode ? "drink" : "item"}(s) sold
              </span>
              <span
                style={{
                  padding: "0.3rem 0.7rem",
                  borderRadius: "999px",
                  backgroundColor: "#DCFCE7",
                  color: "#166534",
                  fontSize: "0.8rem",
                  fontWeight: 800,
                }}
              >
                {fmtGhs(todayTotals.totalGhs)}
              </span>
            </div>
          </div>

          {todayReports.length === 0 ? (
            <p style={{ margin: 0, fontSize: "0.86rem", color: oystaTheme.colors.status.neutral }}>
              No sales punched in for {businessDate} yet.
            </p>
          ) : (
            <div style={{ display: "grid", gap: "0.55rem" }}>
              {todayReports.map((r) => (
                <div
                  key={r.id}
                  style={{
                    backgroundColor: "#F8FAFC",
                    border: "1px solid #E2E8F0",
                    borderRadius: "0.65rem",
                    padding: "0.7rem 0.85rem",
                    display: "grid",
                    gap: "0.4rem",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.4rem" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                      <span style={{ fontFamily: "monospace", fontWeight: 700, fontSize: "0.82rem", color: oystaTheme.colors.navy[900] }}>
                        {r.reportRef}
                      </span>
                      {r.outletCode && (
                        <span
                          style={{
                            fontSize: "0.7rem",
                            fontWeight: 700,
                            padding: "0.1rem 0.45rem",
                            borderRadius: "999px",
                            backgroundColor: r.outletCode === "HOOCH" ? "#FEF3C7" : "#EEF2FF",
                            color: r.outletCode === "HOOCH" ? "#92400E" : oystaTheme.colors.navy[800],
                          }}
                        >
                          {r.outletCode}
                        </span>
                      )}
                      <span style={{ fontSize: "0.74rem", fontWeight: 700, padding: "0.1rem 0.45rem", borderRadius: "999px", backgroundColor: "#E2E8F0", color: "#334155" }}>
                        {r.shift}
                      </span>
                      {r.postedAt && (
                        <span style={{ fontSize: "0.74rem", color: "#64748B" }}>
                          {new Date(r.postedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      )}
                    </div>
                    <strong style={{ fontSize: "0.9rem", color: "#065F46", fontVariantNumeric: "tabular-nums" }}>
                      {fmtGhs(r.reportedTotal)}
                    </strong>
                  </div>

                  {r.itemsSummary && r.itemsSummary.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                      {r.itemsSummary.map((s, idx) => (
                        <span
                          key={idx}
                          style={{
                            fontSize: "0.74rem",
                            fontWeight: 600,
                            padding: "0.18rem 0.5rem",
                            borderRadius: "0.4rem",
                            backgroundColor: "#FFFFFF",
                            border: "1px solid #E2E8F0",
                            color: oystaTheme.colors.navy[900],
                          }}
                        >
                          {fmtInt(Number(s.quantitySold))}× {s.productName}
                          {s.variantName !== "Standard" ? ` (${s.variantName})` : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Historical / Recent Sales Closes Table */}
        <section style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", display: "grid", gap: "0.75rem" }}>
          <h3 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.02rem", fontWeight: 700 }}>
            Recent Sales Closes ({reports.length})
          </h3>
          <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.55rem" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
              <thead>
                <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                  <th style={{ padding: "0.6rem" }}>Report Ref</th>
                  <th style={{ padding: "0.6rem" }}>Date</th>
                  <th style={{ padding: "0.6rem" }}>Outlet</th>
                  <th style={{ padding: "0.6rem" }}>Shift / Channel</th>
                  <th style={{ padding: "0.6rem" }}>Lines</th>
                  <th style={{ padding: "0.6rem" }}>Net Total (GHS)</th>
                  <th style={{ padding: "0.6rem" }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {reports.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                      No daily sales closes posted yet.
                    </td>
                  </tr>
                ) : (
                  reports.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                    <tr key={r.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                      <td style={{ padding: "0.6rem", fontFamily: "monospace", fontWeight: 600 }}>{r.reportRef}</td>
                      <td style={{ padding: "0.6rem" }}>{r.businessDate}</td>
                      <td style={{ padding: "0.6rem" }}>{r.outletName}</td>
                      <td style={{ padding: "0.6rem" }}>{r.shift} / {r.channel}</td>
                      <td style={{ padding: "0.6rem" }}>{r.lineCount}</td>
                      <td style={{ padding: "0.6rem", fontWeight: 700, whiteSpace: "nowrap" }}>{fmtGhs(r.reportedTotal)}</td>
                      <td style={{ padding: "0.6rem" }}>{r.status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <Pagination totalItems={reports.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
          </div>
        </section>

        {/* Ingredients & Stock Details Modal */}
        <Modal
          open={Boolean(ingredientsModalItem)}
          onClose={() => setIngredientsModalVariantId(null)}
          maxWidth="540px"
          ariaLabel="Ingredients and stock status"
        >
          {ingredientsModalItem &&
            (() => {
              const modalLocId =
                ingredientsModalItem.stockLocationId ??
                (outletId !== "ALL" && locationId
                  ? locationId
                  : findLocationForOutlet(ingredientsModalItem.outletId)?.id ?? null);
              const modalLocName = modalLocId
                ? locations.find((l) => l.id === modalLocId)?.name ?? "Sub-store 3"
                : "Sub-store 3";
              const missingIds = new Set(ingredientsModalItem.missingIngredients.map((m) => m.itemId));
              const reqNamesLower = new Set(
                ingredientsModalItem.requiredIngredients.map((ri) => ri.itemName.trim().toLowerCase()),
              );

              const rows: Array<{
                key: string;
                name: string;
                neededLabel: string;
                availableLabel: string;
                status: "OUT" | "SHORT" | "OK" | "OPTIONAL";
              }> = [];

              if (ingredientsModalItem.requiredIngredients.length > 0) {
                for (const ri of ingredientsModalItem.requiredIngredients) {
                  const availNum = Number(ri.availableQty) || 0;
                  const isMissing = missingIds.has(ri.itemId) || availNum < (Number(ri.qtyPerServing) || 0);
                  rows.push({
                    key: `req-${ri.itemId}`,
                    name: ri.itemName,
                    neededLabel: `${fmtCompactQty(ri.qtyPerServing)} ${ri.baseUnit}`,
                    availableLabel: `${fmtCompactQty(ri.availableQty)} ${ri.baseUnit}`,
                    status: isMissing ? (availNum <= 0 ? "OUT" : "SHORT") : "OK",
                  });
                }
                for (let idx = 0; idx < ingredientsModalItem.recipeIngredients.length; idx++) {
                  const rg = ingredientsModalItem.recipeIngredients[idx]!;
                  if (!rg.isOptionalGarnish) continue;
                  if (reqNamesLower.has(rg.itemName.trim().toLowerCase())) continue;
                  rows.push({
                    key: `opt-${idx}`,
                    name: rg.itemName,
                    neededLabel: `${fmtCompactQty(rg.quantity)} ${rg.unit}`,
                    availableLabel:
                      rg.availableQty !== null && rg.availableQty !== undefined
                        ? `${fmtCompactQty(rg.availableQty)} ${rg.baseUnit ?? rg.unit}`
                        : "—",
                    status: "OPTIONAL",
                  });
                }
              } else if (ingredientsModalItem.recipeIngredients.length > 0) {
                for (let idx = 0; idx < ingredientsModalItem.recipeIngredients.length; idx++) {
                  const rg = ingredientsModalItem.recipeIngredients[idx]!;
                  const availNum =
                    rg.availableQty !== null && rg.availableQty !== undefined ? Number(rg.availableQty) : null;
                  rows.push({
                    key: `rec-${idx}`,
                    name: rg.itemName,
                    neededLabel: `${fmtCompactQty(rg.quantity)} ${rg.unit}`,
                    availableLabel:
                      availNum !== null ? `${fmtCompactQty(rg.availableQty)} ${rg.baseUnit ?? rg.unit}` : "—",
                    status: rg.isOptionalGarnish
                      ? "OPTIONAL"
                      : rg.isOutOfStock
                        ? availNum === 0
                          ? "OUT"
                          : "SHORT"
                        : "OK",
                  });
                }
              } else {
                for (const m of ingredientsModalItem.missingIngredients) {
                  const availNum = Number(m.availableQty) || 0;
                  rows.push({
                    key: `miss-${m.itemId}`,
                    name: m.itemName,
                    neededLabel: m.requiredPerServing
                      ? `${fmtCompactQty(m.requiredPerServing)} ${m.baseUnit}`
                      : "—",
                    availableLabel: `${fmtCompactQty(m.availableQty)} ${m.baseUnit}`,
                    status: availNum <= 0 ? "OUT" : "SHORT",
                  });
                }
              }

              const modalMissing = ingredientsModalItem.missingIngredients;
              const allModalRequested =
                modalMissing.length > 0 &&
                modalMissing.every((m) => Boolean(requestedByItemId[m.itemId]));
              const modalReqInfo =
                modalMissing.map((m) => requestedByItemId[m.itemId]).find(Boolean) ?? null;

              return (
                <div style={{ display: "grid" }}>
                  {/* Modal Header */}
                  <div
                    style={{
                      backgroundColor: oystaTheme.colors.navy[900],
                      color: "#FFFFFF",
                      padding: "1rem 1.15rem",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: "0.75rem",
                    }}
                  >
                    <div style={{ display: "grid", gap: "0.35rem", minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                        <span
                          style={{
                            fontSize: "0.66rem",
                            fontWeight: 700,
                            padding: "0.12rem 0.48rem",
                            borderRadius: "999px",
                            backgroundColor: "rgba(255,255,255,0.16)",
                            color: "#E2E8F0",
                          }}
                        >
                          {ingredientsModalItem.category}
                        </span>
                        {ingredientsModalItem.outletCode && (
                          <span
                            style={{
                              fontSize: "0.66rem",
                              fontWeight: 700,
                              padding: "0.12rem 0.48rem",
                              borderRadius: "999px",
                              backgroundColor: "rgba(255,255,255,0.12)",
                              color: oystaTheme.colors.gold[400],
                            }}
                          >
                            {ingredientsModalItem.outletCode}
                          </span>
                        )}
                        {ingredientsModalItem.isOutOfStock ? (
                          <span
                            style={{
                              fontSize: "0.66rem",
                              fontWeight: 800,
                              padding: "0.12rem 0.5rem",
                              borderRadius: "999px",
                              backgroundColor: "#FEE2E2",
                              color: "#991B1B",
                            }}
                          >
                            Out of Stock
                          </span>
                        ) : ingredientsModalItem.availableServings !== null ? (
                          <span
                            style={{
                              fontSize: "0.66rem",
                              fontWeight: 800,
                              padding: "0.12rem 0.5rem",
                              borderRadius: "999px",
                              backgroundColor: "#DCFCE7",
                              color: "#166534",
                            }}
                          >
                            {fmtInt(ingredientsModalItem.availableServings)} left
                          </span>
                        ) : null}
                      </div>
                      <h2 style={{ margin: 0, fontSize: "1.08rem", fontWeight: 800, color: "#FFFFFF", lineHeight: 1.25 }}>
                        {ingredientsModalItem.productName}
                        {ingredientsModalItem.variantName !== "Standard"
                          ? ` — ${ingredientsModalItem.variantName}`
                          : ""}
                      </h2>
                      <div style={{ fontSize: "0.82rem", color: "#CBD5E1", fontWeight: 600 }}>
                        {ingredientsModalItem.netPrice > 0
                          ? fmtGhs(ingredientsModalItem.netPrice)
                          : "Price not set"}
                        {" · "}
                        Stock location: <strong style={{ color: "#FFFFFF" }}>{modalLocName}</strong>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="Close ingredients modal"
                      onClick={() => setIngredientsModalVariantId(null)}
                      style={{
                        width: "32px",
                        height: "32px",
                        borderRadius: "999px",
                        border: "1px solid rgba(255,255,255,0.24)",
                        backgroundColor: "rgba(255,255,255,0.08)",
                        color: "#FFFFFF",
                        fontSize: "1.05rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        flexShrink: 0,
                        display: "grid",
                        placeItems: "center",
                      }}
                    >
                      ×
                    </button>
                  </div>

                  {/* Modal Body */}
                  <div style={{ padding: "1rem 1.15rem", display: "grid", gap: "0.6rem" }}>
                    <div
                      style={{
                        fontSize: "0.75rem",
                        fontWeight: 700,
                        color: "#64748B",
                        textTransform: "uppercase",
                        letterSpacing: "0.05em",
                      }}
                    >
                      Ingredients &amp; Live Stock ({fmtInt(rows.length)})
                    </div>

                    {rows.length === 0 ? (
                      <div style={{ padding: "1rem", textAlign: "center", color: "#64748B", fontSize: "0.85rem" }}>
                        No recipe ingredients linked to this item.
                      </div>
                    ) : (
                      <div style={{ display: "grid", gap: "0.45rem", maxHeight: "52dvh", overflowY: "auto", paddingRight: "0.15rem" }}>
                        {rows.map((row) => {
                          const bad = row.status === "OUT" || row.status === "SHORT";
                          return (
                            <div
                              key={row.key}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: "0.75rem",
                                padding: "0.62rem 0.78rem",
                                borderRadius: "0.6rem",
                                backgroundColor: bad ? "#FEF2F2" : "#F8FAFC",
                                border: `1px solid ${bad ? "#FECACA" : "#E2E8F0"}`,
                              }}
                            >
                              <div style={{ minWidth: 0, display: "grid", gap: "0.15rem" }}>
                                <div
                                  style={{
                                    fontWeight: 700,
                                    fontSize: "0.86rem",
                                    color: bad ? "#7F1D1D" : oystaTheme.colors.navy[900],
                                  }}
                                >
                                  {row.name}
                                  {row.status === "OPTIONAL" && (
                                    <span style={{ marginLeft: "0.4rem", fontSize: "0.68rem", fontWeight: 700, color: "#64748B" }}>
                                      (Optional garnish)
                                    </span>
                                  )}
                                </div>
                                <div style={{ fontSize: "0.74rem", color: bad ? "#991B1B" : "#64748B" }}>
                                  Per serving: <strong>{row.neededLabel}</strong>
                                  {" · "}
                                  In stock:{" "}
                                  <strong style={{ color: bad ? "#DC2626" : "#047857" }}>
                                    {row.availableLabel}
                                  </strong>
                                </div>
                              </div>
                              <span
                                style={{
                                  flexShrink: 0,
                                  fontSize: "0.66rem",
                                  fontWeight: 800,
                                  padding: "0.18rem 0.52rem",
                                  borderRadius: "999px",
                                  backgroundColor:
                                    row.status === "OUT"
                                      ? "#DC2626"
                                      : row.status === "SHORT"
                                        ? "#FEF3C7"
                                        : row.status === "OPTIONAL"
                                          ? "#E2E8F0"
                                          : "#DCFCE7",
                                  color:
                                    row.status === "OUT"
                                      ? "#FFFFFF"
                                      : row.status === "SHORT"
                                        ? "#92400E"
                                        : row.status === "OPTIONAL"
                                          ? "#475569"
                                          : "#166534",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {row.status === "OUT"
                                  ? "Out of Stock"
                                  : row.status === "SHORT"
                                    ? "Short"
                                    : row.status === "OPTIONAL"
                                      ? "Optional"
                                      : "In Stock"}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Modal Footer */}
                  <div
                    style={{
                      padding: "0.85rem 1.15rem",
                      borderTop: "1px solid #E2E8F0",
                      backgroundColor: "#F8FAFC",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "0.6rem",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setIngredientsModalVariantId(null)}
                      style={{
                        padding: "0.52rem 1rem",
                        borderRadius: "0.5rem",
                        border: "1px solid #CBD5E1",
                        backgroundColor: "#FFFFFF",
                        color: "#334155",
                        fontSize: "0.82rem",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      Close
                    </button>

                    {modalMissing.length > 0 && modalLocId && (
                      allModalRequested && modalReqInfo ? (
                        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                          <span
                            style={{
                              padding: "0.42rem 0.72rem",
                              borderRadius: "0.48rem",
                              border: "1px solid #86EFAC",
                              backgroundColor: "#ECFDF5",
                              color: "#166534",
                              fontSize: "0.78rem",
                              fontWeight: 800,
                            }}
                          >
                            Requested · {modalReqInfo.reqNumber}
                          </span>
                          <button
                            type="button"
                            disabled={requestingKey === `MODAL-${ingredientsModalItem.variantId}`}
                            onClick={() =>
                              void requestMissingIngredients(
                                modalLocId,
                                modalMissing,
                                ingredientsModalItem.productName,
                                `MODAL-${ingredientsModalItem.variantId}`,
                              )
                            }
                            style={{
                              padding: "0.45rem 0.78rem",
                              borderRadius: "0.48rem",
                              border: "1px solid #16A34A",
                              backgroundColor: "#FFFFFF",
                              color: "#15803D",
                              fontSize: "0.78rem",
                              fontWeight: 800,
                              cursor: "pointer",
                            }}
                          >
                            Request Again
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={requestingKey === `MODAL-${ingredientsModalItem.variantId}`}
                          onClick={() =>
                            void requestMissingIngredients(
                              modalLocId,
                              modalMissing,
                              ingredientsModalItem.productName,
                              `MODAL-${ingredientsModalItem.variantId}`,
                            )
                          }
                          style={{
                            padding: "0.55rem 1rem",
                            borderRadius: "0.5rem",
                            border: "none",
                            backgroundColor: "#DC2626",
                            color: "#FFFFFF",
                            fontSize: "0.82rem",
                            fontWeight: 800,
                            cursor: requestingKey === `MODAL-${ingredientsModalItem.variantId}` ? "wait" : "pointer",
                          }}
                        >
                          {requestingKey === `MODAL-${ingredientsModalItem.variantId}`
                            ? "Sending Request..."
                            : `Request Missing Stock Now (${fmtInt(modalMissing.length)})`}
                        </button>
                      )
                    )}
                  </div>
                </div>
              );
            })()}
        </Modal>
      </div>
    </AuthGuard>
  );
}
