"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  getCompatibleInputUnits,
  getDefaultInputUnitValue,
  isVirtualUnitValue,
  toBaseQuantity,
  toBaseUnitCost,
} from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { QuickAddItemForm, type CreatedItemOption } from "../../../components/QuickAddItemForm";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";
import { enqueueAndSyncIfOnline } from "../../../lib/offline/sync";

interface LocationOption {
  id: string;
  code: string;
  name: string;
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
}

export default function ReceivePage() {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [locationsLoaded, setLocationsLoaded] = useState(false);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [locationId, setLocationId] = useState("");
  const [itemId, setItemId] = useState("");
  const [packConversionId, setPackConversionId] = useState("");
  const [acceptedQty, setAcceptedQty] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [showAddItem, setShowAddItem] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLocationsLoaded(true);
      return;
    }
    const headers = { Authorization: `Bearer ${token}` };
    Promise.all([
      fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
      fetch(`${getApiUrl()}/api/v1/masters/items`, { headers }),
    ])
      .then(async ([locRes, itemRes]) => {
        if (locRes.ok) {
          const d = (await locRes.json()) as { locations?: LocationOption[] };
          if (d?.locations && d.locations.length > 0) {
            setLocations(d.locations);
            setLocationId(d.locations[0]!.id);
          }
        }
        if (itemRes.ok) {
          const d = (await itemRes.json()) as { items?: ItemOption[] };
          if (d?.items && d.items.length > 0) {
            setItems(d.items);
            setItemId(d.items[0]!.id);
            setPackConversionId(getDefaultInputUnitValue(d.items[0]!.baseUnit));
          }
        }
      })
      .catch(() => undefined)
      .finally(() => setLocationsLoaded(true));
  }, []);

  const selectedItem = items.find((i) => i.id === itemId);
  const itemPacks = selectedItem?.packConversions ?? [];
  const compatUnits = getCompatibleInputUnits(selectedItem?.baseUnit ?? "PIECE");
  const activeVirtualUnit = isVirtualUnitValue(packConversionId)
    ? compatUnits.find((u) => u.value === packConversionId) ?? null
    : null;
  const activeUnitLabel = activeVirtualUnit
    ? activeVirtualUnit.shortLabel
    : packConversionId
      ? itemPacks.find((p) => p.id === packConversionId)?.packName ?? "pack"
      : selectedItem?.baseUnit ?? "base unit";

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
    const qtyNum = Number(acceptedQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setErrorMsg("Accepted quantity must be greater than 0.");
      return;
    }
    const costNum = Number(unitCost);
    if (!Number.isFinite(costNum) || costNum < 0) {
      setErrorMsg("Unit cost must be 0 or greater.");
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
      const lineCost =
        isVirtual && activeVirtualUnit
          ? toBaseUnitCost(unitCost, activeVirtualUnit.factorToBase)
          : unitCost;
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
              unitCost: lineCost,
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
      setUnitCost("");
    } catch {
      setErrorMsg("Failed to save goods receipt.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthGuard loginPath="/tablet/pin" requiredPermission="receipts:create">
      <form onSubmit={handleSubmit} style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}>
      <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700 }}>Receive Goods (GRN)</h2>
      <label style={{ display: "grid", gap: "0.25rem" }}>
        <span>Location</span>
        <SearchableSelect
          value={locationId}
          onChange={setLocationId}
          required
          placeholder={!locationsLoaded ? "Loading locations..." : locations.length === 0 ? "No locations assigned" : "Select location..."}
          searchPlaceholder="Search location..."
          options={locations.map((loc) => ({
            value: loc.id,
            label: `${loc.name} (${loc.code})`,
            keywords: `${loc.code} ${loc.name}`,
          }))}
        />
        {locationsLoaded && locations.length === 0 && (
          <span style={{ color: oystaTheme.colors.status.danger, fontSize: "0.82rem", fontWeight: 600 }}>
            No locations are assigned to your account yet. Ask Super Admin to assign your Location Scope on /admin/users, then sign out and sign back in.
          </span>
        )}
      </label>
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
          <input value={acceptedQty} onChange={(e) => setAcceptedQty(e.target.value)} required inputMode="decimal" style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
        </label>
        <label style={{ display: "grid", gap: "0.25rem" }}>
          <span>Unit Cost (GHS per {activeUnitLabel})</span>
          <input value={unitCost} onChange={(e) => setUnitCost(e.target.value)} required inputMode="decimal" style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
        </label>
      </div>
      <button
        type="submit"
        disabled={submitting || !locationId || !itemId}
        style={{
          padding: "0.85rem",
          borderRadius: "0.5rem",
          backgroundColor: oystaTheme.colors.orange[500],
          color: "#fff",
          fontWeight: 700,
          border: "none",
          cursor: submitting || !locationId || !itemId ? "not-allowed" : "pointer",
          opacity: submitting || !locationId || !itemId ? 0.6 : 1,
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
