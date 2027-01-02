"use client";

import { useMemo, useState } from "react";
import {
  ALL_ITEM_CATEGORIES,
  Decimal,
  getMeasurementUnit,
  MEASUREMENT_UNITS,
  toBaseQuantity,
  type MeasurementUnitCode,
} from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { getApiUrl, getStoredToken } from "../lib/auth-client";
import { fmtGhs, fmtQtyCompact } from "../lib/format";
import { SearchableSelect } from "./SearchableSelect";

export interface CreatedItemOption {
  id: string;
  code: string;
  name: string;
  baseUnit: string;
  latestCostPerBase?: string | null;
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

function getQtyPresets(code: MeasurementUnitCode): string[] {
  switch (code) {
    case "KG":
      return ["1", "5", "10", "25", "50"];
    case "G":
      return ["100", "250", "500", "1000"];
    case "L":
      return ["1", "2", "5", "10", "25"];
    case "ML":
      return ["330", "500", "700", "750", "1000"];
    case "CL":
      return ["50", "70", "75", "100"];
    default:
      return ["1", "6", "8", "12", "24", "30"];
  }
}

function getQtyPlaceholder(code: MeasurementUnitCode): string {
  switch (code) {
    case "KG":
      return "e.g. 25";
    case "G":
      return "e.g. 500";
    case "L":
      return "e.g. 5";
    case "ML":
      return "e.g. 750";
    case "CL":
      return "e.g. 75";
    default:
      return "e.g. 8 or 24";
  }
}

function formatUnitMoney(value: Decimal): string {
  if (value.lt("0.1")) {
    return `GHS ${value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4)}`;
  }
  return fmtGhs(value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2));
}

function parsePositiveDecimal(raw: string): Decimal | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const dec = new Decimal(trimmed);
    return dec.isFinite() && dec.gt(0) ? dec : null;
  } catch {
    return null;
  }
}

export function QuickAddItemForm({ onCreated, onCancel }: QuickAddItemFormProps) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Dry Foods");
  const [measurementUnit, setMeasurementUnit] = useState<MeasurementUnitCode>("KG");
  const [packName, setPackName] = useState("");
  const [packQty, setPackQty] = useState("");
  const [packPricePaid, setPackPricePaid] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unitDef = getMeasurementUnit(measurementUnit);

  const pricingCalc = useMemo(() => {
    const qtyDec = parsePositiveDecimal(packQty);
    const priceDec = parsePositiveDecimal(packPricePaid);
    if (!qtyDec || !priceDec) return null;
    const def = getMeasurementUnit(measurementUnit);
    const unitCostInSelected = priceDec.div(qtyDec);
    const totalBaseUnits = qtyDec.mul(new Decimal(def.factorToBase));
    const costPerBaseDec = priceDec.div(totalBaseUnits);
    const costPerBaseStr =
      costPerBaseDec.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toFixed(8).replace(/\.?0+$/, "") || "0";
    return {
      unitCostInSelected,
      totalBaseUnits,
      costPerBaseDec,
      costPerBaseStr,
      qtyDec,
      priceDec,
    };
  }, [measurementUnit, packQty, packPricePaid]);

  async function handleSave() {
    setError(null);
    if (name.trim().length < 2) {
      setError("Enter an item name (at least 2 characters).");
      return;
    }
    const qtyDec = parsePositiveDecimal(packQty);
    if (packQty.trim() && !qtyDec) {
      setError("Quantity Bought / Pack Size must be a positive number.");
      return;
    }
    if (packPricePaid.trim()) {
      if (!parsePositiveDecimal(packPricePaid)) {
        setError("Price Bought (GHS) must be a positive number.");
        return;
      }
      if (!qtyDec) {
        setError("Enter the Quantity Bought (e.g. 1, 8, or 25) so the unit price can be calculated.");
        return;
      }
    }
    const token = getStoredToken();
    if (!token) {
      setError("Session expired. Please sign in again.");
      return;
    }

    const packs: Array<{ packName: string; baseUnitsPerPack: string; isDefaultPurchase: boolean }> = [];
    if (qtyDec) {
      const resolvedPackName =
        packName.trim() ||
        (qtyDec.eq(1) && unitDef.defaultPackName
          ? unitDef.defaultPackName
          : `${qtyDec.toString()} ${unitDef.shortLabel}`);
      packs.push({
        packName: resolvedPackName,
        baseUnitsPerPack: toBaseQuantity(qtyDec, unitDef.factorToBase),
        isDefaultPurchase: true,
      });
    } else if (unitDef.defaultPackName) {
      packs.push({
        packName: unitDef.defaultPackName,
        baseUnitsPerPack: unitDef.factorToBase,
        isDefaultPurchase: true,
      });
    }

    const initialUnitCostPerBase = pricingCalc ? pricingCalc.costPerBaseStr : undefined;

    setSaving(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/masters/items`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: name.trim(),
          category: category.trim() || "General",
          baseUnit: unitDef.baseUnit,
          packs,
          ...(initialUnitCostPerBase ? { initialUnitCostPerBase } : {}),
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
      onCreated({
        ...data.item,
        latestCostPerBase: initialUnitCostPerBase ?? data.item.latestCostPerBase ?? null,
      });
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
        gap: "0.7rem",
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
          <span>Item ID (Auto-generated)</span>
          <input
            value="Auto-generated (000001...)"
            disabled
            readOnly
            style={{
              padding: "0.5rem",
              border: "1px solid #CBD5E1",
              borderRadius: "0.4rem",
              backgroundColor: "#F1F5F9",
              color: "#475569",
              fontFamily: "monospace",
              fontWeight: 700,
            }}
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
          <span>Supplier Pack / Box Name (optional)</span>
          <input
            value={packName}
            onChange={(e) => setPackName(e.target.value)}
            placeholder="e.g. 25kg Bag, Full Box (8 packs)"
            style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
          />
        </label>
      </div>

      <div
        style={{
          backgroundColor: "#FFFFFF",
          border: "1px solid #CBD5E1",
          borderRadius: "0.55rem",
          padding: "0.75rem",
          display: "grid",
          gap: "0.6rem",
        }}
      >
        <div style={{ fontSize: "0.8rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
          Purchase Quantity, Unit &amp; Price Bought (optional)
        </div>

        <div className="oysta-form-grid">
          <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem", fontWeight: 600 }}>
            <span>Quantity Bought</span>
            <input
              inputMode="decimal"
              value={packQty}
              onChange={(e) => setPackQty(e.target.value)}
              placeholder={getQtyPlaceholder(unitDef.code)}
              style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
            />
          </label>
          <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem", fontWeight: 600 }}>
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
              const baseWord = unitDef.baseUnit === "G" ? "grams" : unitDef.baseUnit === "ML" ? "ml" : "pieces";
              return (
                <span style={{ fontSize: "0.7rem", fontWeight: 400, color: "#64748B" }}>
                  Saved in {baseWord}
                  {unitDef.factorToBase !== "1"
                    ? ` (1 ${unitDef.shortLabel} = ${Number(unitDef.factorToBase).toLocaleString()} ${baseWord === "grams" ? "g" : baseWord})`
                    : ""}
                </span>
              );
            })()}
          </label>
          <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem", fontWeight: 600 }}>
            <span>Price Bought (GHS)</span>
            <input
              inputMode="decimal"
              value={packPricePaid}
              onChange={(e) => setPackPricePaid(e.target.value)}
              placeholder={
                unitDef.code === "KG" ? "e.g. 650" : unitDef.code === "ML" ? "e.g. 200" : "e.g. 100"
              }
              style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
            />
          </label>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.3rem" }}>
          <span style={{ fontSize: "0.7rem", fontWeight: 700, color: "#64748B" }}>Quick sizes:</span>
          {getQtyPresets(unitDef.code).map((preset) => {
            const active = packQty.trim() === preset;
            return (
              <button
                key={preset}
                type="button"
                onClick={() => setPackQty(preset)}
                style={{
                  padding: "0.18rem 0.5rem",
                  borderRadius: "999px",
                  border: `1px solid ${active ? oystaTheme.colors.navy[900] : "#CBD5E1"}`,
                  backgroundColor: active ? oystaTheme.colors.navy[900] : "#F8FAFC",
                  color: active ? "#FFFFFF" : oystaTheme.colors.navy[900],
                  fontSize: "0.7rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {preset} {unitDef.shortLabel}
              </button>
            );
          })}
        </div>

        {pricingCalc ? (
          <div
            style={{
              backgroundColor: "#F0FDF4",
              border: "1px solid #86EFAC",
              borderRadius: "0.45rem",
              padding: "0.5rem 0.7rem",
              fontSize: "0.78rem",
              color: "#14532D",
              display: "grid",
              gap: "0.15rem",
            }}
          >
            <div>
              <strong>Unit Price:</strong>{" "}
              <strong>
                {formatUnitMoney(pricingCalc.unitCostInSelected)} per {unitDef.shortLabel}
              </strong>{" "}
              <span style={{ color: "#166534" }}>
                ({fmtGhs(pricingCalc.priceDec.toFixed(2))} ÷ {pricingCalc.qtyDec.toString()} {unitDef.shortLabel})
              </span>
            </div>
            {unitDef.factorToBase !== "1" && (
              <div style={{ fontSize: "0.74rem", color: "#166534" }}>
                <strong>Recipe Base Cost:</strong>{" "}
                {formatUnitMoney(pricingCalc.costPerBaseDec)} per {unitDef.baseUnit.toLowerCase()}{" "}
                ({fmtQtyCompact(pricingCalc.totalBaseUnits.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(), 6)}{" "}
                {unitDef.baseUnit.toLowerCase()} total)
              </div>
            )}
          </div>
        ) : packPricePaid.trim() && !packQty.trim() ? (
          <div
            style={{
              backgroundColor: "#FFFBEB",
              border: "1px solid #FCD34D",
              borderRadius: "0.45rem",
              padding: "0.45rem 0.7rem",
              fontSize: "0.76rem",
              fontWeight: 600,
              color: "#92400E",
            }}
          >
            Enter Quantity Bought to calculate the unit price.
          </div>
        ) : (
          <div style={{ fontSize: "0.74rem", color: "#64748B" }}>
            Enter Quantity and Price Bought above to auto-calculate unit price.
          </div>
        )}
      </div>

      {error && <p style={{ color: oystaTheme.colors.status.danger, fontSize: "0.82rem", fontWeight: 600, margin: 0 }}>{error}</p>}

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
