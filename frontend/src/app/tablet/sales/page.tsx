"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";
import { fmtGhs } from "../../../lib/format";

interface OutletOption {
  id: string;
  code: string;
  name: string;
}

interface LocationOption {
  id: string;
  code: string;
  name: string;
  outletId?: string | null;
  stockStage?: string;
}

interface CatalogProduct {
  id: string;
  code: string;
  name: string;
  category: string;
  outletId: string;
  recipeVersionId: string | null;
  recipeLineCount: number;
  variants: Array<{ id: string; code: string; name: string; netPrice: string; grossPrice: string }>;
}

interface SalesReportRow {
  id: string;
  reportRef: string;
  outletName: string;
  outletCode: string;
  businessDate: string;
  shift: string;
  channel: string;
  reportedTotal: string;
  status: string;
  lineCount: number;
  uncostedCount: number;
}

interface LineDraft {
  variantId: string;
  quantitySold: string;
  netRevenue: string;
}

export default function TabletSalesClosePage() {
  const [outlets, setOutlets] = useState<OutletOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [catalog, setCatalog] = useState<CatalogProduct[]>([]);
  const [reports, setReports] = useState<SalesReportRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [outletId, setOutletId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [deductStock, setDeductStock] = useState(true);
  const [businessDate, setBusinessDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [shift, setShift] = useState("ALL");
  const [channel, setChannel] = useState("DINE_IN");
  const [reportRef, setReportRef] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([{ variantId: "", quantitySold: "1", netRevenue: "0.00" }]);
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const loadAll = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const [outRes, locRes, catRes, repRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/masters/outlets`, { headers }),
        fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
        fetch(`${getApiUrl()}/api/v1/sales/catalog`, { headers }),
        fetch(`${getApiUrl()}/api/v1/sales/reports`, { headers }),
      ]);
      if (outRes.ok) {
        const d = (await outRes.json()) as { outlets?: OutletOption[] };
        const list = d.outlets ?? [];
        setOutlets(list);
        if (list.length > 0 && !outletId) setOutletId(list[0]!.id);
      }
      if (locRes.ok) {
        const d = (await locRes.json()) as { locations?: LocationOption[] };
        const list = d.locations ?? [];
        setLocations(list);
        const sub3 = list.find((l) => l.stockStage === "SUB_STORE_3_OPERATING") ?? list[0];
        if (sub3 && !locationId) setLocationId(sub3.id);
      }
      if (catRes.ok) {
        const d = (await catRes.json()) as { products?: CatalogProduct[] };
        setCatalog(d.products ?? []);
      }
      if (repRes.ok) {
        const d = (await repRes.json()) as { reports?: SalesReportRow[] };
        setReports(d.reports ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [outletId, locationId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const variantOptions = useMemo(() => {
    const list: Array<{ value: string; label: string; keywords: string; netPrice: string }> = [];
    for (const p of catalog) {
      if (outletId && p.outletId !== outletId) continue;
      for (const v of p.variants) {
        list.push({
          value: v.id,
          label: `${p.name} — ${v.name} (${fmtGhs(v.netPrice)})${p.recipeLineCount > 0 ? " · Recipe" : ""}`,
          keywords: `${p.code} ${p.name} ${v.code} ${v.name} ${p.category}`,
          netPrice: v.netPrice,
        });
      }
    }
    return list;
  }, [catalog, outletId]);

  const computedTotal = useMemo(
    () => lines.reduce((acc, l) => acc + (Number(l.netRevenue) || 0), 0),
    [lines],
  );

  function updateLine(idx: number, patch: Partial<LineDraft>) {
    setLines((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        if (patch.variantId !== undefined || patch.quantitySold !== undefined) {
          const opt = variantOptions.find((o) => o.value === next.variantId);
          const qty = Number(next.quantitySold);
          if (opt && Number.isFinite(qty) && qty > 0 && patch.netRevenue === undefined) {
            next.netRevenue = (qty * Number(opt.netPrice)).toFixed(2);
          }
        }
        return next;
      }),
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    const token = getStoredToken();
    if (!token) return;
    if (!outletId || !reportRef.trim()) {
      setErr("Outlet and POS Report Reference are required.");
      return;
    }
    const validLines = lines.filter((l) => l.variantId && Number(l.quantitySold) > 0);
    if (validLines.length === 0) {
      setErr("Add at least one sold product line.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/sales/reports`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          outletId,
          ...(deductStock && locationId ? { locationId, deductStock: true } : { deductStock: false }),
          businessDate,
          shift,
          channel,
          reportRef: reportRef.trim(),
          reportedTotal: computedTotal.toFixed(2),
          lines: validLines.map((l) => ({
            variantId: l.variantId,
            quantitySold: l.quantitySold,
            netRevenue: Number(l.netRevenue).toFixed(2),
            unitStandardCost: null,
          })),
        }),
      });
      const body = (await res.json()) as {
        deductedItemsCount?: number;
        unmappedProducts?: string[];
        error?: { message: string };
      };
      if (!res.ok) {
        setErr(body.error?.message ?? "Failed to post daily sales close");
        return;
      }
      const unmappedNote =
        body.unmappedProducts && body.unmappedProducts.length > 0
          ? ` | Unmapped (no stock link): ${body.unmappedProducts.join(", ")}`
          : "";
      setMsg(
        `Posted Daily Sales Close ${reportRef} (${fmtGhs(computedTotal)}). Deducted ${body.deductedItemsCount ?? 0} stock item(s) from Sub-store 3.${unmappedNote}`,
      );
      setReportRef("");
      setLines([{ variantId: "", quantitySold: "1", netRevenue: "0.00" }]);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthGuard loginPath="/tablet/pin" requiredPermission="sales:create">
      <div style={{ display: "grid", gap: "1.25rem" }}>
        <form
          onSubmit={handleSubmit}
          style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}
        >
          <div>
            <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 800 }}>
              Daily Sales Close &amp; Automatic Stock Deduction
            </h2>
            <p style={{ margin: "0.2rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.85rem" }}>
              Enter sold beers, cocktails, or dishes from the POS report. Posting automatically deducts bottles or recipe ingredients from the selected <strong>Sub-store 3</strong> operating unit.
            </p>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))", gap: "0.75rem" }}>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
              <span>Outlet</span>
              <SearchableSelect
                value={outletId}
                onChange={(v) => {
                  setOutletId(v);
                  const matchingLoc = locations.find((l) => l.outletId === v);
                  if (matchingLoc) setLocationId(matchingLoc.id);
                  setLines([{ variantId: "", quantitySold: "1", netRevenue: "0.00" }]);
                }}
                options={outlets.map((o) => ({ value: o.id, label: `${o.name} (${o.code})`, keywords: `${o.code} ${o.name}` }))}
              />
            </label>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
              <span>Deduct From (Sub-store 3)</span>
              <SearchableSelect
                value={locationId}
                onChange={setLocationId}
                disabled={!deductStock}
                options={locations.map((l) => ({ value: l.id, label: `${l.name} (${l.code})`, keywords: `${l.code} ${l.name}` }))}
              />
            </label>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
              <span>Business Date</span>
              <input type="date" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} required style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }} />
            </label>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
              <span>POS Report Ref</span>
              <input placeholder="e.g. POS-20261219-PM" value={reportRef} onChange={(e) => setReportRef(e.target.value)} required style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }} />
            </label>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
              <span>Shift</span>
              <SearchableSelect
                value={shift}
                onChange={setShift}
                options={[
                  { value: "ALL", label: "Full Day (ALL)" },
                  { value: "AM", label: "Morning (AM)" },
                  { value: "PM", label: "Evening (PM)" },
                ]}
              />
            </label>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
              <span>Channel</span>
              <SearchableSelect
                value={channel}
                onChange={setChannel}
                options={[
                  { value: "DINE_IN", label: "Dine-in / Bar" },
                  { value: "TAKEAWAY", label: "Takeaway" },
                  { value: "DELIVERY", label: "Delivery" },
                  { value: "CATERING", label: "Catering" },
                ]}
              />
            </label>
          </div>

          <label style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", fontSize: "0.85rem", fontWeight: 600 }}>
            <input type="checkbox" checked={deductStock} onChange={(e) => setDeductStock(e.target.checked)} />
            Automatically deduct sold bottles / recipe ingredients from Sub-store 3
          </label>

          <div style={{ display: "grid", gap: "0.6rem", borderTop: "1px solid #E2E8F0", paddingTop: "0.75rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ color: oystaTheme.colors.navy[900] }}>Sold Items</strong>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, { variantId: "", quantitySold: "1", netRevenue: "0.00" }])}
                style={{ padding: "0.35rem 0.75rem", borderRadius: "0.4rem", backgroundColor: "#E2E8F0", border: "none", fontWeight: 600, cursor: "pointer" }}
              >
                + Add Line
              </button>
            </div>
            {lines.map((row, idx) => (
              <div key={idx} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: "0.6rem", alignItems: "end" }}>
                <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem" }}>
                  <span>Product / Variant</span>
                  <SearchableSelect
                    value={row.variantId}
                    onChange={(val) => updateLine(idx, { variantId: val })}
                    placeholder="Select sold drink or dish..."
                    options={variantOptions}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem" }}>
                  <span>Qty Sold</span>
                  <input
                    inputMode="decimal"
                    value={row.quantitySold}
                    onChange={(e) => updateLine(idx, { quantitySold: e.target.value })}
                    style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem" }}>
                  <span>Net Revenue (GHS)</span>
                  <input
                    inputMode="decimal"
                    value={row.netRevenue}
                    onChange={(e) => updateLine(idx, { netRevenue: e.target.value })}
                    style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.4rem" }}
                  />
                </label>
                <button
                  type="button"
                  disabled={lines.length <= 1}
                  onClick={() => setLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))}
                  style={{ padding: "0.55rem 0.7rem", borderRadius: "0.4rem", backgroundColor: "#FEE2E2", color: "#991B1B", border: "none", fontWeight: 600, cursor: "pointer" }}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
            <div style={{ fontSize: "1rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
              Report Total: {fmtGhs(computedTotal)}
            </div>
            <button
              type="submit"
              disabled={submitting}
              style={{
                padding: "0.75rem 1.4rem",
                borderRadius: "0.5rem",
                backgroundColor: oystaTheme.colors.navy[900],
                color: "#fff",
                fontWeight: 700,
                border: "none",
                cursor: submitting ? "wait" : "pointer",
                opacity: submitting ? 0.65 : 1,
              }}
            >
              {submitting ? "Posting Sales & Deducting Stock..." : "Post Daily Sales Close"}
            </button>
          </div>
          {msg && <p style={{ margin: 0, color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{msg}</p>}
          {err && <p style={{ margin: 0, color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{err}</p>}
        </form>

        <section style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.75rem" }}>
          <h3 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.05rem", fontWeight: 700 }}>
            Recent Sales Closes ({reports.length})
          </h3>
          {loading ? (
            <PageLoader label="Loading sales reports..." />
          ) : (
            <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.55rem" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
                <thead>
                  <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                    <th style={{ padding: "0.6rem" }}>Report Ref</th>
                    <th style={{ padding: "0.6rem" }}>Date</th>
                    <th style={{ padding: "0.6rem" }}>Outlet</th>
                    <th style={{ padding: "0.6rem" }}>Shift / Channel</th>
                    <th style={{ padding: "0.6rem" }}>Lines</th>
                    <th style={{ padding: "0.6rem" }}>Net Total (GHS)</th>
                    <th style={{ padding: "0.6rem" }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                        No daily sales closes posted yet.
                      </td>
                    </tr>
                  ) : (
                    reports.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                      <tr key={r.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                        <td style={{ padding: "0.6rem", fontFamily: "monospace", fontWeight: 600 }}>{r.reportRef}</td>
                        <td style={{ padding: "0.6rem" }}>{r.businessDate}</td>
                        <td style={{ padding: "0.6rem" }}>{r.outletName}</td>
                        <td style={{ padding: "0.6rem" }}>{r.shift} / {r.channel}</td>
                        <td style={{ padding: "0.6rem" }}>{r.lineCount}</td>
                        <td style={{ padding: "0.6rem", fontWeight: 700, whiteSpace: "nowrap" }}>{fmtGhs(r.reportedTotal)}</td>
                        <td style={{ padding: "0.6rem" }}>{r.status}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              <Pagination totalItems={reports.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </div>
          )}
        </section>
      </div>
    </AuthGuard>
  );
}
