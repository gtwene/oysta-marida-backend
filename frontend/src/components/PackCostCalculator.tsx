"use client";

import { useEffect, useState } from "react";
import { Decimal } from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { fmtGhs, fmtInt } from "../lib/format";

interface Preset {
  label: string;
  size: string;
}

function getPresets(baseUnit: string): Preset[] {
  const u = baseUnit.toUpperCase();
  if (u === "ML") {
    return [
      { label: "750 ml", size: "750" },
      { label: "1 L (1,000 ml)", size: "1000" },
      { label: "700 ml", size: "700" },
      { label: "500 ml", size: "500" },
      { label: "330 ml", size: "330" },
      { label: "5 L (5,000 ml)", size: "5000" },
    ];
  }
  if (u === "G") {
    return [
      { label: "1 kg (1,000 g)", size: "1000" },
      { label: "5 kg (5,000 g)", size: "5000" },
      { label: "25 kg (25,000 g)", size: "25000" },
      { label: "500 g", size: "500" },
      { label: "250 g", size: "250" },
    ];
  }
  return [
    { label: "1 pc", size: "1" },
    { label: "6 pack", size: "6" },
    { label: "12 pack", size: "12" },
    { label: "24 crate", size: "24" },
    { label: "30 crate", size: "30" },
  ];
}

interface PackCostCalculatorProps {
  baseUnit: string;
  defaultPackSize?: string;
  onApplyUnitCost: (unitCostPerBase: string) => void;
}

export function PackCostCalculator({
  baseUnit,
  defaultPackSize = "",
  onApplyUnitCost,
}: PackCostCalculatorProps) {
  const unitLabel = baseUnit.toUpperCase();
  const presets = getPresets(unitLabel);
  const [packPrice, setPackPrice] = useState("");
  const [packSize, setPackSize] = useState(
    defaultPackSize || (unitLabel === "ML" ? "750" : unitLabel === "G" ? "1000" : "1"),
  );

  useEffect(() => {
    if (defaultPackSize) return;
    setPackSize(unitLabel === "ML" ? "750" : unitLabel === "G" ? "1000" : "1");
  }, [unitLabel, defaultPackSize]);

  function computeAndApply(nextPrice: string, nextSize: string) {
    const pStr = nextPrice.trim();
    const sStr = nextSize.trim();
    if (!pStr || !sStr) return;
    try {
      const p = new Decimal(pStr);
      const s = new Decimal(sStr);
      if (p.isFinite() && s.isFinite() && p.gt(0) && s.gt(0)) {
        const unitCost = p.div(s).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString();
        onApplyUnitCost(unitCost);
      }
    } catch {
      // ignore incomplete numeric input while typing
    }
  }

  let computedDisplay: string | null = null;
  let validPrice: Decimal | null = null;
  let validSize: Decimal | null = null;
  try {
    if (packPrice.trim() && packSize.trim()) {
      const p = new Decimal(packPrice.trim());
      const s = new Decimal(packSize.trim());
      if (p.isFinite() && s.isFinite() && p.gt(0) && s.gt(0)) {
        validPrice = p;
        validSize = s;
        computedDisplay = p.div(s).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
      }
    }
  } catch {
    computedDisplay = null;
  }

  return (
    <div
      style={{
        backgroundColor: "#F0FDF4",
        border: "1px solid #BBF7D0",
        borderRadius: "0.6rem",
        padding: "0.75rem 0.85rem",
        display: "grid",
        gap: "0.55rem",
      }}
    >
      <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "#166534" }}>
        Price Calculator — Enter what you paid for 1 pack or bottle
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
        {presets.map((preset) => {
          const active = packSize.trim() === preset.size;
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setPackSize(preset.size);
                computeAndApply(packPrice, preset.size);
              }}
              style={{
                padding: "0.2rem 0.55rem",
                borderRadius: "999px",
                border: `1px solid ${active ? "#15803D" : "#86EFAC"}`,
                backgroundColor: active ? "#15803D" : "#FFFFFF",
                color: active ? "#FFFFFF" : "#166534",
                fontSize: "0.72rem",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.55rem" }}>
        <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.76rem", fontWeight: 600, color: oystaTheme.colors.navy[900] }}>
          <span>Total Price Paid for 1 Pack / Bottle (GHS)</span>
          <input
            value={packPrice}
            onChange={(e) => {
              setPackPrice(e.target.value);
              computeAndApply(e.target.value, packSize);
            }}
            inputMode="decimal"
            placeholder={unitLabel === "ML" ? "e.g. 200" : unitLabel === "G" ? "e.g. 650" : "e.g. 120"}
            style={{ padding: "0.45rem 0.6rem", fontSize: "0.84rem" }}
          />
        </label>
        <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.76rem", fontWeight: 600, color: oystaTheme.colors.navy[900] }}>
          <span>Size of that 1 Pack / Bottle ({unitLabel})</span>
          <input
            value={packSize}
            onChange={(e) => {
              setPackSize(e.target.value);
              computeAndApply(packPrice, e.target.value);
            }}
            inputMode="decimal"
            placeholder={unitLabel === "ML" ? "e.g. 750" : unitLabel === "G" ? "e.g. 1000" : "e.g. 24"}
            style={{ padding: "0.45rem 0.6rem", fontSize: "0.84rem" }}
          />
        </label>
      </div>

      {computedDisplay && validPrice && validSize && (
        <div
          style={{
            fontSize: "0.76rem",
            fontWeight: 700,
            color: "#14532D",
            backgroundColor: "#DCFCE7",
            padding: "0.35rem 0.6rem",
            borderRadius: "0.4rem",
          }}
        >
          Calculated Unit Cost: <strong>{fmtGhs(computedDisplay)}</strong> per {unitLabel} ({fmtGhs(validPrice.toString())} ÷ {fmtInt(validSize.toString())} {unitLabel})
        </div>
      )}
    </div>
  );
}
