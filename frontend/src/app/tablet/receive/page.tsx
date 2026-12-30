"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Decimal,
  getCompatibleInputUnits,
  getDefaultInputUnitValue,
  isVirtualUnitValue,
  toBaseQuantity,
} from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { LocationPicker, pickDefaultLocation } from "../../../components/LocationPicker";
import { QuickAddItemForm, type CreatedItemOption } from "../../../components/QuickAddItemForm";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { useRealtimeRefresh } from "../../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";
import { fmtGhs } from "../../../lib/format";
import { enqueueAndSyncIfOnline } from "../../../lib/offline/sync";

interface LocationOption {
  id: string;
  code: string;
  name: string;
  stockStage?: string;
  locationType?: string;
}

interface PackOption {
  id: string;
  packName: string;
  baseUnitsPerPack: string;
}

interface ItemOption {
  id: string;
  code: string;
  name: string;
  baseUnit: string;
  packConversions?: PackOption[];
  latestCostPerBase?: string | null;
  latestCostStatus?: string | null;
}

export default function ReceivePage() {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [locationsLoaded, setLocationsLoaded] = useState(false);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [locationId, setLocationId] = useState("");
  const [itemId, setItemId] = useState("");
  const [packConversionId, setPackConversionId] = useState("");
  const [acceptedQty, setAcceptedQty] = useState("");
  const [showAddItem, setShowAddItem] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLocationsLoaded(true);
      return;
    }
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const [locRes, itemRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
        fetch(`${getApiUrl()}/api/v1/masters/items`, { headers }),
      ]);
      if (locRes.ok) {
        const d = (await locRes.json()) as { locations?: LocationOption[] };
        if (d?.locations && d.locations.length > 0) {
          setLocations(d.locations);
          if (!silent) {
            const defaultLoc = pickDefaultLocation(d.locations, "SUB_STORE_1_BULK", "CENTRAL-STORE");
            if (defaultLoc) setLocationId((prev) => prev || defaultLoc.id);
          }
        }
      }
      if (itemRes.ok) {
        const d = (await itemRes.json()) as { items?: ItemOption[] };
        if (d?.items && d.items.length > 0) {
          setItems(d.items);
          if (!silent) {
            setItemId((prev) => prev || d.items![0]!.id);
            setPackConversionId((prev) => prev || getDefaultInputUnitValue(d.items![0]!.baseUnit));
          }
        }
      }
    } catch {
      // ignore offline load failure
    } finally {
      if (!silent) setLocationsLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useRealtimeRefresh(["inventory", "stock"], () => loadData(true));

  const selectedItem = items.find((i) => i.id === itemId);
  const itemPacks = selectedItem?.packConversions ?? [];
  const compatUnits = getCompatibleInputUnits(selectedItem?.baseUnit ?? "PIECE");
  const activeVirtualUnit = isVirtualUnitValue(packConversionId)
    ? compatUnits.find((u) => u.value === packConversionId) ?? null
    : null;
  const selectedPack = !activeVirtualUnit && packConversionId
    ? itemPacks.find((p) => p.id === packConversionId) ?? null
    : null;
  const activeUnitLabel = activeVirtualUnit
    ? activeVirtualUnit.shortLabel
    : selectedPack
      ? selectedPack.packName
      : selectedItem?.baseUnit ?? "base unit";

  const hasSavedCost = Boolean(
    selectedItem?.latestCostPerBase !== null &&
      selectedItem?.latestCostPerBase !== undefined &&
      selectedItem.latestCostPerBase !== "",
  );

  const displayUnitCostDec = (() => {
    if (!hasSavedCost || !selectedItem?.latestCostPerBase) return null;
    try {
      const baseCost = new Decimal(selectedItem.latestCostPerBase);
      if (!baseCost.isFinite()) return null;
      const factor = activeVirtualUnit
        ? activeVirtualUnit.factorToBase
        : selectedPack
          ? selectedPack.baseUnitsPerPack
          : "1";
      return baseCost.mul(factor);
    } catch {
      return null;
    }
  })();

  const estimatedTotalDec = (() => {
    if (!displayUnitCostDec || !acceptedQty.trim()) return null;
    try {
      const qty = new Decimal(acceptedQty.trim());
      if (!qty.isFinite() || qty.lte(0)) return null;
      return displayUnitCostDec.mul(qty);
    } catch {
      return null;
    }
  })();

  const formattedUnitCost = displayUnitCostDec
    ? displayUnitCostDec.gt(0) && displayUnitCostDec.lt("0.01")
      ? `GHS ${displayUnitCostDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4)}`
      : fmtGhs(displayUnitCostDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2))
    : null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);

    if (!locationId) {
      setErrorMsg("Please select a receiving location.");
      return;
    }
    if (!itemId) {
      setErrorMsg("Please select an item (or click + Add New Item).");
      return;
    }
    if (!hasSavedCost) {
      setErrorMsg("This item has no unit cost set yet. Set its cost under Stock Items (Add/Edit) before receiving.");
      return;
    }
    const qtyNum = Number(acceptedQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setErrorMsg("Accepted quantity must be greater than 0.");
      return;
    }

    setSubmitting(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const token = getStoredToken();
      const isVirtual = isVirtualUnitValue(packConversionId);
      const lineQty =
        isVirtual && activeVirtualUnit
          ? toBaseQuantity(acceptedQty, activeVirtualUnit.factorToBase)
          : acceptedQty;
      const result = await enqueueAndSyncIfOnline(
        "RECEIPT",
        today,
        {
          businessDate: today,
          locationId,
          lines: [
            {
              itemId,
              ...(packConversionId && !isVirtual ? { packConversionId } : {}),
              acceptedQty: lineQty,
            },
          ],
        },
        getApiUrl(),
        token,
      );
      if (result.status === "REJECTED") {
        setErrorMsg(result.errorMessage ?? "Goods receipt was rejected by server.");
        return;
      }
      setStatusMsg(
        result.status === "POSTED"
          ? `Posted to inventory! Request ID: ${result.requestId}`
          : `Saved offline (QUEUED_OFFLINE) — will sync when online. Request ID: ${result.requestId}`,
      );
      setAcceptedQty("");
    } catch {
      setErrorMsg("Failed to save goods receipt.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthGuard requiredPermission="receipts:create">
      <form onSubmit={handleSubmit} style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}>
        <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700 }}>Receive Goods (GRN)</h2>
        <LocationPicker
          label="Location"
          locations={locations}
          value={locationId}
          onChange={setLocationId}
          required
          loading={!locationsLoaded}
          emptyHint="No locations are assigned to your account yet. Ask Super Admin to assign your Location Scope on /admin/users, then sign out and sign back in."
        />
        <div className="oysta-grid-2">
          <label style={{ display: "grid", gap: "0.25rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>Item</span>
              <button
                type="button"
                onClick={() => setShowAddItem((v) => !v)}
                style={{ background: "none", border: "none", color: oystaTheme.colors.orange[600], fontWeight: 700, fontSize: "0.82rem", cursor: "pointer" }}
              >
                + Add New Item
              </button>
            </div>
            <SearchableSelect
              value={itemId}
              onChange={(val) => {
                setItemId(val);
                const next = items.find((i) => i.id === val);
                setPackConversionId(next ? getDefaultInputUnitValue(next.baseUnit) : "");
                setErrorMsg(null);
              }}
              required
              placeholder={items.length === 0 ? "No items in catalog yet" : "Select item..."}
              searchPlaceholder="Search item name or code..."
              options={items.map((item) => ({
                value: item.id,
                label: `${item.name} (${item.code}) — ${item.baseUnit}`,
                keywords: `${item.code} ${item.name} ${item.baseUnit}`,
              }))}
            />
          </label>
          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Pack / Measurement Unit</span>
            <SearchableSelect
              value={packConversionId}
              onChange={setPackConversionId}
              placeholder="Select unit (kg, L, pack...)"
              searchPlaceholder="Search kg, L, g, ml, pack..."
              options={[
                ...compatUnits.map((u) => ({
                  value: u.value,
                  label: u.label,
                  keywords: `${u.shortLabel} ${u.label}`,
                })),
                ...itemPacks.map((p) => ({
                  value: p.id,
                  label: `${p.packName} (${p.baseUnitsPerPack} ${selectedItem?.baseUnit})`,
                  keywords: p.packName,
                })),
              ]}
            />
          </label>
        </div>
        {showAddItem && (
          <QuickAddItemForm
            onCancel={() => setShowAddItem(false)}
            onCreated={(created: CreatedItemOption) => {
              setItems((prev) => [...prev, created]);
              setItemId(created.id);
              setPackConversionId(
                created.packConversions?.[0]?.id ?? getDefaultInputUnitValue(created.baseUnit),
              );
              setShowAddItem(false);
            }}
          />
        )}
        <div className="oysta-grid-2">
          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Accepted Quantity ({activeUnitLabel})</span>
            <input
              value={acceptedQty}
              onChange={(e) => setAcceptedQty(e.target.value)}
              required
              inputMode="decimal"
              placeholder="e.g. 10"
              style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
            />
          </label>

          <div style={{ display: "grid", gap: "0.25rem" }}>
            <span>Unit Cost (GHS per {activeUnitLabel}) — from Stock Items</span>
            {formattedUnitCost ? (
              <div
                style={{
                  padding: "0.62rem 0.75rem",
                  borderRadius: "0.5rem",
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#F8FAFC",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.4rem",
                  minHeight: "42px",
                }}
              >
                <strong style={{ color: oystaTheme.colors.navy[900], fontSize: "0.95rem", fontVariantNumeric: "tabular-nums" }}>
                  {formattedUnitCost}
                </strong>
                {estimatedTotalDec ? (
                  <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "#065F46" }}>
                    Est. Total: {fmtGhs(estimatedTotalDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2))}
                  </span>
                ) : (
                  <span style={{ fontSize: "0.74rem", color: "#64748B", fontWeight: 600 }}>
                    Picked automatically
                  </span>
                )}
              </div>
            ) : (
              <div
                style={{
                  padding: "0.62rem 0.75rem",
                  borderRadius: "0.5rem",
                  border: "1px solid #FCD34D",
                  backgroundColor: "#FFFBEB",
                  color: "#92400E",
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.4rem",
                  minHeight: "42px",
                }}
              >
                <span>UNCOSTED — Set unit cost first</span>
                <Link
                  href="/inventory/items"
                  style={{
                    color: oystaTheme.colors.orange[600],
                    textDecoration: "underline",
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    whiteSpace: "nowrap",
                  }}
                >
                  Set cost in Stock Items →
                </Link>
              </div>
            )}
          </div>
        </div>
        <button
          type="submit"
          disabled={submitting || !locationId || !itemId || !hasSavedCost}
          style={{
            padding: "0.85rem",
            borderRadius: "0.5rem",
            backgroundColor: oystaTheme.colors.orange[500],
            color: "#fff",
            fontWeight: 700,
            border: "none",
            cursor: submitting || !locationId || !itemId || !hasSavedCost ? "not-allowed" : "pointer",
            opacity: submitting || !locationId || !itemId || !hasSavedCost ? 0.6 : 1,
          }}
        >
          {submitting ? "Saving..." : "Save & Queue GRN"}
        </button>
        {statusMsg && <p style={{ color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{statusMsg}</p>}
        {errorMsg && <p style={{ color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{errorMsg}</p>}
      </form>
    </AuthGuard>
  );
}
