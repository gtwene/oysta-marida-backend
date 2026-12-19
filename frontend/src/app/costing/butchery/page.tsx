"use client";

import { useCallback, useEffect, useState } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { PageLoader } from "../../../components/PageLoader";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";
import { fmtGhs, fmtInt, fmtQtyCompact } from "../../../lib/format";

interface OutputCutInput {
  cutName: string;
  usableGrams: string;
  gramsPerPortion: string;
  netSellingPricePerPortion: string;
  otherCostPerPortion: string;
}

interface OutputResult {
  cutName: string;
  usableGrams: string;
  portionsYielded: number;
  allocatedMeatCostGhs: string;
  meatCostPerPortionGhs: string;
  totalUnitCostGhs: string;
  sellingPriceGhs: string;
  cutRevenueGhs: string;
  cutGpGhs: string;
  cutGpPct: string | null;
}

interface BulkYieldResponse {
  animalName: string;
  usableYieldPct: string;
  lossGrams: string;
  costPerUsableGram: string | null;
  totalCarcassCostGhs: string;
  totalRevenueGhs: string;
  totalOtherCostGhs: string;
  wholeAnimalGpGhs: string | null;
  wholeAnimalGpPct: string | null;
  cuts: OutputResult[];
}

interface BulkPreset {
  key: string;
  label: string;
  itemName: string;
  purchasedQty: string;
  purchaseCostGhs: string;
  outputs: OutputCutInput[];
}

const PRESETS: BulkPreset[] = [
  {
    key: "goat",
    label: "Goat (Whole Carcass)",
    itemName: "Whole Goat (14 kg)",
    purchasedQty: "14000",
    purchaseCostGhs: "1200",
    outputs: [
      { cutName: "Goat Light Soup", usableGrams: "4500", gramsPerPortion: "150", netSellingPricePerPortion: "65", otherCostPerPortion: "10" },
      { cutName: "Goat Stew", usableGrams: "3600", gramsPerPortion: "150", netSellingPricePerPortion: "75", otherCostPerPortion: "12" },
      { cutName: "Goat Grill / Suya", usableGrams: "2400", gramsPerPortion: "120", netSellingPricePerPortion: "45", otherCostPerPortion: "5" },
    ],
  },
  {
    key: "chicken",
    label: "Chicken (10kg Box)",
    itemName: "Chicken Box (10 kg)",
    purchasedQty: "10000",
    purchaseCostGhs: "480",
    outputs: [
      { cutName: "Grilled / Fried Chicken", usableGrams: "5000", gramsPerPortion: "200", netSellingPricePerPortion: "48", otherCostPerPortion: "6" },
      { cutName: "Chicken Wings", usableGrams: "2700", gramsPerPortion: "180", netSellingPricePerPortion: "40", otherCostPerPortion: "5" },
      { cutName: "Chicken Stew Cut", usableGrams: "1500", gramsPerPortion: "150", netSellingPricePerPortion: "42", otherCostPerPortion: "7" },
    ],
  },
  {
    key: "beef",
    label: "Beef (12kg Cut)",
    itemName: "Bulk Beef (12 kg)",
    purchasedQty: "12000",
    purchaseCostGhs: "960",
    outputs: [
      { cutName: "Beef Stew", usableGrams: "5400", gramsPerPortion: "150", netSellingPricePerPortion: "60", otherCostPerPortion: "8" },
      { cutName: "Beef Kebab / Suya", usableGrams: "3600", gramsPerPortion: "120", netSellingPricePerPortion: "45", otherCostPerPortion: "5" },
      { cutName: "Stir-Fry Beef", usableGrams: "1800", gramsPerPortion: "150", netSellingPricePerPortion: "58", otherCostPerPortion: "7" },
    ],
  },
  {
    key: "rice",
    label: "Rice (25kg Bag)",
    itemName: "Jasmine Rice (25 kg Bag)",
    purchasedQty: "25000",
    purchaseCostGhs: "650",
    outputs: [
      { cutName: "Jollof Rice Portion", usableGrams: "10000", gramsPerPortion: "250", netSellingPricePerPortion: "35", otherCostPerPortion: "8" },
      { cutName: "Fried Rice Portion", usableGrams: "10000", gramsPerPortion: "250", netSellingPricePerPortion: "38", otherCostPerPortion: "9" },
      { cutName: "Plain Rice Portion", usableGrams: "4600", gramsPerPortion: "200", netSellingPricePerPortion: "22", otherCostPerPortion: "3" },
    ],
  },
];

export default function BulkYieldMarginPage() {
  const [activePreset, setActivePreset] = useState("goat");
  const [itemName, setItemName] = useState(PRESETS[0]!.itemName);
  const [purchasedQty, setPurchasedQty] = useState(PRESETS[0]!.purchasedQty);
  const [purchaseCostGhs, setPurchaseCostGhs] = useState(PRESETS[0]!.purchaseCostGhs);
  const [outputs, setOutputs] = useState<OutputCutInput[]>(PRESETS[0]!.outputs);
  const [result, setResult] = useState<BulkYieldResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [calculating, setCalculating] = useState(false);

  const runCalculation = useCallback(
    async (name: string, qty: string, cost: string, cuts: OutputCutInput[]) => {
      const token = getStoredToken();
      if (!token) {
        setLoading(false);
        return;
      }
      setCalculating(true);
      try {
        const res = await fetch(`${getApiUrl()}/api/v1/costing/butchery-yield`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            animalName: name,
            purchasedGrams: qty,
            purchaseCostGhs: cost,
            cuts,
          }),
        });
        if (res.ok) {
          setResult((await res.json()) as BulkYieldResponse);
        }
      } finally {
        setLoading(false);
        setCalculating(false);
      }
    },
    [],
  );

  useEffect(() => {
    const initial = PRESETS[0]!;
    void runCalculation(initial.itemName, initial.purchasedQty, initial.purchaseCostGhs, initial.outputs);
  }, [runCalculation]);

  function applyPreset(preset: BulkPreset) {
    setActivePreset(preset.key);
    setItemName(preset.itemName);
    setPurchasedQty(preset.purchasedQty);
    setPurchaseCostGhs(preset.purchaseCostGhs);
    setOutputs(preset.outputs);
    void runCalculation(preset.itemName, preset.purchasedQty, preset.purchaseCostGhs, preset.outputs);
  }

  const yieldPctNum = Math.min(Math.max(Number(result?.usableYieldPct ?? 0), 0), 100);

  return (
    <AuthGuard requiredPermission="reports:read">
      <main style={{ maxWidth: "1260px", margin: "0 auto", display: "grid", gap: "1.25rem" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "1rem" }}>
          <div>
            <h1 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.55rem", fontWeight: 800, margin: 0 }}>
              Bulk Item Yield &amp; Portion Margin Analyzer
            </h1>
            <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.88rem", marginTop: "0.25rem" }}>
              Model how bulk purchases (Goat, Chicken, Beef, Rice, etc.) break into portions, including trim loss, portion weight, and consolidated GP.
            </p>
          </div>
          <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
            {PRESETS.map((p) => {
              const isSelected = activePreset === p.key;
              return (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => applyPreset(p)}
                  style={{
                    padding: "0.45rem 0.85rem",
                    borderRadius: "999px",
                    border: isSelected ? "none" : "1px solid #CBD5E1",
                    backgroundColor: isSelected ? oystaTheme.colors.orange[500] : "#FFFFFF",
                    color: isSelected ? "#FFFFFF" : oystaTheme.colors.navy[900],
                    fontWeight: 700,
                    fontSize: "0.82rem",
                    cursor: "pointer",
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </header>

        <section
          style={{
            backgroundColor: "#FFFFFF",
            padding: "1.25rem",
            borderRadius: "0.85rem",
            border: "1px solid #E2E8F0",
            boxShadow: "0 1px 3px rgba(15,23,42,0.05)",
            display: "grid",
            gap: "0.9rem",
          }}
        >
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "0.85rem" }}>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
              <span>Bulk Item / Batch Name</span>
              <input value={itemName} onChange={(e) => setItemName(e.target.value)} style={{ padding: "0.55rem 0.65rem" }} />
            </label>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
              <span>Purchased Base Qty (g / ml / pcs)</span>
              <input inputMode="decimal" value={purchasedQty} onChange={(e) => setPurchasedQty(e.target.value)} style={{ padding: "0.55rem 0.65rem" }} />
            </label>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
              <span>Total Purchase Cost (GHS)</span>
              <input inputMode="decimal" value={purchaseCostGhs} onChange={(e) => setPurchaseCostGhs(e.target.value)} style={{ padding: "0.55rem 0.65rem" }} />
            </label>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() =>
                setOutputs([
                  ...outputs,
                  { cutName: `Portion Cut ${outputs.length + 1}`, usableGrams: "1000", gramsPerPortion: "150", netSellingPricePerPortion: "50", otherCostPerPortion: "5" },
                ])
              }
              style={{
                padding: "0.55rem 0.95rem",
                backgroundColor: "#F1F5F9",
                color: oystaTheme.colors.navy[900],
                fontWeight: 700,
                border: "1px solid #CBD5E1",
                borderRadius: "0.5rem",
                cursor: "pointer",
              }}
            >
              + Add Portion Cut
            </button>
            <button
              type="button"
              disabled={calculating}
              onClick={() => void runCalculation(itemName, purchasedQty, purchaseCostGhs, outputs)}
              style={{
                padding: "0.55rem 1.2rem",
                backgroundColor: oystaTheme.colors.navy[900],
                color: "#fff",
                fontWeight: 700,
                border: "none",
                borderRadius: "0.5rem",
                cursor: calculating ? "wait" : "pointer",
              }}
            >
              {calculating ? "Recalculating..." : "Recalculate Margin"}
            </button>
          </div>
        </section>

        {loading ? (
          <PageLoader label="Calculating bulk yield & portion margins..." />
        ) : result ? (
          <>
            <section className="oysta-kpi-grid">
              <div style={{ padding: "1.1rem", backgroundColor: "#fff", borderRadius: "0.85rem", border: "1px solid #E2E8F0", borderTop: `4px solid ${oystaTheme.colors.gold[500]}` }}>
                <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Usable Yield vs Trim Loss</div>
                <div style={{ fontSize: "1.45rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.2rem" }}>
                  {result.usableYieldPct}% <span style={{ fontSize: "0.9rem", color: "#B45309", fontWeight: 600 }}>({fmtQtyCompact(result.lossGrams)} loss)</span>
                </div>
                <div style={{ height: "8px", backgroundColor: "#FEF3C7", borderRadius: "999px", overflow: "hidden", marginTop: "0.55rem" }}>
                  <div className="oysta-bar-fill" style={{ width: `${yieldPctNum}%`, height: "100%", backgroundColor: "#10B981", borderRadius: "999px" }} />
                </div>
              </div>

              <div style={{ padding: "1.1rem", backgroundColor: "#fff", borderRadius: "0.85rem", border: "1px solid #E2E8F0", borderTop: `4px solid ${oystaTheme.colors.navy[900]}` }}>
                <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Total Consolidated Revenue</div>
                <div style={{ fontSize: "1.45rem", fontWeight: 800, color: oystaTheme.colors.navy[900], marginTop: "0.2rem", fontVariantNumeric: "tabular-nums" }}>
                  {fmtGhs(result.totalRevenueGhs)}
                </div>
                <div style={{ fontSize: "0.76rem", color: oystaTheme.colors.status.neutral, marginTop: "0.25rem" }}>
                  Purchase Cost: {fmtGhs(result.totalCarcassCostGhs)}
                </div>
              </div>

              <div style={{ padding: "1.1rem", backgroundColor: "#fff", borderRadius: "0.85rem", border: "1px solid #E2E8F0", borderTop: `4px solid #10B981` }}>
                <div style={{ fontSize: "0.78rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Total Consolidated Gross Profit</div>
                <div style={{ fontSize: "1.45rem", fontWeight: 800, color: oystaTheme.colors.status.ok, marginTop: "0.2rem", fontVariantNumeric: "tabular-nums" }}>
                  {fmtGhs(result.wholeAnimalGpGhs)} ({result.wholeAnimalGpPct}%)
                </div>
                <div style={{ fontSize: "0.76rem", color: oystaTheme.colors.status.neutral, marginTop: "0.25rem" }}>
                  Cost / Usable Gram: {result.costPerUsableGram !== null ? fmtGhs(result.costPerUsableGram, 4) : "N/A"}
                </div>
              </div>
            </section>

            <div style={{ overflowX: "auto", backgroundColor: "#fff", borderRadius: "0.85rem", border: "1px solid #E2E8F0", boxShadow: "0 1px 3px rgba(15,23,42,0.05)" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                <thead>
                  <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                    <th style={{ padding: "0.75rem" }}>Portion / Dish</th>
                    <th style={{ padding: "0.75rem" }}>Usable Qty</th>
                    <th style={{ padding: "0.75rem" }}>1 Portion Size</th>
                    <th style={{ padding: "0.75rem" }}>Portions</th>
                    <th style={{ padding: "0.75rem" }}>Base Cost</th>
                    <th style={{ padding: "0.75rem" }}>Other Cost</th>
                    <th style={{ padding: "0.75rem" }}>Total Cost</th>
                    <th style={{ padding: "0.75rem" }}>Sell Price</th>
                    <th style={{ padding: "0.75rem" }}>Revenue</th>
                    <th style={{ padding: "0.75rem" }}>Output GP</th>
                    <th style={{ padding: "0.75rem" }}>GP %</th>
                    <th style={{ padding: "0.75rem" }} />
                  </tr>
                </thead>
                <tbody>
                  {result.cuts.map((c, idx) => (
                    <tr key={`${c.cutName}-${idx}`} style={{ borderTop: "1px solid #E2E8F0" }}>
                      <td style={{ padding: "0.65rem", minWidth: "180px" }}>
                        <input
                          value={outputs[idx]?.cutName ?? ""}
                          onChange={(e) => {
                            const next = [...outputs];
                            next[idx] = { ...next[idx]!, cutName: e.target.value };
                            setOutputs(next);
                          }}
                          style={{ padding: "0.4rem 0.55rem", fontWeight: 600 }}
                        />
                      </td>
                      <td style={{ padding: "0.65rem", minWidth: "95px" }}>
                        <input
                          inputMode="decimal"
                          value={outputs[idx]?.usableGrams ?? ""}
                          onChange={(e) => {
                            const next = [...outputs];
                            next[idx] = { ...next[idx]!, usableGrams: e.target.value };
                            setOutputs(next);
                          }}
                          style={{ padding: "0.4rem 0.5rem" }}
                        />
                      </td>
                      <td style={{ padding: "0.65rem", minWidth: "95px" }}>
                        <input
                          inputMode="decimal"
                          value={outputs[idx]?.gramsPerPortion ?? ""}
                          onChange={(e) => {
                            const next = [...outputs];
                            next[idx] = { ...next[idx]!, gramsPerPortion: e.target.value };
                            setOutputs(next);
                          }}
                          style={{ padding: "0.4rem 0.5rem" }}
                        />
                      </td>
                      <td style={{ padding: "0.65rem", whiteSpace: "nowrap", fontWeight: 700 }}>
                        {fmtInt(c.portionsYielded)} pcs
                      </td>
                      <td style={{ padding: "0.65rem", whiteSpace: "nowrap" }}>{fmtGhs(c.meatCostPerPortionGhs)}</td>
                      <td style={{ padding: "0.65rem", minWidth: "85px" }}>
                        <input
                          inputMode="decimal"
                          value={outputs[idx]?.otherCostPerPortion ?? ""}
                          onChange={(e) => {
                            const next = [...outputs];
                            next[idx] = { ...next[idx]!, otherCostPerPortion: e.target.value };
                            setOutputs(next);
                          }}
                          style={{ padding: "0.4rem 0.5rem" }}
                        />
                      </td>
                      <td style={{ padding: "0.65rem", whiteSpace: "nowrap" }}>{fmtGhs(c.totalUnitCostGhs)}</td>
                      <td style={{ padding: "0.65rem", minWidth: "90px" }}>
                        <input
                          inputMode="decimal"
                          value={outputs[idx]?.netSellingPricePerPortion ?? ""}
                          onChange={(e) => {
                            const next = [...outputs];
                            next[idx] = { ...next[idx]!, netSellingPricePerPortion: e.target.value };
                            setOutputs(next);
                          }}
                          style={{ padding: "0.4rem 0.5rem" }}
                        />
                      </td>
                      <td style={{ padding: "0.65rem", whiteSpace: "nowrap" }}>{fmtGhs(c.cutRevenueGhs)}</td>
                      <td style={{ padding: "0.65rem", whiteSpace: "nowrap", fontWeight: 700, color: oystaTheme.colors.status.ok }}>
                        {fmtGhs(c.cutGpGhs)}
                      </td>
                      <td style={{ padding: "0.65rem", whiteSpace: "nowrap" }}>
                        <span style={{ padding: "0.2rem 0.5rem", borderRadius: "999px", backgroundColor: "#DCFCE7", color: "#166534", fontWeight: 700, fontSize: "0.78rem" }}>
                          {c.cutGpPct}%
                        </span>
                      </td>
                      <td style={{ padding: "0.65rem" }}>
                        {outputs.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setOutputs(outputs.filter((_, i) => i !== idx))}
                            style={{ padding: "0.3rem 0.55rem", borderRadius: "0.35rem", backgroundColor: "#FEE2E2", color: "#991B1B", border: "none", fontWeight: 700, cursor: "pointer" }}
                          >
                            ×
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </main>
    </AuthGuard>
  );
}
