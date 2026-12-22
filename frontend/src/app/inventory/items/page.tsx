"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ALL_ITEM_CATEGORIES,
  Decimal,
  getMeasurementUnit,
  inferMeasurementUnit,
  MEASUREMENT_UNITS,
  toBaseQuantity,
  toBaseUnitCost,
  type MeasurementUnitCode,
} from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { Modal } from "../../../components/Modal";
import { PackCostCalculator } from "../../../components/PackCostCalculator";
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

export default function StockItemsManagementPage() {
  const [items, setItems] = useState<ItemRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [modeFilter, setModeFilter] = useState("ALL");
  const [catFilter, setCatFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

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
  const [baseUnitsPerPack, setBaseUnitsPerPack] = useState("");
  const [unitCostPerBase, setUnitCostPerBase] = useState("");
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

  const selectedBaseUnit = getMeasurementUnit(measurementUnit).baseUnit;
  const isBaseUnitChanging = Boolean(editingItem && selectedBaseUnit !== editingItem.baseUnit);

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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (modeFilter !== "ALL" && item.handlingMode !== modeFilter) return false;
      if (catFilter !== "ALL" && item.category !== catFilter) return false;
      if (q) {
        return (
          item.code.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, search, modeFilter, catFilter]);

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
    setBaseUnitsPerPack("");
    setUnitCostPerBase("");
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
    setBaseUnitsPerPack(
      defPack
        ? toBaseUnitCost(defPack.baseUnitsPerPack, unitDef.factorToBase)
        : "",
    );
    setUnitCostPerBase("");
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
    const packs: Array<{ packName: string; baseUnitsPerPack: string; isDefaultPurchase: boolean }> = [];
    if (packName.trim() && Number(baseUnitsPerPack) > 0) {
      packs.push({
        packName: packName.trim(),
        baseUnitsPerPack: toBaseQuantity(baseUnitsPerPack.trim(), unitDef.factorToBase),
        isDefaultPurchase: true,
      });
    } else if (unitDef.defaultPackName) {
      packs.push({
        packName: unitDef.defaultPackName,
        baseUnitsPerPack: unitDef.factorToBase,
        isDefaultPurchase: true,
      });
    }
    const costPerBase =
      unitCostPerBase.trim() && Number(unitCostPerBase) > 0
        ? toBaseUnitCost(unitCostPerBase.trim(), unitDef.factorToBase)
        : null;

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

    if (editingItem && isBaseUnitChanging) {
      if (editingItem.latestCostPerBase && (!unitCostPerBase.trim() || Number(unitCostPerBase) <= 0)) {
        setErr(
          `Please enter a New Cost per Unit in ${selectedBaseUnit} before changing Measurement Unit from ${editingItem.baseUnit} to ${selectedBaseUnit}.`,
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

  async function handleToggleActive(item: ItemRow) {
    const token = getStoredToken();
    if (!token) return;
    setErr(null);
    setMsg(null);
    const res = item.isActive
      ? await fetch(`${getApiUrl()}/api/v1/masters/items/${item.id}/deactivate`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ reason: "Deactivated from Stock Items management" }),
        })
      : await fetch(`${getApiUrl()}/api/v1/masters/items/${item.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ isActive: true }),
        });
    if (res.ok) {
      setMsg(`${item.name} ${item.isActive ? "deactivated" : "reactivated"}.`);
      await loadItems();
    } else {
      setErr("Failed to update item status.");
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
                <span>Item Code (System-Generated)</span>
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
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Item Name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="e.g. Chicken Wings Box"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Category</span>
                <SearchableSelect value={category} onChange={setCategory} options={categoryOptions} />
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
                  const u = getMeasurementUnit(measurementUnit);
                  return u.factorToBase !== "1" || u.defaultPackName ? (
                    <span style={{ fontSize: "0.74rem", fontWeight: 500, color: oystaTheme.colors.status.neutral }}>
                      Ledger unit: <strong>{u.baseUnit}</strong>
                      {u.factorToBase !== "1"
                        ? ` (1 ${u.shortLabel} = ${Number(u.factorToBase).toLocaleString()} ${u.baseUnit})`
                        : ""}
                    </span>
                  ) : null;
                })()}
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Stock Flow Path</span>
                <SearchableSelect
                  value={handlingMode}
                  onChange={(v) => setHandlingMode(v as "PASS_THROUGH" | "PROCESSED")}
                  options={[
                    { value: "PASS_THROUGH", label: "Pass-Through (Sub-store 1 → Sub-store 3)" },
                    { value: "PROCESSED", label: "Processed (Sub-store 1 → Sub-store 2 → Sub-store 3)" },
                  ]}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Storage Type</span>
                <SearchableSelect
                  value={storageType}
                  onChange={(v) => setStorageType(v as "DRY" | "CHILLED" | "FROZEN" | "AMBIENT")}
                  options={[
                    { value: "DRY", label: "Dry Store" },
                    { value: "CHILLED", label: "Chilled / Fridge" },
                    { value: "FROZEN", label: "Frozen / Deep Freezer" },
                    { value: "AMBIENT", label: "Ambient" },
                  ]}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Default Pack Name (optional)</span>
                <input
                  value={packName}
                  onChange={(e) => setPackName(e.target.value)}
                  placeholder="e.g. 25kg bag / box"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>
                  {(() => {
                    const names: Record<string, string> = {
                      PACK: "Pack",
                      BOTTLE: "Bottle",
                      CRATE: "Crate",
                      BAG: "Bag",
                      BOX: "Box",
                      TIN: "Tin",
                      PIECE: "Piece",
                      KG: "kg",
                      G: "g",
                      L: "L",
                      ML: "ml",
                      CL: "cl",
                    };
                    const u = getMeasurementUnit(measurementUnit);
                    return `Unit per ${names[u.code] ?? u.shortLabel} (optional)`;
                  })()}
                </span>
                <input
                  value={baseUnitsPerPack}
                  onChange={(e) => setBaseUnitsPerPack(e.target.value)}
                  inputMode="decimal"
                  placeholder={getMeasurementUnit(measurementUnit).code === "KG" ? "e.g. 25" : getMeasurementUnit(measurementUnit).code === "L" ? "e.g. 5" : "e.g. 24"}
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>
                  {editingItem ? "New Cost per Unit (GHS, optional)" : "Initial Cost per Unit (GHS)"}
                </span>
                <input
                  value={unitCostPerBase}
                  onChange={(e) => setUnitCostPerBase(e.target.value)}
                  inputMode="decimal"
                  placeholder={
                    editingItem?.latestCostPerBase
                      ? `Current: ${(
                          Number(editingItem.latestCostPerBase) *
                          Number(getMeasurementUnit(measurementUnit).factorToBase)
                        ).toFixed(2)} / unit`
                      : getMeasurementUnit(measurementUnit).code === "KG"
                        ? "e.g. 25.00"
                        : "e.g. 0.025"
                  }
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
              </label>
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
                      <strong>Required:</strong> Enter the <strong>New Cost per Unit</strong> in {selectedBaseUnit} so unit costing stays accurate.
                    </li>
                  )}
                  <li>
                    Verify <strong>Default Pack Size</strong> matches {selectedBaseUnit} (e.g. <code>750</code> for a 750ml bottle).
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

            <PackCostCalculator
              key={editingItem?.id ?? "new"}
              baseUnit={getMeasurementUnit(measurementUnit).baseUnit}
              defaultPackSize={
                editingItem?.packConversions.find((p) => p.isDefaultPurchase)?.baseUnitsPerPack
                  ? String(Number(editingItem.packConversions.find((p) => p.isDefaultPurchase)!.baseUnitsPerPack))
                  : undefined
              }
              onApplyUnitCost={(costPerBase) => {
                const unitDef = getMeasurementUnit(measurementUnit);
                const converted = new Decimal(costPerBase)
                  .mul(new Decimal(unitDef.factorToBase))
                  .toDecimalPlaces(6, Decimal.ROUND_HALF_UP)
                  .toString();
                setUnitCostPerBase(converted);
              }}
            />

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
                {unitCostPerBase.trim() && Number(unitCostPerBase) > 0 && (
                  <>
                    {" "}
                    New unit cost will be set based on <strong>GHS {unitCostPerBase.trim()}</strong>.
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
                  <th style={{ padding: "0.75rem" }}>Status</th>
                  <th style={{ padding: "0.75rem" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ padding: "2rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                      No stock items match your filter.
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
                        <td style={{ padding: "0.68rem" }}>
                          <span
                            style={{
                              padding: "0.18rem 0.5rem",
                              borderRadius: "999px",
                              fontSize: "0.72rem",
                              fontWeight: 700,
                              backgroundColor: item.isActive ? "#DCFCE7" : "#FEE2E2",
                              color: item.isActive ? "#166534" : "#991B1B",
                            }}
                          >
                            {item.isActive ? "Active" : "Inactive"}
                          </span>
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
                            onClick={() => void handleToggleActive(item)}
                            style={{
                              padding: "0.3rem 0.65rem",
                              borderRadius: "0.35rem",
                              backgroundColor: item.isActive ? "#FEE2E2" : "#DCFCE7",
                              color: item.isActive ? "#991B1B" : "#166534",
                              border: "none",
                              fontWeight: 600,
                              cursor: "pointer",
                            }}
                          >
                            {item.isActive ? "Deactivate" : "Reactivate"}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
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
