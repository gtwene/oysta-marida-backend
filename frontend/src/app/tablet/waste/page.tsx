"use client";

import { useEffect, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";

interface LocationOption {
  id: string;
  code: string;
  name: string;
}

interface ItemOption {
  id: string;
  code: string;
  name: string;
  baseUnit: string;
}

export default function TabletWastePage() {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [locationId, setLocationId] = useState("");
  const [itemId, setItemId] = useState("");
  const [baseQty, setBaseQty] = useState("");
  const [wasteType, setWasteType] = useState("SPOILAGE");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) return;
    const headers = { Authorization: `Bearer ${token}` };
    Promise.all([
      fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
      fetch(`${getApiUrl()}/api/v1/masters/items`, { headers }),
    ])
      .then(async ([locRes, itemRes]) => {
        if (locRes.ok) {
          const d = (await locRes.json()) as { locations?: LocationOption[] };
          const locs = d.locations ?? [];
          setLocations(locs);
          if (locs.length > 0) setLocationId(locs[0]!.id);
        }
        if (itemRes.ok) {
          const d = (await itemRes.json()) as { items?: ItemOption[] };
          const list = d.items ?? [];
          setItems(list);
          if (list.length > 0) setItemId(list[0]!.id);
        }
      })
      .catch(() => undefined);
  }, []);

  const selectedItem = items.find((i) => i.id === itemId);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErrorMsg(null);

    if (!locationId) {
      setErrorMsg("Select a location.");
      return;
    }
    if (!itemId) {
      setErrorMsg("Select an item.");
      return;
    }
    const qtyNum = Number(baseQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setErrorMsg("Quantity must be greater than 0.");
      return;
    }
    if (reason.trim().length < 3) {
      setErrorMsg("Enter a reason (at least 3 characters).");
      return;
    }

    const token = getStoredToken();
    if (!token) return;

    setSubmitting(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/waste`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          businessDate: new Date().toISOString().slice(0, 10),
          locationId,
          itemId,
          baseQty,
          wasteType,
          reason: reason.trim(),
        }),
      });
      const data = (await res.json()) as { error?: { message: string } };
      if (!res.ok) {
        setErrorMsg(data.error?.message ?? "Failed to record wastage.");
        return;
      }
      setMsg(`Wastage recorded (${wasteType}: ${baseQty} ${selectedItem?.baseUnit ?? ""}) and deducted from stock.`);
      setBaseQty("");
      setReason("");
    } catch {
      setErrorMsg("Network error while recording wastage.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthGuard loginPath="/tablet/pin" requiredPermission="waste:create">
      <form onSubmit={handleSubmit} style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}>
        <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700, margin: 0 }}>
          Record Wastage
        </h2>

        <div className="oysta-grid-2">
          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Location</span>
            <SearchableSelect
              value={locationId}
              onChange={setLocationId}
              required
              placeholder={locations.length === 0 ? "No locations assigned" : "Select location..."}
              searchPlaceholder="Search location..."
              options={locations.map((loc) => ({
                value: loc.id,
                label: `${loc.name} (${loc.code})`,
                keywords: `${loc.code} ${loc.name}`,
              }))}
            />
          </label>

          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Item</span>
            <SearchableSelect
              value={itemId}
              onChange={setItemId}
              required
              placeholder={items.length === 0 ? "No items in catalog" : "Select item..."}
              searchPlaceholder="Search item name or code..."
              options={items.map((item) => ({
                value: item.id,
                label: `${item.name} (${item.code}) — ${item.baseUnit}`,
                keywords: `${item.code} ${item.name} ${item.baseUnit}`,
              }))}
            />
          </label>
        </div>

        <div className="oysta-grid-2">
          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Quantity ({selectedItem?.baseUnit ?? "base units"})</span>
            <input
              placeholder="e.g. 500"
              value={baseQty}
              onChange={(e) => setBaseQty(e.target.value)}
              required
              inputMode="decimal"
              style={{ padding: "0.65rem" }}
            />
          </label>

          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Waste Type</span>
            <select value={wasteType} onChange={(e) => setWasteType(e.target.value)} style={{ padding: "0.65rem" }}>
              <option value="SPOILAGE">Spoilage</option>
              <option value="PREP_LOSS">Prep Loss</option>
              <option value="BREAKAGE">Breakage</option>
              <option value="EXPIRED">Expired</option>
              <option value="REJECT">Reject</option>
              <option value="COMP">Complimentary</option>
            </select>
          </label>
        </div>

        <label style={{ display: "grid", gap: "0.25rem" }}>
          <span>Reason</span>
          <input
            placeholder="e.g. Cold room temperature issue / burnt batch"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            style={{ padding: "0.65rem" }}
          />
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
          {submitting ? "Saving..." : "Save Wastage"}
        </button>
        {msg && <p style={{ color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{msg}</p>}
        {errorMsg && <p style={{ color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{errorMsg}</p>}
      </form>
    </AuthGuard>
  );
}
