"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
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
}

interface RecipeIngredientPreview {
  itemName: string;
  quantity: string;
  unit: string;
  isOptionalGarnish: boolean;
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
  variants: Array<{ id: string; code: string; name: string; netPrice: string; grossPrice: string }>;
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

  // "ALL" shows items across every outlet/department in scope
  const [outletId, setOutletId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [deductStock, setDeductStock] = useState(true);
  const [businessDate, setBusinessDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [shift, setShift] = useState<string>(() => getDefaultShift());
  const [channel, setChannel] = useState("DINE_IN");
  const [reportRef, setReportRef] = useState("");

  // Quick Punch-In state
  const [activeCategory, setActiveCategory] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [cartQty, setCartQty] = useState<Record<string, number>>({});
  const [expandedRecipeVariantId, setExpandedRecipeVariantId] = useState<string | null>(null);
  const [insufficientStockError, setInsufficientStockError] = useState<string | null>(null);

  // Classic POS Close Table state
  const [lines, setLines] = useState<LineDraft[]>([{ variantId: "", quantitySold: "1", netRevenue: "0.00" }]);

  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const isBarAttendant = Boolean(user?.roles.includes("BAR_ATTENDANT"));

  const loadAll = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const [outRes, locRes, catRes, repRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/masters/outlets`, { headers }),
        fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
        fetch(`${getApiUrl()}/api/v1/sales/catalog`, { headers }),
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
      if (!initRef.current && fetchedOutlets.length > 0) {
        initRef.current = true;
        const currentUser = getStoredUser();
        const isBar = Boolean(currentUser?.roles.includes("BAR_ATTENDANT"));
        setMode("punch");

        if (isBar) {
          const hooch = fetchedOutlets.find((o) => o.code === "HOOCH") ?? fetchedOutlets[0]!;
          setOutletId(hooch.id);
          setChannel("BAR");
          const hoochBarLoc =
            fetchedLocations.find((l) => l.code === "HOOCH-BAR") ??
            fetchedLocations.find((l) => l.outletId === hooch.id) ??
            fetchedLocations.find((l) => l.stockStage === "SUB_STORE_3_OPERATING") ??
            fetchedLocations[0];
          if (hoochBarLoc) setLocationId(hoochBarLoc.id);
        } else if (fetchedOutlets.length > 1) {
          // Admins & multi-outlet managers see all departments by default
          setOutletId("ALL");
          const firstSub3 =
            fetchedLocations.find((l) => l.stockStage === "SUB_STORE_3_OPERATING") ??
            fetchedLocations[0];
          if (firstSub3) setLocationId(firstSub3.id);
        } else {
          const single = fetchedOutlets[0]!;
          setOutletId(single.id);
          const matchingLoc =
            fetchedLocations.find((l) => l.outletId === single.id && l.stockStage === "SUB_STORE_3_OPERATING") ??
            fetchedLocations.find((l) => l.outletId === single.id) ??
            fetchedLocations.find((l) => l.stockStage === "SUB_STORE_3_OPERATING") ??
            fetchedLocations[0];
          if (matchingLoc) setLocationId(matchingLoc.id);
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
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const u = getStoredUser();
    setUser(u);
    if (u?.roles.includes("BAR_ATTENDANT")) {
      setMode("punch");
      setChannel("BAR");
    }
    void loadAll();
  }, [loadAll]);

  useRealtimeRefresh(["sales", "recipes", "inventory", "margins"], () => loadAll(true));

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

  const filteredPunchItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return punchItems.filter((item) => {
      if (activeCategory !== "ALL" && item.category !== activeCategory) return false;
      if (!q) return true;
      return (
        item.productName.toLowerCase().includes(q) ||
        item.variantName.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.variantCode.toLowerCase().includes(q) ||
        item.outletCode.toLowerCase().includes(q) ||
        item.outletName.toLowerCase().includes(q)
      );
    });
  }, [punchItems, activeCategory, searchQuery]);

  const punchItemByVariantId = useMemo(
    () => new Map(allPunchItems.map((i) => [i.variantId, i])),
    [allPunchItems],
  );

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
    return punchItems.map((item) => ({
      value: item.variantId,
      label: `${item.productName} — ${item.variantName} (${fmtGhs(item.netPrice)})${item.recipeLineCount > 0 ? " · Recipe" : ""}`,
      keywords: `${item.variantCode} ${item.productName} ${item.variantName} ${item.category} ${item.outletCode}`,
      netPrice: item.netPrice.toFixed(2),
    }));
  }, [punchItems]);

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
    const safe = Math.max(0, Math.floor(nextQty));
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

  async function submitPunchIn(deductFlag: boolean) {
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
      setErr("Tap + on at least one item to punch in.");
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
      let sawInsufficientStock: string | null = null;
      let otherError: string | null = null;

      for (const grp of groups) {
        const grpTotal = grp.grpLines.reduce((sum, l) => sum + l.subtotal, 0);
        const grpUnits = grp.grpLines.reduce((sum, l) => sum + l.qty, 0);
        const effectiveRef = reportRef.trim()
          ? groups.length > 1
            ? `${reportRef.trim()}-${grp.grpOutletCode}`
            : reportRef.trim()
          : generateAutoReportRef(grp.grpOutletCode, businessDate);
        const shouldDeductGroup = deductFlag && Boolean(grp.grpLocationId);

        const res = await fetch(`${getApiUrl()}/api/v1/sales/reports`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            outletId: grp.grpOutletId,
            ...(shouldDeductGroup && grp.grpLocationId
              ? { locationId: grp.grpLocationId, deductStock: true }
              : { deductStock: false }),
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
          error?: { code?: string; message?: string };
        };

        if (!res.ok) {
          const message = body.error?.message ?? `Failed to record sales for ${grp.grpOutletName}`;
          if (deductFlag && body.error?.code === "INSUFFICIENT_STOCK") {
            sawInsufficientStock = `${grp.grpOutletName}: ${message}`;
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
        if (deductFlag && body.unmappedProducts && body.unmappedProducts.length > 0) {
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
        await loadAll(true);
      }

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

      const deductNote = deductFlag
        ? ` Deducted ${totalDeductedCount} stock item(s) from Sub-store 3.`
        : " Recorded without stock deduction (transfer stock to enable auto-deduction).";
      const unmappedNote =
        deductFlag && unmappedAll.length > 0
          ? ` Unmapped: ${unmappedAll.join(", ")}.`
          : "";
      const unitLabel = isBarMode ? "drink" : "item";

      setMsg(
        `Recorded ${fmtInt(totalUnitsPosted)} ${unitLabel}${totalUnitsPosted === 1 ? "" : "s"} (${fmtGhs(totalGhsPosted)}) for ${postedRefs.join(", ")}.${deductNote}${unmappedNote}`,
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

    setSubmitting(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/sales/reports`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          outletId,
          ...(deductStock && locationId ? { locationId, deductStock: true } : { deductStock: false }),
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
        error?: { message: string };
      };
      if (!res.ok) {
        setErr(body.error?.message ?? "Failed to post daily sales close");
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
      <div style={{ display: "grid", gap: "1.2rem" }}>
        {/* Header & Mode Switcher */}
        <header
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: "0.75rem",
          }}
        >
          <div>
            <h1 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.45rem", fontWeight: 800 }}>
              {mode === "punch"
                ? isBarMode
                  ? "Bar Sales Punch-In"
                  : "Quick Sales Punch-In"
                : "Daily Sales Close & Stock Deduction"}
            </h1>
            <p style={{ margin: "0.2rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.86rem" }}>
              {mode === "punch"
                ? isBarMode
                  ? "Tap cocktails, mocktails, and drinks sold during your shift. Prices come automatically from approved menu pricing."
                  : "Tap dishes, cocktails, mocktails, packs, or drinks sold across any department. Prices come automatically from approved menu pricing."
                : "Enter sold items from the POS report. Posting automatically deducts bottles or recipe ingredients from Sub-store 3."}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Sales entry mode"
            style={{
              display: "inline-flex",
              backgroundColor: "#E2E8F0",
              padding: "0.22rem",
              borderRadius: "0.55rem",
              gap: "0.2rem",
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "punch"}
              onClick={() => switchMode("punch")}
              style={{
                padding: "0.45rem 0.9rem",
                borderRadius: "0.42rem",
                border: "none",
                fontWeight: 700,
                fontSize: "0.82rem",
                cursor: "pointer",
                backgroundColor: mode === "punch" ? oystaTheme.colors.orange[500] : "transparent",
                color: mode === "punch" ? "#FFFFFF" : oystaTheme.colors.navy[900],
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
                padding: "0.45rem 0.9rem",
                borderRadius: "0.42rem",
                border: "none",
                fontWeight: 700,
                fontSize: "0.82rem",
                cursor: "pointer",
                backgroundColor: mode === "pos" ? oystaTheme.colors.navy[900] : "transparent",
                color: mode === "pos" ? "#FFFFFF" : oystaTheme.colors.navy[900],
              }}
            >
              POS Close Table
            </button>
          </div>
        </header>

        {/* Feedback banners */}
        {msg && (
          <div
            role="status"
            style={{
              padding: "0.8rem 1rem",
              borderRadius: "0.65rem",
              backgroundColor: "#DCFCE7",
              border: "1px solid #86EFAC",
              color: "#166534",
              fontWeight: 600,
              fontSize: "0.88rem",
            }}
          >
            {msg}
          </div>
        )}
        {err && (
          <div
            role="alert"
            style={{
              padding: "0.8rem 1rem",
              borderRadius: "0.65rem",
              backgroundColor: "#FEE2E2",
              border: "1px solid #FCA5A5",
              color: "#991B1B",
              fontWeight: 600,
              fontSize: "0.88rem",
            }}
          >
            {err}
          </div>
        )}

        {loading ? (
          <PageLoader label="Loading departments, dishes, drinks & sales history..." />
        ) : mode === "punch" ? (
          <>
            {/* Compact Shift Controls */}
            <section
              style={{
                backgroundColor: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "0.8rem",
                padding: "0.95rem 1.05rem",
                display: "grid",
                gap: "0.75rem",
              }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                  gap: "0.7rem",
                  alignItems: "end",
                }}
              >
                {outlets.length <= 1 && selectedOutlet ? (
                  <div style={{ display: "grid", gap: "0.25rem", fontSize: "0.8rem", fontWeight: 600 }}>
                    <span style={{ color: "#475569" }}>Department / Outlet</span>
                    <div
                      style={{
                        padding: "0.55rem 0.7rem",
                        borderRadius: "0.48rem",
                        backgroundColor: "#F1F5F9",
                        color: oystaTheme.colors.navy[900],
                        fontWeight: 800,
                        border: "1px solid #E2E8F0",
                      }}
                    >
                      {selectedOutlet.name} ({selectedOutlet.code})
                    </div>
                  </div>
                ) : (
                  <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8rem", fontWeight: 600 }}>
                    <span>Department / Outlet</span>
                    <SearchableSelect
                      value={outletId}
                      onChange={selectOutlet}
                      options={[
                        {
                          value: "ALL",
                          label: "All Departments (Auto-route by item)",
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

                {isAllDepartments ? (
                  <div style={{ display: "grid", gap: "0.25rem", fontSize: "0.8rem", fontWeight: 600 }}>
                    <span style={{ color: "#475569" }}>Deduct From (Sub-store 3)</span>
                    <div
                      style={{
                        padding: "0.55rem 0.7rem",
                        borderRadius: "0.48rem",
                        backgroundColor: "#F8FAFC",
                        color: "#334155",
                        fontWeight: 600,
                        fontSize: "0.82rem",
                        border: "1px solid #E2E8F0",
                      }}
                    >
                      Auto-matched per department
                    </div>
                  </div>
                ) : (
                  <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8rem", fontWeight: 600 }}>
                    <span>Deduct From (Sub-store 3)</span>
                    <SearchableSelect
                      value={locationId}
                      onChange={setLocationId}
                      disabled={!deductStock}
                      options={locations.map((l) => ({
                        value: l.id,
                        label: `${l.name} (${l.code})`,
                        keywords: `${l.code} ${l.name}`,
                      }))}
                    />
                  </label>
                )}

                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8rem", fontWeight: 600 }}>
                  <span>Business Date</span>
                  <input
                    type="date"
                    value={businessDate}
                    onChange={(e) => setBusinessDate(e.target.value)}
                    style={{
                      padding: "0.52rem 0.65rem",
                      border: "1px solid #CBD5E1",
                      borderRadius: "0.45rem",
                      fontSize: "0.86rem",
                    }}
                  />
                </label>

                <div style={{ display: "grid", gap: "0.25rem", fontSize: "0.8rem", fontWeight: 600 }}>
                  <span>Shift</span>
                  <div style={{ display: "flex", gap: "0.3rem" }}>
                    {(["AM", "PM", "ALL"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setShift(s)}
                        style={{
                          flex: 1,
                          padding: "0.52rem 0.4rem",
                          borderRadius: "0.45rem",
                          border: shift === s ? "none" : "1px solid #CBD5E1",
                          backgroundColor: shift === s ? oystaTheme.colors.navy[900] : "#FFFFFF",
                          color: shift === s ? "#FFFFFF" : oystaTheme.colors.navy[900],
                          fontWeight: 700,
                          fontSize: "0.8rem",
                          cursor: "pointer",
                        }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8rem", fontWeight: 600 }}>
                  <span>Shift Ref (optional)</span>
                  <input
                    placeholder="Auto-generated if left blank"
                    value={reportRef}
                    onChange={(e) => setReportRef(e.target.value)}
                    style={{
                      padding: "0.52rem 0.65rem",
                      border: "1px solid #CBD5E1",
                      borderRadius: "0.45rem",
                      fontSize: "0.86rem",
                    }}
                  />
                </label>
              </div>

              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.45rem",
                  fontSize: "0.83rem",
                  fontWeight: 600,
                  color: "#334155",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={deductStock}
                  onChange={(e) => {
                    setDeductStock(e.target.checked);
                    setInsufficientStockError(null);
                  }}
                />
                Auto-deduct sold items / recipe ingredients from Sub-store 3
              </label>
            </section>

            {/* Department / Outlet Pills (Admins & Multi-Outlet Managers) */}
            {outlets.length > 1 && (
              <section style={{ display: "grid", gap: "0.4rem" }}>
                <div style={{ fontSize: "0.75rem", fontWeight: 700, color: "#64748B", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                  Departments &amp; Outlets
                </div>
                <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    type="button"
                    onClick={() => selectOutlet("ALL")}
                    style={{
                      padding: "0.46rem 0.9rem",
                      borderRadius: "999px",
                      border: isAllDepartments ? "none" : "1px solid #CBD5E1",
                      backgroundColor: isAllDepartments ? oystaTheme.colors.orange[500] : "#FFFFFF",
                      color: isAllDepartments ? "#FFFFFF" : oystaTheme.colors.navy[900],
                      fontSize: "0.8rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    All Departments ({fmtInt(outletCounts.totalAll)})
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
                          padding: "0.46rem 0.9rem",
                          borderRadius: "999px",
                          border: active ? "none" : "1px solid #CBD5E1",
                          backgroundColor: active ? oystaTheme.colors.orange[500] : "#FFFFFF",
                          color: active ? "#FFFFFF" : oystaTheme.colors.navy[900],
                          fontSize: "0.8rem",
                          fontWeight: 700,
                          cursor: "pointer",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {o.name} ({fmtInt(count)})
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Category Filter Pills + Search */}
            <section style={{ display: "grid", gap: "0.65rem" }}>
              <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
                {categoryCounts.map(({ key, count }) => {
                  const active = activeCategory === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setActiveCategory(key)}
                      style={{
                        padding: "0.42rem 0.82rem",
                        borderRadius: "999px",
                        border: active ? "none" : "1px solid #CBD5E1",
                        backgroundColor: active ? oystaTheme.colors.navy[900] : "#FFFFFF",
                        color: active ? "#FFFFFF" : oystaTheme.colors.navy[900],
                        fontSize: "0.78rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {key === "ALL" ? (isBarMode ? "All Drinks" : "All Items") : key} ({fmtInt(count)})
                    </button>
                  );
                })}
              </div>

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
                  maxWidth: "460px",
                  padding: "0.65rem 0.85rem",
                  borderRadius: "0.55rem",
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#FFFFFF",
                  fontSize: "0.9rem",
                }}
              />
            </section>

            {/* Main 2-Column Punch-In Layout */}
            <section
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "flex-start",
                gap: "1rem",
              }}
            >
              {/* Left: Menu & Drink Grid */}
              <div style={{ flex: "1 1 560px", minWidth: 0 }}>
                {filteredPunchItems.length === 0 ? (
                  <div
                    style={{
                      backgroundColor: "#FFFFFF",
                      border: "1px solid #E2E8F0",
                      borderRadius: "0.8rem",
                      padding: "2rem 1.25rem",
                      textAlign: "center",
                      color: oystaTheme.colors.status.neutral,
                      fontSize: "0.9rem",
                    }}
                  >
                    No items match this department or filter.
                  </div>
                ) : (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fill, minmax(215px, 1fr))",
                      gap: "0.75rem",
                    }}
                  >
                    {filteredPunchItems.map((item) => {
                      const qty = cartQty[item.variantId] ?? 0;
                      const isSelected = qty > 0;
                      const isExpanded = expandedRecipeVariantId === item.variantId;
                      return (
                        <article
                          key={item.variantId}
                          style={{
                            backgroundColor: isSelected ? "#FFFBEB" : "#FFFFFF",
                            border: isSelected
                              ? `2px solid ${oystaTheme.colors.orange[500]}`
                              : "1px solid #E2E8F0",
                            borderRadius: "0.8rem",
                            padding: "0.9rem",
                            display: "grid",
                            gap: "0.55rem",
                            alignContent: "space-between",
                            boxShadow: isSelected
                              ? "0 6px 16px rgba(216, 144, 64, 0.14)"
                              : "0 1px 3px rgba(15,23,42,0.04)",
                          }}
                        >
                          <div style={{ display: "grid", gap: "0.35rem" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.4rem" }}>
                              <span
                                style={{
                                  fontSize: "0.68rem",
                                  fontWeight: 700,
                                  padding: "0.15rem 0.45rem",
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
                                    fontSize: "0.65rem",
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

                            <div
                              style={{
                                fontWeight: 800,
                                color: oystaTheme.colors.navy[900],
                                fontSize: "0.95rem",
                                lineHeight: 1.25,
                              }}
                            >
                              {item.productName}
                            </div>

                            {item.variantName !== "Standard" && (
                              <span
                                style={{
                                  justifySelf: "start",
                                  fontSize: "0.72rem",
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

                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem", marginTop: "0.1rem" }}>
                              {item.netPrice > 0 ? (
                                <span
                                  style={{
                                    fontWeight: 800,
                                    color: "#065F46",
                                    fontSize: "0.92rem",
                                    fontVariantNumeric: "tabular-nums",
                                  }}
                                >
                                  {fmtGhs(item.netPrice)}
                                </span>
                              ) : (
                                <span
                                  style={{
                                    fontSize: "0.72rem",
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

                              {item.recipeLineCount > 0 && (
                                <button
                                  type="button"
                                  title={item.recipeIngredients
                                    .map((ri) => `${ri.itemName} ${ri.quantity}${ri.unit}`)
                                    .join(", ")}
                                  onClick={() =>
                                    setExpandedRecipeVariantId(isExpanded ? null : item.variantId)
                                  }
                                  style={{
                                    border: "none",
                                    background: "#F1F5F9",
                                    color: "#334155",
                                    borderRadius: "999px",
                                    padding: "0.14rem 0.5rem",
                                    fontSize: "0.68rem",
                                    fontWeight: 700,
                                    cursor: "pointer",
                                  }}
                                >
                                  {fmtInt(item.recipeLineCount)} ing.
                                </button>
                              )}
                            </div>

                            {isExpanded && item.recipeIngredients.length > 0 && (
                              <div
                                style={{
                                  marginTop: "0.2rem",
                                  padding: "0.45rem 0.55rem",
                                  borderRadius: "0.45rem",
                                  backgroundColor: "#F8FAFC",
                                  border: "1px solid #E2E8F0",
                                  fontSize: "0.72rem",
                                  color: "#475569",
                                  display: "grid",
                                  gap: "0.15rem",
                                }}
                              >
                                {item.recipeIngredients.map((ri, idx) => (
                                  <div key={idx}>
                                    • {ri.itemName} ({ri.quantity}
                                    {ri.unit}
                                    {ri.isOptionalGarnish ? ", garnish" : ""})
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Touch-friendly stepper */}
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "0.4rem",
                              marginTop: "0.25rem",
                            }}
                          >
                            <button
                              type="button"
                              aria-label={`Remove one ${item.productName}`}
                              disabled={qty === 0}
                              onClick={() => setItemQty(item.variantId, qty - 1)}
                              style={{
                                width: "40px",
                                height: "40px",
                                borderRadius: "0.55rem",
                                border: "1px solid #CBD5E1",
                                backgroundColor: qty === 0 ? "#F8FAFC" : "#FFFFFF",
                                color: oystaTheme.colors.navy[900],
                                fontSize: "1.2rem",
                                fontWeight: 800,
                                cursor: qty === 0 ? "not-allowed" : "pointer",
                                opacity: qty === 0 ? 0.45 : 1,
                              }}
                            >
                              −
                            </button>
                            <input
                              type="number"
                              inputMode="numeric"
                              min={0}
                              aria-label={`Quantity sold for ${item.productName} ${item.variantName}`}
                              value={qty === 0 ? "" : qty}
                              placeholder="0"
                              onChange={(e) => {
                                const parsed = parseInt(e.target.value, 10);
                                setItemQty(item.variantId, Number.isFinite(parsed) ? parsed : 0);
                              }}
                              style={{
                                flex: 1,
                                minWidth: 0,
                                height: "40px",
                                textAlign: "center",
                                borderRadius: "0.55rem",
                                border: isSelected ? `1px solid ${oystaTheme.colors.orange[500]}` : "1px solid #CBD5E1",
                                fontWeight: 800,
                                fontSize: "1rem",
                                color: oystaTheme.colors.navy[900],
                                backgroundColor: "#FFFFFF",
                              }}
                            />
                            <button
                              type="button"
                              aria-label={`Add one ${item.productName}`}
                              onClick={() => setItemQty(item.variantId, qty + 1)}
                              style={{
                                width: "40px",
                                height: "40px",
                                borderRadius: "0.55rem",
                                border: "none",
                                backgroundColor: oystaTheme.colors.orange[500],
                                color: "#FFFFFF",
                                fontSize: "1.2rem",
                                fontWeight: 800,
                                cursor: "pointer",
                              }}
                            >
                              +
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Right: Sticky Current Punch-In Ticket */}
              <aside
                style={{
                  flex: "0 1 340px",
                  minWidth: "280px",
                  width: "100%",
                  position: "sticky",
                  top: "1rem",
                  backgroundColor: "#FFFFFF",
                  border: "1px solid #E2E8F0",
                  borderTop: `4px solid ${oystaTheme.colors.orange[500]}`,
                  borderRadius: "0.85rem",
                  padding: "1.1rem",
                  display: "grid",
                  gap: "0.85rem",
                  boxShadow: "0 4px 16px rgba(15,23,42,0.06)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <h2 style={{ margin: 0, fontSize: "1.02rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                    Current Punch-In ({fmtInt(ticketTotalUnits)})
                  </h2>
                  {ticketLines.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setCartQty({});
                        setInsufficientStockError(null);
                      }}
                      style={{
                        border: "none",
                        background: "none",
                        color: "#DC2626",
                        fontSize: "0.78rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      Clear All
                    </button>
                  )}
                </div>

                {ticketLines.length === 0 ? (
                  <p style={{ margin: 0, fontSize: "0.84rem", color: oystaTheme.colors.status.neutral, lineHeight: 1.45 }}>
                    No {isBarMode ? "drinks" : "items"} selected yet. Tap <strong>+</strong> on any{" "}
                    {isBarMode ? "cocktail, mocktail, or bottled drink" : "dish, pack, cocktail, or drink"} to build your shift sales punch-in.
                  </p>
                ) : (
                  <div style={{ display: "grid", gap: "0.55rem", maxHeight: "340px", overflowY: "auto", paddingRight: "0.15rem" }}>
                    {ticketLines.map(({ item, qty, subtotal }) => (
                      <div
                        key={item.variantId}
                        style={{
                          backgroundColor: "#F8FAFC",
                          border: "1px solid #E2E8F0",
                          borderRadius: "0.55rem",
                          padding: "0.55rem 0.65rem",
                          display: "grid",
                          gap: "0.3rem",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.4rem" }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "0.84rem", display: "flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap" }}>
                              <span>{item.productName}</span>
                              {outlets.length > 1 && item.outletCode && (
                                <span
                                  style={{
                                    fontSize: "0.62rem",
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
                              <div style={{ fontSize: "0.72rem", color: "#64748B" }}>{item.variantName}</div>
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
                          <div style={{ display: "flex", alignItems: "center", gap: "0.3rem" }}>
                            <button
                              type="button"
                              onClick={() => setItemQty(item.variantId, qty - 1)}
                              style={{
                                width: "26px",
                                height: "26px",
                                borderRadius: "0.35rem",
                                border: "1px solid #CBD5E1",
                                backgroundColor: "#FFFFFF",
                                fontWeight: 800,
                                cursor: "pointer",
                              }}
                            >
                              −
                            </button>
                            <span style={{ minWidth: "24px", textAlign: "center", fontWeight: 800, fontSize: "0.86rem" }}>
                              {qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => setItemQty(item.variantId, qty + 1)}
                              style={{
                                width: "26px",
                                height: "26px",
                                borderRadius: "0.35rem",
                                border: "none",
                                backgroundColor: oystaTheme.colors.navy[900],
                                color: "#FFFFFF",
                                fontWeight: 800,
                                cursor: "pointer",
                              }}
                            >
                              +
                            </button>
                            <span style={{ fontSize: "0.74rem", color: "#64748B", marginLeft: "0.2rem" }}>
                              × {fmtGhs(item.netPrice)}
                            </span>
                          </div>
                          <span style={{ fontWeight: 800, fontSize: "0.86rem", color: oystaTheme.colors.navy[900], fontVariantNumeric: "tabular-nums" }}>
                            {fmtGhs(subtotal)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div
                  style={{
                    borderTop: "1px solid #E2E8F0",
                    paddingTop: "0.7rem",
                    display: "grid",
                    gap: "0.3rem",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.84rem", color: "#475569", fontWeight: 600 }}>
                    <span>{isBarMode ? "Total Drinks / Units" : "Total Items / Units"}</span>
                    <span>{fmtInt(ticketTotalUnits)}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "1.08rem", color: oystaTheme.colors.navy[900], fontWeight: 800 }}>
                    <span>Total Sales</span>
                    <span>{fmtGhs(ticketTotalGhs)}</span>
                  </div>
                </div>

                {insufficientStockError && (
                  <div
                    role="alert"
                    style={{
                      backgroundColor: "#FFFBEB",
                      border: "1px solid #FCD34D",
                      borderRadius: "0.6rem",
                      padding: "0.7rem 0.8rem",
                      display: "grid",
                      gap: "0.55rem",
                    }}
                  >
                    <div style={{ fontSize: "0.78rem", color: "#92400E", fontWeight: 700, lineHeight: 1.4 }}>
                      Not enough stock in Sub-store 3 to auto-deduct: {insufficientStockError}
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void submitPunchIn(false)}
                      style={{
                        padding: "0.55rem 0.8rem",
                        borderRadius: "0.45rem",
                        border: "1px solid #D97706",
                        backgroundColor: "#FFFFFF",
                        color: "#92400E",
                        fontSize: "0.8rem",
                        fontWeight: 800,
                        cursor: submitting ? "wait" : "pointer",
                      }}
                    >
                      Post Sales Without Stock Deduction
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  disabled={submitting || ticketLines.length === 0}
                  onClick={() => void submitPunchIn(deductStock)}
                  style={{
                    padding: "0.82rem 1rem",
                    borderRadius: "0.6rem",
                    border: "none",
                    backgroundColor: oystaTheme.colors.orange[500],
                    color: "#FFFFFF",
                    fontSize: "0.94rem",
                    fontWeight: 800,
                    cursor: submitting || ticketLines.length === 0 ? "not-allowed" : "pointer",
                    opacity: submitting || ticketLines.length === 0 ? 0.55 : 1,
                  }}
                >
                  {submitting
                    ? "Recording Sales..."
                    : `${isBarMode ? "Post Bar Sales" : "Post Sales"} (${fmtGhs(ticketTotalGhs)})`}
                </button>
              </aside>
            </section>
          </>
        ) : (
          /* Classic POS Close Table */
          <form
            onSubmit={handlePosSubmit}
            style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}
          >
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))", gap: "0.75rem" }}>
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
                <span>Deduct From (Sub-store 3)</span>
                <SearchableSelect
                  value={locationId}
                  onChange={setLocationId}
                  disabled={!deductStock}
                  options={locations.map((l) => ({ value: l.id, label: `${l.name} (${l.code})`, keywords: `${l.code} ${l.name}` }))}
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

            <label style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", fontSize: "0.85rem", fontWeight: 600 }}>
              <input type="checkbox" checked={deductStock} onChange={(e) => setDeductStock(e.target.checked)} />
              Automatically deduct sold bottles / recipe ingredients from Sub-store 3
            </label>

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
              {lines.map((row, idx) => (
                <div key={idx} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: "0.6rem", alignItems: "end" }}>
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
                      style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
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
              ))}
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
              <div style={{ fontSize: "1rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                Report Total: {fmtGhs(computedPosTotal)}
              </div>
              <button
                type="submit"
                disabled={submitting}
                style={{
                  padding: "0.75rem 1.4rem",
                  borderRadius: "0.5rem",
                  backgroundColor: oystaTheme.colors.navy[900],
                  color: "#fff",
                  fontWeight: 700,
                  border: "none",
                  cursor: submitting ? "wait" : "pointer",
                  opacity: submitting ? 0.65 : 1,
                }}
              >
                {submitting ? "Posting Sales & Deducting Stock..." : "Post Daily Sales Close"}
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
      </div>
    </AuthGuard>
  );
}
