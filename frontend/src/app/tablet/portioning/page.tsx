"use client";

import { useEffect, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { QuickAddItemForm, type CreatedItemOption } from "../../../components/QuickAddItemForm";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";
import { fmtGhs } from "../../../lib/format";

interface LocationOption {
  id: string;
  code: string;
  name: string;
  stockStage?: string;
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
  handlingMode?: string;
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
  const [sourceLocationId, setSourceLocationId] = useState("");
  const [destinationLocationId, setDestinationLocationId] = useState("");
  const [sourceItemId, setSourceItemId] = useState("");
  const [sourcePackId, setSourcePackId] = useState("");
  const [sourceQty, setSourceQty] = useState("");
  const [wasteQtyBase, setWasteQtyBase] = useState("");
  const [wasteType, setWasteType] = useState<"SPOILAGE" | "PREP_LOSS" | "REJECT">("SPOILAGE");
  const [wasteReason, setWasteReason] = useState("");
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
          const sub1 = locs.find((l) => l.code === "CENTRAL-STORE") ?? locs.find((l) => l.stockStage === "SUB_STORE_1_BULK") ?? locs[0];
          const sub2 = locs.find((l) => l.code === "CENTRAL-PROCESSED") ?? locs.find((l) => l.stockStage === "SUB_STORE_2_PROCESSED") ?? sub1;
          if (sub1) setSourceLocationId(sub1.id);
          if (sub2) setDestinationLocationId(sub2.id);
        }
        if (itemRes.ok) {
          const d = (await itemRes.json()) as { items?: ItemOption[] };
          const list = d.items ?? [];
          setItems(list);
          if (list.length > 0) {
            const proc = list.find((i) => i.handlingMode === "PROCESSED") ?? list[0]!;
            setSourceItemId(proc.id);
            setOutputs([{ outputItemId: proc.id, portionCount: "", weightPerPortionBase: "1" }]);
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
      { outputItemId: items[0]?.id ?? "", portionCount: "", weightPerPortionBase: "1" },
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

    if (!sourceLocationId || !destinationLocationId) {
      setErrorMsg("Please select both Source (Sub-store 1) and Destination (Sub-store 2) locations.");
      return;
    }
    if (!sourceItemId) {
      setErrorMsg("Please select a bulk item to process.");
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
        setErrorMsg(`Portions/bottles count on row ${i + 1} must be a whole number > 0.`);
        return;
      }
      const weightNum = Number(row.weightPerPortionBase);
      if (!Number.isFinite(weightNum) || weightNum <= 0) {
        setErrorMsg(`Weight/measure per unit on row ${i + 1} must be > 0.`);
        return;
      }
    }

    const token = getStoredToken();
    if (!token) return;

    setSubmitting(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/inventory/breakdown`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          businessDate: new Date().toISOString().slice(0, 10),
          sourceLocationId,
          destinationLocationId,
          sourceItemId,
          ...(sourcePackId ? { sourcePackConversionId: sourcePackId } : {}),
          sourceQty,
          ...(wasteQtyBase.trim() && Number(wasteQtyBase) > 0
            ? {
                wasteQtyBase: wasteQtyBase.trim(),
                wasteType,
                wasteReason: wasteReason.trim() || reason.trim() || "Spoilage during processing",
              }
            : {}),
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
        totalSourceValueGhs?: string;
        transferredValueGhs?: string;
        wasteLossValueGhs?: string;
        error?: { message: string };
      };
      if (!res.ok) {
        setErrorMsg(data.error?.message ?? "Failed to post processing breakdown");
        return;
      }

      setStatusMsg(
        `Processed! Source value ${fmtGhs(data.totalSourceValueGhs)} = Transferred to Sub-store 2: ${fmtGhs(data.transferredValueGhs)}` +
          (Number(data.wasteLossValueGhs ?? 0) > 0 ? ` + Recorded Waste Loss: ${fmtGhs(data.wasteLossValueGhs)}` : " (Zero double counting!)"),
      );
      setSourceQty("");
      setWasteQtyBase("");
      setWasteReason("");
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
        style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.95rem" }}
      >
        <div>
          <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 800 }}>
            Process &amp; Portion (Sub-store 1 → Sub-store 2)
          </h2>
          <p style={{ margin: "0.2rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.86rem" }}>
            Move bulk items (e.g. chicken wings box, whole goat, fresh pineapple) from <strong>Sub-store 1</strong> into portions or bottles in <strong>Sub-store 2</strong>. Value transfers cleanly with <strong>zero double counting</strong>. Any spoiled stock is recorded as a loss.
          </p>
        </div>

        <div className="oysta-grid-2">
          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>From: Source Location (Sub-store 1)</span>
            <SearchableSelect
              value={sourceLocationId}
              onChange={setSourceLocationId}
              required
              placeholder="Select Sub-store 1..."
              searchPlaceholder="Search location..."
              options={locations.map((loc) => ({
                value: loc.id,
                label: `${loc.name} (${loc.code})`,
                keywords: `${loc.code} ${loc.name} ${loc.stockStage ?? ""}`,
              }))}
            />
          </label>
          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>To: Destination Location (Sub-store 2)</span>
            <SearchableSelect
              value={destinationLocationId}
              onChange={setDestinationLocationId}
              required
              placeholder="Select Sub-store 2..."
              searchPlaceholder="Search location..."
              options={locations.map((loc) => ({
                value: loc.id,
                label: `${loc.name} (${loc.code})`,
                keywords: `${loc.code} ${loc.name} ${loc.stockStage ?? ""}`,
              }))}
            />
          </label>
        </div>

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
              placeholder="Select bulk/raw item..."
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
          <span>Bulk Quantity Released ({sourcePackId ? "packs/boxes/bags" : selectedSourceItem?.baseUnit ?? "g"})</span>
          <input
            value={sourceQty}
            onChange={(e) => setSourceQty(e.target.value)}
            required
            inputMode="decimal"
            placeholder="e.g. 1 (for 1 box) or 18000 (for 18 kg)"
            style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
          />
        </label>

        {/* Spoilage / Bad Stock Loss */}
        <div style={{ backgroundColor: "#FEF2F2", border: "1px solid #FECACA", borderRadius: "0.6rem", padding: "0.85rem", display: "grid", gap: "0.6rem" }}>
          <strong style={{ color: "#991B1B", fontSize: "0.88rem" }}>
            Optional: Spoiled / Bad Stock Loss (reduces stock &amp; records loss)
          </strong>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "0.65rem" }}>
            <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
              <span>Bad/Spoiled Qty ({selectedSourceItem?.baseUnit ?? "base"})</span>
              <input
                inputMode="decimal"
                value={wasteQtyBase}
                onChange={(e) => setWasteQtyBase(e.target.value)}
                placeholder="0"
                style={{ padding: "0.5rem", border: "1px solid #FCA5A5", borderRadius: "0.4rem", backgroundColor: "#fff" }}
              />
            </label>
            <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
              <span>Loss Type</span>
              <SearchableSelect
                value={wasteType}
                onChange={(v) => setWasteType(v as "SPOILAGE" | "PREP_LOSS" | "REJECT")}
                options={[
                  { value: "SPOILAGE", label: "Spoilage / Gone Bad" },
                  { value: "PREP_LOSS", label: "Trim / Prep Loss" },
                  { value: "REJECT", label: "Rejected / Damaged" },
                ]}
              />
            </label>
            <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
              <span>Loss Reason</span>
              <input
                value={wasteReason}
                onChange={(e) => setWasteReason(e.target.value)}
                placeholder="e.g. Rotten pineapple / bruised"
                style={{ padding: "0.5rem", border: "1px solid #FCA5A5", borderRadius: "0.4rem", backgroundColor: "#fff" }}
              />
            </label>
          </div>
        </div>

        <div style={{ borderTop: "1px solid #E2E8F0", paddingTop: "0.75rem", display: "grid", gap: "0.65rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <strong style={{ color: oystaTheme.colors.navy[900] }}>Processed Outputs (into Sub-store 2)</strong>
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
                + Add Output Cut / Bottle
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
                <span>Output Item (Portion / Bottle)</span>
                <SearchableSelect
                  value={row.outputItemId}
                  onChange={(val) => updateOutputRow(idx, { outputItemId: val })}
                  required
                  placeholder="Select output item..."
                  searchPlaceholder="Search item..."
                  options={items.map((item) => ({
                    value: item.id,
                    label: `${item.name} (${item.baseUnit})`,
                    keywords: `${item.code} ${item.name} ${item.baseUnit}`,
                  }))}
                />
              </label>
              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.85rem" }}>
                <span>Portions / Bottles Count</span>
                <input
                  type="number"
                  min="1"
                  value={row.portionCount}
                  onChange={(e) => updateOutputRow(idx, { portionCount: e.target.value })}
                  required
                  placeholder="e.g. 20"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.85rem" }}>
                <span>Measure / Weight per Unit</span>
                <input
                  inputMode="decimal"
                  value={row.weightPerPortionBase}
                  onChange={(e) => updateOutputRow(idx, { weightPerPortionBase: e.target.value })}
                  required
                  placeholder="1"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
                />
              </label>
              <div style={{ display: "flex", alignItems: "flex-end" }}>
                <button
                  type="button"
                  onClick={() => removeOutputRow(idx)}
                  disabled={outputs.length <= 1}
                  style={{ padding: "0.55rem 0.75rem", borderRadius: "0.4rem", backgroundColor: "#FEE2E2", color: "#991B1B", border: "none", fontWeight: 600, cursor: "pointer" }}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>

        <label style={{ display: "grid", gap: "0.25rem" }}>
          <span>Notes (optional)</span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Steamed 1 box chicken wings into 20 mini-wing portions"
            style={{ padding: "0.6rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
          />
        </label>

        <button
          type="submit"
          disabled={submitting}
          style={{
            padding: "0.85rem",
            borderRadius: "0.5rem",
            backgroundColor: oystaTheme.colors.orange[500],
            color: "#fff",
            fontWeight: 700,
            border: "none",
            cursor: submitting ? "wait" : "pointer",
            opacity: submitting ? 0.65 : 1,
          }}
        >
          {submitting ? "Processing Sub-store 1 → Sub-store 2..." : "Post Processing & Portioning"}
        </button>

        {statusMsg && <p style={{ margin: 0, color: oystaTheme.colors.status.ok, fontWeight: 700 }}>{statusMsg}</p>}
        {errorMsg && <p style={{ margin: 0, color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{errorMsg}</p>}
      </form>
    </AuthGuard>
  );
}
