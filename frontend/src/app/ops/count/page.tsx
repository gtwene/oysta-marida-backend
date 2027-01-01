"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { LocationPicker, pickDefaultLocation } from "../../../components/LocationPicker";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { getApiUrl, getStoredToken, getStoredUser } from "../../../lib/auth-client";

interface LocationOption {
  id: string;
  code: string;
  name: string;
  stockStage?: string;
  locationType?: string;
}

interface CountSummary {
  id: string;
  countNumber: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  stockStage: string;
  countType: string;
  status: string;
  cutoffAt: string;
  totalLines: number;
  countedLines: number;
  varianceLines: number;
}

interface CountLineDetail {
  id: string;
  itemId: string;
  countedBaseQty: string | null;
  expectedBaseQty: string | null;
  varianceQty: string | null;
  varianceValue: string | null;
  isZeroConfirmed: boolean;
  causeReason: string | null;
  item: { id: string; code: string; name: string; baseUnit: string };
}

interface CountSessionDetail {
  id: string;
  countNumber: string;
  locationId: string;
  status: string;
  lines: CountLineDetail[];
}

export default function BlindedCountPage() {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [sessions, setSessions] = useState<CountSummary[]>([]);
  const [activeSession, setActiveSession] = useState<CountSessionDetail | null>(null);
  const [draftEntries, setDraftEntries] = useState<Record<string, { looseQty: string; isZeroConfirmed: boolean; causeReason: string }>>({});
  const [locationId, setLocationId] = useState("");
  const [countType, setCountType] = useState<"DAILY_CRITICAL" | "SPOT" | "FULL">("DAILY_CRITICAL");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [canApprove, setCanApprove] = useState(false);
  const [sessionPage, setSessionPage] = useState(1);
  const [linePage, setLinePage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const loadAll = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const [locRes, cntRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
        fetch(`${getApiUrl()}/api/v1/counts`, { headers }),
      ]);
      if (locRes.ok) {
        const d = (await locRes.json()) as { locations?: LocationOption[] };
        const list = d.locations ?? [];
        setLocations(list);
        if (list.length > 0 && !locationId) {
          const defaultLoc = pickDefaultLocation(list, "SUB_STORE_1_BULK", "CENTRAL-STORE");
          if (defaultLoc) setLocationId(defaultLoc.id);
        }
      }
      if (cntRes.ok) {
        const d = (await cntRes.json()) as { counts?: CountSummary[] };
        setSessions(d.counts ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [locationId]);

  useEffect(() => {
    const u = getStoredUser();
    setCanApprove(
      Boolean(u?.roles.includes("ADMIN")) ||
        Boolean(u?.permissions.includes("*")) ||
        Boolean(u?.permissions.includes("counts:approve")),
    );
    void loadAll();
  }, [loadAll]);

  async function openSession(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const token = getStoredToken();
    if (!token || !locationId) return;
    setBusy(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/counts`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          locationId,
          countType,
          cutoffAt: new Date().toISOString(),
        }),
      });
      const body = (await res.json()) as { count?: { id: string; countNumber: string }; error?: { message: string } };
      if (!res.ok) {
        setErr(body.error?.message ?? "Failed to open count session");
        return;
      }
      setMsg(`Opened blinded count session ${body.count?.countNumber}.`);
      await loadAll();
      if (body.count?.id) void loadSessionDetail(body.count.id);
    } finally {
      setBusy(false);
    }
  }

  async function loadSessionDetail(id: string) {
    const token = getStoredToken();
    if (!token) return;
    setErr(null);
    const res = await fetch(`${getApiUrl()}/api/v1/counts/${id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const d = (await res.json()) as { count: CountSessionDetail };
      setActiveSession(d.count);
      const map: Record<string, { looseQty: string; isZeroConfirmed: boolean; causeReason: string }> = {};
      for (const l of d.count.lines) {
        map[l.itemId] = {
          looseQty: l.countedBaseQty ?? "",
          isZeroConfirmed: l.isZeroConfirmed,
          causeReason: l.causeReason ?? "",
        };
      }
      setDraftEntries(map);
      setLinePage(1);
    }
  }

  async function saveCountLines() {
    if (!activeSession) return;
    const token = getStoredToken();
    if (!token) return;
    const lines = Object.entries(draftEntries)
      .filter(([, v]) => v.looseQty.trim() !== "" || v.isZeroConfirmed)
      .map(([itemId, v]) => ({
        itemId,
        fullPacks: 0,
        looseQty: v.looseQty.trim() === "" ? "0" : v.looseQty.trim(),
        isZeroConfirmed: v.isZeroConfirmed,
        causeReason: v.causeReason || undefined,
      }));
    if (lines.length === 0) {
      setErr("Enter at least one counted quantity (or confirm zero).");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/counts/${activeSession.id}/lines`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ lines }),
      });
      const body = (await res.json()) as { error?: { message: string } };
      if (!res.ok) {
        setErr(body.error?.message ?? "Failed to save count lines");
        return;
      }
      setMsg(`Saved ${lines.length} count line(s).`);
      await loadSessionDetail(activeSession.id);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function submitSession() {
    if (!activeSession) return;
    const token = getStoredToken();
    if (!token) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/counts/${activeSession.id}/submit`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = (await res.json()) as { error?: { message: string } };
      if (!res.ok) {
        setErr(body.error?.message ?? "Failed to submit count");
        return;
      }
      setMsg("Count submitted! Variances are now calculated for manager approval.");
      await loadSessionDetail(activeSession.id);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function approveSession() {
    if (!activeSession) return;
    const token = getStoredToken();
    if (!token) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/counts/${activeSession.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ reason: "Verified physical count reconciliation" }),
      });
      const body = (await res.json()) as { error?: { message: string } };
      if (!res.ok) {
        setErr(body.error?.message ?? "Approval failed");
        return;
      }
      setMsg("Count approved & reconciled! Confirmed physical stock is now the new opening balance.");
      await loadSessionDetail(activeSession.id);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  const isBlinded = activeSession?.status === "OPEN" || activeSession?.status === "RECOUNT";

  return (
    <AuthGuard requiredPermission="counts:create">
      <div style={{ display: "grid", gap: "1.25rem" }}>
        <form
          onSubmit={openSession}
          style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.85rem" }}
        >
          <div>
            <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 800 }}>
              Blinded Stock Count &amp; Reconciliation
            </h2>
            <p style={{ margin: "0.2rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.85rem" }}>
              Expected quantities stay hidden during entry. Once submitted &amp; approved, any variance is recorded in the audit trail and the verified count becomes the new opening balance.
            </p>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: "0.75rem", alignItems: "end" }}>
            <LocationPicker
              label="Location"
              locations={locations}
              value={locationId}
              onChange={setLocationId}
              required
            />
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
              <span>Count Type</span>
              <SearchableSelect
                value={countType}
                onChange={(v) => setCountType(v as "DAILY_CRITICAL" | "SPOT" | "FULL")}
                options={[
                  { value: "DAILY_CRITICAL", label: "Daily Critical Check" },
                  { value: "SPOT", label: "Spot Check" },
                  { value: "FULL", label: "Full Stock Count" },
                ]}
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              style={{ padding: "0.65rem 1.2rem", borderRadius: "0.5rem", backgroundColor: oystaTheme.colors.gold[500], color: oystaTheme.colors.navy[950], fontWeight: 700, border: "none", cursor: busy ? "wait" : "pointer" }}
            >
              {busy ? "Opening..." : "+ Open Count Session"}
            </button>
          </div>
          {msg && <p style={{ margin: 0, color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{msg}</p>}
          {err && <p style={{ margin: 0, color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{err}</p>}
        </form>

        {activeSession && (
          <section style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.8rem", border: `1px solid ${oystaTheme.colors.navy[700]}40` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.6rem" }}>
              <div>
                <h3 style={{ margin: 0, color: oystaTheme.colors.navy[900] }}>
                  Session {activeSession.countNumber} ({activeSession.status})
                </h3>
                <span style={{ fontSize: "0.8rem", color: oystaTheme.colors.status.neutral }}>
                  {isBlinded ? "Blinded mode — expected balances hidden" : "Variance view visible"}
                </span>
              </div>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                {isBlinded && (
                  <>
                    <button type="button" disabled={busy} onClick={() => void saveCountLines()} style={{ padding: "0.45rem 0.9rem", borderRadius: "0.4rem", backgroundColor: oystaTheme.colors.navy[800], color: "#fff", border: "none", fontWeight: 600, cursor: "pointer" }}>
                      Save Entered Lines
                    </button>
                    <button type="button" disabled={busy} onClick={() => void submitSession()} style={{ padding: "0.45rem 0.9rem", borderRadius: "0.4rem", backgroundColor: oystaTheme.colors.orange[500], color: "#fff", border: "none", fontWeight: 700, cursor: "pointer" }}>
                      Submit for Reconciliation
                    </button>
                  </>
                )}
                {!isBlinded && activeSession.status === "SUBMITTED" && canApprove && (
                  <button type="button" disabled={busy} onClick={() => void approveSession()} style={{ padding: "0.45rem 0.9rem", borderRadius: "0.4rem", backgroundColor: oystaTheme.colors.status.ok, color: "#fff", border: "none", fontWeight: 700, cursor: "pointer" }}>
                    Approve &amp; Reconcile Stock
                  </button>
                )}
                <button type="button" onClick={() => setActiveSession(null)} style={{ padding: "0.45rem 0.75rem", borderRadius: "0.4rem", backgroundColor: "#E2E8F0", border: "none", fontWeight: 600, cursor: "pointer" }}>
                  Close
                </button>
              </div>
            </div>

            <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.55rem" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
                <thead>
                  <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                    <th style={{ padding: "0.6rem" }}>Item</th>
                    <th style={{ padding: "0.6rem" }}>Counted Qty</th>
                    <th style={{ padding: "0.6rem" }}>Zero?</th>
                    {!isBlinded && <th style={{ padding: "0.6rem" }}>Expected</th>}
                    {!isBlinded && <th style={{ padding: "0.6rem" }}>Variance</th>}
                    <th style={{ padding: "0.6rem" }}>Cause / Note</th>
                  </tr>
                </thead>
                <tbody>
                  {activeSession.lines.slice((linePage - 1) * pageSize, linePage * pageSize).map((line) => {
                    const entry = draftEntries[line.itemId] ?? { looseQty: "", isZeroConfirmed: false, causeReason: "" };
                    return (
                      <tr key={line.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                        <td style={{ padding: "0.55rem", fontWeight: 600 }}>
                          {line.item.name} <span style={{ fontSize: "0.72rem", color: "#64748B" }}>({line.item.code} · {line.item.baseUnit})</span>
                        </td>
                        <td style={{ padding: "0.55rem" }}>
                          <input
                            disabled={!isBlinded}
                            inputMode="decimal"
                            value={entry.looseQty}
                            onChange={(e) =>
                              setDraftEntries((prev) => ({
                                ...prev,
                                [line.itemId]: { ...entry, looseQty: e.target.value },
                              }))
                            }
                            placeholder="Not counted"
                            style={{ padding: "0.35rem 0.5rem", width: "120px", border: "1px solid #CBD5E1", borderRadius: "0.35rem" }}
                          />
                        </td>
                        <td style={{ padding: "0.55rem" }}>
                          <input
                            type="checkbox"
                            disabled={!isBlinded}
                            checked={entry.isZeroConfirmed}
                            onChange={(e) =>
                              setDraftEntries((prev) => ({
                                ...prev,
                                [line.itemId]: { ...entry, isZeroConfirmed: e.target.checked },
                              }))
                            }
                          />
                        </td>
                        {!isBlinded && <td style={{ padding: "0.55rem" }}>{line.expectedBaseQty ?? "—"}</td>}
                        {!isBlinded && (
                          <td style={{ padding: "0.55rem", fontWeight: 700, color: Number(line.varianceQty ?? 0) < 0 ? "#B91C1C" : undefined }}>
                            {line.varianceQty ?? "—"}
                          </td>
                        )}
                        <td style={{ padding: "0.55rem" }}>
                          <input
                            disabled={!isBlinded}
                            value={entry.causeReason}
                            onChange={(e) =>
                              setDraftEntries((prev) => ({
                                ...prev,
                                [line.itemId]: { ...entry, causeReason: e.target.value },
                              }))
                            }
                            placeholder="Optional note"
                            style={{ padding: "0.35rem 0.5rem", width: "100%", minWidth: "140px", border: "1px solid #CBD5E1", borderRadius: "0.35rem" }}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <Pagination totalItems={activeSession.lines.length} page={linePage} pageSize={pageSize} onPageChange={setLinePage} onPageSizeChange={setPageSize} />
            </div>
          </section>
        )}

        <section style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.75rem" }}>
          <h3 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.05rem", fontWeight: 700 }}>
            Count Sessions ({sessions.length})
          </h3>
          {loading ? (
            <PageLoader label="Loading count sessions..." />
          ) : (
            <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.55rem" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
                <thead>
                  <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                    <th style={{ padding: "0.6rem" }}>Count #</th>
                    <th style={{ padding: "0.6rem" }}>Location</th>
                    <th style={{ padding: "0.6rem" }}>Type</th>
                    <th style={{ padding: "0.6rem" }}>Counted</th>
                    <th style={{ padding: "0.6rem" }}>Variances</th>
                    <th style={{ padding: "0.6rem" }}>Status</th>
                    <th style={{ padding: "0.6rem" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                        No count sessions yet.
                      </td>
                    </tr>
                  ) : (
                    sessions.slice((sessionPage - 1) * pageSize, sessionPage * pageSize).map((s) => (
                      <tr key={s.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                        <td style={{ padding: "0.6rem", fontFamily: "monospace", fontWeight: 600 }}>{s.countNumber}</td>
                        <td style={{ padding: "0.6rem" }}>{s.locationName} ({s.locationCode})</td>
                        <td style={{ padding: "0.6rem" }}>{s.countType}</td>
                        <td style={{ padding: "0.6rem" }}>{s.countedLines} / {s.totalLines}</td>
                        <td style={{ padding: "0.6rem" }}>{s.status === "OPEN" ? "Blinded" : s.varianceLines}</td>
                        <td style={{ padding: "0.6rem", fontWeight: 700 }}>{s.status}</td>
                        <td style={{ padding: "0.6rem" }}>
                          <button type="button" onClick={() => void loadSessionDetail(s.id)} style={{ padding: "0.3rem 0.65rem", borderRadius: "0.35rem", backgroundColor: "#E2E8F0", border: "none", fontWeight: 600, cursor: "pointer" }}>
                            Open
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              <Pagination totalItems={sessions.length} page={sessionPage} pageSize={pageSize} onPageChange={setSessionPage} onPageSizeChange={setPageSize} />
            </div>
          )}
        </section>
      </div>
    </AuthGuard>
  );
}
