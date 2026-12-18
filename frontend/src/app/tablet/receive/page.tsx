"use client";

import { useEffect, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { QuickAddItemForm, type CreatedItemOption } from "../../../components/QuickAddItemForm";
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
          }
        }
      })
      .catch(() => undefined)
      .finally(() => setLocationsLoaded(true));
  }, []);

  const selectedItem = items.find((i) => i.id === itemId);
  const itemPacks = selectedItem?.packConversions ?? [];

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
      const result = await enqueueAndSyncIfOnline(
        "RECEIPT",
        today,
        {
          businessDate: today,
          locationId,
          lines: [
            {
              itemId,
              ...(packConversionId ? { packConversionId } : {}),
              acceptedQty,
              unitCost,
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
        <select value={locationId} onChange={(e) => setLocationId(e.target.value)} required style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}>
          {!locationsLoaded && <option value="">Loading locations...</option>}
          {locationsLoaded && locations.length === 0 && (
            <option value="">No locations assigned to your account</option>
          )}
          {locations.map((loc) => (
            <option key={loc.id} value={loc.id}>
              {loc.name} ({loc.code})
            </option>
          ))}
        </select>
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
          <select
            value={itemId}
            onChange={(e) => {
              setItemId(e.target.value);
              setPackConversionId("");
            }}
            required
            style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
          >
            {items.length === 0 && <option value="">No items in catalog yet</option>}
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({item.code}) — {item.baseUnit}
              </option>
            ))}
          </select>
        </label>
        <label style={{ display: "grid", gap: "0.25rem" }}>
          <span>Pack / Weight Unit</span>
          <select
            value={packConversionId}
            onChange={(e) => setPackConversionId(e.target.value)}
            style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
          >
            <option value="">Base Unit ({selectedItem?.baseUnit ?? "G/ML/PIECE"})</option>
            {itemPacks.map((p) => (
              <option key={p.id} value={p.id}>
                {p.packName} ({p.baseUnitsPerPack} {selectedItem?.baseUnit})
              </option>
            ))}
          </select>
        </label>
      </div>
      {showAddItem && (
        <QuickAddItemForm
          onCancel={() => setShowAddItem(false)}
          onCreated={(created: CreatedItemOption) => {
            setItems((prev) => [...prev, created]);
            setItemId(created.id);
            setPackConversionId(created.packConversions?.[0]?.id ?? "");
            setShowAddItem(false);
          }}
        />
      )}
      <label style={{ display: "grid", gap: "0.25rem" }}>
        <span>Accepted Quantity ({packConversionId ? "packs/boxes/bags" : selectedItem?.baseUnit ?? "base unit"})</span>
        <input value={acceptedQty} onChange={(e) => setAcceptedQty(e.target.value)} required inputMode="decimal" style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
      </label>
      <label style={{ display: "grid", gap: "0.25rem" }}>
        <span>Unit Cost (GHS per {packConversionId ? "pack/box/bag" : selectedItem?.baseUnit ?? "unit"})</span>
        <input value={unitCost} onChange={(e) => setUnitCost(e.target.value)} required inputMode="decimal" style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
      </label>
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
