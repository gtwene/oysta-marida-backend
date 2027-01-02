"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ALL_ITEM_CATEGORIES,
  Decimal,
  getMeasurementUnit,
  inferMeasurementUnit,
  MEASUREMENT_UNITS,
  toBaseQuantity,
  type MeasurementUnitCode,
} from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { Modal } from "../../../components/Modal";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { useRealtimeRefresh } from "../../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";
import { fmtGhs, fmtQtyCompact } from "../../../lib/format";

interface PackRow {
  id: string;
  packName: string;
  baseUnitsPerPack: string;
  isDefaultPurchase: boolean;
}

interface ItemRow {
  id: string;
  code: string;
  name: string;
  specification: string | null;
  category: string;
  baseUnit: "G" | "ML" | "PIECE";
  handlingMode: "PASS_THROUGH" | "PROCESSED";
  storageType: "DRY" | "CHILLED" | "FROZEN" | "AMBIENT";
  isPerishable: boolean;
  isCritical: boolean;
  isActive: boolean;
  packConversions: PackRow[];
  latestCostPerBase: string | null;
  latestCostStatus: string | null;
  latestCostDate: string | null;
  deactivatedAt?: string | null;
  deactivatedBy?: string | null;
  deactivationReason?: string | null;
}

interface BaseUnitImpact {
  itemId: string;
  currentBaseUnit: "G" | "ML" | "PIECE";
  nonZeroBalances: Array<{
    locationId: string;
    locationCode: string;
    locationName: string;
    bookQty: string;
    usableQty: string;
    reservedQty: string;
  }>;
  totalBookQty: string;
  totalUsableQty: string;
  totalReservedQty: string;
  nonZeroLotCount: number;
  activeReservationCount: number;
  linkedRecipeCount: number;
  hasLedgerHistory: boolean;
  canChangeDirectly: boolean;
}

const CATEGORIES: readonly string[] = ALL_ITEM_CATEGORIES;

function getQtyPresets(code: MeasurementUnitCode): string[] {
  switch (code) {
    case "KG":
      return ["1", "5", "10", "25", "50"];
    case "G":
      return ["100", "250", "500", "1000"];
    case "L":
      return ["1", "2", "5", "10", "25"];
    case "ML":
      return ["330", "500", "700", "750", "1000"];
    case "CL":
      return ["50", "70", "75", "100"];
    default:
      return ["1", "6", "8", "12", "24", "30"];
  }
}

function getQtyPlaceholder(code: MeasurementUnitCode): string {
  switch (code) {
    case "KG":
      return "e.g. 25";
    case "G":
      return "e.g. 500";
    case "L":
      return "e.g. 5";
    case "ML":
      return "e.g. 750";
    case "CL":
      return "e.g. 75";
    default:
      return "e.g. 8 or 24";
  }
}

function formatUnitMoney(value: Decimal): string {
  if (value.lt("0.1")) {
    return `GHS ${value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4)}`;
  }
  return fmtGhs(value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2));
}

function parsePositiveDecimal(raw: string): Decimal | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const dec = new Decimal(trimmed);
    return dec.isFinite() && dec.gt(0) ? dec : null;
  } catch {
    return null;
  }
}

export default function StockItemsManagementPage() {
  const [items, setItems] = useState<ItemRow[]>([]);
  const [viewTab, setViewTab] = useState<"ACTIVE" | "HISTORY">("ACTIVE");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [modeFilter, setModeFilter] = useState("ALL");
  const [catFilter, setCatFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [deactivatingItem, setDeactivatingItem] = useState<ItemRow | null>(null);
  const [deactivateReason, setDeactivateReason] = useState("Discontinued / removed from active list");
  const [deactivating, setDeactivating] = useState(false);

  // Create / Edit modal state
  const [showForm, setShowForm] = useState(false);
  const [editingItem, setEditingItem] = useState<ItemRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState("");
  const [nextCode, setNextCode] = useState("000001");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Dry Foods");
  const [measurementUnit, setMeasurementUnit] = useState<MeasurementUnitCode>("KG");
  const [handlingMode, setHandlingMode] = useState<"PASS_THROUGH" | "PROCESSED">("PASS_THROUGH");
  const [storageType, setStorageType] = useState<"DRY" | "CHILLED" | "FROZEN" | "AMBIENT">("DRY");
  const [packName, setPackName] = useState("");
  const [packQty, setPackQty] = useState("");
  const [packPricePaid, setPackPricePaid] = useState("");
  const [isCritical, setIsCritical] = useState(false);
  const [baseUnitImpact, setBaseUnitImpact] = useState<BaseUnitImpact | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [showBaseUnitConfirm, setShowBaseUnitConfirm] = useState(false);
  const [confirmForceZero, setConfirmForceZero] = useState(false);
  const [baseUnitChangeReason, setBaseUnitChangeReason] = useState("");

  const loadItems = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/masters/items?includeInactive=true`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = (await res.json()) as { items?: ItemRow[] };
        setItems(d.items ?? []);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  useRealtimeRefresh(["inventory", "stock"], () => loadItems(true));

  const fetchBaseUnitImpact = useCallback(async (itemId: string) => {
    const token = getStoredToken();
    if (!token) return null;
    setImpactLoading(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/masters/items/${itemId}/base-unit-impact`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as BaseUnitImpact;
      setBaseUnitImpact(data);
      return data;
    } catch {
      return null;
    } finally {
      setImpactLoading(false);
    }
  }, []);

  const selectedUnitDef = getMeasurementUnit(measurementUnit);
  const selectedBaseUnit = selectedUnitDef.baseUnit;
  const isBaseUnitChanging = Boolean(editingItem && selectedBaseUnit !== editingItem.baseUnit);

  const pricingCalc = useMemo(() => {
    const qtyDec = parsePositiveDecimal(packQty);
    const priceDec = parsePositiveDecimal(packPricePaid);
    if (!qtyDec || !priceDec) return null;
    const unitDef = getMeasurementUnit(measurementUnit);
    const unitCostInSelected = priceDec.div(qtyDec);
    const totalBaseUnits = qtyDec.mul(new Decimal(unitDef.factorToBase));
    const costPerBaseDec = priceDec.div(totalBaseUnits);
    const costPerBaseStr =
      costPerBaseDec.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toFixed(8).replace(/\.?0+$/, "") || "0";
    return {
      unitCostInSelected,
      totalBaseUnits,
      costPerBaseDec,
      costPerBaseStr,
      qtyDec,
      priceDec,
    };
  }, [measurementUnit, packQty, packPricePaid]);

  useEffect(() => {
    if (!showForm || !editingItem || !isBaseUnitChanging) {
      setBaseUnitImpact(null);
      setShowBaseUnitConfirm(false);
      setConfirmForceZero(false);
      setBaseUnitChangeReason("");
      return;
    }
    void fetchBaseUnitImpact(editingItem.id);
  }, [editingItem, fetchBaseUnitImpact, isBaseUnitChanging, showForm]);

  const categoryOptions = useMemo(() => {
    const set = new Set([...CATEGORIES, ...items.map((i) => i.category)]);
    return Array.from(set)
      .sort()
      .map((c) => ({ value: c, label: c }));
  }, [items]);

  const activeCount = useMemo(() => items.filter((i) => i.isActive).length, [items]);
  const deactivatedCount = useMemo(() => items.filter((i) => !i.isActive).length, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      if (viewTab === "ACTIVE" && !item.isActive) return false;
      if (viewTab === "HISTORY" && item.isActive) return false;
      if (modeFilter !== "ALL" && item.handlingMode !== modeFilter) return false;
      if (catFilter !== "ALL" && item.category !== catFilter) return false;
      if (q) {
        return (
          item.code.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          (viewTab === "HISTORY" && (item.deactivationReason ?? "").toLowerCase().includes(q)) ||
          (viewTab === "HISTORY" && (item.deactivatedBy ?? "").toLowerCase().includes(q))
        );
      }
      return true;
    });
    if (viewTab === "HISTORY") {
      return [...list].sort((a, b) => (b.deactivatedAt ?? "").localeCompare(a.deactivatedAt ?? ""));
    }
    return list;
  }, [items, viewTab, search, modeFilter, catFilter]);

  const computeFallbackNextCode = useCallback(() => {
    let maxSeq = 0;
    for (const item of items) {
      const m = /^(\d{6,})$/.exec(item.code.trim());
      if (m) {
        const n = Number.parseInt(m[1]!, 10);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }
    return String(maxSeq + 1).padStart(6, "0");
  }, [items]);

  const loadNextCode = useCallback(async () => {
    const token = getStoredToken();
    if (!token) return;
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/masters/items/next-code`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = (await res.json()) as { nextCode?: string };
        if (d.nextCode) setNextCode(d.nextCode);
      }
    } catch {
      // keep client-computed fallback preview
    }
  }, []);

  function openCreate() {
    setEditingItem(null);
    setCode("");
    setNextCode(computeFallbackNextCode());
    setName("");
    setCategory("Dry Foods");
    setMeasurementUnit("KG");
    setHandlingMode("PASS_THROUGH");
    setStorageType("DRY");
    setPackName("");
    setPackQty("");
    setPackPricePaid("");
    setIsCritical(false);
    setBaseUnitImpact(null);
    setShowBaseUnitConfirm(false);
    setConfirmForceZero(false);
    setBaseUnitChangeReason("");
    setErr(null);
    setMsg(null);
    setShowForm(true);
    void loadNextCode();
  }

  function openEdit(item: ItemRow) {
    const defPack = item.packConversions.find((p) => p.isDefaultPurchase) ?? item.packConversions[0];
    const inferred = inferMeasurementUnit(item.baseUnit, defPack?.packName, defPack?.baseUnitsPerPack);
    const unitDef = getMeasurementUnit(inferred);
    setEditingItem(item);
    setCode(item.code);
    setName(item.name);
    setCategory(item.category);
    setMeasurementUnit(inferred);
    setHandlingMode(item.handlingMode);
    setStorageType(item.storageType);
    setPackName(defPack?.packName ?? "");
    setPackQty(
      defPack
        ? new Decimal(defPack.baseUnitsPerPack)
            .div(new Decimal(unitDef.factorToBase))
            .toDecimalPlaces(6, Decimal.ROUND_HALF_UP)
            .toString()
        : "",
    );
    setPackPricePaid("");
    setIsCritical(item.isCritical);
    setBaseUnitImpact(null);
    setShowBaseUnitConfirm(false);
    setConfirmForceZero(false);
    setBaseUnitChangeReason("");
    setErr(null);
    setMsg(null);
    setShowForm(true);
  }

  function closeFormModal() {
    setShowForm(false);
    setShowBaseUnitConfirm(false);
    setBaseUnitImpact(null);
    setConfirmForceZero(false);
    setBaseUnitChangeReason("");
  }

  async function executeSave(options?: { forceZeroBalances?: boolean; reason?: string }) {
    setErr(null);
    setMsg(null);
    const token = getStoredToken();
    if (!token) return;

    const unitDef = getMeasurementUnit(measurementUnit);
    const qtyDec = parsePositiveDecimal(packQty);
    const packs: Array<{ packName: string; baseUnitsPerPack: string; isDefaultPurchase: boolean }> = [];
    if (qtyDec) {
      const resolvedPackName =
        packName.trim() ||
        (qtyDec.eq(1) && unitDef.defaultPackName
          ? unitDef.defaultPackName
          : `${qtyDec.toString()} ${unitDef.shortLabel}`);
      packs.push({
        packName: resolvedPackName,
        baseUnitsPerPack: toBaseQuantity(qtyDec, unitDef.factorToBase),
        isDefaultPurchase: true,
      });
    } else if (unitDef.defaultPackName) {
      packs.push({
        packName: unitDef.defaultPackName,
        baseUnitsPerPack: unitDef.factorToBase,
        isDefaultPurchase: true,
      });
    }
    const costPerBase = pricingCalc ? pricingCalc.costPerBaseStr : null;

    setSaving(true);
    try {
      if (editingItem) {
        const res = await fetch(`${getApiUrl()}/api/v1/masters/items/${editingItem.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            name: name.trim(),
            category,
            baseUnit: unitDef.baseUnit,
            handlingMode,
            storageType,
            isCritical,
            ...(packs.length > 0 ? { packs } : {}),
            ...(costPerBase ? { newUnitCostPerBase: costPerBase } : {}),
            ...(options?.forceZeroBalances
              ? {
                  forceZeroBalancesForBaseUnitChange: true,
                  ...(options.reason?.trim() ? { baseUnitChangeReason: options.reason.trim() } : {}),
                }
              : {}),
          }),
        });
        const body = (await res.json()) as {
          error?: { message: string; details?: { code?: string } };
        };
        if (!res.ok) {
          if (body.error?.details?.code === "NON_ZERO_BALANCES") {
            await fetchBaseUnitImpact(editingItem.id);
            setConfirmForceZero(false);
            setShowBaseUnitConfirm(true);
            return;
          }
          setErr(body.error?.message ?? "Failed to update item");
          setShowBaseUnitConfirm(false);
          return;
        }
        setMsg(
          options?.forceZeroBalances
            ? `Force-zeroed balances, changed base unit to ${unitDef.baseUnit}, and updated ${name.trim()} (${editingItem.code}).`
            : isBaseUnitChanging
              ? `Changed base unit from ${editingItem.baseUnit} to ${unitDef.baseUnit} and updated ${name.trim()} (${editingItem.code}).`
              : `Updated stock item ${name.trim()} (${editingItem.code}).`,
        );
      } else {
        const res = await fetch(`${getApiUrl()}/api/v1/masters/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            name: name.trim(),
            category,
            baseUnit: unitDef.baseUnit,
            handlingMode,
            storageType,
            isCritical,
            packs,
            ...(costPerBase ? { initialUnitCostPerBase: costPerBase } : {}),
          }),
        });
        const body = (await res.json()) as { item?: { code: string }; error?: { message: string } };
        if (!res.ok) {
          setErr(body.error?.message ?? "Failed to create item");
          return;
        }
        setMsg(`Created stock item ${name.trim()} (${body.item?.code ?? nextCode}).`);
      }
      closeFormModal();
      await loadItems();
    } finally {
      setSaving(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);

    if (packQty.trim() && !parsePositiveDecimal(packQty)) {
      setErr("Quantity Bought / Pack Size must be a positive number.");
      return;
    }

    if (packPricePaid.trim()) {
      if (!parsePositiveDecimal(packPricePaid)) {
        setErr("Price Bought (GHS) must be a positive number.");
        return;
      }
      if (!packQty.trim()) {
        setErr("Enter the Quantity Bought (e.g. 1, 8, or 25) so the unit price can be calculated.");
        return;
      }
    }

    if (editingItem && isBaseUnitChanging) {
      const unitDef = getMeasurementUnit(measurementUnit);
      if (editingItem.latestCostPerBase && !pricingCalc) {
        setErr(
          `Please enter Quantity Bought and Price Bought in ${unitDef.shortLabel} so the new unit cost in ${selectedBaseUnit} can be calculated before changing measurement unit.`,
        );
        return;
      }
      if (!baseUnitImpact) {
        await fetchBaseUnitImpact(editingItem.id);
      }
      setConfirmForceZero(false);
      setBaseUnitChangeReason("");
      setShowBaseUnitConfirm(true);
      return;
    }

    await executeSave();
  }

  function promptDeactivate(item: ItemRow) {
    setErr(null);
    setMsg(null);
    setDeactivatingItem(item);
    setDeactivateReason("Discontinued / removed from active list");
  }

  async function confirmDeactivate(e: FormEvent) {
    e.preventDefault();
    if (!deactivatingItem) return;
    const token = getStoredToken();
    if (!token) return;
    setDeactivating(true);
    setErr(null);
    setMsg(null);
    try {
      const reason =
        deactivateReason.trim().length >= 3
          ? deactivateReason.trim()
          : "Deactivated from Stock Items management";
      const res = await fetch(`${getApiUrl()}/api/v1/masters/items/${deactivatingItem.id}/deactivate`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ reason }),
      });
      if (res.ok) {
        setMsg(`Moved ${deactivatingItem.name} (${deactivatingItem.code}) to Deactivated History.`);
        setDeactivatingItem(null);
        await loadItems(true);
      } else {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setErr(body?.error?.message ?? "Failed to move item to history.");
      }
    } finally {
      setDeactivating(false);
    }
  }

  async function handleRestore(item: ItemRow) {
    const token = getStoredToken();
    if (!token) return;
    setErr(null);
    setMsg(null);
    const res = await fetch(`${getApiUrl()}/api/v1/masters/items/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ isActive: true }),
    });
    if (res.ok) {
      setMsg(`Restored ${item.name} (${item.code}) to Active Stock Items.`);
      await loadItems(true);
    } else {
      setErr("Failed to restore item.");
    }
  }

  return (
    <AuthGuard requiredPermission="masters:write">
      <main style={{ width: "100%", display: "grid", gap: "1.15rem" }}>
        <div className="oysta-page-header">
          <div>
            <h1 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.45rem", fontWeight: 800 }}>
              Stock Items (Add / Edit)
            </h1>
            <p style={{ margin: "0.2rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.875rem" }}>
              Configure whether each stock item is <strong>Pass-Through</strong> (Sub-store 1 → Sub-store 3 as-is, e.g. whisky, salt) or <strong>Processed</strong> (Sub-store 1 → Sub-store 2 → Sub-store 3, e.g. wings, goat, pineapple).
            </p>
          </div>
          <div className="oysta-page-header-actions">
            <button
              type="button"
              onClick={openCreate}
              style={{
                padding: "0.65rem 1.2rem",
                borderRadius: "0.5rem",
                backgroundColor: oystaTheme.colors.orange[500],
                color: "#fff",
                border: "none",
                fontWeight: 700,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              + Add Stock Item
            </button>
          </div>
        </div>

        {msg && <p style={{ margin: 0, color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{msg}</p>}
        {err && <p style={{ margin: 0, color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{err}</p>}

        <Modal
          open={showForm}
          onClose={closeFormModal}
          disableClose={saving}
          maxWidth="840px"
          ariaLabel={editingItem ? `Edit ${editingItem.name}` : "Create New Stock Item"}
        >
          <form
            onSubmit={handleSave}
            style={{
              padding: "1.35rem",
              display: "grid",
              gap: "1rem",
              minWidth: 0,
              maxWidth: "100%",
              overflow: "visible",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
              <h2 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                {editingItem ? `Edit ${editingItem.name} (${editingItem.code})` : "Create New Stock Item"}
              </h2>
              <button
                type="button"
                onClick={closeFormModal}
                disabled={saving}
                style={{ background: "#F8FAFC", border: "1px solid #CBD5E1", borderRadius: "0.4rem", padding: "0.35rem 0.7rem", fontWeight: 700, cursor: "pointer" }}
              >
                Close
              </button>
            </div>

            {err && (
              <div
                style={{
                  backgroundColor: "#FEF2F2",
                  border: "1px solid #FCA5A5",
                  color: "#991B1B",
                  borderRadius: "0.5rem",
                  padding: "0.6rem 0.8rem",
                  fontSize: "0.84rem",
                  fontWeight: 600,
                }}
              >
                {err}
              </div>
            )}

            <div className="oysta-form-grid">
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Item ID (Auto-generated)</span>
                <input
                  value={editingItem ? code : `${nextCode} (Auto-generated)`}
                  disabled
                  readOnly
                  style={{
                    padding: "0.55rem",
                    border: "1px solid #CBD5E1",
                    borderRadius: "0.45rem",
                    backgroundColor: "#F1F5F9",
                    color: "#475569",
                    fontFamily: "monospace",
                    fontWeight: 700,
                  }}
                />
                <span style={{ fontSize: "0.72rem", fontWeight: 400, color: "#64748B" }}>
                  Created automatically by the system
                </span>
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Item Name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="e.g. Perfumed Rice, Gizzard (Bulk Pack), Club Beer"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
                <span style={{ fontSize: "0.72rem", fontWeight: 400, color: "#64748B" }}>
                  Clear name staff will recognize
                </span>
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Category</span>
                <SearchableSelect value={category} onChange={setCategory} options={categoryOptions} />
                <span style={{ fontSize: "0.72rem", fontWeight: 400, color: "#64748B" }}>
                  Which group or shelf this item belongs to
                </span>
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Where does it go? (Stock Path)</span>
                <SearchableSelect
                  value={handlingMode}
                  onChange={(v) => setHandlingMode(v as "PASS_THROUGH" | "PROCESSED")}
                  options={[
                    { value: "PASS_THROUGH", label: "Main Store → Kitchen / Bar (Pass-Through — used as-is)" },
                    { value: "PROCESSED", label: "Main Store → Sub-store 2 Prep → Kitchen / Bar (Processed / Portioned)" },
                  ]}
                />
                <span style={{ fontSize: "0.72rem", fontWeight: 400, color: "#64748B" }}>
                  Choose Processed if staff cut or portion it before cooking
                </span>
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Where is it stored?</span>
                <SearchableSelect
                  value={storageType}
                  onChange={(v) => setStorageType(v as "DRY" | "CHILLED" | "FROZEN" | "AMBIENT")}
                  options={[
                    { value: "DRY", label: "Dry Store" },
                    { value: "CHILLED", label: "Fridge (Chilled)" },
                    { value: "FROZEN", label: "Deep Freezer (Frozen)" },
                    { value: "AMBIENT", label: "Room Temperature" },
                  ]}
                />
                <span style={{ fontSize: "0.72rem", fontWeight: 400, color: "#64748B" }}>
                  Storage condition for shelf-life &amp; counts
                </span>
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Supplier Pack / Box Name (optional)</span>
                <input
                  value={packName}
                  onChange={(e) => setPackName(e.target.value)}
                  placeholder="e.g. 25kg bag, Full Box (8 packs), 750ml bottle"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
                <span style={{ fontSize: "0.72rem", fontWeight: 400, color: "#64748B" }}>
                  What the supplier delivers it in
                </span>
              </label>
            </div>

            {/* Unified Purchase Quantity, Unit & Price Bought Card */}
            <div
              style={{
                backgroundColor: "#F8FAFC",
                border: "1px solid #CBD5E1",
                borderRadius: "0.7rem",
                padding: "0.95rem 1rem",
                display: "grid",
                gap: "0.75rem",
              }}
            >
              <div>
                <div style={{ fontSize: "0.88rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                  Purchase Quantity, Unit &amp; Price Bought
                </div>
                <div style={{ fontSize: "0.74rem", color: "#475569", marginTop: "0.15rem" }}>
                  Enter what you buy from the supplier — unit price is calculated automatically. (Sets pack size &amp; cost; actual stock enters via Receive Goods.)
                </div>
              </div>

              <div className="oysta-form-grid">
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Quantity Bought / Pack Size</span>
                  <input
                    value={packQty}
                    onChange={(e) => setPackQty(e.target.value)}
                    inputMode="decimal"
                    placeholder={getQtyPlaceholder(selectedUnitDef.code)}
                    style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem", backgroundColor: "#FFFFFF" }}
                  />
                  <span style={{ fontSize: "0.72rem", fontWeight: 400, color: "#64748B" }}>
                    In {selectedUnitDef.shortLabel} (e.g. {getQtyPlaceholder(selectedUnitDef.code).replace("e.g. ", "")} {selectedUnitDef.shortLabel})
                  </span>
                </label>

                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Measurement Unit</span>
                  <SearchableSelect
                    value={measurementUnit}
                    onChange={(v) => setMeasurementUnit(v as MeasurementUnitCode)}
                    searchPlaceholder="Search kg, L, g, ml, bottle..."
                    options={MEASUREMENT_UNITS.map((u) => ({
                      value: u.code,
                      label: u.label,
                      keywords: `${u.code} ${u.shortLabel} ${u.label}`,
                    }))}
                  />
                  {(() => {
                    const baseWord =
                      selectedUnitDef.baseUnit === "G"
                        ? "grams"
                        : selectedUnitDef.baseUnit === "ML"
                          ? "ml"
                          : "pieces";
                    return (
                      <span style={{ fontSize: "0.72rem", fontWeight: 400, color: "#64748B" }}>
                        Saved in {baseWord}
                        {selectedUnitDef.factorToBase !== "1"
                          ? ` (1 ${selectedUnitDef.shortLabel} = ${Number(selectedUnitDef.factorToBase).toLocaleString()} ${baseWord === "grams" ? "g" : baseWord})`
                          : ""}
                      </span>
                    );
                  })()}
                </label>

                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>{editingItem ? "New Price Bought (GHS)" : "Price Bought (GHS)"}</span>
                  <input
                    value={packPricePaid}
                    onChange={(e) => setPackPricePaid(e.target.value)}
                    inputMode="decimal"
                    placeholder={
                      editingItem?.latestCostPerBase
                        ? "Leave blank to keep current"
                        : selectedUnitDef.code === "KG"
                          ? "e.g. 650"
                          : selectedUnitDef.code === "ML"
                            ? "e.g. 200"
                            : "e.g. 100"
                    }
                    style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem", backgroundColor: "#FFFFFF" }}
                  />
                  <span style={{ fontSize: "0.72rem", fontWeight: 400, color: "#64748B" }}>
                    Total amount paid for that quantity
                  </span>
                </label>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.35rem" }}>
                <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "#64748B", marginRight: "0.15rem" }}>
                  Quick sizes:
                </span>
                {getQtyPresets(selectedUnitDef.code).map((preset) => {
                  const active = packQty.trim() === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setPackQty(preset)}
                      style={{
                        padding: "0.22rem 0.6rem",
                        borderRadius: "999px",
                        border: `1px solid ${active ? oystaTheme.colors.navy[900] : "#CBD5E1"}`,
                        backgroundColor: active ? oystaTheme.colors.navy[900] : "#FFFFFF",
                        color: active ? "#FFFFFF" : oystaTheme.colors.navy[900],
                        fontSize: "0.72rem",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      {preset} {selectedUnitDef.shortLabel}
                    </button>
                  );
                })}
              </div>

              {pricingCalc ? (
                <div
                  style={{
                    backgroundColor: "#F0FDF4",
                    border: "1px solid #86EFAC",
                    borderRadius: "0.55rem",
                    padding: "0.65rem 0.85rem",
                    display: "grid",
                    gap: "0.2rem",
                    fontSize: "0.8rem",
                    color: "#14532D",
                  }}
                >
                  <div>
                    <strong>Unit Price:</strong>{" "}
                    <strong style={{ fontSize: "0.9rem" }}>
                      {formatUnitMoney(pricingCalc.unitCostInSelected)} per {selectedUnitDef.shortLabel}
                    </strong>{" "}
                    <span style={{ color: "#166534" }}>
                      ({fmtGhs(pricingCalc.priceDec.toFixed(2))} ÷ {pricingCalc.qtyDec.toString()} {selectedUnitDef.shortLabel})
                    </span>
                  </div>
                  {selectedUnitDef.factorToBase !== "1" && (
                    <div style={{ fontSize: "0.76rem", color: "#166534" }}>
                      <strong>Recipe Base Cost:</strong>{" "}
                      {formatUnitMoney(pricingCalc.costPerBaseDec)} per {selectedUnitDef.baseUnit.toLowerCase()}{" "}
                      ({fmtQtyCompact(pricingCalc.totalBaseUnits.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(), 6)}{" "}
                      {selectedUnitDef.baseUnit.toLowerCase()} total)
                    </div>
                  )}
                </div>
              ) : packPricePaid.trim() && !packQty.trim() ? (
                <div
                  style={{
                    backgroundColor: "#FFFBEB",
                    border: "1px solid #FCD34D",
                    borderRadius: "0.55rem",
                    padding: "0.55rem 0.8rem",
                    fontSize: "0.78rem",
                    fontWeight: 600,
                    color: "#92400E",
                  }}
                >
                  Enter the Quantity Bought (e.g. 1, 8, or 25) to calculate the unit price.
                </div>
              ) : editingItem?.latestCostPerBase && !isBaseUnitChanging ? (
                <div
                  style={{
                    backgroundColor: "#FFFFFF",
                    border: "1px solid #E2E8F0",
                    borderRadius: "0.55rem",
                    padding: "0.55rem 0.8rem",
                    fontSize: "0.78rem",
                    color: "#334155",
                  }}
                >
                  Current saved cost:{" "}
                  <strong>
                    {formatUnitMoney(
                      new Decimal(editingItem.latestCostPerBase).mul(new Decimal(selectedUnitDef.factorToBase)),
                    )}{" "}
                    per {selectedUnitDef.shortLabel}
                  </strong>{" "}
                  — enter a new Price Bought above only if the price changed.
                </div>
              ) : (
                <div
                  style={{
                    border: "1px dashed #CBD5E1",
                    borderRadius: "0.55rem",
                    padding: "0.55rem 0.8rem",
                    fontSize: "0.76rem",
                    color: "#64748B",
                  }}
                >
                  Enter Quantity and Price Bought above to auto-calculate unit price and recipe cost.
                </div>
              )}
            </div>

            {editingItem && isBaseUnitChanging && (
              <div
                style={{
                  backgroundColor:
                    baseUnitImpact && !baseUnitImpact.canChangeDirectly ? "#FFFBEB" : "#F0FDF4",
                  border: `1px solid ${
                    baseUnitImpact && !baseUnitImpact.canChangeDirectly ? "#F59E0B" : "#86EFAC"
                  }`,
                  borderRadius: "0.6rem",
                  padding: "0.85rem 1rem",
                  display: "grid",
                  gap: "0.45rem",
                  fontSize: "0.82rem",
                  color: "#1E293B",
                }}
              >
                <div style={{ fontWeight: 800, color: baseUnitImpact && !baseUnitImpact.canChangeDirectly ? "#92400E" : "#166534" }}>
                  Base Unit Change Warning: {editingItem.baseUnit} → {selectedBaseUnit}
                </div>
                {impactLoading ? (
                  <div style={{ color: "#475569" }}>Checking current stock balances, lots &amp; reservations…</div>
                ) : baseUnitImpact ? (
                  baseUnitImpact.canChangeDirectly ? (
                    <div style={{ color: "#166534", fontWeight: 600 }}>
                      Safe to switch: Book, Usable, Reserved &amp; Lot balances are all 0 across all locations.
                    </div>
                  ) : (
                    <div style={{ display: "grid", gap: "0.3rem", color: "#92400E" }}>
                      <div style={{ fontWeight: 600 }}>
                        Non-zero stock or reservations exist across {baseUnitImpact.nonZeroBalances.length} location(s)
                        {baseUnitImpact.nonZeroLotCount > 0 ? `, ${baseUnitImpact.nonZeroLotCount} lot(s)` : ""}
                        {baseUnitImpact.activeReservationCount > 0
                          ? `, ${baseUnitImpact.activeReservationCount} active reservation(s)`
                          : ""}
                        . When you save, you will be prompted to confirm forcing them all to 0.
                      </div>
                      <ul style={{ margin: "0.15rem 0 0", paddingLeft: "1.2rem" }}>
                        {baseUnitImpact.nonZeroBalances.map((loc) => (
                          <li key={loc.locationId}>
                            <strong>{loc.locationName}:</strong> Book {fmtQtyCompact(loc.bookQty)}, Usable{" "}
                            {fmtQtyCompact(loc.usableQty)}, Reserved {fmtQtyCompact(loc.reservedQty)} {editingItem.baseUnit}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                ) : null}
                <ul style={{ margin: "0.15rem 0 0", paddingLeft: "1.2rem", color: "#334155", display: "grid", gap: "0.2rem" }}>
                  {editingItem.latestCostPerBase && (
                    <li>
                      <strong>Required:</strong> Enter <strong>Quantity Bought</strong> and <strong>Price Bought</strong> in {selectedUnitDef.shortLabel} above so unit costing in {selectedBaseUnit} stays accurate.
                    </li>
                  )}
                  <li>
                    Verify <strong>Quantity Bought / Pack Size</strong> matches {selectedUnitDef.shortLabel} (e.g. <code>750</code> for a 750ml bottle).
                  </li>
                  {baseUnitImpact && baseUnitImpact.linkedRecipeCount > 0 && (
                    <li>
                      <strong>{baseUnitImpact.linkedRecipeCount} linked recipe(s)</strong> use this item — review recipe quantities after switching.
                    </li>
                  )}
                  {baseUnitImpact?.hasLedgerHistory && (
                    <li>Past ledger events remain immutable in GHS value; only future entries use {selectedBaseUnit}.</li>
                  )}
                </ul>
              </div>
            )}

            <div className="oysta-form-footer">
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.55rem",
                  fontSize: "0.86rem",
                  fontWeight: 600,
                  color: oystaTheme.colors.navy[900],
                  cursor: "pointer",
                  userSelect: "none",
                }}
              >
                <input type="checkbox" checked={isCritical} onChange={(e) => setIsCritical(e.target.checked)} />
                <span>Critical stock item (daily check)</span>
              </label>
              <button
                type="submit"
                disabled={saving}
                style={{
                  padding: "0.65rem 1.35rem",
                  borderRadius: "0.5rem",
                  backgroundColor: oystaTheme.colors.navy[900],
                  color: "#fff",
                  border: "none",
                  fontWeight: 700,
                  cursor: saving ? "wait" : "pointer",
                  opacity: saving ? 0.7 : 1,
                }}
              >
                {saving ? "Saving..." : editingItem ? "Save Changes" : "Create Item"}
              </button>
            </div>
          </form>
        </Modal>

        <Modal
          open={showBaseUnitConfirm}
          onClose={() => {
            if (!saving) setShowBaseUnitConfirm(false);
          }}
          disableClose={saving}
          maxWidth="540px"
          ariaLabel="Confirm Base Unit Change"
        >
          <div style={{ padding: "1.4rem", display: "grid", gap: "0.95rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
              <h2 style={{ margin: 0, fontSize: "1.1rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                Confirm Base Unit Change
              </h2>
              <button
                type="button"
                onClick={() => setShowBaseUnitConfirm(false)}
                disabled={saving}
                style={{
                  background: "#F8FAFC",
                  border: "1px solid #CBD5E1",
                  borderRadius: "0.4rem",
                  padding: "0.3rem 0.65rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
            </div>

            {editingItem && (
              <div style={{ fontSize: "0.86rem", color: "#334155", lineHeight: 1.5 }}>
                You are changing <strong>{editingItem.name} ({editingItem.code})</strong> from{" "}
                <strong>{editingItem.baseUnit}</strong> to <strong>{selectedBaseUnit}</strong>.
                {pricingCalc && (
                  <>
                    {" "}
                    New unit cost will be set to{" "}
                    <strong>
                      {formatUnitMoney(pricingCalc.unitCostInSelected)} per {selectedUnitDef.shortLabel}
                    </strong>
                    .
                  </>
                )}
              </div>
            )}

            {impactLoading ? (
              <div style={{ fontSize: "0.84rem", color: "#475569" }}>Checking current balances across all locations…</div>
            ) : baseUnitImpact && !baseUnitImpact.canChangeDirectly ? (
              <>
                <div
                  style={{
                    backgroundColor: "#FEF2F2",
                    border: "1px solid #FCA5A5",
                    borderRadius: "0.55rem",
                    padding: "0.8rem 0.95rem",
                    display: "grid",
                    gap: "0.4rem",
                    fontSize: "0.82rem",
                    color: "#991B1B",
                  }}
                >
                  <div style={{ fontWeight: 800 }}>
                    Active balances must be 0 before switching units:
                  </div>
                  <ul style={{ margin: 0, paddingLeft: "1.2rem", display: "grid", gap: "0.2rem" }}>
                    {baseUnitImpact.nonZeroBalances.map((loc) => (
                      <li key={loc.locationId}>
                        <strong>{loc.locationName}:</strong> Book {fmtQtyCompact(loc.bookQty)}, Usable{" "}
                        {fmtQtyCompact(loc.usableQty)}, Reserved {fmtQtyCompact(loc.reservedQty)}{" "}
                        {editingItem?.baseUnit}
                      </li>
                    ))}
                    {baseUnitImpact.nonZeroLotCount > 0 && (
                      <li>{baseUnitImpact.nonZeroLotCount} non-zero stock lot(s) will be set to 0</li>
                    )}
                    {baseUnitImpact.activeReservationCount > 0 && (
                      <li>{baseUnitImpact.activeReservationCount} active reservation(s) will be cancelled</li>
                    )}
                  </ul>
                  <div style={{ fontSize: "0.78rem", color: "#7F1D1D" }}>
                    Forcing to 0 posts immutable <code>COUNT_ADJUSTMENT</code> ledger events and writes a critical audit record.
                  </div>
                </div>

                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "0.55rem",
                    fontSize: "0.84rem",
                    fontWeight: 700,
                    color: "#1E293B",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={confirmForceZero}
                    onChange={(e) => setConfirmForceZero(e.target.checked)}
                    style={{ marginTop: "0.18rem" }}
                  />
                  <span>
                    Force all Book, Usable, Reserved &amp; Lot balances for this item to 0 across all locations before changing the base unit
                  </span>
                </label>

                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8rem", fontWeight: 600 }}>
                  <span>Reason (optional, saved to Audit Trail)</span>
                  <input
                    value={baseUnitChangeReason}
                    onChange={(e) => setBaseUnitChangeReason(e.target.value)}
                    placeholder="e.g. Converting whisky from bottles to ml for bar tracking"
                    style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                  />
                </label>
              </>
            ) : (
              <div
                style={{
                  backgroundColor: "#F0FDF4",
                  border: "1px solid #86EFAC",
                  borderRadius: "0.55rem",
                  padding: "0.75rem 0.9rem",
                  fontSize: "0.83rem",
                  color: "#166534",
                  fontWeight: 600,
                }}
              >
                All Book, Usable, Reserved &amp; Lot balances are already 0 across all locations. Historical ledger rows remain immutable in GHS; future transactions will use {selectedBaseUnit}.
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => setShowBaseUnitConfirm(false)}
                disabled={saving}
                style={{
                  padding: "0.6rem 1rem",
                  borderRadius: "0.45rem",
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#F8FAFC",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              {baseUnitImpact && !baseUnitImpact.canChangeDirectly ? (
                <button
                  type="button"
                  disabled={!confirmForceZero || saving || impactLoading}
                  onClick={() =>
                    void executeSave({
                      forceZeroBalances: true,
                      reason: baseUnitChangeReason,
                    })
                  }
                  style={{
                    padding: "0.6rem 1.15rem",
                    borderRadius: "0.45rem",
                    border: "none",
                    backgroundColor: !confirmForceZero || saving ? "#94A3B8" : "#B91C1C",
                    color: "#FFFFFF",
                    fontWeight: 700,
                    cursor: !confirmForceZero || saving ? "not-allowed" : "pointer",
                  }}
                >
                  {saving ? "Zeroing & Saving..." : "Force Zero & Change Base Unit"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving || impactLoading}
                  onClick={() => void executeSave()}
                  style={{
                    padding: "0.6rem 1.15rem",
                    borderRadius: "0.45rem",
                    border: "none",
                    backgroundColor: oystaTheme.colors.navy[900],
                    color: "#FFFFFF",
                    fontWeight: 700,
                    cursor: saving || impactLoading ? "wait" : "pointer",
                  }}
                >
                  {saving ? "Saving..." : "Confirm Base Unit Change"}
                </button>
              )}
            </div>
          </div>
        </Modal>

        <Modal
          open={Boolean(deactivatingItem)}
          onClose={() => {
            if (!deactivating) setDeactivatingItem(null);
          }}
          disableClose={deactivating}
          maxWidth="460px"
          ariaLabel="Move Item to Deactivated History"
        >
          <form onSubmit={confirmDeactivate} style={{ padding: "1.4rem", display: "grid", gap: "0.95rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
              <h2 style={{ margin: 0, fontSize: "1.1rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                Move Item to History
              </h2>
              <button
                type="button"
                onClick={() => setDeactivatingItem(null)}
                disabled={deactivating}
                style={{
                  background: "#F8FAFC",
                  border: "1px solid #CBD5E1",
                  borderRadius: "0.4rem",
                  padding: "0.3rem 0.65rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
            </div>
            {deactivatingItem && (
              <p style={{ margin: 0, fontSize: "0.86rem", color: "#334155", lineHeight: 1.5 }}>
                Move <strong>{deactivatingItem.name} ({deactivatingItem.code})</strong> to{" "}
                <strong>Deactivated History</strong>? It will be removed from the active list, dashboards, and new transactions, while all past stock movements and reports stay intact. You can restore it anytime from the History tab.
              </p>
            )}
            <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.82rem", fontWeight: 600 }}>
              <span>Reason</span>
              <input
                value={deactivateReason}
                onChange={(e) => setDeactivateReason(e.target.value)}
                required
                minLength={3}
                placeholder="e.g. Discontinued by supplier"
                style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
              />
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem" }}>
              <button
                type="button"
                onClick={() => setDeactivatingItem(null)}
                disabled={deactivating}
                style={{
                  padding: "0.55rem 1rem",
                  borderRadius: "0.45rem",
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#F8FAFC",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deactivating}
                style={{
                  padding: "0.55rem 1.1rem",
                  borderRadius: "0.45rem",
                  border: "none",
                  backgroundColor: "#B91C1C",
                  color: "#FFFFFF",
                  fontWeight: 700,
                  cursor: deactivating ? "wait" : "pointer",
                }}
              >
                {deactivating ? "Moving..." : "Move to History"}
              </button>
            </div>
          </form>
        </Modal>

        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            onClick={() => {
              setViewTab("ACTIVE");
              setPage(1);
            }}
            style={{
              padding: "0.55rem 1rem",
              borderRadius: "0.5rem",
              border: viewTab === "ACTIVE" ? "none" : "1px solid #CBD5E1",
              backgroundColor: viewTab === "ACTIVE" ? oystaTheme.colors.navy[900] : "#FFFFFF",
              color: viewTab === "ACTIVE" ? "#FFFFFF" : oystaTheme.colors.navy[900],
              fontWeight: 700,
              fontSize: "0.86rem",
              cursor: "pointer",
            }}
          >
            Active Stock Items ({activeCount})
          </button>
          <button
            type="button"
            onClick={() => {
              setViewTab("HISTORY");
              setPage(1);
            }}
            style={{
              padding: "0.55rem 1rem",
              borderRadius: "0.5rem",
              border: viewTab === "HISTORY" ? "none" : "1px solid #CBD5E1",
              backgroundColor: viewTab === "HISTORY" ? "#475569" : "#FFFFFF",
              color: viewTab === "HISTORY" ? "#FFFFFF" : "#334155",
              fontWeight: 700,
              fontSize: "0.86rem",
              cursor: "pointer",
            }}
          >
            Deactivated History ({deactivatedCount})
          </button>
        </div>

        <div className="oysta-filter-bar">
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search item code, name, or category..."
            style={{ padding: "0.55rem 0.75rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem", minHeight: "44px" }}
          />
          <SearchableSelect
            value={modeFilter}
            onChange={(v) => {
              setModeFilter(v);
              setPage(1);
            }}
            options={[
              { value: "ALL", label: "All Flow Paths" },
              { value: "PASS_THROUGH", label: "Pass-Through Only" },
              { value: "PROCESSED", label: "Processed Only" },
            ]}
          />
          <SearchableSelect
            value={catFilter}
            onChange={(v) => {
              setCatFilter(v);
              setPage(1);
            }}
            options={[{ value: "ALL", label: "All Categories" }, ...categoryOptions]}
          />
        </div>

        {loading ? (
          <PageLoader label="Loading stock items..." />
        ) : (
          <div style={{ backgroundColor: "#fff", border: "1px solid #E2E8F0", borderRadius: "0.75rem", overflow: "hidden" }}>
            <div className="oysta-table-wrap">
            {viewTab === "ACTIVE" ? (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
                <thead>
                  <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                    <th style={{ padding: "0.75rem" }}>Code</th>
                    <th style={{ padding: "0.75rem" }}>Item Name</th>
                    <th style={{ padding: "0.75rem" }}>Category</th>
                    <th style={{ padding: "0.75rem" }}>Base Unit</th>
                    <th style={{ padding: "0.75rem" }}>Flow Path</th>
                    <th style={{ padding: "0.75rem" }}>Default Pack</th>
                    <th style={{ padding: "0.75rem" }}>Latest Cost / Base</th>
                    <th style={{ padding: "0.75rem" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ padding: "2rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                        No active stock items match your filter.
                      </td>
                    </tr>
                  ) : (
                    filtered.slice((page - 1) * pageSize, page * pageSize).map((item) => {
                      const defPack = item.packConversions.find((p) => p.isDefaultPurchase) ?? item.packConversions[0];
                      return (
                        <tr key={item.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                          <td style={{ padding: "0.68rem", fontFamily: "monospace", fontWeight: 600, whiteSpace: "nowrap" }}>{item.code}</td>
                          <td style={{ padding: "0.68rem", fontWeight: 700 }}>{item.name}</td>
                          <td style={{ padding: "0.68rem" }}>{item.category}</td>
                          <td style={{ padding: "0.68rem", whiteSpace: "nowrap" }}>
                            {item.baseUnit === "G"
                              ? "G (kg)"
                              : item.baseUnit === "ML"
                                ? "ML (L / cl)"
                                : "PIECE"}
                          </td>
                          <td style={{ padding: "0.68rem" }}>
                            <span
                              style={{
                                padding: "0.2rem 0.55rem",
                                borderRadius: "999px",
                                fontSize: "0.74rem",
                                fontWeight: 700,
                                whiteSpace: "nowrap",
                                display: "inline-block",
                                backgroundColor: item.handlingMode === "PROCESSED" ? "#FEF3C7" : "#E0E7FF",
                                color: item.handlingMode === "PROCESSED" ? "#92400E" : "#1E3A8A",
                              }}
                            >
                              {item.handlingMode === "PROCESSED" ? "Processed (1→2→3)" : "Pass-Through (1→3)"}
                            </span>
                          </td>
                          <td style={{ padding: "0.68rem", whiteSpace: "nowrap" }}>
                            {defPack ? `${defPack.packName} (${fmtQtyCompact(defPack.baseUnitsPerPack)} ${item.baseUnit})` : "—"}
                          </td>
                          <td style={{ padding: "0.68rem", whiteSpace: "nowrap" }}>
                            {item.latestCostPerBase ? fmtGhs(item.latestCostPerBase) : "UNCOSTED"}
                          </td>
                          <td style={{ padding: "0.68rem", display: "flex", gap: "0.4rem" }}>
                            <button
                              type="button"
                              onClick={() => openEdit(item)}
                              style={{ padding: "0.3rem 0.65rem", borderRadius: "0.35rem", backgroundColor: "#E2E8F0", border: "none", fontWeight: 600, cursor: "pointer" }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => promptDeactivate(item)}
                              style={{
                                padding: "0.3rem 0.65rem",
                                borderRadius: "0.35rem",
                                backgroundColor: "#FEE2E2",
                                color: "#991B1B",
                                border: "none",
                                fontWeight: 600,
                                cursor: "pointer",
                              }}
                            >
                              Deactivate
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
                <thead>
                  <tr style={{ backgroundColor: "#334155", color: "#fff", textAlign: "left" }}>
                    <th style={{ padding: "0.75rem" }}>Code</th>
                    <th style={{ padding: "0.75rem" }}>Item Name</th>
                    <th style={{ padding: "0.75rem" }}>Category</th>
                    <th style={{ padding: "0.75rem" }}>Base Unit</th>
                    <th style={{ padding: "0.75rem" }}>Last Cost / Base</th>
                    <th style={{ padding: "0.75rem" }}>Deactivated On</th>
                    <th style={{ padding: "0.75rem" }}>Deactivated By</th>
                    <th style={{ padding: "0.75rem" }}>Reason</th>
                    <th style={{ padding: "0.75rem" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={9} style={{ padding: "2rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                        No deactivated items in history yet.
                      </td>
                    </tr>
                  ) : (
                    filtered.slice((page - 1) * pageSize, page * pageSize).map((item) => (
                      <tr key={item.id} style={{ borderTop: "1px solid #E2E8F0", backgroundColor: "#F8FAFC" }}>
                        <td style={{ padding: "0.68rem", fontFamily: "monospace", fontWeight: 600, color: "#475569", whiteSpace: "nowrap" }}>{item.code}</td>
                        <td style={{ padding: "0.68rem", fontWeight: 700, color: "#334155" }}>{item.name}</td>
                        <td style={{ padding: "0.68rem", color: "#475569" }}>{item.category}</td>
                        <td style={{ padding: "0.68rem", color: "#475569", whiteSpace: "nowrap" }}>
                          {item.baseUnit === "G"
                            ? "G (kg)"
                            : item.baseUnit === "ML"
                              ? "ML (L / cl)"
                              : "PIECE"}
                        </td>
                        <td style={{ padding: "0.68rem", color: "#475569", whiteSpace: "nowrap" }}>
                          {item.latestCostPerBase ? fmtGhs(item.latestCostPerBase) : "UNCOSTED"}
                        </td>
                        <td style={{ padding: "0.68rem", color: "#475569", whiteSpace: "nowrap" }}>
                          {item.deactivatedAt
                            ? new Date(item.deactivatedAt).toLocaleString([], {
                                year: "numeric",
                                month: "short",
                                day: "2-digit",
                                hour: "2-digit",
                                minute: "2-digit",
                              })
                            : "—"}
                        </td>
                        <td style={{ padding: "0.68rem", color: "#475569", whiteSpace: "nowrap" }}>
                          {item.deactivatedBy ?? "System"}
                        </td>
                        <td style={{ padding: "0.68rem", color: "#475569", maxWidth: "260px" }}>
                          {item.deactivationReason ?? "—"}
                        </td>
                        <td style={{ padding: "0.68rem", whiteSpace: "nowrap" }}>
                          <button
                            type="button"
                            onClick={() => void handleRestore(item)}
                            style={{
                              padding: "0.32rem 0.7rem",
                              borderRadius: "0.35rem",
                              backgroundColor: "#DCFCE7",
                              color: "#166534",
                              border: "none",
                              fontWeight: 700,
                              cursor: "pointer",
                            }}
                          >
                            Restore to Active
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
            </div>
            <Pagination
              totalItems={filtered.length}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </div>
        )}
      </main>
    </AuthGuard>
  );
}
