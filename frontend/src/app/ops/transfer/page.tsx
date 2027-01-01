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
import { inferStockStage, LocationPicker, pickDefaultLocation } from "../../../components/LocationPicker";
import { Pagination } from "../../../components/Pagination";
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
  handlingMode?: "PASS_THROUGH" | "PROCESSED";
  packConversions?: PackOption[];
  latestCostPerBase?: string | null;
}

interface BalanceRow {
  itemId: string;
  locationId: string;
  usableQty: string;
  avgUnitCost: string;
}

interface TransferTableRow {
  id: string;
  transferId: string;
  transferNumber: string;
  requestId: string;
  transferType: string;
  status: string;
  businessDate: string;
  postedAt: string;
  sourceLocationId: string;
  sourceLocationCode: string;
  sourceLocationName: string;
  destinationLocationId: string;
  destinationLocationCode: string;
  destinationLocationName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit: string;
  packName: string | null;
  inputQty: string;
  baseQty: string;
  unitCostPerBase: string;
  unitCostPerDisplayUnit: string;
  lineTotalGhs: string;
  reason: string | null;
  postedByName: string;
  errorMessage?: string;
}

interface OfflineTransferDraft {
  requestId: string;
  status: string;
  localTimestamp: string;
  businessDate: string;
  sourceLocationId: string;
  destinationLocationId: string;
  itemId: string;
  packConversionId?: string;
  inputQty: string;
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

export default function TransferPage() {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [locationsLoaded, setLocationsLoaded] = useState(false);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [serverRows, setServerRows] = useState<TransferTableRow[]>([]);
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineTransferDraft[]>([]);
  const [transfersLoading, setTransfersLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterLocationId, setFilterLocationId] = useState("");
  const [dateWindow, setDateWindow] = useState<DateWindow>("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [sourceLocationId, setSourceLocationId] = useState("");
  const [destinationLocationId, setDestinationLocationId] = useState("");
  const [itemId, setItemId] = useState("");
  const [packConversionId, setPackConversionId] = useState("");
  const [inputQty, setInputQty] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadOfflineTransfers = useCallback(async () => {
    try {
      const queued = await tabletDb.outbox
        .where("status")
        .anyOf(["QUEUED_OFFLINE", "SYNCING", "REJECTED"])
        .toArray();
      const drafts: OfflineTransferDraft[] = [];
      for (const entry of queued) {
        if (entry.type !== "TRANSFER") continue;
        const payload = entry.payload as {
          businessDate?: string;
          sourceLocationId?: string;
          destinationLocationId?: string;
          lines?: Array<{
            itemId?: string;
            packConversionId?: string;
            inputQty?: string;
          }>;
        };
        const lines = Array.isArray(payload.lines) ? payload.lines : [];
        for (const line of lines) {
          if (!line?.itemId || !line?.inputQty) continue;
          drafts.push({
            requestId: entry.requestId,
            status: entry.status,
            localTimestamp: entry.localTimestamp,
            businessDate: payload.businessDate ?? entry.businessDate,
            sourceLocationId: payload.sourceLocationId ?? "",
            destinationLocationId: payload.destinationLocationId ?? "",
            itemId: line.itemId,
            packConversionId: line.packConversionId,
            inputQty: line.inputQty,
            errorMessage: entry.errorMessage,
          });
        }
      }
      setOfflineDrafts(drafts);
    } catch {
      // ignore IndexedDB errors
    }
  }, []);

  const loadTransfers = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!silent) setTransfersLoading(true);
    await loadOfflineTransfers();
    if (!token) {
      if (!silent) setTransfersLoading(false);
      return;
    }
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/inventory/transfers?limit=250`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = (await res.json()) as { rows?: TransferTableRow[] };
        setServerRows(Array.isArray(d.rows) ? d.rows : []);
      }
    } catch {
      // ignore offline load failure
    } finally {
      if (!silent) setTransfersLoading(false);
    }
  }, [loadOfflineTransfers]);

  const loadData = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) {
        setLocationsLoaded(true);
        setTransfersLoading(false);
      }
      await loadOfflineTransfers();
      return;
    }
    const headers = { Authorization: `Bearer ${token}` };
    if (!silent) setTransfersLoading(true);
    try {
      const [locRes, itemRes, trfRes, balRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
        fetch(`${getApiUrl()}/api/v1/masters/items`, { headers }),
        fetch(`${getApiUrl()}/api/v1/inventory/transfers?limit=250`, { headers }),
        fetch(`${getApiUrl()}/api/v1/inventory/balances`, { headers }),
      ]);
      if (locRes.ok) {
        const d = (await locRes.json()) as { locations?: LocationOption[] };
        if (d?.locations && d.locations.length > 0) {
          setLocations(d.locations);
          if (!silent) {
            const defaultSrc = pickDefaultLocation(d.locations, "SUB_STORE_1_BULK", "CENTRAL-STORE");
            const defaultDst =
              pickDefaultLocation(
                d.locations.filter((l) => l.id !== defaultSrc?.id),
                "SUB_STORE_3_OPERATING",
              ) ?? defaultSrc;
            if (defaultSrc) setSourceLocationId((prev) => prev || defaultSrc.id);
            if (defaultDst) setDestinationLocationId((prev) => prev || defaultDst.id);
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
      if (trfRes.ok) {
        const d = (await trfRes.json()) as { rows?: TransferTableRow[] };
        setServerRows(Array.isArray(d.rows) ? d.rows : []);
      }
      if (balRes.ok) {
        const d = (await balRes.json()) as { balances?: BalanceRow[] };
        setBalances(Array.isArray(d.balances) ? d.balances : []);
      }
    } catch {
      // ignore offline load failure
    } finally {
      await loadOfflineTransfers();
      if (!silent) {
        setLocationsLoaded(true);
        setTransfersLoading(false);
      }
    }
  }, [loadOfflineTransfers]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const handler = () => {
      void loadOfflineTransfers();
    };
    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, handler);
    return () => window.removeEventListener(OFFLINE_QUEUE_UPDATED_EVENT, handler);
  }, [loadOfflineTransfers]);

  useRealtimeRefresh(["inventory", "stock"], () => loadData(true));

  const balanceByItemLoc = useMemo(() => {
    const map = new Map<string, BalanceRow>();
    for (const b of balances) {
      map.set(`${b.itemId}:${b.locationId}`, b);
    }
    return map;
  }, [balances]);

  const sortedItems = useMemo(() => {
    return [...items].sort((a, b) => {
      const qtyA = Number(balanceByItemLoc.get(`${a.id}:${sourceLocationId}`)?.usableQty ?? 0);
      const qtyB = Number(balanceByItemLoc.get(`${b.id}:${sourceLocationId}`)?.usableQty ?? 0);
      const inStockA = qtyA > 0 ? 1 : 0;
      const inStockB = qtyB > 0 ? 1 : 0;
      if (inStockA !== inStockB) return inStockB - inStockA;
      return a.name.localeCompare(b.name);
    });
  }, [items, balanceByItemLoc, sourceLocationId]);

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

  const sourceLoc = locations.find((l) => l.id === sourceLocationId) ?? null;
  const destLoc = locations.find((l) => l.id === destinationLocationId) ?? null;
  const srcStage = sourceLoc ? inferStockStage(sourceLoc) : null;
  const dstStage = destLoc ? inferStockStage(destLoc) : null;
  const subStore2Loc = useMemo(
    () =>
      locations.find((l) => l.code === "CENTRAL-PROCESSED") ??
      locations.find((l) => inferStockStage(l) === "SUB_STORE_2_PROCESSED") ??
      null,
    [locations],
  );
  const subStore3Loc = useMemo(
    () =>
      locations.find((l) => inferStockStage(l) === "SUB_STORE_3_OPERATING") ?? null,
    [locations],
  );

  const isSameLocation = Boolean(
    sourceLocationId && destinationLocationId && sourceLocationId === destinationLocationId,
  );
  const isProcessedDirectBlock = Boolean(
    selectedItem?.handlingMode === "PROCESSED" &&
      srcStage === "SUB_STORE_1_BULK" &&
      dstStage === "SUB_STORE_3_OPERATING",
  );
  const isPassThroughSub2Block = Boolean(
    selectedItem?.handlingMode === "PASS_THROUGH" &&
      dstStage === "SUB_STORE_2_PROCESSED",
  );

  const sourceBalance = selectedItem && sourceLocationId
    ? balanceByItemLoc.get(`${selectedItem.id}:${sourceLocationId}`) ?? null
    : null;
  const sourceUsableDec = useMemo(() => {
    if (!sourceBalance) return new Decimal(0);
    try {
      return new Decimal(sourceBalance.usableQty);
    } catch {
      return new Decimal(0);
    }
  }, [sourceBalance]);
  const noSourceStock = Boolean(selectedItem && sourceLocationId && sourceUsableDec.lte(0));

  const requestedBaseQtyDec = useMemo(() => {
    if (!inputQty.trim()) return null;
    try {
      const qty = new Decimal(inputQty.trim());
      if (!qty.isFinite() || qty.lte(0)) return null;
      const factor = activeVirtualUnit
        ? new Decimal(activeVirtualUnit.factorToBase)
        : selectedPack
          ? new Decimal(selectedPack.baseUnitsPerPack)
          : new Decimal(1);
      return qty.mul(factor);
    } catch {
      return null;
    }
  }, [inputQty, activeVirtualUnit, selectedPack]);

  const exceedsSourceStock = Boolean(requestedBaseQtyDec && requestedBaseQtyDec.gt(sourceUsableDec));
  const transferBlocked =
    isSameLocation ||
    isProcessedDirectBlock ||
    isPassThroughSub2Block ||
    noSourceStock ||
    exceedsSourceStock;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);

    if (!sourceLocationId || !destinationLocationId) {
      setErrorMsg("Select both source and destination locations.");
      return;
    }
    if (isSameLocation) {
      setErrorMsg("Source and destination locations must be different.");
      return;
    }
    if (!itemId) {
      setErrorMsg("Please select an item.");
      return;
    }
    if (isProcessedDirectBlock) {
      setErrorMsg(
        `${selectedItem?.name} requires portioning (1 → 2 → 3) and cannot move straight from Main Store (Sub-store 1) to Sub-store 3. Move to Sub-store 2 and portion it first.`,
      );
      return;
    }
    if (isPassThroughSub2Block) {
      setErrorMsg(
        `${selectedItem?.name} is set to Pass-Through (1 → 3) and does not go through Sub-store 2. Transfer straight to Sub-store 3, or update its Stock Flow Path in Stock Items.`,
      );
      return;
    }
    if (noSourceStock) {
      setErrorMsg(`No stock available at ${sourceLoc?.name ?? "source location"} to transfer.`);
      return;
    }
    const qtyNum = Number(inputQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setErrorMsg("Transfer quantity must be greater than 0.");
      return;
    }
    if (exceedsSourceStock) {
      setErrorMsg("Requested quantity exceeds available stock at the source location.");
      return;
    }

    setSubmitting(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const token = getStoredToken();
      const isVirtual = isVirtualUnitValue(packConversionId);
      const lineQty =
        isVirtual && activeVirtualUnit
          ? toBaseQuantity(inputQty, activeVirtualUnit.factorToBase)
          : inputQty;
      const result = await enqueueAndSyncIfOnline(
        "TRANSFER",
        today,
        {
          businessDate: today,
          sourceLocationId,
          destinationLocationId,
          transferType: "TRANSFER",
          lines: [
            {
              itemId,
              ...(packConversionId && !isVirtual ? { packConversionId } : {}),
              inputQty: lineQty,
            },
          ],
        },
        getApiUrl(),
        token,
      );
      if (result.status === "REJECTED") {
        setErrorMsg(result.errorMessage ?? "Transfer was rejected by server.");
        await loadTransfers(true);
        return;
      }
      setStatusMsg(
        result.status === "POSTED"
          ? `Transfer posted to inventory! Request ID: ${result.requestId}`
          : `Saved offline (QUEUED_OFFLINE) — will sync when online. Request ID: ${result.requestId}`,
      );
      setInputQty("");
      await loadTransfers(true);
    } catch {
      setErrorMsg("Failed to save transfer.");
    } finally {
      setSubmitting(false);
    }
  }

  const combinedRows = useMemo<TransferTableRow[]>(() => {
    const serverRequestIds = new Set(serverRows.map((r) => r.requestId));
    const locById = new Map(locations.map((l) => [l.id, l]));
    const itemById = new Map(items.map((i) => [i.id, i]));

    const pendingRows: TransferTableRow[] = offlineDrafts
      .filter((d) => !serverRequestIds.has(d.requestId))
      .sort((a, b) => b.localTimestamp.localeCompare(a.localTimestamp))
      .map((d, idx) => {
        const srcLoc = locById.get(d.sourceLocationId);
        const dstLoc = locById.get(d.destinationLocationId);
        const item = itemById.get(d.itemId);
        const pack = d.packConversionId
          ? item?.packConversions?.find((p) => p.id === d.packConversionId)
          : undefined;
        let baseQtyStr = d.inputQty;
        let unitCostPerBase = "";
        let unitCostPerDisplayUnit = "";
        let lineTotalGhs = "0.00";
        try {
          const qty = new Decimal(d.inputQty);
          const factor = pack ? new Decimal(pack.baseUnitsPerPack) : new Decimal(1);
          const baseQty = qty.mul(factor);
          baseQtyStr = baseQty.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString();
          if (item?.latestCostPerBase) {
            const c = new Decimal(item.latestCostPerBase);
            unitCostPerBase = c.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString();
            unitCostPerDisplayUnit = c.mul(factor).toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toString();
            lineTotalGhs = baseQty.mul(c).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
          }
        } catch {
          // leave defaults if malformed draft
        }

        return {
          id: `offline-${d.requestId}-${idx}`,
          transferId: d.requestId,
          transferNumber: d.status === "REJECTED" ? "Sync Rejected" : "Pending Sync",
          requestId: d.requestId,
          transferType: "TRANSFER",
          status: d.status,
          businessDate: d.businessDate,
          postedAt: d.localTimestamp,
          sourceLocationId: d.sourceLocationId,
          sourceLocationCode: srcLoc?.code ?? "—",
          sourceLocationName: srcLoc?.name ?? "Source Location",
          destinationLocationId: d.destinationLocationId,
          destinationLocationCode: dstLoc?.code ?? "—",
          destinationLocationName: dstLoc?.name ?? "Destination Location",
          itemId: d.itemId,
          itemCode: item?.code ?? "—",
          itemName: item?.name ?? "Unknown Item",
          baseUnit: item?.baseUnit ?? "",
          packName: pack?.packName ?? null,
          inputQty: d.inputQty,
          baseQty: baseQtyStr,
          unitCostPerBase,
          unitCostPerDisplayUnit,
          lineTotalGhs,
          reason: null,
          postedByName: "You (Local)",
          errorMessage: d.errorMessage,
        };
      });

    return [...pendingRows, ...serverRows];
  }, [offlineDrafts, serverRows, locations, items]);

  const filteredRows = useMemo(() => {
    const cutoff = getDateWindowCutoff(dateWindow);
    const q = searchQuery.trim().toLowerCase();
    return combinedRows.filter((row) => {
      if (
        filterLocationId &&
        row.sourceLocationId !== filterLocationId &&
        row.destinationLocationId !== filterLocationId
      ) {
        return false;
      }
      if (cutoff && row.businessDate < cutoff) return false;
      if (q) {
        const hay = `${row.transferNumber} ${row.itemName} ${row.itemCode} ${row.sourceLocationName} ${row.sourceLocationCode} ${row.destinationLocationName} ${row.destinationLocationCode} ${row.postedByName} ${row.packName ?? ""} ${row.reason ?? ""}`.toLowerCase();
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
    <AuthGuard requiredPermission="transfers:create">
      <div style={{ display: "grid", gap: "1.25rem" }}>
        <form onSubmit={handleSubmit} style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.75rem", display: "grid", gap: "0.9rem" }}>
          <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700 }}>Transfer / Store Issue</h2>
          <div className="oysta-grid-2">
            <LocationPicker
              label="Source Location (From)"
              locations={locations}
              value={sourceLocationId}
              onChange={setSourceLocationId}
              required
              loading={!locationsLoaded}
              emptyHint="No locations are assigned to your account yet. Ask Super Admin to assign your Location Scope on /admin/users, then sign out and sign back in."
            />
            <LocationPicker
              label="Destination Location (To)"
              locations={locations}
              value={destinationLocationId}
              onChange={setDestinationLocationId}
              required
              loading={!locationsLoaded}
            />
          </div>
          <div className="oysta-grid-2">
            <label style={{ display: "grid", gap: "0.25rem" }}>
              <span>Item</span>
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
                options={sortedItems.map((item) => {
                  const flowTag = item.handlingMode === "PROCESSED" ? " [1→2→3]" : " [1→3]";
                  const bal = balanceByItemLoc.get(`${item.id}:${sourceLocationId}`);
                  const qtyNum = Number(bal?.usableQty ?? 0);
                  const stockSuffix = qtyNum > 0 ? ` — ${fmtQtyCompact(bal?.usableQty, 2)} ${item.baseUnit} in stock` : "";
                  return {
                    value: item.id,
                    label: `${item.name} (${item.code})${flowTag}${stockSuffix}`,
                    keywords: `${item.code} ${item.name} ${item.baseUnit} ${item.handlingMode ?? ""}`,
                  };
                })}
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

          {selectedItem && (
            <div
              style={{
                padding: "0.55rem 0.75rem",
                borderRadius: "0.5rem",
                backgroundColor: noSourceStock ? "#FFFBEB" : "#F8FAFC",
                border: noSourceStock ? "1px solid #FDE68A" : "1px solid #CBD5E1",
                fontSize: "0.82rem",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.5rem",
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                <span
                  style={{
                    padding: "0.18rem 0.55rem",
                    borderRadius: "999px",
                    backgroundColor: selectedItem.handlingMode === "PROCESSED" ? "#FEF3C7" : "#E0E7FF",
                    color: selectedItem.handlingMode === "PROCESSED" ? "#92400E" : "#1E3A8A",
                    fontSize: "0.74rem",
                    fontWeight: 800,
                  }}
                >
                  {selectedItem.handlingMode === "PROCESSED"
                    ? "Processed (1 → 2 → 3)"
                    : "Pass-Through (1 → 3)"}
                </span>
                <span style={{ color: noSourceStock ? "#92400E" : oystaTheme.colors.navy[900], fontWeight: 600 }}>
                  Available at {sourceLoc?.name ?? "Source"}:{" "}
                  <strong>
                    {fmtQtyCompact(sourceUsableDec.toString(), 4)} {selectedItem.baseUnit}
                  </strong>
                </span>
              </span>
              {noSourceStock && (
                <Link
                  href="/ops/receive"
                  style={{
                    color: oystaTheme.colors.orange[600],
                    textDecoration: "underline",
                    fontWeight: 700,
                    fontSize: "0.78rem",
                    whiteSpace: "nowrap",
                  }}
                >
                  Receive Goods (GRN) →
                </Link>
              )}
            </div>
          )}

          {isSameLocation && (
            <div
              style={{
                padding: "0.65rem 0.85rem",
                borderRadius: "0.5rem",
                backgroundColor: "#FEF2F2",
                border: "1px solid #FECACA",
                color: "#991B1B",
                fontSize: "0.84rem",
                fontWeight: 700,
              }}
            >
              Source and Destination locations must be different.
            </div>
          )}

          {isProcessedDirectBlock && selectedItem && (
            <div
              style={{
                padding: "0.75rem 0.9rem",
                borderRadius: "0.55rem",
                backgroundColor: "#FEF2F2",
                border: "1px solid #FECACA",
                color: "#991B1B",
                fontSize: "0.84rem",
                display: "grid",
                gap: "0.55rem",
              }}
            >
              <div style={{ fontWeight: 700 }}>
                Blocked: <strong>{selectedItem.name}</strong> requires portioning (1 → 2 → 3) and cannot go straight
                from Main Store (Sub-store 1) to {destLoc?.name ?? "Sub-store 3"}. Move it to Sub-store 2 and portion it
                first, then transfer from Sub-store 2 to {destLoc?.name ?? "Sub-store 3"}.
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
                {subStore2Loc && (
                  <>
                    <button
                      type="button"
                      onClick={() => setSourceLocationId(subStore2Loc.id)}
                      style={{
                        padding: "0.35rem 0.7rem",
                        borderRadius: "0.4rem",
                        border: "1px solid #991B1B",
                        backgroundColor: "#FFFFFF",
                        color: "#991B1B",
                        fontWeight: 700,
                        fontSize: "0.78rem",
                        cursor: "pointer",
                      }}
                    >
                      Switch Source to Sub-store 2
                    </button>
                    <button
                      type="button"
                      onClick={() => setDestinationLocationId(subStore2Loc.id)}
                      style={{
                        padding: "0.35rem 0.7rem",
                        borderRadius: "0.4rem",
                        border: "1px solid #991B1B",
                        backgroundColor: "#FFFFFF",
                        color: "#991B1B",
                        fontWeight: 700,
                        fontSize: "0.78rem",
                        cursor: "pointer",
                      }}
                    >
                      Switch Destination to Sub-store 2
                    </button>
                  </>
                )}
                <Link
                  href="/ops/portioning"
                  style={{
                    color: oystaTheme.colors.orange[600],
                    textDecoration: "underline",
                    fontWeight: 700,
                    fontSize: "0.8rem",
                  }}
                >
                  Open Portion / Break Down →
                </Link>
              </div>
            </div>
          )}

          {isPassThroughSub2Block && selectedItem && (
            <div
              style={{
                padding: "0.75rem 0.9rem",
                borderRadius: "0.55rem",
                backgroundColor: "#FEF2F2",
                border: "1px solid #FECACA",
                color: "#991B1B",
                fontSize: "0.84rem",
                display: "grid",
                gap: "0.55rem",
              }}
            >
              <div style={{ fontWeight: 700 }}>
                Blocked: <strong>{selectedItem.name}</strong> is set to Pass-Through (Sub-store 1 → Sub-store 3) and
                does not go through Sub-store 2.
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
                {subStore3Loc && (
                  <button
                    type="button"
                    onClick={() => setDestinationLocationId(subStore3Loc.id)}
                    style={{
                      padding: "0.35rem 0.7rem",
                      borderRadius: "0.4rem",
                      border: "1px solid #991B1B",
                      backgroundColor: "#FFFFFF",
                      color: "#991B1B",
                      fontWeight: 700,
                      fontSize: "0.78rem",
                      cursor: "pointer",
                    }}
                  >
                    Switch Destination to Sub-store 3
                  </button>
                )}
                <Link
                  href="/inventory/items"
                  style={{
                    color: oystaTheme.colors.orange[600],
                    textDecoration: "underline",
                    fontWeight: 700,
                    fontSize: "0.8rem",
                  }}
                >
                  Change Flow in Stock Items →
                </Link>
              </div>
            </div>
          )}

          <label style={{ display: "grid", gap: "0.25rem", opacity: transferBlocked && !exceedsSourceStock ? 0.6 : 1 }}>
            <span>Quantity ({activeUnitLabel})</span>
            <input
              value={inputQty}
              onChange={(e) => setInputQty(e.target.value)}
              disabled={isSameLocation || isProcessedDirectBlock || isPassThroughSub2Block || noSourceStock}
              required
              inputMode="decimal"
              style={{
                padding: "0.65rem",
                border: exceedsSourceStock ? "1px solid #DC2626" : "1px solid #CBD5E1",
                borderRadius: "0.5rem",
                backgroundColor:
                  isSameLocation || isProcessedDirectBlock || isPassThroughSub2Block || noSourceStock
                    ? "#F1F5F9"
                    : "#FFFFFF",
                cursor:
                  isSameLocation || isProcessedDirectBlock || isPassThroughSub2Block || noSourceStock
                    ? "not-allowed"
                    : "text",
              }}
            />
            {exceedsSourceStock && requestedBaseQtyDec && selectedItem && (
              <span style={{ fontSize: "0.78rem", color: "#991B1B", fontWeight: 700 }}>
                Requested {fmtQtyCompact(requestedBaseQtyDec.toString(), 4)} {selectedItem.baseUnit} exceeds available
                stock ({fmtQtyCompact(sourceUsableDec.toString(), 4)} {selectedItem.baseUnit}).
              </span>
            )}
          </label>
          <button
            type="submit"
            disabled={submitting || !sourceLocationId || !destinationLocationId || transferBlocked}
            style={{
              padding: "0.85rem",
              borderRadius: "0.5rem",
              backgroundColor: transferBlocked ? "#94A3B8" : oystaTheme.colors.navy[800],
              color: "#fff",
              fontWeight: 700,
              border: "none",
              cursor:
                submitting || !sourceLocationId || !destinationLocationId || transferBlocked
                  ? "not-allowed"
                  : "pointer",
              opacity:
                submitting || !sourceLocationId || !destinationLocationId || transferBlocked ? 0.65 : 1,
            }}
          >
            {submitting
              ? "Submitting..."
              : isProcessedDirectBlock
                ? "Blocked: Portion in Sub-store 2 First"
                : isPassThroughSub2Block
                  ? "Blocked: Pass-Through Item (1 → 3 Only)"
                  : isSameLocation
                    ? "Choose Different Locations"
                    : noSourceStock
                      ? "No Stock at Source Location"
                      : exceedsSourceStock
                        ? "Quantity Exceeds Available Stock"
                        : "Submit Transfer"}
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
                Transfers &amp; Store Issues
              </h3>
              <p style={{ margin: "0.15rem 0 0", fontSize: "0.82rem", color: "#64748B" }}>
                Live log of posted stock transfers and any offline queued transfers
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
                placeholder="Search transfer #, item, location, or staff..."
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
                onClick={() => void loadTransfers(false)}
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
                  <th style={{ padding: "0.65rem 0.7rem", whiteSpace: "nowrap" }}>Transfer #</th>
                  <th style={{ padding: "0.65rem 0.7rem" }}>From</th>
                  <th style={{ padding: "0.65rem 0.7rem" }}>To</th>
                  <th style={{ padding: "0.65rem 0.7rem" }}>Item</th>
                  <th style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>Qty Transferred</th>
                  <th style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>Unit Cost (GHS)</th>
                  <th style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>Total (GHS)</th>
                  <th style={{ padding: "0.65rem 0.7rem" }}>By</th>
                  <th style={{ padding: "0.65rem 0.7rem", whiteSpace: "nowrap" }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {transfersLoading ? (
                  <tr>
                    <td colSpan={10} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                      Loading transfer history...
                    </td>
                  </tr>
                ) : pagedRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                      No transfers match the current filter.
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
                          <span style={{ fontFamily: "monospace", fontSize: "0.78rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                            {row.transferNumber}
                          </span>
                        </td>
                        <td style={{ padding: "0.65rem 0.7rem" }}>
                          <div style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>{row.sourceLocationName}</div>
                          <div style={{ fontSize: "0.74rem", color: "#64748B" }}>{row.sourceLocationCode}</div>
                        </td>
                        <td style={{ padding: "0.65rem 0.7rem" }}>
                          <div style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>{row.destinationLocationName}</div>
                          <div style={{ fontSize: "0.74rem", color: "#64748B" }}>{row.destinationLocationCode}</div>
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
                            {fmtQtyCompact(row.inputQty, 4)} {unitLabel}
                          </div>
                          {row.packName ? (
                            <div style={{ fontSize: "0.74rem", color: "#64748B" }}>
                              = {fmtQtyCompact(row.baseQty, 4)} {row.baseUnit}
                            </div>
                          ) : qtyHint ? (
                            <div style={{ fontSize: "0.74rem", color: "#64748B" }}>({qtyHint})</div>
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
                        <td style={{ padding: "0.65rem 0.7rem", color: "#334155" }}>{row.postedByName}</td>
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
