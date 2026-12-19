"use client";

import { useEffect, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { QuickAddItemForm, type CreatedItemOption } from "../../../components/QuickAddItemForm";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";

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

interface PortionOutputRow {
  outputItemId: string;
  portionCount: string;
  weightPerPortionBase: string;
}

export default function PortioningPage() {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [locationId, setLocationId] = useState("");
  const [sourceItemId, setSourceItemId] = useState("");
  const [sourcePackId, setSourcePackId] = useState("");
  const [sourceQty, setSourceQty] = useState("");
  const [reason, setReason] = useState("");
  const [outputs, setOutputs] = useState<PortionOutputRow[]>([
    { outputItemId: "", portionCount: "", weightPerPortionBase: "" },
  ]);
  const [showAddItem, setShowAddItem] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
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
          if (locs.length > 0) {
            const central = locs.find((l) => l.code.startsWith("CENTRAL")) ?? locs[0]!;
            setLocationId(central.id);
          }
        }
        if (itemRes.ok) {
          const d = (await itemRes.json()) as { items?: ItemOption[] };
          const list = d.items ?? [];
          setItems(list);
          if (list.length > 0) {
            setSourceItemId(list[0]!.id);
            setOutputs([{ outputItemId: list[0]!.id, portionCount: "", weightPerPortionBase: "" }]);
          }
        }
      })
      .catch(() => undefined);
  }, []);

  const selectedSourceItem = items.find((i) => i.id === sourceItemId);
  const sourcePacks = selectedSourceItem?.packConversions ?? [];

  function addOutputRow() {
    setOutputs((prev) => [
      ...prev,
      { outputItemId: items[0]?.id ?? "", portionCount: "", weightPerPortionBase: "" },
    ]);
  }

  function updateOutputRow(index: number, patch: Partial<PortionOutputRow>) {
    setOutputs((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  }

  function removeOutputRow(index: number) {
    setOutputs((prev) => (prev.length > 1 ? prev.filter((_, idx) => idx !== index) : prev));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);

    if (!locationId) {
      setErrorMsg("Please select a store location.");
      return;
    }
    if (!sourceItemId) {
      setErrorMsg("Please select a bulk item to break down.");
      return;
    }
    const srcNum = Number(sourceQty);
    if (!Number.isFinite(srcNum) || srcNum <= 0) {
      setErrorMsg("Bulk quantity used must be greater than 0.");
      return;
    }
    for (let i = 0; i < outputs.length; i += 1) {
      const row = outputs[i]!;
      if (!row.outputItemId) {
        setErrorMsg(`Select an output item on row ${i + 1}.`);
        return;
      }
      const countNum = Number(row.portionCount);
      if (!Number.isInteger(countNum) || countNum <= 0) {
        setErrorMsg(`Portions count on row ${i + 1} must be a whole number greater than 0.`);
        return;
      }
      const weightNum = Number(row.weightPerPortionBase);
      if (!Number.isFinite(weightNum) || weightNum <= 0) {
        setErrorMsg(`Weight per portion on row ${i + 1} must be greater than 0.`);
        return;
      }
    }

    const token = getStoredToken();
    if (!token) return;

    setSubmitting(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/inventory/breakdown`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          businessDate: new Date().toISOString().slice(0, 10),
          locationId,
          sourceItemId,
          ...(sourcePackId ? { sourcePackConversionId: sourcePackId } : {}),
          sourceQty,
          reason: reason || undefined,
          outputs: outputs.map((o) => ({
            outputItemId: o.outputItemId,
            portionCount: Number(o.portionCount),
            weightPerPortionBase: o.weightPerPortionBase,
          })),
        }),
      });

      const data = (await res.json()) as {
        sourceBaseQty?: string;
        totalUsableOutputWeight?: string;
        trimOrWasteWeight?: string;
        error?: { message: string };
      };
      if (!res.ok) {
        setErrorMsg(data.error?.message ?? "Failed to post stock breakdown");
        return;
      }

      setStatusMsg(
        `Breakdown posted! Used ${data.sourceBaseQty} -> Usable Portions: ${data.totalUsableOutputWeight} (Trim/Loss: ${data.trimOrWasteWeight})`,
      );
      setSourceQty("");
      setReason("");
    } catch {
      setErrorMsg("Network error while posting stock breakdown.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthGuard loginPath="/tablet/pin" requiredPermission="transfers:create">
      <form
        onSubmit={handleSubmit}
        style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}
      >
        <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700 }}>
          Break Down &amp; Portion Bulk Stock
        </h2>
        <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.875rem" }}>
          Record Storekeeper-supervised cutting/portioning (e.g., whole goat, chicken/beef boxes, or 25kg rice bags into kitchen-ready portions).
        </p>

        <label style={{ display: "grid", gap: "0.25rem" }}>
          <span>Store Location</span>
          <SearchableSelect
            value={locationId}
            onChange={setLocationId}
            required
            placeholder="Select store location..."
            searchPlaceholder="Search location..."
            options={locations.map((loc) => ({
              value: loc.id,
              label: `${loc.name} (${loc.code})`,
              keywords: `${loc.code} ${loc.name}`,
            }))}
          />
        </label>

        <div className="oysta-grid-2">
          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Bulk / Raw Item</span>
            <SearchableSelect
              value={sourceItemId}
              onChange={(val) => {
                setSourceItemId(val);
                setSourcePackId("");
              }}
              required
              placeholder={items.length === 0 ? "No items in catalog" : "Select bulk/raw item..."}
              searchPlaceholder="Search item name or code..."
              options={items.map((item) => ({
                value: item.id,
                label: `${item.name} (${item.code}) — ${item.baseUnit}`,
                keywords: `${item.code} ${item.name} ${item.baseUnit}`,
              }))}
            />
          </label>

          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Pack / Weight Unit</span>
            <SearchableSelect
              value={sourcePackId}
              onChange={setSourcePackId}
              placeholder={`Base Unit (${selectedSourceItem?.baseUnit ?? "G/ML/PIECE"})`}
              searchPlaceholder="Search pack unit..."
              options={[
                { value: "", label: `Base Unit (${selectedSourceItem?.baseUnit ?? "G/ML/PIECE"})` },
                ...sourcePacks.map((p) => ({
                  value: p.id,
                  label: `${p.packName} (${p.baseUnitsPerPack} ${selectedSourceItem?.baseUnit})`,
                  keywords: p.packName,
                })),
              ]}
            />
          </label>
        </div>

        <label style={{ display: "grid", gap: "0.25rem" }}>
          <span>Bulk Quantity Used ({sourcePackId ? "packs/boxes/bags" : selectedSourceItem?.baseUnit ?? "g"})</span>
          <input
            value={sourceQty}
            onChange={(e) => setSourceQty(e.target.value)}
            required
            inputMode="decimal"
            placeholder="e.g. 18000 (for 18 kg) or 1 (for 1 bag/box)"
            style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
          />
        </label>

        <div style={{ borderTop: "1px solid #E2E8F0", paddingTop: "0.75rem", display: "grid", gap: "0.65rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <strong style={{ color: oystaTheme.colors.navy[900] }}>Portioned Outputs</strong>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <button
                type="button"
                onClick={() => setShowAddItem((v) => !v)}
                style={{ padding: "0.35rem 0.7rem", borderRadius: "0.4rem", backgroundColor: "#FFF7ED", color: oystaTheme.colors.orange[600], border: `1px solid ${oystaTheme.colors.orange[500]}40`, fontWeight: 700, cursor: "pointer" }}
              >
                + Add New Item
              </button>
              <button
                type="button"
                onClick={addOutputRow}
                style={{ padding: "0.35rem 0.7rem", borderRadius: "0.4rem", backgroundColor: "#E2E8F0", border: "none", fontWeight: 600, cursor: "pointer" }}
              >
                + Add Portion Cut
              </button>
            </div>
          </div>
          {showAddItem && (
            <QuickAddItemForm
              onCancel={() => setShowAddItem(false)}
              onCreated={(created: CreatedItemOption) => {
                setItems((prev) => [...prev, created]);
                setShowAddItem(false);
              }}
            />
          )}

          {outputs.map((row, idx) => (
            <div key={idx} className="oysta-grid-4">
              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.85rem" }}>
                <span>Portioned Item</span>
                <SearchableSelect
                  value={row.outputItemId}
                  onChange={(val) => updateOutputRow(idx, { outputItemId: val })}
                  required
                  placeholder="Select portioned item..."
                  searchPlaceholder="Search item..."
                  options={items.map((item) => ({
                    value: item.id,
                    label: `${item.name} (${item.baseUnit})`,
                    keywords: `${item.code} ${item.name} ${item.baseUnit}`,
                  }))}
                />
              </label>
              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.85rem" }}>
                <span>Portions Count</span>
                <input
                  type="number"
                  min="1"
                  value={row.portionCount}
                  onChange={(e) => updateOutputRow(idx, { portionCount: e.target.value })}
                  required
                  placeholder="e.g. 30"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.85rem" }}>
                <span>Weight / Portion ({selectedSourceItem?.baseUnit ?? "g"})</span>
                <input
                  inputMode="decimal"
                  value={row.weightPerPortionBase}
                  onChange={(e) => updateOutputRow(idx, { weightPerPortionBase: e.target.value })}
                  required
                  placeholder="e.g. 150"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
                />
              </label>
              {outputs.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeOutputRow(idx)}
                  style={{ padding: "0.55rem", borderRadius: "0.4rem", backgroundColor: "#FEE2E2", color: "#991B1B", border: "none", fontWeight: 600, cursor: "pointer" }}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>

        <label style={{ display: "grid", gap: "0.25rem" }}>
          <span>Notes (Optional)</span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Morning goat butchery & portioning"
            style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
          />
        </label>

        <button
          type="submit"
          disabled={submitting || !locationId || !sourceItemId}
          style={{
            padding: "0.85rem",
            borderRadius: "0.5rem",
            backgroundColor: oystaTheme.colors.orange[500],
            color: "#fff",
            fontWeight: 700,
            border: "none",
            cursor: submitting || !locationId || !sourceItemId ? "not-allowed" : "pointer",
            opacity: submitting || !locationId || !sourceItemId ? 0.6 : 1,
          }}
        >
          {submitting ? "Posting Breakdown..." : "Post Stock Breakdown & Portions"}
        </button>

        {statusMsg && <p style={{ color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{statusMsg}</p>}
        {errorMsg && <p style={{ color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{errorMsg}</p>}
      </form>
    </AuthGuard>
  );
}
