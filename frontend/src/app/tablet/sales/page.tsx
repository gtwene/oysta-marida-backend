"use client";

import { useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";

export default function TabletSalesClosePage() {
  const [reportRef, setReportRef] = useState("");
  const [reportedTotal, setReportedTotal] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setMsg(`Daily Sales Close (${reportRef}) totaling GHS ${reportedTotal} queued for submission.`);
  }

  return (
    <form onSubmit={handleSubmit} style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}>
      <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700 }}>Daily Sales Close</h2>
      <input placeholder="POS Report Reference (e.g. POS-20270105-AM)" value={reportRef} onChange={(e) => setReportRef(e.target.value)} required style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
      <input placeholder="Reported Net Total (GHS)" value={reportedTotal} onChange={(e) => setReportedTotal(e.target.value)} required inputMode="decimal" style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
      <button type="submit" style={{ padding: "0.85rem", borderRadius: "0.5rem", backgroundColor: oystaTheme.colors.navy[800], color: "#fff", fontWeight: 700, border: "none" }}>
        Submit Daily Sales Close
      </button>
      {msg && <p style={{ color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{msg}</p>}
    </form>
  );
}
