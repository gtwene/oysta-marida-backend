"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  getCompatibleInputUnits,
  getDefaultInputUnitValue,
  toBaseQuantity,
} from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { QuickAddItemForm, type CreatedItemOption } from "../../../components/QuickAddItemForm";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { useRealtimeRefresh } from "../../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken, getStoredUser } from "../../../lib/auth-client";

interface LocationOption {
  id: string;
  code: string;
  name: string;
}

interface ItemOption {
  id: string;
  code: string;
  name: string;
  baseUnit: string;
}

interface RequisitionDto {
  id: string;
  requisitionNumber: string;
  locationId: string;
  locationName: string;
  locationCode: string;
  neededByDate: string;
  status: string;
  reason: string | null;
  createdAt: string;
  lines: Array<{
    id: string;
    itemId: string;
    itemCode: string;
    itemName: string;
    requestedQty: string;
    unit: string;
  }>;
}

export default function RequisitionsPage() {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [requisitions, setRequisitions] = useState<RequisitionDto[]>([]);
  const [locationId, setLocationId] = useState("");
  const [sourceLocationId, setSourceLocationId] = useState("");
  const [itemId, setItemId] = useState("");
  const [unitValue, setUnitValue] = useState("");
  const [requestedQty, setRequestedQty] = useState("");
  const [neededByDate, setNeededByDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");
  const [showAddItem, setShowAddItem] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fulfillingId, setFulfillingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [canFulfill, setCanFulfill] = useState(false);
  const [reqPage, setReqPage] = useState(1);
  const [reqPageSize, setReqPageSize] = useState(10);

  const loadData = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    const headers = { Authorization: `Bearer ${token}` };

    try {
      const [locRes, itemRes, reqRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
        fetch(`${getApiUrl()}/api/v1/masters/items`, { headers }),
        fetch(`${getApiUrl()}/api/v1/inventory/requisitions`, { headers }),
      ]);

      if (locRes.ok) {
        const d = (await locRes.json()) as { locations?: LocationOption[] };
        const locs = d.locations ?? [];
        setLocations(locs);
        if (locs.length > 0) {
          setLocationId((prev) => prev || locs[0]!.id);
          const central = locs.find((l) => l.code.startsWith("CENTRAL")) ?? locs[0]!;
          setSourceLocationId((prev) => prev || central.id);
        }
      }

      if (itemRes.ok) {
        const d = (await itemRes.json()) as { items?: ItemOption[] };
        const list = d.items ?? [];
        setItems(list);
        if (list.length > 0) {
          setItemId((prev) => prev || list[0]!.id);
          setUnitValue((prev) => prev || getDefaultInputUnitValue(list[0]!.baseUnit));
        }
      }

      if (reqRes.ok) {
        const d = (await reqRes.json()) as { requisitions?: RequisitionDto[] };
        setRequisitions(d.requisitions ?? []);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useRealtimeRefresh(["inventory", "stock", "exceptions"], () => loadData(true));

  useEffect(() => {
    const user = getStoredUser();
    const hasTransferPerm =
      Boolean(user?.roles.includes("ADMIN")) ||
      Boolean(user?.permissions.includes("*")) ||
      Boolean(user?.permissions.includes("transfers:create"));
    setCanFulfill(hasTransferPerm);
    void loadData();
  }, [loadData]);

  const selectedItem = items.find((i) => i.id === itemId);
  const compatUnits = getCompatibleInputUnits(selectedItem?.baseUnit ?? "PIECE");
  const activeUnit = compatUnits.find((u) => u.value === unitValue) ?? compatUnits[0]!;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);

    if (!locationId) {
      setErrorMsg("Please select a requesting location.");
      return;
    }
    if (!itemId) {
      setErrorMsg("Please select an item (or click + Add New Item).");
      return;
    }
    const qtyNum = Number(requestedQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setErrorMsg("Requested quantity must be greater than 0.");
      return;
    }
    if (!neededByDate) {
      setErrorMsg("Please choose a needed-by date.");
      return;
    }

    const token = getStoredToken();
    if (!token) return;

    setSubmitting(true);
    try {
      const convertedBaseQty = toBaseQuantity(requestedQty, activeUnit.factorToBase);
      const res = await fetch(`${getApiUrl()}/api/v1/inventory/requisitions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          locationId,
          neededByDate,
          reason: reason || undefined,
          lines: [
            {
              itemId,
              requestedQty: convertedBaseQty,
              unit: selectedItem?.baseUnit ?? "G",
            },
          ],
        }),
      });

      const data = (await res.json()) as { requisitionNumber?: string; error?: { message: string } };
      if (!res.ok) {
        setErrorMsg(data.error?.message ?? "Failed to submit request");
        return;
      }

      setStatusMsg(`Submitted request ${data.requisitionNumber}`);
      setRequestedQty("");
      setReason("");
      await loadData();
    } catch {
      setErrorMsg("Network error while submitting request.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFulfill(reqId: string) {
    setStatusMsg(null);
    setErrorMsg(null);
    const token = getStoredToken();
    if (!token || !sourceLocationId) {
      setErrorMsg("Please select a source store location to issue from.");
      return;
    }

    setFulfillingId(reqId);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/inventory/requisitions/${reqId}/fulfill`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          sourceLocationId,
          businessDate: new Date().toISOString().slice(0, 10),
        }),
      });

      const data = (await res.json()) as { transferNumber?: string; error?: { message: string } };
      if (!res.ok) {
        setErrorMsg(data.error?.message ?? "Failed to issue stock for requisition");
        return;
      }

      setStatusMsg(`Issued stock (${data.transferNumber ?? "posted"})`);
      await loadData();
    } catch {
      setErrorMsg("Network error while issuing stock.");
    } finally {
      setFulfillingId(null);
    }
  }

  return (
    <AuthGuard>
      <div style={{ display: "grid", gap: "1.25rem" }}>
        <form
          onSubmit={handleSubmit}
          style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}
        >
          <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700 }}>
            Request Items from Store (Kitchen / Outlet Requisition)
          </h2>

          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Requesting Location</span>
            <SearchableSelect
              value={locationId}
              onChange={setLocationId}
              required
              placeholder={locations.length === 0 ? "No locations assigned" : "Select location..."}
              searchPlaceholder="Search location..."
              options={locations.map((loc) => ({
                value: loc.id,
                label: `${loc.name} (${loc.code})`,
                keywords: `${loc.code} ${loc.name}`,
              }))}
            />
          </label>

          <label style={{ display: "grid", gap: "0.25rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>Item</span>
              <button
                type="button"
                onClick={() => setShowAddItem((v) => !v)}
                style={{ background: "none", border: "none", color: oystaTheme.colors.orange[600], fontWeight: 700, fontSize: "0.82rem", cursor: "pointer" }}
              >
                + Add New Item
              </button>
            </div>
            <SearchableSelect
              value={itemId}
              onChange={(val) => {
                setItemId(val);
                const next = items.find((i) => i.id === val);
                setUnitValue(next ? getDefaultInputUnitValue(next.baseUnit) : "");
              }}
              required
              placeholder={items.length === 0 ? "No items in catalog" : "Select item..."}
              searchPlaceholder="Search item name or code..."
              options={items.map((item) => ({
                value: item.id,
                label: `${item.name} (${item.code}) — ${item.baseUnit}`,
                keywords: `${item.code} ${item.name} ${item.baseUnit}`,
              }))}
            />
          </label>
          {showAddItem && (
            <QuickAddItemForm
              onCancel={() => setShowAddItem(false)}
              onCreated={(created: CreatedItemOption) => {
                setItems((prev) => [...prev, created]);
                setItemId(created.id);
                setUnitValue(getDefaultInputUnitValue(created.baseUnit));
                setShowAddItem(false);
              }}
            />
          )}

          <div className="oysta-form-grid">
            <label style={{ display: "grid", gap: "0.25rem" }}>
              <span>Unit</span>
              <SearchableSelect
                value={activeUnit.value}
                onChange={setUnitValue}
                searchPlaceholder="Search kg, L, g, ml..."
                options={compatUnits.map((u) => ({
                  value: u.value,
                  label: u.label,
                  keywords: `${u.shortLabel} ${u.label}`,
                }))}
              />
            </label>
            <label style={{ display: "grid", gap: "0.25rem" }}>
              <span>Requested Quantity ({activeUnit.shortLabel})</span>
              <input
                value={requestedQty}
                onChange={(e) => setRequestedQty(e.target.value)}
                required
                inputMode="decimal"
                placeholder={activeUnit.shortLabel === "kg" ? "e.g. 5" : activeUnit.shortLabel === "L" ? "e.g. 2" : "e.g. 10"}
                style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
              />
            </label>
            <label style={{ display: "grid", gap: "0.25rem" }}>
              <span>Needed By</span>
              <input
                type="date"
                value={neededByDate}
                onChange={(e) => setNeededByDate(e.target.value)}
                required
                style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
              />
            </label>
          </div>

          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Notes / Reason (Optional)</span>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Lunch prep for Tayiba Kitchen"
              style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
            />
          </label>

          <button
            type="submit"
            disabled={submitting || !locationId || !itemId}
            style={{
              padding: "0.85rem",
              borderRadius: "0.5rem",
              backgroundColor: oystaTheme.colors.orange[500],
              color: "#fff",
              fontWeight: 700,
              border: "none",
              cursor: submitting || !locationId || !itemId ? "not-allowed" : "pointer",
              opacity: submitting || !locationId || !itemId ? 0.6 : 1,
            }}
          >
            {submitting ? "Submitting..." : "Submit Stock Request"}
          </button>

          {statusMsg && <p style={{ color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{statusMsg}</p>}
          {errorMsg && <p style={{ color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{errorMsg}</p>}
        </form>

        <section style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.75rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <h3 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.1rem", fontWeight: 700 }}>
              Recent Stock Requests ({requisitions.length})
            </h3>
            {canFulfill && locations.length > 0 && (
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.85rem", minWidth: "240px" }}>
                <span style={{ whiteSpace: "nowrap" }}>Issue From:</span>
                <SearchableSelect
                  value={sourceLocationId}
                  onChange={setSourceLocationId}
                  placeholder="Select source..."
                  searchPlaceholder="Search location..."
                  options={locations.map((loc) => ({
                    value: loc.id,
                    label: `${loc.name} (${loc.code})`,
                    keywords: `${loc.code} ${loc.name}`,
                  }))}
                />
              </div>
            )}
          </div>

          {loading ? (
            <PageLoader label="Loading stock requests..." />
          ) : requisitions.length === 0 ? (
            <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.9rem" }}>No stock requests submitted yet.</p>
          ) : null}

          {requisitions.slice((reqPage - 1) * reqPageSize, reqPage * reqPageSize).map((r) => (
            <div
              key={r.id}
              style={{
                border: "1px solid #E2E8F0",
                borderRadius: "0.5rem",
                padding: "0.85rem",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "1rem",
                flexWrap: "wrap",
              }}
            >
              <div>
                <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                  {r.requisitionNumber} — {r.locationName} ({r.status})
                </div>
                <div style={{ fontSize: "0.85rem", color: oystaTheme.colors.status.neutral }}>
                  Needed {r.neededByDate} ·{" "}
                  {r.lines.map((l) => `${l.itemName}: ${l.requestedQty} ${l.unit}`).join(", ")}
                </div>
                {r.reason && <div style={{ fontSize: "0.8rem", color: oystaTheme.colors.status.neutral }}>Note: {r.reason}</div>}
              </div>

              {canFulfill && r.status === "SUBMITTED" && (
                <button
                  type="button"
                  disabled={fulfillingId === r.id}
                  onClick={() => void handleFulfill(r.id)}
                  style={{
                    padding: "0.45rem 0.85rem",
                    borderRadius: "0.4rem",
                    backgroundColor: oystaTheme.colors.navy[900],
                    color: "#fff",
                    fontWeight: 600,
                    border: "none",
                    cursor: fulfillingId === r.id ? "not-allowed" : "pointer",
                    opacity: fulfillingId === r.id ? 0.6 : 1,
                  }}
                >
                  {fulfillingId === r.id ? "Issuing..." : "Issue Stock"}
                </button>
              )}
            </div>
          ))}
          {requisitions.length > 0 && (
            <Pagination
              totalItems={requisitions.length}
              page={reqPage}
              pageSize={reqPageSize}
              onPageChange={setReqPage}
              onPageSizeChange={setReqPageSize}
            />
          )}
        </section>
      </div>
    </AuthGuard>
  );
}
