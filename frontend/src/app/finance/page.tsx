"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../components/AuthGuard";
import { PageLoader } from "../../components/PageLoader";
import { getApiUrl, getStoredToken } from "../../lib/auth-client";

interface InvoiceRow {
  id: string;
  supplierId: string;
  invoiceNumber: string;
  dueDate: string;
  grossPayable: string;
  allocatedPaid: string;
  outstanding: string;
  ageingBucket: string;
  status: string;
}

interface PurchaseOrderRow {
  id: string;
  poNumber: string;
  paymentTerms: string;
  poStatus: string;
  fundingStatus: string;
  totalNetAmount: string;
}

interface PeriodRow {
  id: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  actualCogs: string | null;
  standardCogs: string | null;
  netSales: string | null;
}

export default function FinancePage() {
  const [tab, setTab] = useState<"invoices" | "funding" | "periods">("invoices");
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [orders, setOrders] = useState<PurchaseOrderRow[]>([]);
  const [periods, setPeriods] = useState<PeriodRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Invoice form
  const [supplierId, setSupplierId] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [grossPayable, setGrossPayable] = useState("");

  // Period close form
  const [periodStart, setPeriodStart] = useState("2026-12-01");
  const [periodEnd, setPeriodEnd] = useState("2026-12-31");
  const [openingValue, setOpeningValue] = useState("0");
  const [receiptsValue, setReceiptsValue] = useState("0");
  const [transfersInValue, setTransfersInValue] = useState("0");
  const [transfersOutValue, setTransfersOutValue] = useState("0");
  const [closingValue, setClosingValue] = useState("0");
  const [netSales, setNetSales] = useState("0");
  const [standardCogs, setStandardCogs] = useState("0");

  async function loadAll() {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const [invRes, poRes, perRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/finance/invoices`, { headers }),
        fetch(`${getApiUrl()}/api/v1/purchasing/orders`, { headers }),
        fetch(`${getApiUrl()}/api/v1/periods`, { headers }),
      ]);
      if (invRes.ok) {
        const d = (await invRes.json()) as { invoices?: InvoiceRow[] };
        setInvoices(d.invoices ?? []);
      }
      if (poRes.ok) {
        const d = (await poRes.json()) as { orders?: PurchaseOrderRow[] };
        setOrders(d.orders ?? []);
      }
      if (perRes.ok) {
        const d = (await perRes.json()) as { periods?: PeriodRow[] };
        setPeriods(d.periods ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleCreateInvoice(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${getApiUrl()}/api/v1/finance/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ supplierId, invoiceNumber, invoiceDate, dueDate, grossPayable }),
    });
    const body = (await res.json()) as { error?: { message: string } };
    if (!res.ok) {
      setErr(body.error?.message ?? "Failed to record invoice");
      return;
    }
    setMsg(`Recorded supplier invoice ${invoiceNumber}`);
    setInvoiceNumber("");
    setGrossPayable("");
    await loadAll();
  }

  async function handlePayInvoice(inv: InvoiceRow) {
    setMsg(null);
    setErr(null);
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${getApiUrl()}/api/v1/finance/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        supplierId: inv.supplierId,
        supplierInvoiceId: inv.id,
        paymentDate: new Date().toISOString().slice(0, 10),
        amount: inv.outstanding,
        method: "BANK_TRANSFER",
      }),
    });
    const body = (await res.json()) as { error?: { message: string } };
    if (!res.ok) {
      setErr(body.error?.message ?? "Payment allocation failed");
      return;
    }
    setMsg(`Settled GHS ${inv.outstanding} on invoice ${inv.invoiceNumber}`);
    await loadAll();
  }

  async function handleClearFunding(poId: string, poNumber: string) {
    setMsg(null);
    setErr(null);
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${getApiUrl()}/api/v1/purchasing/orders/${poId}/clear-funding`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = (await res.json()) as { error?: { message: string } };
    if (!res.ok) {
      setErr(body.error?.message ?? "Funding clearance failed");
      return;
    }
    setMsg(`Cleared Finance funding for PO ${poNumber}`);
    await loadAll();
  }

  async function handleClosePeriod(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${getApiUrl()}/api/v1/periods/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        periodStart,
        periodEnd,
        openingValue,
        receiptsValue,
        transfersInValue,
        transfersOutValue,
        closingValue,
        netSales,
        standardCogs,
      }),
    });
    const body = (await res.json()) as { error?: { message: string }; metrics?: { actualCogs: string; actualGp: string } };
    if (!res.ok) {
      setErr(body.error?.message ?? "Period close failed");
      return;
    }
    setMsg(`Period certified & locked — Actual COGS: GHS ${body.metrics?.actualCogs}, Actual GP: GHS ${body.metrics?.actualGp}`);
    await loadAll();
  }

  return (
    <AuthGuard requiredPermission="reports:read">
      <main style={{ padding: "2rem", fontFamily: "system-ui, sans-serif", maxWidth: "1100px", margin: "0 auto", display: "grid", gap: "1.25rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h1 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.5rem", fontWeight: 700 }}>
              Finance &amp; Accounts Workbench
            </h1>
            <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.875rem" }}>
              Supplier invoices &amp; ageing, PO funding clearance, and certified monthly period close (Actual COGS)
            </p>
          </div>
          <Link href="/" style={{ color: oystaTheme.colors.navy[700], fontWeight: 600 }}>
            ← Portal Home
          </Link>
        </div>

        {loading && <PageLoader label="Loading finance & period data..." />}

        <div style={{ display: "flex", gap: "0.5rem" }}>
          {[
            { id: "invoices" as const, label: `Invoices & Payables (${invoices.length})` },
            { id: "funding" as const, label: `PO Funding Clearance (${orders.length})` },
            { id: "periods" as const, label: `Period Close & Actual COGS (${periods.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              style={{
                padding: "0.55rem 1rem",
                borderRadius: "0.45rem",
                border: "none",
                fontWeight: 700,
                cursor: "pointer",
                backgroundColor: tab === t.id ? oystaTheme.colors.navy[900] : "#E2E8F0",
                color: tab === t.id ? "#fff" : oystaTheme.colors.navy[900],
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {msg && <p style={{ color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{msg}</p>}
        {err && <p style={{ color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{err}</p>}

        {tab === "invoices" && (
          <div style={{ display: "grid", gap: "1rem" }}>
            <form onSubmit={handleCreateInvoice} style={{ backgroundColor: "#fff", padding: "1rem", borderRadius: "0.6rem", border: "1px solid #E2E8F0", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "0.75rem", alignItems: "end" }}>
              <input placeholder="Supplier UUID" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }} />
              <input placeholder="Invoice No." value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} required style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }} />
              <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }} />
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }} />
              <input placeholder="Gross (GHS)" value={grossPayable} onChange={(e) => setGrossPayable(e.target.value)} required inputMode="decimal" style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }} />
              <button type="submit" style={{ padding: "0.55rem", backgroundColor: oystaTheme.colors.navy[900], color: "#fff", fontWeight: 700, border: "none", borderRadius: "0.4rem", cursor: "pointer" }}>
                Record Invoice
              </button>
            </form>

            {invoices.map((inv) => (
              <div key={inv.id} style={{ padding: "0.9rem 1.1rem", backgroundColor: "#fff", border: "1px solid #E2E8F0", borderRadius: "0.5rem", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <strong>{inv.invoiceNumber}</strong> · Due {inv.dueDate.slice(0, 10)} ({inv.ageingBucket})
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                  <span>Outstanding: <strong>GHS {inv.outstanding}</strong> / GHS {inv.grossPayable} ({inv.status})</span>
                  {Number(inv.outstanding) > 0 && (
                    <button type="button" onClick={() => void handlePayInvoice(inv)} style={{ padding: "0.35rem 0.7rem", backgroundColor: oystaTheme.colors.status.ok, color: "#fff", border: "none", borderRadius: "0.35rem", fontWeight: 600, cursor: "pointer" }}>
                      Mark Paid
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "funding" && (
          <div style={{ display: "grid", gap: "0.6rem" }}>
            {orders.length === 0 ? (
              <p style={{ color: oystaTheme.colors.status.neutral }}>No purchase orders awaiting funding clearance.</p>
            ) : (
              orders.map((po) => (
                <div key={po.id} style={{ padding: "0.9rem 1.1rem", backgroundColor: "#fff", border: "1px solid #E2E8F0", borderRadius: "0.5rem", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <strong>{po.poNumber}</strong> · {po.paymentTerms} · GHS {po.totalNetAmount} ({po.poStatus})
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                    <span>Funding: <strong>{po.fundingStatus}</strong></span>
                    {po.fundingStatus !== "RELEASED" && (
                      <button type="button" onClick={() => void handleClearFunding(po.id, po.poNumber)} style={{ padding: "0.35rem 0.75rem", backgroundColor: oystaTheme.colors.gold[500], color: oystaTheme.colors.navy[950], border: "none", borderRadius: "0.35rem", fontWeight: 700, cursor: "pointer" }}>
                        Clear Funding
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === "periods" && (
          <div style={{ display: "grid", gap: "1rem" }}>
            <form onSubmit={handleClosePeriod} style={{ backgroundColor: "#fff", padding: "1rem", borderRadius: "0.6rem", border: "1px solid #E2E8F0", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "0.65rem", alignItems: "end" }}>
              <label style={{ display: "grid", fontSize: "0.75rem" }}><span>Start</span><input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} style={{ padding: "0.45rem", border: "1px solid #CBD5E1", borderRadius: "0.35rem" }} /></label>
              <label style={{ display: "grid", fontSize: "0.75rem" }}><span>End</span><input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} style={{ padding: "0.45rem", border: "1px solid #CBD5E1", borderRadius: "0.35rem" }} /></label>
              <label style={{ display: "grid", fontSize: "0.75rem" }}><span>Opening (GHS)</span><input value={openingValue} onChange={(e) => setOpeningValue(e.target.value)} style={{ padding: "0.45rem", border: "1px solid #CBD5E1", borderRadius: "0.35rem" }} /></label>
              <label style={{ display: "grid", fontSize: "0.75rem" }}><span>Receipts (GHS)</span><input value={receiptsValue} onChange={(e) => setReceiptsValue(e.target.value)} style={{ padding: "0.45rem", border: "1px solid #CBD5E1", borderRadius: "0.35rem" }} /></label>
              <label style={{ display: "grid", fontSize: "0.75rem" }}><span>Transfers In</span><input value={transfersInValue} onChange={(e) => setTransfersInValue(e.target.value)} style={{ padding: "0.45rem", border: "1px solid #CBD5E1", borderRadius: "0.35rem" }} /></label>
              <label style={{ display: "grid", fontSize: "0.75rem" }}><span>Transfers Out</span><input value={transfersOutValue} onChange={(e) => setTransfersOutValue(e.target.value)} style={{ padding: "0.45rem", border: "1px solid #CBD5E1", borderRadius: "0.35rem" }} /></label>
              <label style={{ display: "grid", fontSize: "0.75rem" }}><span>Closing (GHS)</span><input value={closingValue} onChange={(e) => setClosingValue(e.target.value)} style={{ padding: "0.45rem", border: "1px solid #CBD5E1", borderRadius: "0.35rem" }} /></label>
              <label style={{ display: "grid", fontSize: "0.75rem" }}><span>Net Sales (GHS)</span><input value={netSales} onChange={(e) => setNetSales(e.target.value)} style={{ padding: "0.45rem", border: "1px solid #CBD5E1", borderRadius: "0.35rem" }} /></label>
              <label style={{ display: "grid", fontSize: "0.75rem" }}><span>Std COGS (GHS)</span><input value={standardCogs} onChange={(e) => setStandardCogs(e.target.value)} style={{ padding: "0.45rem", border: "1px solid #CBD5E1", borderRadius: "0.35rem" }} /></label>
              <button type="submit" style={{ padding: "0.55rem", backgroundColor: oystaTheme.colors.orange[500], color: "#fff", fontWeight: 700, border: "none", borderRadius: "0.4rem", cursor: "pointer" }}>
                Certify &amp; Lock Period
              </button>
            </form>

            {periods.map((p) => (
              <div key={p.id} style={{ padding: "0.9rem 1.1rem", backgroundColor: "#fff", border: "1px solid #E2E8F0", borderRadius: "0.5rem", display: "flex", justifyContent: "space-between" }}>
                <span><strong>{p.periodStart.slice(0, 10)} → {p.periodEnd.slice(0, 10)}</strong> ({p.status})</span>
                <span>Net Sales: GHS {p.netSales ?? "0.00"} · Actual COGS: <strong>GHS {p.actualCogs ?? "0.00"}</strong></span>
              </div>
            ))}
          </div>
        )}
      </main>
    </AuthGuard>
  );
}
