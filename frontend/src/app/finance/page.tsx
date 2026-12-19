"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../components/AuthGuard";
import { PageLoader } from "../../components/PageLoader";
import { Pagination } from "../../components/Pagination";
import { SearchableSelect } from "../../components/SearchableSelect";
import { getApiUrl, getStoredToken } from "../../lib/auth-client";
import { fmtGhs, fmtMoney, fmtQtyCompact } from "../../lib/format";

interface SupplierOption {
  id: string;
  code: string;
  name: string;
}

interface InvoiceRow {
  id: string;
  supplierId: string;
  supplierName?: string;
  supplierCode?: string;
  invoiceNumber: string;
  dueDate: string;
  grossPayable: string;
  allocatedPaid: string;
  outstanding: string;
  ageingBucket: string;
  status: string;
}

interface InvoiceDetail extends InvoiceRow {
  invoiceDate: string;
  appliedCredit: string;
  paymentTerms?: string;
  creditDays?: number;
  lines: Array<{
    id: string;
    itemCode: string;
    itemName: string;
    baseUnit: string;
    locationName: string;
    baseQty: string;
    inputQty: string | null;
    inputUnit: string | null;
    unitCost: string;
    totalCost: string;
    businessDate: string;
  }>;
  allocations: Array<{
    id: string;
    allocatedAmount: string;
    payment: {
      paymentRef: string;
      paymentDate: string;
      method: string;
      amount: string;
    };
  }>;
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
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);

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
      const [invRes, poRes, perRes, supRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/finance/invoices`, { headers }),
        fetch(`${getApiUrl()}/api/v1/purchasing/orders`, { headers }),
        fetch(`${getApiUrl()}/api/v1/periods`, { headers }),
        fetch(`${getApiUrl()}/api/v1/masters/suppliers`, { headers }),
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
      if (supRes.ok) {
        const d = (await supRes.json()) as { suppliers?: SupplierOption[] };
        setSuppliers(d.suppliers ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter(
      (i) =>
        i.invoiceNumber.toLowerCase().includes(q) ||
        (i.supplierName ?? "").toLowerCase().includes(q) ||
        i.status.toLowerCase().includes(q) ||
        i.ageingBucket.toLowerCase().includes(q),
    );
  }, [invoices, search]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        o.poNumber.toLowerCase().includes(q) ||
        o.fundingStatus.toLowerCase().includes(q) ||
        o.poStatus.toLowerCase().includes(q),
    );
  }, [orders, search]);

  const totalOutstandingGhs = useMemo(
    () => invoices.reduce((acc, inv) => acc + Number(inv.outstanding || 0), 0),
    [invoices],
  );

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
    setMsg(`Settled ${fmtGhs(inv.outstanding)} on invoice ${inv.invoiceNumber}`);
    if (selectedInvoice?.id === inv.id) {
      void handleViewInvoice(inv.id);
    }
    await loadAll();
  }

  async function handleViewInvoice(invoiceId: string) {
    const token = getStoredToken();
    if (!token) return;
    setLoadingDetail(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/finance/invoices/${invoiceId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = (await res.json()) as { invoice: InvoiceDetail };
        setSelectedInvoice(d.invoice);
      } else {
        setErr("Failed to load invoice details");
      }
    } finally {
      setLoadingDetail(false);
    }
  }

  async function handleAutoFillPeriod() {
    const token = getStoredToken();
    if (!token) return;
    setLoadingPreview(true);
    setErr(null);
    try {
      const res = await fetch(
        `${getApiUrl()}/api/v1/finance/period-preview?start=${encodeURIComponent(periodStart)}&end=${encodeURIComponent(periodEnd)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (res.ok) {
        const d = (await res.json()) as {
          openingValue: string;
          receiptsValue: string;
          transfersInValue: string;
          transfersOutValue: string;
          closingValue: string;
          standardCogs: string;
        };
        setOpeningValue(d.openingValue);
        setReceiptsValue(d.receiptsValue);
        setTransfersInValue(d.transfersInValue);
        setTransfersOutValue(d.transfersOutValue);
        setClosingValue(d.closingValue);
        setStandardCogs(d.standardCogs);
        setMsg(`Loaded ledger figures for ${periodStart} → ${periodEnd}`);
      } else {
        setErr("Failed to calculate ledger preview");
      }
    } finally {
      setLoadingPreview(false);
    }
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
    setMsg(`Period certified & locked — Actual COGS: ${fmtGhs(body.metrics?.actualCogs)}, Actual GP: ${fmtGhs(body.metrics?.actualGp)}`);
    await loadAll();
  }

  return (
    <AuthGuard requiredPermission="reports:read">
      <main style={{ padding: "1.5rem", fontFamily: "system-ui, sans-serif", maxWidth: "1150px", margin: "0 auto", display: "grid", gap: "1.25rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
          <div>
            <h1 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.5rem", fontWeight: 700 }}>
              Finance &amp; Accounts Workbench
            </h1>
            <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.875rem" }}>
              Supplier invoices &amp; ageing (Outstanding: <strong>{fmtGhs(totalOutstandingGhs)}</strong>), PO funding clearance, and certified period close
            </p>
          </div>
          <Link href="/" style={{ color: oystaTheme.colors.navy[700], fontWeight: 600 }}>
            ← Portal Home
          </Link>
        </div>

        {loading && <PageLoader label="Loading finance & period data..." />}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            {[
              { id: "invoices" as const, label: `Invoices & Payables (${filteredInvoices.length})` },
              { id: "funding" as const, label: `PO Funding Clearance (${filteredOrders.length})` },
              { id: "periods" as const, label: `Period Close & Actual COGS (${periods.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setPage(1);
                }}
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

          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search invoice, supplier, PO, status..."
            style={{ padding: "0.5rem 0.75rem", minWidth: "240px", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
          />
        </div>

        {msg && <p style={{ color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{msg}</p>}
        {err && <p style={{ color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{err}</p>}

        {tab === "invoices" && (
          <div style={{ display: "grid", gap: "1rem" }}>
            <form onSubmit={handleCreateInvoice} style={{ backgroundColor: "#fff", padding: "1rem", borderRadius: "0.6rem", border: "1px solid #E2E8F0", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "0.75rem", alignItems: "end" }}>
              <SearchableSelect
                options={suppliers.map((s) => ({ value: s.id, label: `${s.name} (${s.code})`, keywords: `${s.code} ${s.name}` }))}
                value={supplierId}
                onChange={setSupplierId}
                placeholder="Select Supplier..."
                searchPlaceholder="Search supplier..."
                required
              />
              <input placeholder="Invoice No." value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} required style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }} />
              <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }} />
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }} />
              <input placeholder="Gross (GHS)" value={grossPayable} onChange={(e) => setGrossPayable(e.target.value)} required inputMode="decimal" style={{ padding: "0.5rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }} />
              <button type="submit" style={{ padding: "0.55rem", backgroundColor: oystaTheme.colors.navy[900], color: "#fff", fontWeight: 700, border: "none", borderRadius: "0.4rem", cursor: "pointer" }}>
                Record Invoice
              </button>
            </form>

            <div style={{ overflowX: "auto", backgroundColor: "#fff", border: "1px solid #E2E8F0", borderRadius: "0.65rem" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
                <thead>
                  <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                    <th style={{ padding: "0.75rem" }}>Invoice No.</th>
                    <th style={{ padding: "0.75rem" }}>Supplier</th>
                    <th style={{ padding: "0.75rem" }}>Due Date</th>
                    <th style={{ padding: "0.75rem" }}>Ageing</th>
                    <th style={{ padding: "0.75rem" }}>Gross (GHS)</th>
                    <th style={{ padding: "0.75rem" }}>Outstanding (GHS)</th>
                    <th style={{ padding: "0.75rem" }}>Status</th>
                    <th style={{ padding: "0.75rem" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                        No supplier invoices found.
                      </td>
                    </tr>
                  ) : (
                    filteredInvoices.slice((page - 1) * pageSize, page * pageSize).map((inv) => (
                      <tr
                        key={inv.id}
                        onClick={() => void handleViewInvoice(inv.id)}
                        style={{ borderTop: "1px solid #E2E8F0", cursor: "pointer" }}
                      >
                        <td style={{ padding: "0.7rem", fontWeight: 700, fontFamily: "monospace", color: oystaTheme.colors.navy[900], textDecoration: "underline" }}>{inv.invoiceNumber}</td>
                        <td style={{ padding: "0.7rem", fontWeight: 600 }}>{inv.supplierName ?? inv.supplierId}</td>
                        <td style={{ padding: "0.7rem" }}>{inv.dueDate.slice(0, 10)}</td>
                        <td style={{ padding: "0.7rem" }}>{inv.ageingBucket}</td>
                        <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>{fmtMoney(inv.grossPayable)}</td>
                        <td style={{ padding: "0.7rem", fontWeight: 700, whiteSpace: "nowrap" }}>{fmtMoney(inv.outstanding)}</td>
                        <td style={{ padding: "0.7rem" }}>{inv.status}</td>
                        <td style={{ padding: "0.7rem", display: "flex", gap: "0.4rem" }} onClick={(e) => e.stopPropagation()}>
                          <button type="button" onClick={() => void handleViewInvoice(inv.id)} style={{ padding: "0.35rem 0.65rem", backgroundColor: "#E2E8F0", color: oystaTheme.colors.navy[900], border: "none", borderRadius: "0.35rem", fontWeight: 600, cursor: "pointer" }}>
                            Details
                          </button>
                          {Number(inv.outstanding) > 0 && (
                            <button type="button" onClick={() => void handlePayInvoice(inv)} style={{ padding: "0.35rem 0.7rem", backgroundColor: oystaTheme.colors.status.ok, color: "#fff", border: "none", borderRadius: "0.35rem", fontWeight: 600, cursor: "pointer" }}>
                              Mark Paid
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              <Pagination
                totalItems={filteredInvoices.length}
                page={page}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
              />
            </div>
          </div>
        )}

        {tab === "funding" && (
          <div style={{ overflowX: "auto", backgroundColor: "#fff", border: "1px solid #E2E8F0", borderRadius: "0.65rem" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
              <thead>
                <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                  <th style={{ padding: "0.75rem" }}>PO Number</th>
                  <th style={{ padding: "0.75rem" }}>Terms</th>
                  <th style={{ padding: "0.75rem" }}>Net Amount (GHS)</th>
                  <th style={{ padding: "0.75rem" }}>PO Status</th>
                  <th style={{ padding: "0.75rem" }}>Funding Status</th>
                  <th style={{ padding: "0.75rem" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                      No purchase orders awaiting funding clearance.
                    </td>
                  </tr>
                ) : (
                  filteredOrders.slice((page - 1) * pageSize, page * pageSize).map((po) => (
                    <tr key={po.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                      <td style={{ padding: "0.7rem", fontWeight: 700 }}>{po.poNumber}</td>
                      <td style={{ padding: "0.7rem" }}>{po.paymentTerms}</td>
                      <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>{fmtMoney(po.totalNetAmount)}</td>
                      <td style={{ padding: "0.7rem" }}>{po.poStatus}</td>
                      <td style={{ padding: "0.7rem", fontWeight: 700 }}>{po.fundingStatus}</td>
                      <td style={{ padding: "0.7rem" }}>
                        {po.fundingStatus !== "RELEASED" && (
                          <button type="button" onClick={() => void handleClearFunding(po.id, po.poNumber)} style={{ padding: "0.35rem 0.75rem", backgroundColor: oystaTheme.colors.gold[500], color: oystaTheme.colors.navy[950], border: "none", borderRadius: "0.35rem", fontWeight: 700, cursor: "pointer" }}>
                            Clear Funding
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <Pagination
              totalItems={filteredOrders.length}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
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
              <button
                type="button"
                disabled={loadingPreview}
                onClick={() => void handleAutoFillPeriod()}
                style={{ padding: "0.55rem", backgroundColor: oystaTheme.colors.navy[900], color: "#fff", fontWeight: 700, border: "none", borderRadius: "0.4rem", cursor: "pointer" }}
              >
                {loadingPreview ? "Calculating..." : "Auto-Fill from Ledger"}
              </button>
              <button type="submit" style={{ padding: "0.55rem", backgroundColor: oystaTheme.colors.orange[500], color: "#fff", fontWeight: 700, border: "none", borderRadius: "0.4rem", cursor: "pointer" }}>
                Certify &amp; Lock Period
              </button>
            </form>

            <div style={{ overflowX: "auto", backgroundColor: "#fff", border: "1px solid #E2E8F0", borderRadius: "0.65rem" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
                <thead>
                  <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                    <th style={{ padding: "0.75rem" }}>Period</th>
                    <th style={{ padding: "0.75rem" }}>Status</th>
                    <th style={{ padding: "0.75rem" }}>Net Sales (GHS)</th>
                    <th style={{ padding: "0.75rem" }}>Actual COGS (GHS)</th>
                    <th style={{ padding: "0.75rem" }}>Std COGS (GHS)</th>
                  </tr>
                </thead>
                <tbody>
                  {periods.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                        No period closes recorded yet.
                      </td>
                    </tr>
                  ) : (
                    periods.slice((page - 1) * pageSize, page * pageSize).map((p) => (
                      <tr key={p.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                        <td style={{ padding: "0.7rem", fontWeight: 700 }}>{p.periodStart.slice(0, 10)} → {p.periodEnd.slice(0, 10)}</td>
                        <td style={{ padding: "0.7rem" }}>{p.status}</td>
                        <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>{fmtMoney(p.netSales ?? "0.00")}</td>
                        <td style={{ padding: "0.7rem", fontWeight: 700, whiteSpace: "nowrap" }}>{fmtMoney(p.actualCogs ?? "0.00")}</td>
                        <td style={{ padding: "0.7rem", whiteSpace: "nowrap" }}>{fmtMoney(p.standardCogs ?? "0.00")}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              <Pagination
                totalItems={periods.length}
                page={page}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
              />
            </div>
          </div>
        )}

        {(loadingDetail || selectedInvoice) && (
          <div
            className="oysta-modal-backdrop"
            onClick={() => !loadingDetail && setSelectedInvoice(null)}
            style={{
              position: "fixed",
              inset: 0,
              backgroundColor: "rgba(15, 23, 42, 0.55)",
              zIndex: 80,
              display: "grid",
              placeItems: "center",
              padding: "1rem",
            }}
          >
            <div
              className="oysta-modal-card"
              onClick={(e) => e.stopPropagation()}
              style={{
                backgroundColor: "#fff",
                borderRadius: "0.85rem",
                maxWidth: "780px",
                width: "100%",
                maxHeight: "90vh",
                overflowY: "auto",
                padding: "1.5rem",
                display: "grid",
                gap: "1rem",
                boxShadow: "0 20px 50px rgba(15, 23, 42, 0.25)",
              }}
            >
              {loadingDetail || !selectedInvoice ? (
                <PageLoader label="Loading invoice details..." />
              ) : (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem" }}>
                    <div>
                      <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 800 }}>
                        Invoice {selectedInvoice.invoiceNumber}
                      </h2>
                      <p style={{ margin: "0.2rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.875rem" }}>
                        {selectedInvoice.supplierName} ({selectedInvoice.supplierCode}) · Terms: {selectedInvoice.paymentTerms} ({selectedInvoice.creditDays ?? 14}d)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedInvoice(null)}
                      style={{ padding: "0.35rem 0.7rem", borderRadius: "0.4rem", border: "1px solid #CBD5E1", backgroundColor: "#F8FAFC", cursor: "pointer", fontWeight: 700 }}
                    >
                      ✕ Close
                    </button>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "0.75rem", backgroundColor: "#F8FAFC", padding: "0.9rem", borderRadius: "0.6rem", border: "1px solid #E2E8F0" }}>
                    <div><div style={{ fontSize: "0.74rem", color: oystaTheme.colors.status.neutral }}>Invoice Date</div><strong>{selectedInvoice.invoiceDate.slice(0, 10)}</strong></div>
                    <div><div style={{ fontSize: "0.74rem", color: oystaTheme.colors.status.neutral }}>Due Date</div><strong>{selectedInvoice.dueDate.slice(0, 10)} ({selectedInvoice.ageingBucket})</strong></div>
                    <div><div style={{ fontSize: "0.74rem", color: oystaTheme.colors.status.neutral }}>Gross Payable</div><strong>{fmtGhs(selectedInvoice.grossPayable)}</strong></div>
                    <div><div style={{ fontSize: "0.74rem", color: oystaTheme.colors.status.neutral }}>Allocated Paid</div><strong>{fmtGhs(selectedInvoice.allocatedPaid)}</strong></div>
                    <div><div style={{ fontSize: "0.74rem", color: oystaTheme.colors.status.neutral }}>Outstanding</div><strong style={{ color: Number(selectedInvoice.outstanding) > 0 ? oystaTheme.colors.status.danger : oystaTheme.colors.status.ok }}>{fmtGhs(selectedInvoice.outstanding)}</strong></div>
                    <div><div style={{ fontSize: "0.74rem", color: oystaTheme.colors.status.neutral }}>Status</div><strong>{selectedInvoice.status}</strong></div>
                  </div>

                  <div>
                    <h3 style={{ margin: "0 0 0.5rem", fontSize: "0.95rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                      Goods Received / Invoice Lines ({selectedInvoice.lines.length})
                    </h3>
                    {selectedInvoice.lines.length === 0 ? (
                      <p style={{ fontSize: "0.85rem", color: oystaTheme.colors.status.neutral }}>No linked GRN line items.</p>
                    ) : (
                      <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.5rem" }}>
                        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                          <thead>
                            <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                              <th style={{ padding: "0.55rem" }}>Code</th>
                              <th style={{ padding: "0.55rem" }}>Item</th>
                              <th style={{ padding: "0.55rem" }}>Location</th>
                              <th style={{ padding: "0.55rem" }}>Qty Received</th>
                              <th style={{ padding: "0.55rem" }}>Unit Cost</th>
                              <th style={{ padding: "0.55rem" }}>Total (GHS)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selectedInvoice.lines.map((l) => (
                              <tr key={l.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                                <td style={{ padding: "0.55rem", fontFamily: "monospace" }}>{l.itemCode}</td>
                                <td style={{ padding: "0.55rem", fontWeight: 600 }}>{l.itemName}</td>
                                <td style={{ padding: "0.55rem" }}>{l.locationName}</td>
                                <td style={{ padding: "0.55rem", whiteSpace: "nowrap" }}>{fmtQtyCompact(l.inputQty ?? l.baseQty)} {l.inputUnit ?? l.baseUnit}</td>
                                <td style={{ padding: "0.55rem", whiteSpace: "nowrap" }}>{fmtGhs(l.unitCost, 4)}</td>
                                <td style={{ padding: "0.55rem", fontWeight: 700, whiteSpace: "nowrap" }}>{fmtGhs(l.totalCost)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {selectedInvoice.allocations.length > 0 && (
                    <div>
                      <h3 style={{ margin: "0 0 0.5rem", fontSize: "0.95rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                        Payment History ({selectedInvoice.allocations.length})
                      </h3>
                      <div style={{ display: "grid", gap: "0.4rem" }}>
                        {selectedInvoice.allocations.map((a) => (
                          <div key={a.id} style={{ padding: "0.6rem 0.8rem", backgroundColor: "#F0FDF4", border: "1px solid #BBF7D0", borderRadius: "0.45rem", fontSize: "0.84rem", display: "flex", justifyContent: "space-between" }}>
                            <span><strong>{a.payment.paymentRef}</strong> · {a.payment.paymentDate.slice(0, 10)} · {a.payment.method}</span>
                            <strong>{fmtGhs(a.allocatedAmount)}</strong>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {Number(selectedInvoice.outstanding) > 0 && (
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        onClick={() => void handlePayInvoice(selectedInvoice)}
                        style={{ padding: "0.55rem 1.1rem", backgroundColor: oystaTheme.colors.status.ok, color: "#fff", border: "none", borderRadius: "0.45rem", fontWeight: 700, cursor: "pointer" }}
                      >
                        Mark Paid ({fmtGhs(selectedInvoice.outstanding)})
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </main>
    </AuthGuard>
  );
}
