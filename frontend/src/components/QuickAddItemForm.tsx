"use client";

import { useState } from "react";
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
  const [category, setCategory] = useState("Meat");
  const [baseUnit, setBaseUnit] = useState<"G" | "ML" | "PIECE">("G");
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

    const packs =
      packName.trim() && baseUnitsPerPack.trim()
        ? [
            {
              packName: packName.trim(),
              baseUnitsPerPack: baseUnitsPerPack.trim(),
              isDefaultPurchase: true,
            },
          ]
        : [];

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
          baseUnit,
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
            options={[
              { value: "Meat", label: "Meat" },
              { value: "Poultry", label: "Poultry" },
              { value: "Seafood & Fish", label: "Seafood & Fish" },
              { value: "Dry Goods", label: "Dry Goods" },
              { value: "Portions", label: "Portions" },
              { value: "Vegetables & Produce", label: "Vegetables & Produce" },
              { value: "Beverages", label: "Beverages" },
              { value: "Packaging", label: "Packaging" },
              { value: "Other", label: "Other" },
            ]}
          />
        </label>
        <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
          <span>Base Unit</span>
          <SearchableSelect
            value={baseUnit}
            onChange={(val) => setBaseUnit(val as "G" | "ML" | "PIECE")}
            placeholder="Select base unit..."
            searchPlaceholder="Search unit..."
            options={[
              { value: "G", label: "Grams (G) — weight" },
              { value: "ML", label: "Millilitres (ML) — volume" },
              { value: "PIECE", label: "Piece (PIECE) — portions/units" },
            ]}
          />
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
          <span>{baseUnit} per Pack (Optional)</span>
          <input
            inputMode="decimal"
            value={baseUnitsPerPack}
            onChange={(e) => setBaseUnitsPerPack(e.target.value)}
            placeholder="e.g. 25000"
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
