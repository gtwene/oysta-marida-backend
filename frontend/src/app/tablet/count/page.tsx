"use client";

import { useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";

export default function BlindedCountPage() {
  const [fullPacks, setFullPacks] = useState("0");
  const [looseQty, setLooseQty] = useState("0");
  const [confirmZero, setConfirmZero] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (Number(fullPacks) === 0 && Number(looseQty) === 0 && !confirmZero) {
      setSavedMsg("Please confirm zero count explicitly; omitted items stay 'not counted'.");
      return;
    }
    setSavedMsg(`Blinded count saved locally (${fullPacks} packs + ${looseQty} loose).`);
  }

  return (
    <form onSubmit={handleSubmit} style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}>
      <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700 }}>Blinded Stock Count</h2>
      <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.875rem" }}>
        Expected book quantities are hidden during entry. Omitted items remain &quot;not counted&quot;.
      </p>
      <label style={{ display: "grid", gap: "0.25rem" }}>
        <span>Full Packs</span>
        <input type="number" min="0" value={fullPacks} onChange={(e) => setFullPacks(e.target.value)} style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
      </label>
      <label style={{ display: "grid", gap: "0.25rem" }}>
        <span>Loose Quantity (Base Unit)</span>
        <input inputMode="decimal" value={looseQty} onChange={(e) => setLooseQty(e.target.value)} style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
        <input type="checkbox" checked={confirmZero} onChange={(e) => setConfirmZero(e.target.checked)} />
        <span>Confirm Zero (physically empty)</span>
      </label>
      <button type="submit" style={{ padding: "0.85rem", borderRadius: "0.5rem", backgroundColor: oystaTheme.colors.gold[500], color: oystaTheme.colors.navy[950], fontWeight: 700, border: "none" }}>
        Save Count Line
      </button>
      {savedMsg && <p style={{ fontWeight: 600 }}>{savedMsg}</p>}
    </form>
  );
}
