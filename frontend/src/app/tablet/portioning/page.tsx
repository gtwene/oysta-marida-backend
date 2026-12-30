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
import { inferStockStage } from "../../../components/LocationPicker";
import { Pagination } from "../../../components/Pagination";
import { QuickAddItemForm, type CreatedItemOption } from "../../../components/QuickAddItemForm";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { useRealtimeRefresh } from "../../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";
import { fmtGhs, fmtInt, fmtQtyCompact } from "../../../lib/format";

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
  handlingMode?: string;
  packConversions?: PackOption[];
  latestCostPerBase?: string | null;
}

interface BalanceRow {
  itemId: string;
  locationId: string;
  usableQty: string;
  avgUnitCost: string;
}

interface PortionOutputRow {
  outputItemId: string;
  portionCount: string;
  weightPerPortionBase: string;
}

interface BreakdownOutputHistory {
  itemName: string;
  itemCode: string;
  baseUnit: string;
  portionCount: string;
  outputBaseQty: string;
  unitCostGhs: string;
  totalValueGhs: string;
}

interface BreakdownHistoryRow {
  id: string;
  businessDate: string;
  postedAt: string;
  sourceLocationName: string;
  sourceLocationCode: string;
  destinationLocationName: string;
  destinationLocationCode: string;
  sourceItemName: string;
  sourceItemCode: string;
  sourceBaseUnit: string;
  sourcePackName: string | null;
  sourceQty: string;
  sourceBaseQty: string;
  sourceValueGhs: string;
  wasteQtyBase: string;
  wasteValueGhs: string;
  outputs: BreakdownOutputHistory[];
  reason: string | null;
  postedByName: string;
}

function fmtUnitCost(val: Decimal | string | null | undefined): string {
  if (val === null || val === undefined || val === "") return "—";
  try {
    const dec = val instanceof Decimal ? val : new Decimal(val);
    if (!dec.isFinite()) return "—";
    if (dec.gt(0) && dec.lt("0.01")) {
      return `GHS ${dec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4)}`;
    }
    return fmtGhs(dec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2));
  } catch {
    return "—";
  }
}

export default function PortioningPage() {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [historyRows, setHistoryRows] = useState<BreakdownHistoryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);

  const [sourceLocationId, setSourceLocationId] = useState("");
  const [destinationLocationId, setDestinationLocationId] = useState("");
  const [sourceItemId, setSourceItemId] = useState("");
  const [sourcePackId, setSourcePackId] = useState("");
  const [sourceQty, setSourceQty] = useState("");

  // Simple mode single output
  const [simpleOutputItemId, setSimpleOutputItemId] = useState("");
  const [customOutputChosen, setCustomOutputChosen] = useState(false);
  const [simplePortionCount, setSimplePortionCount] = useState("");

  // Collapsed optional toggles
  const [multiCutOpen, setMultiCutOpen] = useState(false);
  const [wasteOpen, setWasteOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);

  const [outputs, setOutputs] = useState<PortionOutputRow[]>([
    { outputItemId: "", portionCount: "", weightPerPortionBase: "" },
  ]);
  const [wasteQtyBase, setWasteQtyBase] = useState("");
  const [wasteType, setWasteType] = useState<"SPOILAGE" | "PREP_LOSS" | "REJECT">("SPOILAGE");
  const [wasteReason, setWasteReason] = useState("");
  const [reason, setReason] = useState("");
  const [showAddItem, setShowAddItem] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const subStore1Locations = useMemo(() => {
    const list = locations.filter((l) => inferStockStage(l) === "SUB_STORE_1_BULK");
    return [...list].sort((a, b) => {
      if (a.code === "CENTRAL-STORE") return -1;
      if (b.code === "CENTRAL-STORE") return 1;
      return a.name.localeCompare(b.name);
    });
  }, [locations]);

  const subStore2Locations = useMemo(() => {
    const list = locations.filter((l) => inferStockStage(l) === "SUB_STORE_2_PROCESSED");
    return [...list].sort((a, b) => {
      if (a.code === "CENTRAL-PROCESSED") return -1;
      if (b.code === "CENTRAL-PROCESSED") return 1;
      return a.name.localeCompare(b.name);
    });
  }, [locations]);

  const effectiveSub1Locations = subStore1Locations.length > 0 ? subStore1Locations : locations;
  const effectiveSub2Locations = subStore2Locations.length > 0 ? subStore2Locations : effectiveSub1Locations;

  const loadData = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setHistoryLoading(false);
      return;
    }
    const headers = { Authorization: `Bearer ${token}` };
    if (!silent) setHistoryLoading(true);
    try {
      const [locRes, itemRes, balRes, histRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
        fetch(`${getApiUrl()}/api/v1/masters/items`, { headers }),
        fetch(`${getApiUrl()}/api/v1/inventory/balances`, { headers }),
        fetch(`${getApiUrl()}/api/v1/inventory/breakdowns?limit=100`, { headers }),
      ]);

      let loadedLocs: LocationOption[] = [];
      let loadedItems: ItemOption[] = [];
      let loadedBalances: BalanceRow[] = [];

      if (locRes.ok) {
        const d = (await locRes.json()) as { locations?: LocationOption[] };
        loadedLocs = d.locations ?? [];
        setLocations(loadedLocs);
      }

      if (itemRes.ok) {
        const d = (await itemRes.json()) as { items?: ItemOption[] };
        loadedItems = d.items ?? [];
        setItems(loadedItems);
      }

      if (balRes.ok) {
        const d = (await balRes.json()) as { balances?: BalanceRow[] };
        loadedBalances = Array.isArray(d.balances) ? d.balances : [];
        setBalances(loadedBalances);
      }

      if (!silent) {
        const s1 =
          loadedLocs.find((l) => l.code === "CENTRAL-STORE") ??
          loadedLocs.find((l) => inferStockStage(l) === "SUB_STORE_1_BULK") ??
          loadedLocs[0];
        const s2 =
          loadedLocs.find((l) => l.code === "CENTRAL-PROCESSED") ??
          loadedLocs.find((l) => inferStockStage(l) === "SUB_STORE_2_PROCESSED") ??
          s1;
        if (s1) setSourceLocationId((prev) => prev || s1.id);
        if (s2) setDestinationLocationId((prev) => prev || s2.id);

        if (loadedItems.length > 0) {
          const defaultSub1Id = s1?.id ?? "";
          const inStockIds = new Set(
            loadedBalances
              .filter((b) => b.locationId === defaultSub1Id && Number(b.usableQty) > 0)
              .map((b) => b.itemId),
          );
          const inStockItems = loadedItems.filter((i) => inStockIds.has(i.id));
          const first =
            inStockItems.find((i) => i.handlingMode === "PROCESSED") ??
            inStockItems[0] ??
            loadedItems.find((i) => i.handlingMode === "PROCESSED") ??
            loadedItems[0]!;
          setSourceItemId((prev) => prev || first.id);
          setSourcePackId((prev) => prev || getDefaultInputUnitValue(first.baseUnit));
          setSimpleOutputItemId((prev) => prev || first.id);
          setOutputs((prev) =>
            prev.length === 1 && !prev[0]!.outputItemId
              ? [{ outputItemId: first.id, portionCount: "", weightPerPortionBase: "" }]
              : prev,
          );
        }
      }

      if (histRes.ok) {
        const d = (await histRes.json()) as { rows?: BreakdownHistoryRow[] };
        setHistoryRows(Array.isArray(d.rows) ? d.rows : []);
      }
    } catch {
      // ignore offline load failure
    } finally {
      if (!silent) setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useRealtimeRefresh(["inventory", "stock"], () => loadData(true));

  const balanceByItemLoc = useMemo(() => {
    const map = new Map<string, BalanceRow>();
    for (const b of balances) {
      map.set(`${b.itemId}:${b.locationId}`, b);
    }
    return map;
  }, [balances]);

  const sortedSourceItems = useMemo(() => {
    return [...items].sort((a, b) => {
      const qtyA = Number(balanceByItemLoc.get(`${a.id}:${sourceLocationId}`)?.usableQty ?? 0);
      const qtyB = Number(balanceByItemLoc.get(`${b.id}:${sourceLocationId}`)?.usableQty ?? 0);
      const inStockA = qtyA > 0 ? 1 : 0;
      const inStockB = qtyB > 0 ? 1 : 0;
      if (inStockA !== inStockB) return inStockB - inStockA;
      return a.name.localeCompare(b.name);
    });
  }, [items, balanceByItemLoc, sourceLocationId]);

  const selectedSourceItem = items.find((i) => i.id === sourceItemId) ?? null;
  const sourcePacks = selectedSourceItem?.packConversions ?? [];
  const compatUnits = getCompatibleInputUnits(selectedSourceItem?.baseUnit ?? "PIECE");
  const activeVirtualUnit = isVirtualUnitValue(sourcePackId)
    ? compatUnits.find((u) => u.value === sourcePackId) ?? null
    : null;
  const selectedPack = !activeVirtualUnit && sourcePackId
    ? sourcePacks.find((p) => p.id === sourcePackId) ?? null
    : null;
  const activeUnitLabel = activeVirtualUnit
    ? activeVirtualUnit.shortLabel
    : selectedPack
      ? selectedPack.packName
      : selectedSourceItem?.baseUnit ?? "unit";

  const sourceBalance = selectedSourceItem && sourceLocationId
    ? balanceByItemLoc.get(`${selectedSourceItem.id}:${sourceLocationId}`) ?? null
    : null;
  const usableQtyDec = useMemo(() => {
    if (!sourceBalance) return new Decimal(0);
    try {
      return new Decimal(sourceBalance.usableQty);
    } catch {
      return new Decimal(0);
    }
  }, [sourceBalance]);

  const noStock = !selectedSourceItem || usableQtyDec.lte(0);

  const avgUnitCostDec = useMemo(() => {
    const raw = sourceBalance?.avgUnitCost ?? selectedSourceItem?.latestCostPerBase ?? null;
    if (!raw) return null;
    try {
      const dec = new Decimal(raw);
      return dec.isFinite() ? dec : null;
    } catch {
      return null;
    }
  }, [sourceBalance, selectedSourceItem]);

  const livePreview = useMemo(() => {
    if (!selectedSourceItem || !sourceQty.trim() || !avgUnitCostDec) return null;
    try {
      const qtyDec = new Decimal(sourceQty.trim());
      if (!qtyDec.isFinite() || qtyDec.lte(0)) return null;
      const factor = activeVirtualUnit
        ? new Decimal(activeVirtualUnit.factorToBase)
        : selectedPack
          ? new Decimal(selectedPack.baseUnitsPerPack)
          : new Decimal(1);
      const sourceBaseQty = qtyDec.mul(factor);
      const wasteDec =
        wasteOpen && wasteQtyBase.trim() ? new Decimal(wasteQtyBase.trim()) : new Decimal(0);
      const goodBaseQty = Decimal.max(0, sourceBaseQty.minus(wasteDec));
      const totalSourceVal = sourceBaseQty.mul(avgUnitCostDec);
      const wasteVal = wasteDec.gt(0) ? wasteDec.mul(avgUnitCostDec) : new Decimal(0);
      const movedVal = goodBaseQty.mul(avgUnitCostDec);

      const portionTotal = multiCutOpen
        ? outputs.reduce((acc, r) => {
            const n = Number(r.portionCount);
            return Number.isInteger(n) && n > 0 ? acc + n : acc;
          }, 0)
        : Number(simplePortionCount);

      const hasPortions = Number.isInteger(portionTotal) && portionTotal > 0;
      const costPerPortion = hasPortions ? movedVal.div(portionTotal) : null;
      return {
        sourceBaseQty,
        goodBaseQty,
        totalSourceVal,
        wasteVal,
        movedVal,
        portionTotal: hasPortions ? portionTotal : 0,
        costPerPortion,
        exceedsStock: sourceBaseQty.gt(usableQtyDec),
      };
    } catch {
      return null;
    }
  }, [
    selectedSourceItem,
    sourceQty,
    avgUnitCostDec,
    activeVirtualUnit,
    selectedPack,
    wasteOpen,
    wasteQtyBase,
    multiCutOpen,
    outputs,
    simplePortionCount,
    usableQtyDec,
  ]);

  const sourceLocObj = effectiveSub1Locations.find((l) => l.id === sourceLocationId) ?? null;
  const destLocObj = effectiveSub2Locations.find((l) => l.id === destinationLocationId) ?? null;

  function addOutputRow() {
    setOutputs((prev) => [
      ...prev,
      { outputItemId: sourceItemId || items[0]?.id || "", portionCount: "", weightPerPortionBase: "" },
    ]);
  }

  function updateOutputRow(index: number, patch: Partial<PortionOutputRow>) {
    setOutputs((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  }

  function removeOutputRow(index: number) {
    setOutputs((prev) => (prev.length > 1 ? prev.filter((_, idx) => idx !== index) : prev));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);

    if (!sourceLocationId || !destinationLocationId) {
      setErrorMsg("Store 1 or Store 2 location is missing. Check your location assignments.");
      return;
    }
    if (!sourceItemId) {
      setErrorMsg("Please select the bulk item to portion.");
      return;
    }
    if (noStock) {
      setErrorMsg("No stock available in this Main Store section to portion. Receive goods first or switch Main Store section.");
      return;
    }
    const srcNum = Number(sourceQty);
    if (!Number.isFinite(srcNum) || srcNum <= 0) {
      setErrorMsg("Quantity taken from Main Store must be greater than 0.");
      return;
    }

    const preparedOutputs: Array<{
      outputItemId: string;
      portionCount: number;
      weightPerPortionBase?: string;
    }> = [];

    if (multiCutOpen) {
      for (let i = 0; i < outputs.length; i += 1) {
        const row = outputs[i]!;
        if (!row.outputItemId) {
          setErrorMsg(`Select an output item on row ${i + 1}.`);
          return;
        }
        const countNum = Number(row.portionCount);
        if (!Number.isInteger(countNum) || countNum <= 0) {
          setErrorMsg(`Portions count on row ${i + 1} must be a whole number > 0.`);
          return;
        }
        const trimmedW = row.weightPerPortionBase.trim();
        if (trimmedW) {
          const wNum = Number(trimmedW);
          if (!Number.isFinite(wNum) || wNum <= 0) {
            setErrorMsg(`Weight per portion on row ${i + 1} must be > 0.`);
            return;
          }
        }
        preparedOutputs.push({
          outputItemId: row.outputItemId,
          portionCount: countNum,
          ...(trimmedW ? { weightPerPortionBase: trimmedW } : {}),
        });
      }
    } else {
      const targetItemId = simpleOutputItemId || sourceItemId;
      const countNum = Number(simplePortionCount);
      if (!targetItemId) {
        setErrorMsg("Please choose what item to store in Sub-store 2.");
        return;
      }
      if (!Number.isInteger(countNum) || countNum <= 0) {
        setErrorMsg("Enter how many portions / packs were made (whole number > 0).");
        return;
      }
      preparedOutputs.push({
        outputItemId: targetItemId,
        portionCount: countNum,
      });
    }

    const token = getStoredToken();
    if (!token) return;

    const isVirtual = isVirtualUnitValue(sourcePackId);
    const apiSourceQty =
      isVirtual && activeVirtualUnit
        ? toBaseQuantity(sourceQty, activeVirtualUnit.factorToBase)
        : sourceQty.trim();

    setSubmitting(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/inventory/breakdown`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          businessDate: new Date().toISOString().slice(0, 10),
          sourceLocationId,
          destinationLocationId,
          sourceItemId,
          ...(sourcePackId && !isVirtual ? { sourcePackConversionId: sourcePackId } : {}),
          sourceQty: apiSourceQty,
          ...(wasteOpen && wasteQtyBase.trim() && Number(wasteQtyBase) > 0
            ? {
                wasteQtyBase: wasteQtyBase.trim(),
                wasteType,
                wasteReason: wasteReason.trim() || reason.trim() || "Spoilage during portioning",
              }
            : {}),
          reason: notesOpen && reason.trim() ? reason.trim() : undefined,
          outputs: preparedOutputs,
        }),
      });

      const data = (await res.json()) as {
        transferredValueGhs?: string;
        wasteLossValueGhs?: string;
        error?: { message: string };
      };
      if (!res.ok) {
        setErrorMsg(data.error?.message ?? "Failed to post portioning.");
        return;
      }

      setStatusMsg(
        `Done! Moved ${fmtGhs(data.transferredValueGhs)} to Sub-store 2` +
          (Number(data.wasteLossValueGhs ?? 0) > 0
            ? ` (+ ${fmtGhs(data.wasteLossValueGhs)} spoiled loss recorded).`
            : " with zero double counting."),
      );
      setSourceQty("");
      setSimplePortionCount("");
      setOutputs([{ outputItemId: sourceItemId, portionCount: "", weightPerPortionBase: "" }]);
      setWasteQtyBase("");
      setWasteReason("");
      setReason("");
      await loadData(true);
    } catch {
      setErrorMsg("Network error while posting portioning.");
    } finally {
      setSubmitting(false);
    }
  }

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return historyRows;
    return historyRows.filter((row) => {
      const outputText = row.outputs.map((o) => `${o.itemName} ${o.itemCode}`).join(" ");
      const hay = `${row.sourceItemName} ${row.sourceItemCode} ${row.sourceLocationName} ${row.destinationLocationName} ${row.postedByName} ${outputText} ${row.reason ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [historyRows, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredHistory.length / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const pagedHistory = useMemo(
    () => filteredHistory.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredHistory, safePage, pageSize],
  );

  return (
    <AuthGuard requiredPermission="transfers:create">
      <div style={{ display: "grid", gap: "1.25rem" }}>
        <form
          onSubmit={handleSubmit}
          style={{
            backgroundColor: "#FFFFFF",
            padding: "1.25rem",
            borderRadius: "0.75rem",
            border: "1px solid #E2E8F0",
            display: "grid",
            gap: "1rem",
          }}
        >
          <div>
            <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 800 }}>
              Portion / Break Down
            </h2>
            <p style={{ margin: "0.2rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.86rem" }}>
              Take bulk stock from <strong>Main Store (Sub-store 1)</strong> and store ready portions in{" "}
              <strong>Sub-store 2</strong>.
            </p>
          </div>

          {/* Automatic Store 1 -> Store 2 Route Bar */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr auto 1fr",
              gap: "0.75rem",
              alignItems: "center",
              backgroundColor: "#F8FAFC",
              border: "1px solid #E2E8F0",
              borderRadius: "0.65rem",
              padding: "0.75rem",
            }}
          >
            <div style={{ display: "grid", gap: "0.25rem" }}>
              <span style={{ fontSize: "0.72rem", fontWeight: 800, color: oystaTheme.colors.navy[900], textTransform: "uppercase", letterSpacing: "0.03em" }}>
                From: Main Store (Sub-store 1)
              </span>
              {effectiveSub1Locations.length > 1 ? (
                <SearchableSelect
                  value={sourceLocationId}
                  onChange={setSourceLocationId}
                  placeholder="Select Main Store section..."
                  searchPlaceholder="Search section..."
                  options={effectiveSub1Locations.map((loc) => ({
                    value: loc.id,
                    label: `${loc.name} (${loc.code})`,
                    keywords: `${loc.code} ${loc.name}`,
                  }))}
                />
              ) : (
                <div
                  style={{
                    padding: "0.52rem 0.7rem",
                    borderRadius: "0.45rem",
                    backgroundColor: "#EEF2FF",
                    color: oystaTheme.colors.navy[900],
                    fontWeight: 700,
                    fontSize: "0.86rem",
                  }}
                >
                  {sourceLocObj ? `${sourceLocObj.name} (${sourceLocObj.code})` : "Loading..."}
                </div>
              )}
            </div>

            <div
              aria-hidden="true"
              style={{
                width: "2rem",
                height: "2rem",
                borderRadius: "999px",
                backgroundColor: oystaTheme.colors.orange[500],
                color: "#FFFFFF",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 800,
                fontSize: "1rem",
                marginTop: "0.95rem",
              }}
            >
              →
            </div>

            <div style={{ display: "grid", gap: "0.25rem" }}>
              <span style={{ fontSize: "0.72rem", fontWeight: 800, color: "#92400E", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                To: Sub-store 2 (Portioned)
              </span>
              {effectiveSub2Locations.length > 1 ? (
                <SearchableSelect
                  value={destinationLocationId}
                  onChange={setDestinationLocationId}
                  placeholder="Select Sub-store 2 section..."
                  searchPlaceholder="Search section..."
                  options={effectiveSub2Locations.map((loc) => ({
                    value: loc.id,
                    label: `${loc.name} (${loc.code})`,
                    keywords: `${loc.code} ${loc.name}`,
                  }))}
                />
              ) : (
                <div
                  style={{
                    padding: "0.52rem 0.7rem",
                    borderRadius: "0.45rem",
                    backgroundColor: "#FEF3C7",
                    border: "1px solid #FDE68A",
                    color: "#92400E",
                    fontWeight: 700,
                    fontSize: "0.86rem",
                  }}
                >
                  {destLocObj ? `${destLocObj.name} (${destLocObj.code})` : "Main Store — Processed & Portioned"}
                </div>
              )}
            </div>
          </div>

          {/* Step 1: Take from Main Store */}
          <div
            style={{
              border: "1px solid #E2E8F0",
              borderRadius: "0.65rem",
              padding: "0.9rem",
              display: "grid",
              gap: "0.75rem",
            }}
          >
            <div style={{ fontSize: "0.88rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
              Step 1 — Take from Main Store
            </div>

            <label style={{ display: "grid", gap: "0.25rem" }}>
              <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>Bulk Item</span>
              <SearchableSelect
                value={sourceItemId}
                onChange={(val) => {
                  setSourceItemId(val);
                  const next = items.find((i) => i.id === val);
                  setSourcePackId(next ? getDefaultInputUnitValue(next.baseUnit) : "");
                  if (!customOutputChosen) {
                    setSimpleOutputItemId(val);
                  }
                  if (!multiCutOpen) {
                    setOutputs([{ outputItemId: val, portionCount: "", weightPerPortionBase: "" }]);
                  }
                  setErrorMsg(null);
                }}
                required
                placeholder="Select bulk item..."
                searchPlaceholder="Search item name or code..."
                options={sortedSourceItems.map((item) => {
                  const bal = balanceByItemLoc.get(`${item.id}:${sourceLocationId}`);
                  const qtyNum = Number(bal?.usableQty ?? 0);
                  const stockSuffix = qtyNum > 0 ? ` — ${fmtQtyCompact(bal?.usableQty, 2)} ${item.baseUnit} in stock` : "";
                  return {
                    value: item.id,
                    label: `${item.name} (${item.code})${stockSuffix}`,
                    keywords: `${item.code} ${item.name} ${item.baseUnit}`,
                  };
                })}
              />
            </label>

            {selectedSourceItem && (
              <div
                style={{
                  padding: "0.55rem 0.75rem",
                  borderRadius: "0.45rem",
                  backgroundColor: noStock ? "#FFFBEB" : "#F0FDF4",
                  border: noStock ? "1px solid #FDE68A" : "1px solid #BBF7D0",
                  color: noStock ? "#92400E" : "#166534",
                  fontSize: "0.82rem",
                  fontWeight: 600,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.4rem",
                }}
              >
                {noStock ? (
                  <>
                    <span>
                      Available in {sourceLocObj?.name ?? "Main Store"}:{" "}
                      <strong>0 {selectedSourceItem.baseUnit}</strong> — No stock to portion. Receive goods first or choose another Main Store section/item.
                    </span>
                    <Link
                      href="/tablet/receive"
                      style={{
                        color: oystaTheme.colors.orange[600],
                        textDecoration: "underline",
                        fontWeight: 700,
                        whiteSpace: "nowrap",
                      }}
                    >
                      Receive Goods (GRN) →
                    </Link>
                  </>
                ) : (
                  <>
                    <span>
                      Available in {sourceLocObj?.name ?? "Main Store"}:{" "}
                      <strong>
                        {fmtQtyCompact(usableQtyDec.toString(), 4)} {selectedSourceItem.baseUnit}
                      </strong>
                    </span>
                    <span>
                      Avg Cost:{" "}
                      <strong>
                        {avgUnitCostDec ? `${fmtUnitCost(avgUnitCostDec)} / ${selectedSourceItem.baseUnit}` : "UNCOSTED"}
                      </strong>
                    </span>
                  </>
                )}
              </div>
            )}

            <div className="oysta-grid-2">
              <label style={{ display: "grid", gap: "0.25rem", opacity: noStock ? 0.6 : 1 }}>
                <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>Quantity Taken ({activeUnitLabel})</span>
                <input
                  value={sourceQty}
                  onChange={(e) => setSourceQty(e.target.value)}
                  disabled={noStock}
                  required
                  inputMode="decimal"
                  placeholder="e.g. 1 or 4"
                  style={{
                    padding: "0.65rem",
                    border: "1px solid #CBD5E1",
                    borderRadius: "0.5rem",
                    backgroundColor: noStock ? "#F1F5F9" : "#FFFFFF",
                    cursor: noStock ? "not-allowed" : "text",
                  }}
                />
              </label>

              <label style={{ display: "grid", gap: "0.25rem", opacity: noStock ? 0.6 : 1 }}>
                <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>Unit / Pack</span>
                <SearchableSelect
                  value={sourcePackId}
                  onChange={setSourcePackId}
                  disabled={noStock}
                  placeholder={`Base Unit (${selectedSourceItem?.baseUnit ?? "PIECE"})`}
                  searchPlaceholder="Search pack, kg, L..."
                  options={[
                    ...compatUnits.map((u) => ({
                      value: u.value,
                      label: u.label,
                      keywords: `${u.shortLabel} ${u.label}`,
                    })),
                    ...sourcePacks.map((p) => ({
                      value: p.id,
                      label: `${p.packName} (${p.baseUnitsPerPack} ${selectedSourceItem?.baseUnit})`,
                      keywords: p.packName,
                    })),
                  ]}
                />
              </label>
            </div>
          </div>

          {/* Step 2: Portions Stored in Sub-store 2 */}
          <div
            style={{
              border: "1px solid #E2E8F0",
              borderRadius: "0.65rem",
              padding: "0.9rem",
              display: "grid",
              gap: "0.75rem",
              opacity: noStock ? 0.55 : 1,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
              <span style={{ fontSize: "0.88rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                Step 2 — Portions Stored in Sub-store 2
              </span>
              <button
                type="button"
                disabled={noStock}
                onClick={() => setShowAddItem((v) => !v)}
                style={{
                  background: "none",
                  border: "none",
                  color: noStock ? "#94A3B8" : oystaTheme.colors.orange[600],
                  fontWeight: 700,
                  fontSize: "0.8rem",
                  cursor: noStock ? "not-allowed" : "pointer",
                }}
              >
                + New Portioned Item
              </button>
            </div>

            {showAddItem && !noStock && (
              <QuickAddItemForm
                onCancel={() => setShowAddItem(false)}
                onCreated={(created: CreatedItemOption) => {
                  setItems((prev) => [...prev, created]);
                  setSimpleOutputItemId(created.id);
                  setCustomOutputChosen(true);
                  setShowAddItem(false);
                }}
              />
            )}

            {!multiCutOpen ? (
              <div className="oysta-grid-2">
                <label style={{ display: "grid", gap: "0.25rem" }}>
                  <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>How many portions / packs made?</span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={simplePortionCount}
                    onChange={(e) => setSimplePortionCount(e.target.value)}
                    disabled={noStock}
                    required
                    placeholder="e.g. 20 or 80"
                    style={{
                      padding: "0.65rem",
                      border: "1px solid #CBD5E1",
                      borderRadius: "0.5rem",
                      backgroundColor: noStock ? "#F1F5F9" : "#FFFFFF",
                      cursor: noStock ? "not-allowed" : "text",
                    }}
                  />
                </label>

                <label style={{ display: "grid", gap: "0.25rem" }}>
                  <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>Store in Sub-store 2 as</span>
                  <SearchableSelect
                    value={simpleOutputItemId || sourceItemId}
                    onChange={(val) => {
                      setSimpleOutputItemId(val);
                      setCustomOutputChosen(val !== sourceItemId);
                    }}
                    disabled={noStock}
                    required
                    placeholder="Same item (default)"
                    searchPlaceholder="Search item..."
                    options={items.map((item) => ({
                      value: item.id,
                      label: `${item.name} (${item.code}) — ${item.baseUnit}`,
                      keywords: `${item.code} ${item.name} ${item.baseUnit}`,
                    }))}
                  />
                </label>
              </div>
            ) : (
              <div style={{ display: "grid", gap: "0.6rem" }}>
                {outputs.map((row, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "2fr 1fr 1fr auto",
                      gap: "0.55rem",
                      alignItems: "end",
                    }}
                  >
                    <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
                      <span>Output Item</span>
                      <SearchableSelect
                        value={row.outputItemId}
                        onChange={(val) => updateOutputRow(idx, { outputItemId: val })}
                        disabled={noStock}
                        required
                        placeholder="Select output item..."
                        searchPlaceholder="Search item..."
                        options={items.map((item) => ({
                          value: item.id,
                          label: `${item.name} (${item.baseUnit})`,
                          keywords: `${item.code} ${item.name} ${item.baseUnit}`,
                        }))}
                      />
                    </label>
                    <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
                      <span>Portions Count</span>
                      <input
                        type="number"
                        min="1"
                        value={row.portionCount}
                        onChange={(e) => updateOutputRow(idx, { portionCount: e.target.value })}
                        disabled={noStock}
                        required
                        placeholder="e.g. 20"
                        style={{
                          padding: "0.55rem",
                          border: "1px solid #CBD5E1",
                          borderRadius: "0.45rem",
                          backgroundColor: noStock ? "#F1F5F9" : "#FFFFFF",
                          cursor: noStock ? "not-allowed" : "text",
                        }}
                      />
                    </label>
                    <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
                      <span>Wt / portion (opt.)</span>
                      <input
                        inputMode="decimal"
                        value={row.weightPerPortionBase}
                        onChange={(e) => updateOutputRow(idx, { weightPerPortionBase: e.target.value })}
                        disabled={noStock}
                        placeholder="Auto"
                        style={{
                          padding: "0.55rem",
                          border: "1px solid #CBD5E1",
                          borderRadius: "0.45rem",
                          backgroundColor: noStock ? "#F1F5F9" : "#FFFFFF",
                          cursor: noStock ? "not-allowed" : "text",
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => removeOutputRow(idx)}
                      disabled={noStock || outputs.length <= 1}
                      style={{
                        padding: "0.55rem 0.7rem",
                        borderRadius: "0.45rem",
                        backgroundColor: "#FEE2E2",
                        color: "#991B1B",
                        border: "none",
                        fontWeight: 700,
                        cursor: noStock || outputs.length <= 1 ? "not-allowed" : "pointer",
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div>
                  <button
                    type="button"
                    disabled={noStock}
                    onClick={addOutputRow}
                    style={{
                      padding: "0.35rem 0.7rem",
                      borderRadius: "0.4rem",
                      backgroundColor: "#E2E8F0",
                      border: "none",
                      fontSize: "0.8rem",
                      fontWeight: 700,
                      cursor: noStock ? "not-allowed" : "pointer",
                    }}
                  >
                    + Add Another Cut
                  </button>
                </div>
              </div>
            )}

            {/* Live Cost Preview */}
            {livePreview && !noStock && (
              <div
                style={{
                  padding: "0.65rem 0.85rem",
                  borderRadius: "0.5rem",
                  backgroundColor: livePreview.exceedsStock ? "#FEF2F2" : "#ECFDF5",
                  border: livePreview.exceedsStock ? "1px solid #FECACA" : "1px solid #A7F3D0",
                  color: livePreview.exceedsStock ? "#991B1B" : "#065F46",
                  fontSize: "0.84rem",
                  fontWeight: 700,
                }}
              >
                {livePreview.exceedsStock ? (
                  <span>
                    Requested {fmtQtyCompact(livePreview.sourceBaseQty.toString(), 4)}{" "}
                    {selectedSourceItem?.baseUnit} exceeds available stock (
                    {fmtQtyCompact(usableQtyDec.toString(), 4)} {selectedSourceItem?.baseUnit}).
                  </span>
                ) : (
                  <span>
                    Value moved from Main Store: {fmtGhs(livePreview.movedVal.toFixed(2))}
                    {livePreview.portionTotal > 0 && livePreview.costPerPortion
                      ? ` → ${fmtInt(livePreview.portionTotal)} portion(s) @ ${fmtUnitCost(livePreview.costPerPortion)} per portion in Sub-store 2`
                      : ""}
                    {livePreview.wasteVal.gt(0)
                      ? ` · Waste Loss: ${fmtGhs(livePreview.wasteVal.toFixed(2))}`
                      : " (no double counting)"}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Optional Toggles */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", opacity: noStock ? 0.55 : 1 }}>
            <button
              type="button"
              disabled={noStock}
              onClick={() => setMultiCutOpen((v) => !v)}
              style={{
                padding: "0.35rem 0.75rem",
                borderRadius: "999px",
                border: multiCutOpen ? `1px solid ${oystaTheme.colors.navy[900]}` : "1px solid #CBD5E1",
                backgroundColor: noStock ? "#F1F5F9" : multiCutOpen ? "#EEF2FF" : "#FFFFFF",
                color: noStock ? "#94A3B8" : oystaTheme.colors.navy[900],
                fontSize: "0.78rem",
                fontWeight: 700,
                cursor: noStock ? "not-allowed" : "pointer",
              }}
            >
              {multiCutOpen ? "− Hide multiple cuts" : "+ Split into multiple cuts"}
            </button>
            <button
              type="button"
              disabled={noStock}
              onClick={() => setWasteOpen((v) => !v)}
              style={{
                padding: "0.35rem 0.75rem",
                borderRadius: "999px",
                border: wasteOpen ? "1px solid #DC2626" : "1px solid #CBD5E1",
                backgroundColor: noStock ? "#F1F5F9" : wasteOpen ? "#FEF2F2" : "#FFFFFF",
                color: noStock ? "#94A3B8" : wasteOpen ? "#991B1B" : oystaTheme.colors.navy[900],
                fontSize: "0.78rem",
                fontWeight: 700,
                cursor: noStock ? "not-allowed" : "pointer",
              }}
            >
              {wasteOpen ? "− Hide spoiled stock" : "+ Record spoiled stock"}
            </button>
            <button
              type="button"
              disabled={noStock}
              onClick={() => setNotesOpen((v) => !v)}
              style={{
                padding: "0.35rem 0.75rem",
                borderRadius: "999px",
                border: notesOpen ? `1px solid ${oystaTheme.colors.navy[900]}` : "1px solid #CBD5E1",
                backgroundColor: noStock ? "#F1F5F9" : notesOpen ? "#EEF2FF" : "#FFFFFF",
                color: noStock ? "#94A3B8" : oystaTheme.colors.navy[900],
                fontSize: "0.78rem",
                fontWeight: 700,
                cursor: noStock ? "not-allowed" : "pointer",
              }}
            >
              {notesOpen ? "− Hide note" : "+ Add note"}
            </button>
          </div>

          {wasteOpen && !noStock && (
            <div style={{ backgroundColor: "#FEF2F2", border: "1px solid #FECACA", borderRadius: "0.6rem", padding: "0.8rem", display: "grid", gap: "0.55rem" }}>
              <strong style={{ color: "#991B1B", fontSize: "0.84rem" }}>
                Spoiled / Bad Stock Loss (optional)
              </strong>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "0.6rem" }}>
                <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem" }}>
                  <span>Spoiled Qty ({selectedSourceItem?.baseUnit ?? "base"})</span>
                  <input
                    inputMode="decimal"
                    value={wasteQtyBase}
                    onChange={(e) => setWasteQtyBase(e.target.value)}
                    disabled={noStock}
                    placeholder="0"
                    style={{ padding: "0.5rem", border: "1px solid #FCA5A5", borderRadius: "0.4rem", backgroundColor: "#fff" }}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem" }}>
                  <span>Loss Type</span>
                  <SearchableSelect
                    value={wasteType}
                    disabled={noStock}
                    onChange={(v) => setWasteType(v as "SPOILAGE" | "PREP_LOSS" | "REJECT")}
                    options={[
                      { value: "SPOILAGE", label: "Spoilage / Gone Bad" },
                      { value: "PREP_LOSS", label: "Trim / Prep Loss" },
                      { value: "REJECT", label: "Rejected / Damaged" },
                    ]}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem" }}>
                  <span>Reason</span>
                  <input
                    value={wasteReason}
                    onChange={(e) => setWasteReason(e.target.value)}
                    disabled={noStock}
                    placeholder="e.g. Rotten / damaged"
                    style={{ padding: "0.5rem", border: "1px solid #FCA5A5", borderRadius: "0.4rem", backgroundColor: "#fff" }}
                  />
                </label>
              </div>
            </div>
          )}

          {notesOpen && !noStock && (
            <label style={{ display: "grid", gap: "0.25rem" }}>
              <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>Notes (optional)</span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={noStock}
                placeholder="e.g. Portioned half box gizzard into 80 pieces"
                style={{ padding: "0.6rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
              />
            </label>
          )}

          <button
            type="submit"
            disabled={
              submitting ||
              noStock ||
              !sourceLocationId ||
              !destinationLocationId ||
              !sourceItemId ||
              Boolean(livePreview?.exceedsStock)
            }
            style={{
              padding: "0.85rem",
              borderRadius: "0.5rem",
              backgroundColor: noStock ? "#94A3B8" : oystaTheme.colors.orange[500],
              color: "#FFFFFF",
              fontWeight: 800,
              fontSize: "0.95rem",
              border: "none",
              cursor:
                submitting ||
                noStock ||
                !sourceLocationId ||
                !destinationLocationId ||
                !sourceItemId ||
                Boolean(livePreview?.exceedsStock)
                  ? "not-allowed"
                  : "pointer",
              opacity:
                submitting ||
                noStock ||
                !sourceLocationId ||
                !destinationLocationId ||
                !sourceItemId ||
                Boolean(livePreview?.exceedsStock)
                  ? 0.65
                  : 1,
            }}
          >
            {submitting
              ? "Moving to Sub-store 2..."
              : noStock
                ? "No Stock Available to Portion"
                : "Portion & Move to Sub-store 2"}
          </button>

          {statusMsg && <p style={{ margin: 0, color: oystaTheme.colors.status.ok, fontWeight: 700 }}>{statusMsg}</p>}
          {errorMsg && <p style={{ margin: 0, color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{errorMsg}</p>}
        </form>

        {/* Recent Portioning History DataTable */}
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
              <h3 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.06rem", fontWeight: 800 }}>
                Recent Portioning (Sub-store 1 → Sub-store 2)
              </h3>
              <p style={{ margin: "0.15rem 0 0", fontSize: "0.82rem", color: "#64748B" }}>
                {fmtInt(filteredHistory.length)} batch(es) recorded
              </p>
            </div>
            <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search item, store, or staff..."
                style={{
                  minWidth: "220px",
                  padding: "0.48rem 0.7rem",
                  border: "1px solid #CBD5E1",
                  borderRadius: "0.5rem",
                  fontSize: "0.84rem",
                }}
              />
              <button
                type="button"
                onClick={() => void loadData(false)}
                style={{
                  padding: "0.45rem 0.75rem",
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
                  <th style={{ padding: "0.65rem 0.7rem" }}>From (Sub-store 1)</th>
                  <th style={{ padding: "0.65rem 0.7rem" }}>Bulk Item Taken</th>
                  <th style={{ padding: "0.65rem 0.7rem" }}>Portions Created (Sub-store 2)</th>
                  <th style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>Cost / Portion</th>
                  <th style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>Total Value</th>
                  <th style={{ padding: "0.65rem 0.7rem" }}>By</th>
                </tr>
              </thead>
              <tbody>
                {historyLoading ? (
                  <tr>
                    <td colSpan={7} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                      Loading portioning history...
                    </td>
                  </tr>
                ) : pagedHistory.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                      No portioning batches recorded yet.
                    </td>
                  </tr>
                ) : (
                  pagedHistory.map((row) => {
                    const timeText = (() => {
                      const d = new Date(row.postedAt);
                      if (Number.isNaN(d.getTime())) return "";
                      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
                    })();
                    return (
                      <tr key={row.id} style={{ borderTop: "1px solid #E2E8F0", verticalAlign: "top" }}>
                        <td style={{ padding: "0.65rem 0.7rem", whiteSpace: "nowrap" }}>
                          <div style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>{row.businessDate}</div>
                          {timeText && <div style={{ fontSize: "0.74rem", color: "#64748B" }}>{timeText}</div>}
                        </td>
                        <td style={{ padding: "0.65rem 0.7rem" }}>
                          <div style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>{row.sourceLocationName}</div>
                          <div style={{ fontSize: "0.74rem", color: "#64748B" }}>{row.sourceLocationCode}</div>
                        </td>
                        <td style={{ padding: "0.65rem 0.7rem" }}>
                          <div style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>{row.sourceItemName}</div>
                          <div style={{ fontSize: "0.76rem", color: "#475569" }}>
                            {fmtQtyCompact(row.sourceQty, 4)} {row.sourcePackName ?? row.sourceBaseUnit}
                            {Number(row.wasteQtyBase) > 0 && (
                              <span style={{ color: "#991B1B", marginLeft: "0.35rem" }}>
                                (Waste: {fmtQtyCompact(row.wasteQtyBase, 4)} {row.sourceBaseUnit})
                              </span>
                            )}
                          </div>
                        </td>
                        <td style={{ padding: "0.65rem 0.7rem" }}>
                          <div style={{ display: "grid", gap: "0.2rem" }}>
                            {row.outputs.map((out, idx) => (
                              <div key={idx} style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>
                                {fmtQtyCompact(out.portionCount, 2)}× {out.itemName}
                              </div>
                            ))}
                          </div>
                        </td>
                        <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                          <div style={{ display: "grid", gap: "0.2rem" }}>
                            {row.outputs.map((out, idx) => (
                              <div key={idx} style={{ fontWeight: 600, color: "#334155" }}>
                                {fmtUnitCost(out.unitCostGhs)}
                              </div>
                            ))}
                          </div>
                        </td>
                        <td style={{ padding: "0.65rem 0.7rem", textAlign: "right", whiteSpace: "nowrap", fontWeight: 700, color: "#065F46", fontVariantNumeric: "tabular-nums" }}>
                          {fmtGhs(row.sourceValueGhs)}
                        </td>
                        <td style={{ padding: "0.65rem 0.7rem", color: "#334155" }}>{row.postedByName}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            <Pagination
              totalItems={filteredHistory.length}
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
