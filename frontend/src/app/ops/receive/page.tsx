"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Decimal,
  getCompatibleInputUnits,
  getDefaultInputUnitValue,
  isVirtualUnitValue,
  toBaseQuantity,
} from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { LocationPicker, pickDefaultLocation } from "../../../components/LocationPicker";
import { Pagination } from "../../../components/Pagination";
import { QuickAddItemForm, type CreatedItemOption } from "../../../components/QuickAddItemForm";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { useRealtimeRefresh } from "../../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";
import { fmtGhs, fmtInt, fmtQtyCompact } from "../../../lib/format";
import { tabletDb } from "../../../lib/offline/db";
import { enqueueAndSyncIfOnline, OFFLINE_QUEUE_UPDATED_EVENT } from "../../../lib/offline/sync";

interface LocationOption {
  id: string;
  code: string;
  name: string;
  stockStage?: string;
  locationType?: string;
}

interface PackOption {
  id: string;
  packName: string;
  baseUnitsPerPack: string;
}

interface ItemOption {
  id: string;
  code: string;
  name: string;
  baseUnit: string;
  packConversions?: PackOption[];
  latestCostPerBase?: string | null;
  latestCostStatus?: string | null;
}

interface ReceiptTableRow {
  id: string;
  receiptId: string;
  receiptNumber: string;
  requestId: string;
  businessDate: string;
  postedAt: string;
  status: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  supplierName: string | null;
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit: string;
  packName: string | null;
  acceptedQty: string;
  baseQty: string;
  unitCostPerBase: string;
  unitCostPerDisplayUnit: string;
  lineTotalGhs: string;
  receivedByName: string;
  errorMessage?: string;
}

interface OfflineReceiptDraft {
  requestId: string;
  status: string;
  localTimestamp: string;
  businessDate: string;
  locationId: string;
  itemId: string;
  packConversionId?: string;
  acceptedQty: string;
  errorMessage?: string;
}

type DateWindow = "ALL" | "TODAY" | "7D" | "30D";

function formatUnitCostDisplay(raw: string | null | undefined): string {
  if (!raw) return "Auto on sync";
  try {
    const dec = new Decimal(raw);
    if (!dec.isFinite()) return "—";
    if (dec.gt(0) && dec.lt("0.01")) {
      return `GHS ${dec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4)}`;
    }
    return fmtGhs(dec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2));
  } catch {
    return "—";
  }
}

function getFriendlyQtyHint(baseQtyStr: string, baseUnit: string): string | null {
  try {
    const qty = new Decimal(baseQtyStr);
    if (!qty.isFinite() || qty.lt(1000)) return null;
    if (baseUnit === "G") {
      return `${fmtQtyCompact(qty.div(1000).toNumber(), 3)} kg`;
    }
    if (baseUnit === "ML") {
      return `${fmtQtyCompact(qty.div(1000).toNumber(), 3)} L`;
    }
    return null;
  } catch {
    return null;
  }
}

function getDateWindowCutoff(windowKey: DateWindow): string | null {
  if (windowKey === "ALL") return null;
  const now = new Date();
  const daysBack = windowKey === "TODAY" ? 0 : windowKey === "7D" ? 6 : 29;
  const cutoff = new Date(now);
  cutoff.setDate(now.getDate() - daysBack);
  return cutoff.toISOString().slice(0, 10);
}

export default function ReceivePage() {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [locationsLoaded, setLocationsLoaded] = useState(false);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [serverRows, setServerRows] = useState<ReceiptTableRow[]>([]);
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineReceiptDraft[]>([]);
  const [receiptsLoading, setReceiptsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterLocationId, setFilterLocationId] = useState("");
  const [dateWindow, setDateWindow] = useState<DateWindow>("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [locationId, setLocationId] = useState("");
  const [itemId, setItemId] = useState("");
  const [packConversionId, setPackConversionId] = useState("");
  const [acceptedQty, setAcceptedQty] = useState("");
  const [showAddItem, setShowAddItem] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadOfflineReceipts = useCallback(async () => {
    try {
      const queued = await tabletDb.outbox
        .where("status")
        .anyOf(["QUEUED_OFFLINE", "SYNCING", "REJECTED"])
        .toArray();
      const drafts: OfflineReceiptDraft[] = [];
      for (const entry of queued) {
        if (entry.type !== "RECEIPT") continue;
        const payload = entry.payload as {
          businessDate?: string;
          locationId?: string;
          lines?: Array<{
            itemId?: string;
            packConversionId?: string;
            acceptedQty?: string;
          }>;
        };
        const lines = Array.isArray(payload.lines) ? payload.lines : [];
        for (const line of lines) {
          if (!line?.itemId || !line?.acceptedQty) continue;
          drafts.push({
            requestId: entry.requestId,
            status: entry.status,
            localTimestamp: entry.localTimestamp,
            businessDate: payload.businessDate ?? entry.businessDate,
            locationId: payload.locationId ?? "",
            itemId: line.itemId,
            packConversionId: line.packConversionId,
            acceptedQty: line.acceptedQty,
            errorMessage: entry.errorMessage,
          });
        }
      }
      setOfflineDrafts(drafts);
    } catch {
      // ignore IndexedDB errors
    }
  }, []);

  const loadReceipts = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!silent) setReceiptsLoading(true);
    await loadOfflineReceipts();
    if (!token) {
      if (!silent) setReceiptsLoading(false);
      return;
    }
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/receipts?limit=250`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = (await res.json()) as { rows?: ReceiptTableRow[] };
        setServerRows(Array.isArray(d.rows) ? d.rows : []);
      }
    } catch {
      // ignore offline load failure
    } finally {
      if (!silent) setReceiptsLoading(false);
    }
  }, [loadOfflineReceipts]);

  const loadData = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) {
        setLocationsLoaded(true);
        setReceiptsLoading(false);
      }
      await loadOfflineReceipts();
      return;
    }
    const headers = { Authorization: `Bearer ${token}` };
    if (!silent) setReceiptsLoading(true);
    try {
      const [locRes, itemRes, receiptRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
        fetch(`${getApiUrl()}/api/v1/masters/items`, { headers }),
        fetch(`${getApiUrl()}/api/v1/receipts?limit=250`, { headers }),
      ]);
      if (locRes.ok) {
        const d = (await locRes.json()) as { locations?: LocationOption[] };
        if (d?.locations && d.locations.length > 0) {
          setLocations(d.locations);
          if (!silent) {
            const defaultLoc = pickDefaultLocation(d.locations, "SUB_STORE_1_BULK", "CENTRAL-STORE");
            if (defaultLoc) setLocationId((prev) => prev || defaultLoc.id);
          }
        }
      }
      if (itemRes.ok) {
        const d = (await itemRes.json()) as { items?: ItemOption[] };
        if (d?.items && d.items.length > 0) {
          setItems(d.items);
          if (!silent) {
            setItemId((prev) => prev || d.items![0]!.id);
            setPackConversionId((prev) => prev || getDefaultInputUnitValue(d.items![0]!.baseUnit));
          }
        }
      }
      if (receiptRes.ok) {
        const d = (await receiptRes.json()) as { rows?: ReceiptTableRow[] };
        setServerRows(Array.isArray(d.rows) ? d.rows : []);
      }
    } catch {
      // ignore offline load failure
    } finally {
      await loadOfflineReceipts();
      if (!silent) {
        setLocationsLoaded(true);
        setReceiptsLoading(false);
      }
    }
  }, [loadOfflineReceipts]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const handler = () => {
      void loadOfflineReceipts();
    };
    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, handler);
    return () => window.removeEventListener(OFFLINE_QUEUE_UPDATED_EVENT, handler);
  }, [loadOfflineReceipts]);

  useRealtimeRefresh(["inventory", "stock"], () => loadData(true));

  const selectedItem = items.find((i) => i.id === itemId);
  const itemPacks = selectedItem?.packConversions ?? [];
  const compatUnits = getCompatibleInputUnits(selectedItem?.baseUnit ?? "PIECE");
  const activeVirtualUnit = isVirtualUnitValue(packConversionId)
    ? compatUnits.find((u) => u.value === packConversionId) ?? null
    : null;
  const selectedPack = !activeVirtualUnit && packConversionId
    ? itemPacks.find((p) => p.id === packConversionId) ?? null
    : null;
  const activeUnitLabel = activeVirtualUnit
    ? activeVirtualUnit.shortLabel
    : selectedPack
      ? selectedPack.packName
      : selectedItem?.baseUnit ?? "base unit";

  const hasSavedCost = Boolean(
    selectedItem?.latestCostPerBase !== null &&
      selectedItem?.latestCostPerBase !== undefined &&
      selectedItem.latestCostPerBase !== "",
  );

  const displayUnitCostDec = (() => {
    if (!hasSavedCost || !selectedItem?.latestCostPerBase) return null;
    try {
      const baseCost = new Decimal(selectedItem.latestCostPerBase);
      if (!baseCost.isFinite()) return null;
      const factor = activeVirtualUnit
        ? activeVirtualUnit.factorToBase
        : selectedPack
          ? selectedPack.baseUnitsPerPack
          : "1";
      return baseCost.mul(factor);
    } catch {
      return null;
    }
  })();

  const estimatedTotalDec = (() => {
    if (!displayUnitCostDec || !acceptedQty.trim()) return null;
    try {
      const qty = new Decimal(acceptedQty.trim());
      if (!qty.isFinite() || qty.lte(0)) return null;
      return displayUnitCostDec.mul(qty);
    } catch {
      return null;
    }
  })();

  const formattedUnitCost = displayUnitCostDec
    ? displayUnitCostDec.gt(0) && displayUnitCostDec.lt("0.01")
      ? `GHS ${displayUnitCostDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4)}`
      : fmtGhs(displayUnitCostDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2))
    : null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);

    if (!locationId) {
      setErrorMsg("Please select a receiving location.");
      return;
    }
    if (!itemId) {
      setErrorMsg("Please select an item (or click + Add New Item).");
      return;
    }
    if (!hasSavedCost) {
      setErrorMsg("This item has no unit cost set yet. Set its cost under Stock Items (Add/Edit) before receiving.");
      return;
    }
    const qtyNum = Number(acceptedQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setErrorMsg("Accepted quantity must be greater than 0.");
      return;
    }

    setSubmitting(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const token = getStoredToken();
      const isVirtual = isVirtualUnitValue(packConversionId);
      const lineQty =
        isVirtual && activeVirtualUnit
          ? toBaseQuantity(acceptedQty, activeVirtualUnit.factorToBase)
          : acceptedQty;
      const result = await enqueueAndSyncIfOnline(
        "RECEIPT",
        today,
        {
          businessDate: today,
          locationId,
          lines: [
            {
              itemId,
              ...(packConversionId && !isVirtual ? { packConversionId } : {}),
              acceptedQty: lineQty,
            },
          ],
        },
        getApiUrl(),
        token,
      );
      if (result.status === "REJECTED") {
        setErrorMsg(result.errorMessage ?? "Goods receipt was rejected by server.");
        await loadReceipts(true);
        return;
      }
      setStatusMsg(
        result.status === "POSTED"
          ? `Posted to inventory! Request ID: ${result.requestId}`
          : `Saved offline (QUEUED_OFFLINE) — will sync when online. Request ID: ${result.requestId}`,
      );
      setAcceptedQty("");
      await loadReceipts(true);
    } catch {
      setErrorMsg("Failed to save goods receipt.");
    } finally {
      setSubmitting(false);
    }
  }

  const combinedRows = useMemo<ReceiptTableRow[]>(() => {
    const serverRequestIds = new Set(serverRows.map((r) => r.requestId));
    const locById = new Map(locations.map((l) => [l.id, l]));
    const itemById = new Map(items.map((i) => [i.id, i]));

    const pendingRows: ReceiptTableRow[] = offlineDrafts
      .filter((d) => !serverRequestIds.has(d.requestId))
      .sort((a, b) => b.localTimestamp.localeCompare(a.localTimestamp))
      .map((d, idx) => {
        const loc = locById.get(d.locationId);
        const item = itemById.get(d.itemId);
        const pack = d.packConversionId
          ? item?.packConversions?.find((p) => p.id === d.packConversionId)
          : undefined;
        let baseQtyStr = d.acceptedQty;
        let unitCostPerBase = "";
        let unitCostPerDisplayUnit = "";
        let lineTotalGhs = "0.00";
        try {
          const accepted = new Decimal(d.acceptedQty);
          const factor = pack ? new Decimal(pack.baseUnitsPerPack) : new Decimal(1);
          const baseQty = accepted.mul(factor);
          baseQtyStr = baseQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString();
          if (item?.latestCostPerBase) {
            const c = new Decimal(item.latestCostPerBase);
            unitCostPerBase = c.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString();
            unitCostPerDisplayUnit = c.mul(factor).toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString();
            lineTotalGhs = baseQty.mul(c).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
          }
        } catch {
          // leave defaults if malformed offline draft
        }

        return {
          id: `offline-${d.requestId}-${idx}`,
          receiptId: d.requestId,
          receiptNumber: d.status === "REJECTED" ? "Sync Rejected" : "Pending Sync",
          requestId: d.requestId,
          businessDate: d.businessDate,
          postedAt: d.localTimestamp,
          status: d.status,
          locationId: d.locationId,
          locationCode: loc?.code ?? "—",
          locationName: loc?.name ?? "Selected Location",
          supplierName: null,
          itemId: d.itemId,
          itemCode: item?.code ?? "—",
          itemName: item?.name ?? "Unknown Item",
          baseUnit: item?.baseUnit ?? "",
          packName: pack?.packName ?? null,
          acceptedQty: d.acceptedQty,
          baseQty: baseQtyStr,
          unitCostPerBase,
          unitCostPerDisplayUnit,
          lineTotalGhs,
          receivedByName: "You (Local)",
          errorMessage: d.errorMessage,
        };
      });

    return [...pendingRows, ...serverRows];
  }, [offlineDrafts, serverRows, locations, items]);

  const filteredRows = useMemo(() => {
    const cutoff = getDateWindowCutoff(dateWindow);
    const q = searchQuery.trim().toLowerCase();
    return combinedRows.filter((row) => {
      if (filterLocationId && row.locationId !== filterLocationId) return false;
      if (cutoff && row.businessDate < cutoff) return false;
      if (q) {
        const hay = `${row.receiptNumber} ${row.itemName} ${row.itemCode} ${row.locationName} ${row.locationCode} ${row.receivedByName} ${row.packName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [combinedRows, dateWindow, filterLocationId, searchQuery]);

  const filteredSummary = useMemo(() => {
    let total = new Decimal(0);
    for (const row of filteredRows) {
      if (!row.unitCostPerBase) continue;
      try {
        total = total.plus(new Decimal(row.lineTotalGhs));
      } catch {
        // ignore unparseable row
      }
    }
    return {
      lineCount: filteredRows.length,
      totalValueGhs: total.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    };
  }, [filteredRows]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const pagedRows = useMemo(
    () => filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredRows, safePage, pageSize],
  );

  return (
    <AuthGuard requiredPermission="receipts:create">
      <div style={{ display: "grid", gap: "1.25rem" }}>
        <form onSubmit={handleSubmit} style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}>
        <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700 }}>Receive Goods (GRN)</h2>
        <LocationPicker
          label="Location"
          locations={locations}
          value={locationId}
          onChange={setLocationId}
          required
          loading={!locationsLoaded}
          emptyHint="No locations are assigned to your account yet. Ask Super Admin to assign your Location Scope on /admin/users, then sign out and sign back in."
        />
        <div className="oysta-grid-2">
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
                setPackConversionId(next ? getDefaultInputUnitValue(next.baseUnit) : "");
                setErrorMsg(null);
              }}
              required
              placeholder={items.length === 0 ? "No items in catalog yet" : "Select item..."}
              searchPlaceholder="Search item name or code..."
              options={items.map((item) => ({
                value: item.id,
                label: `${item.name} (${item.code}) — ${item.baseUnit}`,
                keywords: `${item.code} ${item.name} ${item.baseUnit}`,
              }))}
            />
          </label>
          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Pack / Measurement Unit</span>
            <SearchableSelect
              value={packConversionId}
              onChange={setPackConversionId}
              placeholder="Select unit (kg, L, pack...)"
              searchPlaceholder="Search kg, L, g, ml, pack..."
              options={[
                ...compatUnits.map((u) => ({
                  value: u.value,
                  label: u.label,
                  keywords: `${u.shortLabel} ${u.label}`,
                })),
                ...itemPacks.map((p) => ({
                  value: p.id,
                  label: `${p.packName} (${p.baseUnitsPerPack} ${selectedItem?.baseUnit})`,
                  keywords: p.packName,
                })),
              ]}
            />
          </label>
        </div>
        {showAddItem && (
          <QuickAddItemForm
            onCancel={() => setShowAddItem(false)}
            onCreated={(created: CreatedItemOption) => {
              setItems((prev) => [...prev, created]);
              setItemId(created.id);
              setPackConversionId(
                created.packConversions?.[0]?.id ?? getDefaultInputUnitValue(created.baseUnit),
              );
              setShowAddItem(false);
            }}
          />
        )}
        <div className="oysta-grid-2">
          <label style={{ display: "grid", gap: "0.25rem" }}>
            <span>Accepted Quantity ({activeUnitLabel})</span>
            <input
              value={acceptedQty}
              onChange={(e) => setAcceptedQty(e.target.value)}
              required
              inputMode="decimal"
              placeholder="e.g. 10"
              style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
            />
          </label>

          <div style={{ display: "grid", gap: "0.25rem" }}>
            <span>Unit Cost (GHS per {activeUnitLabel}) — from Stock Items</span>
            {formattedUnitCost ? (
              <div
                style={{
                  padding: "0.62rem 0.75rem",
                  borderRadius: "0.5rem",
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#F8FAFC",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.4rem",
                  minHeight: "42px",
                }}
              >
                <strong style={{ color: oystaTheme.colors.navy[900], fontSize: "0.95rem", fontVariantNumeric: "tabular-nums" }}>
                  {formattedUnitCost}
                </strong>
                {estimatedTotalDec ? (
                  <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "#065F46" }}>
                    Est. Total: {fmtGhs(estimatedTotalDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2))}
                  </span>
                ) : (
                  <span style={{ fontSize: "0.74rem", color: "#64748B", fontWeight: 600 }}>
                    Picked automatically
                  </span>
                )}
              </div>
            ) : (
              <div
                style={{
                  padding: "0.62rem 0.75rem",
                  borderRadius: "0.5rem",
                  border: "1px solid #FCD34D",
                  backgroundColor: "#FFFBEB",
                  color: "#92400E",
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.4rem",
                  minHeight: "42px",
                }}
              >
                <span>UNCOSTED — Set unit cost first</span>
                <Link
                  href="/inventory/items"
                  style={{
                    color: oystaTheme.colors.orange[600],
                    textDecoration: "underline",
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    whiteSpace: "nowrap",
                  }}
                >
                  Set cost in Stock Items →
                </Link>
              </div>
            )}
          </div>
        </div>
        <button
          type="submit"
          disabled={submitting || !locationId || !itemId || !hasSavedCost}
          style={{
            padding: "0.85rem",
            borderRadius: "0.5rem",
            backgroundColor: oystaTheme.colors.orange[500],
            color: "#fff",
            fontWeight: 700,
            border: "none",
            cursor: submitting || !locationId || !itemId || !hasSavedCost ? "not-allowed" : "pointer",
            opacity: submitting || !locationId || !itemId || !hasSavedCost ? 0.6 : 1,
          }}
        >
          {submitting ? "Saving..." : "Save & Queue GRN"}
        </button>
        {statusMsg && <p style={{ color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{statusMsg}</p>}
        {errorMsg && <p style={{ color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{errorMsg}</p>}
      </form>

      <section
        style={{
          backgroundColor: "#FFFFFF",
          border: "1px solid #E2E8F0",
          borderRadius: "0.75rem",
          padding: "1.25rem",
          display: "grid",
          gap: "0.85rem",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.65rem" }}>
          <div>
            <h3 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.08rem", fontWeight: 800 }}>
              Goods Received (GRN History)
            </h3>
            <p style={{ margin: "0.15rem 0 0", fontSize: "0.82rem", color: "#64748B" }}>
              Live log of posted deliveries and any offline queued receipts
            </p>
          </div>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
            <span
              style={{
                padding: "0.3rem 0.7rem",
                borderRadius: "999px",
                backgroundColor: "#EEF2FF",
                color: oystaTheme.colors.navy[900],
                fontSize: "0.8rem",
                fontWeight: 800,
              }}
            >
              {fmtInt(filteredSummary.lineCount)} Entries
            </span>
            <span
              style={{
                padding: "0.3rem 0.7rem",
                borderRadius: "999px",
                backgroundColor: "#DCFCE7",
                color: "#166534",
                fontSize: "0.8rem",
                fontWeight: 800,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              Total Value: {fmtGhs(filteredSummary.totalValueGhs)}
            </span>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.55rem", alignItems: "center", flex: "1 1 200px", minWidth: 0 }}>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search GRN #, item, location, or staff..."
              style={{
                flex: "1 1 160px",
                minWidth: 0,
                padding: "0.5rem 0.75rem",
                border: "1px solid #CBD5E1",
                borderRadius: "0.5rem",
                fontSize: "0.85rem",
              }}
            />
            <select
              value={filterLocationId}
              onChange={(e) => {
                setFilterLocationId(e.target.value);
                setPage(1);
              }}
              style={{
                padding: "0.5rem 0.7rem",
                border: "1px solid #CBD5E1",
                borderRadius: "0.5rem",
                backgroundColor: "#FFFFFF",
                fontSize: "0.85rem",
                color: oystaTheme.colors.navy[900],
              }}
            >
              <option value="">All Locations</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name} ({loc.code})
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", alignItems: "center" }}>
            {(
              [
                { key: "ALL", label: "All" },
                { key: "TODAY", label: "Today" },
                { key: "7D", label: "7D" },
                { key: "30D", label: "30D" },
              ] as const
            ).map((opt) => {
              const active = dateWindow === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setDateWindow(opt.key);
                    setPage(1);
                  }}
                  style={{
                    padding: "0.38rem 0.7rem",
                    borderRadius: "0.45rem",
                    border: active ? `1px solid ${oystaTheme.colors.navy[900]}` : "1px solid #CBD5E1",
                    backgroundColor: active ? oystaTheme.colors.navy[900] : "#FFFFFF",
                    color: active ? "#FFFFFF" : oystaTheme.colors.navy[900],
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => void loadReceipts(false)}
              style={{
                padding: "0.38rem 0.75rem",
                borderRadius: "0.45rem",
                border: "1px solid #CBD5E1",
                backgroundColor: "#F8FAFC",
                color: oystaTheme.colors.navy[900],
                fontSize: "0.8rem",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Refresh
            </button>
          </div>
        </div>

        <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.55rem" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
            <thead>
              <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                <th style={{ padding: "0.65rem 0.7rem", whiteSpace: "nowrap" }}>Date / Time</th>
                <th style={{ padding: "0.65rem 0.7rem", whiteSpace: "nowrap" }}>GRN #</th>
                <th style={{ padding: "0.65rem 0.7rem" }}>Location</th>
                <th style={{ padding: "0.65rem 0.7rem" }}>Item</th>
                <th style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>Qty Received</th>
                <th style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>Unit Cost (GHS)</th>
                <th style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>Total (GHS)</th>
                <th style={{ padding: "0.65rem 0.7rem" }}>Received By</th>
                <th style={{ padding: "0.65rem 0.7rem", whiteSpace: "nowrap" }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {receiptsLoading ? (
                <tr>
                  <td colSpan={9} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                    Loading goods received history...
                  </td>
                </tr>
              ) : pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                    No goods received match the current filter.
                  </td>
                </tr>
              ) : (
                pagedRows.map((row) => {
                  const timeText = (() => {
                    const d = new Date(row.postedAt);
                    if (Number.isNaN(d.getTime())) return "";
                    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
                  })();
                  const qtyHint = !row.packName ? getFriendlyQtyHint(row.baseQty, row.baseUnit) : null;
                  const unitLabel = row.packName ?? row.baseUnit;
                  const statusStyle =
                    row.status === "POSTED"
                      ? { bg: "#DCFCE7", fg: "#166534", label: "POSTED" }
                      : row.status === "REJECTED"
                        ? { bg: "#FEE2E2", fg: "#991B1B", label: "REJECTED" }
                        : row.status === "SYNCING"
                          ? { bg: "#DBEAFE", fg: "#1E40AF", label: "SYNCING" }
                          : { bg: "#FEF3C7", fg: "#92400E", label: "QUEUED OFFLINE" };

                  return (
                    <tr key={row.id} style={{ borderTop: "1px solid #E2E8F0", verticalAlign: "top" }}>
                      <td style={{ padding: "0.65rem 0.7rem", whiteSpace: "nowrap" }}>
                        <div style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>{row.businessDate}</div>
                        {timeText && <div style={{ fontSize: "0.74rem", color: "#64748B" }}>{timeText}</div>}
                      </td>
                      <td style={{ padding: "0.65rem 0.7rem", whiteSpace: "nowrap" }}>
                        <span
                          style={{
                            fontFamily: "monospace",
                            fontSize: "0.78rem",
                            fontWeight: 700,
                            color: oystaTheme.colors.navy[900],
                          }}
                        >
                          {row.receiptNumber}
                        </span>
                      </td>
                      <td style={{ padding: "0.65rem 0.7rem" }}>
                        <div style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>{row.locationName}</div>
                        <div style={{ fontSize: "0.74rem", color: "#64748B" }}>{row.locationCode}</div>
                      </td>
                      <td style={{ padding: "0.65rem 0.7rem" }}>
                        <div style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>{row.itemName}</div>
                        <div style={{ fontSize: "0.74rem", color: "#64748B" }}>{row.itemCode}</div>
                        {row.errorMessage && (
                          <div style={{ fontSize: "0.72rem", color: "#991B1B", marginTop: "0.15rem" }}>
                            {row.errorMessage}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                        <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                          {fmtQtyCompact(row.acceptedQty, 4)} {unitLabel}
                        </div>
                        {row.packName ? (
                          <div style={{ fontSize: "0.74rem", color: "#64748B" }}>
                            = {fmtQtyCompact(row.baseQty, 4)} {row.baseUnit}
                          </div>
                        ) : qtyHint ? (
                          <div style={{ fontSize: "0.74rem", color: "#64748B" }}>
                            ({qtyHint})
                          </div>
                        ) : null}
                      </td>
                      <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                        <div style={{ fontWeight: 600, color: row.unitCostPerDisplayUnit ? oystaTheme.colors.navy[900] : "#64748B" }}>
                          {formatUnitCostDisplay(row.unitCostPerDisplayUnit)}
                        </div>
                        {row.packName && row.unitCostPerBase && (
                          <div style={{ fontSize: "0.74rem", color: "#64748B" }}>
                            {formatUnitCostDisplay(row.unitCostPerBase)} / {row.baseUnit}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap", fontWeight: 700, color: "#065F46", fontVariantNumeric: "tabular-nums" }}>
                        {row.unitCostPerBase ? fmtGhs(row.lineTotalGhs) : "—"}
                      </td>
                      <td style={{ padding: "0.65rem 0.7rem", color: "#334155" }}>{row.receivedByName}</td>
                      <td style={{ padding: "0.65rem 0.7rem", whiteSpace: "nowrap" }}>
                        <span
                          style={{
                            display: "inline-block",
                            padding: "0.2rem 0.55rem",
                            borderRadius: "999px",
                            backgroundColor: statusStyle.bg,
                            color: statusStyle.fg,
                            fontSize: "0.7rem",
                            fontWeight: 800,
                            letterSpacing: "0.02em",
                          }}
                        >
                          {statusStyle.label}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          <Pagination
            totalItems={filteredRows.length}
            page={safePage}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </div>
      </section>
      </div>
    </AuthGuard>
  );
}
