"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  getCompatibleInputUnits,
  getDefaultInputUnitValue,
  isVirtualUnitValue,
  toBaseQuantity,
} from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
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

export default function TransferPage() {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [locationsLoaded, setLocationsLoaded] = useState(false);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [sourceLocationId, setSourceLocationId] = useState("");
  const [destinationLocationId, setDestinationLocationId] = useState("");
  const [itemId, setItemId] = useState("");
  const [packConversionId, setPackConversionId] = useState("");
  const [inputQty, setInputQty] = useState("");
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
            setSourceLocationId(d.locations[0]!.id);
            setDestinationLocationId(d.locations[1]?.id ?? d.locations[0]!.id);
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

    if (!sourceLocationId || !destinationLocationId) {
      setErrorMsg("Select both source and destination locations.");
      return;
    }
    if (sourceLocationId === destinationLocationId) {
      setErrorMsg("Source and destination locations must be different.");
      return;
    }
    if (!itemId) {
      setErrorMsg("Please select an item.");
      return;
    }
    const qtyNum = Number(inputQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setErrorMsg("Transfer quantity must be greater than 0.");
      return;
    }

    setSubmitting(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const token = getStoredToken();
      const isVirtual = isVirtualUnitValue(packConversionId);
      const lineQty =
        isVirtual && activeVirtualUnit
          ? toBaseQuantity(inputQty, activeVirtualUnit.factorToBase)
          : inputQty;
      const result = await enqueueAndSyncIfOnline(
        "TRANSFER",
        today,
        {
          businessDate: today,
          sourceLocationId,
          destinationLocationId,
          transferType: "TRANSFER",
          lines: [
            {
              itemId,
              ...(packConversionId && !isVirtual ? { packConversionId } : {}),
              inputQty: lineQty,
            },
          ],
        },
        getApiUrl(),
        token,
      );
      if (result.status === "REJECTED") {
        setErrorMsg(result.errorMessage ?? "Transfer was rejected by server.");
        return;
      }
      setStatusMsg(
        result.status === "POSTED"
          ? `Transfer posted to inventory! Request ID: ${result.requestId}`
          : `Saved offline (QUEUED_OFFLINE) — will sync when online. Request ID: ${result.requestId}`,
      );
      setInputQty("");
    } catch {
      setErrorMsg("Failed to save transfer.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthGuard loginPath="/tablet/pin" requiredPermission="transfers:create">
      <form onSubmit={handleSubmit} style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}>
      <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700 }}>Transfer / Store Issue</h2>
      <label style={{ display: "grid", gap: "0.25rem" }}>
        <span>Source Location</span>
        <SearchableSelect
          value={sourceLocationId}
          onChange={setSourceLocationId}
          required
          placeholder={!locationsLoaded ? "Loading locations..." : locations.length === 0 ? "No locations assigned" : "Select source location..."}
          searchPlaceholder="Search source location..."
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
      <label style={{ display: "grid", gap: "0.25rem" }}>
        <span>Destination Location</span>
        <SearchableSelect
          value={destinationLocationId}
          onChange={setDestinationLocationId}
          required
          placeholder="Select destination location..."
          searchPlaceholder="Search destination location..."
          options={locations.map((loc) => ({
            value: loc.id,
            label: `${loc.name} (${loc.code})`,
            keywords: `${loc.code} ${loc.name}`,
          }))}
        />
      </label>
      <div className="oysta-grid-2">
        <label style={{ display: "grid", gap: "0.25rem" }}>
          <span>Item</span>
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
      <label style={{ display: "grid", gap: "0.25rem" }}>
        <span>Quantity ({activeUnitLabel})</span>
        <input value={inputQty} onChange={(e) => setInputQty(e.target.value)} required inputMode="decimal" style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
      </label>
      <button
        type="submit"
        disabled={submitting || !sourceLocationId || !destinationLocationId}
        style={{
          padding: "0.85rem",
          borderRadius: "0.5rem",
          backgroundColor: oystaTheme.colors.navy[800],
          color: "#fff",
          fontWeight: 700,
          border: "none",
          cursor: submitting || !sourceLocationId || !destinationLocationId ? "not-allowed" : "pointer",
          opacity: submitting || !sourceLocationId || !destinationLocationId ? 0.6 : 1,
        }}
      >
        {submitting ? "Submitting..." : "Submit Transfer"}
      </button>
      {statusMsg && <p style={{ color: oystaTheme.colors.status.warning, fontWeight: 600 }}>{statusMsg}</p>}
      {errorMsg && <p style={{ color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{errorMsg}</p>}
      </form>
    </AuthGuard>
  );
}
