"use client";

import { useState } from "react";
import {
  ALL_ITEM_CATEGORIES,
  getMeasurementUnit,
  MEASUREMENT_UNITS,
  toBaseQuantity,
  type MeasurementUnitCode,
} from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { getApiUrl, getStoredToken } from "../lib/auth-client";
import { SearchableSelect } from "./SearchableSelect";

export interface CreatedItemOption {
  id: string;
  code: string;
  name: string;
  baseUnit: string;
  packConversions?: Array<{
    id: string;
    packName: string;
    baseUnitsPerPack: string;
  }>;
}

interface QuickAddItemFormProps {
  onCreated: (item: CreatedItemOption) => void;
  onCancel: () => void;
}

export function QuickAddItemForm({ onCreated, onCancel }: QuickAddItemFormProps) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [category, setCategory] = useState("Dry Foods");
  const [measurementUnit, setMeasurementUnit] = useState<MeasurementUnitCode>("KG");
  const [packName, setPackName] = useState("");
  const [baseUnitsPerPack, setBaseUnitsPerPack] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    setError(null);
    if (name.trim().length < 2) {
      setError("Enter an item name (at least 2 characters).");
      return;
    }
    if (code.trim() && code.trim().length < 2) {
      setError("Item code must be at least 2 characters.");
      return;
    }
    if ((packName.trim() && !baseUnitsPerPack.trim()) || (!packName.trim() && baseUnitsPerPack.trim())) {
      setError("Enter both Pack Name and Units per Pack, or leave both blank.");
      return;
    }
    if (baseUnitsPerPack.trim() && (!Number.isFinite(Number(baseUnitsPerPack)) || Number(baseUnitsPerPack) <= 0)) {
      setError("Units per Pack must be a positive number.");
      return;
    }
    const token = getStoredToken();
    if (!token) {
      setError("Session expired. Please sign in again.");
      return;
    }

    const generatedCode =
      code.trim().toUpperCase() ||
      `${name
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 24)}-${Math.floor(100 + Math.random() * 900)}`;

    const unitDef = getMeasurementUnit(measurementUnit);
    const packs: Array<{ packName: string; baseUnitsPerPack: string; isDefaultPurchase: boolean }> = [];
    if (packName.trim() && baseUnitsPerPack.trim()) {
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

    setSaving(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/masters/items`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          code: generatedCode,
          name: name.trim(),
          category: category.trim() || "General",
          baseUnit: unitDef.baseUnit,
          packs,
        }),
      });
      const data = (await res.json()) as {
        item?: CreatedItemOption;
        error?: { message: string };
      };
      if (!res.ok || !data.item) {
        setError(data.error?.message ?? "Failed to create item");
        return;
      }
      onCreated(data.item);
    } catch {
      setError("Network error while creating item");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      style={{
        padding: "0.9rem",
        borderRadius: "0.5rem",
        border: `1px solid ${oystaTheme.colors.navy[700]}40`,
        backgroundColor: "#F8FAFC",
        display: "grid",
        gap: "0.65rem",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong style={{ color: oystaTheme.colors.navy[900], fontSize: "0.95rem" }}>
          Add New Item to Catalog
        </strong>
        <button
          type="button"
          onClick={onCancel}
          style={{ background: "none", border: "none", color: oystaTheme.colors.status.neutral, cursor: "pointer", fontWeight: 600 }}
        >
          Cancel
        </button>
      </div>

      <div className="oysta-grid-2">
        <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
          <span>Item Name *</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Whole Goat or Rice 25kg"
            style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
          />
        </label>
        <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
          <span>Code (Optional)</span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Auto if blank"
            style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
          />
        </label>
      </div>

      <div className="oysta-grid-2">
        <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
          <span>Category</span>
          <SearchableSelect
            value={category}
            onChange={setCategory}
            placeholder="Select category..."
            searchPlaceholder="Search category..."
            options={ALL_ITEM_CATEGORIES.map((c) => ({ value: c, label: c, keywords: c }))}
          />
        </label>
        <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
          <span>Measurement Unit</span>
          <SearchableSelect
            value={measurementUnit}
            onChange={(val) => setMeasurementUnit(val as MeasurementUnitCode)}
            placeholder="Select unit..."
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
              <span style={{ fontSize: "0.74rem", color: oystaTheme.colors.status.neutral }}>
                Ledger unit: <strong>{u.baseUnit}</strong>
                {u.factorToBase !== "1" ? ` (1 ${u.shortLabel} = ${Number(u.factorToBase).toLocaleString()} ${u.baseUnit})` : ""}
              </span>
            ) : null;
          })()}
        </label>
      </div>

      <div className="oysta-grid-2">
        <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
          <span>Pack Name (Optional, e.g. 25kg Bag)</span>
          <input
            value={packName}
            onChange={(e) => setPackName(e.target.value)}
            placeholder="e.g. 25kg Bag or 10kg Box"
            style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
          />
        </label>
        <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
          <span>{getMeasurementUnit(measurementUnit).shortLabel} per Pack (Optional)</span>
          <input
            inputMode="decimal"
            value={baseUnitsPerPack}
            onChange={(e) => setBaseUnitsPerPack(e.target.value)}
            placeholder={getMeasurementUnit(measurementUnit).code === "KG" ? "e.g. 25" : getMeasurementUnit(measurementUnit).code === "L" ? "e.g. 5" : "e.g. 20"}
            style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
          />
        </label>
      </div>

      {error && <p style={{ color: oystaTheme.colors.status.danger, fontSize: "0.82rem", fontWeight: 600 }}>{error}</p>}

      <button
        type="button"
        disabled={saving}
        onClick={() => void handleSave()}
        style={{
          padding: "0.55rem 0.9rem",
          borderRadius: "0.4rem",
          backgroundColor: oystaTheme.colors.navy[900],
          color: "#fff",
          fontWeight: 600,
          border: "none",
          cursor: "pointer",
        }}
      >
        {saving ? "Saving Item..." : "Save Item & Select"}
      </button>
    </div>
  );
}
