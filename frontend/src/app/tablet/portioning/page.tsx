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
  const [processedOnly, setProcessedOnly] = useState(true);

  // Step 1: Move from Main Store (Sub-store 1) -> Sub-store 2
  const [movePackId, setMovePackId] = useState("");
  const [moveQty, setMoveQty] = useState("");
  const [moving, setMoving] = useState(false);
  const [showMovePanel, setShowMovePanel] = useState(false);
  const [moveStatusMsg, setMoveStatusMsg] = useState<string | null>(null);
  const [moveErrorMsg, setMoveErrorMsg] = useState<string | null>(null);

  // Step 2: Portion inside Sub-store 2
  const [sourcePackId, setSourcePackId] = useState("");
  const [sourceQty, setSourceQty] = useState("");
  const [simpleOutputItemId, setSimpleOutputItemId] = useState("");
  const [customOutputChosen, setCustomOutputChosen] = useState(false);
  const [simplePortionCount, setSimplePortionCount] = useState("");

  // Collapsed optional toggles inside Step 2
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
          const defaultSub2Id = s2?.id ?? "";
          const inSub2Ids = new Set(
            loadedBalances
              .filter((b) => b.locationId === defaultSub2Id && Number(b.usableQty) > 0)
              .map((b) => b.itemId),
          );
          const inSub1Ids = new Set(
            loadedBalances
              .filter((b) => b.locationId === defaultSub1Id && Number(b.usableQty) > 0)
              .map((b) => b.itemId),
          );
          const inSub2Items = loadedItems.filter((i) => inSub2Ids.has(i.id));
          const inSub1Items = loadedItems.filter((i) => inSub1Ids.has(i.id));
          const first =
            inSub2Items.find((i) => i.handlingMode === "PROCESSED") ??
            inSub2Items[0] ??
            inSub1Items.find((i) => i.handlingMode === "PROCESSED") ??
            inSub1Items[0] ??
            loadedItems.find((i) => i.handlingMode === "PROCESSED") ??
            loadedItems[0]!;
          const defaultUnit = getDefaultInputUnitValue(first.baseUnit);
          setSourceItemId((prev) => prev || first.id);
          setMovePackId((prev) => prev || defaultUnit);
          setSourcePackId((prev) => prev || defaultUnit);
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

  const processedItemsExist = useMemo(
    () => items.some((i) => i.handlingMode === "PROCESSED"),
    [items],
  );

  const sortedSourceItems = useMemo(() => {
    const base =
      processedOnly && processedItemsExist
        ? items.filter((i) => i.handlingMode === "PROCESSED")
        : items;
    return [...base].sort((a, b) => {
      const s2A = Number(balanceByItemLoc.get(`${a.id}:${destinationLocationId}`)?.usableQty ?? 0) > 0 ? 2 : 0;
      const s1A = Number(balanceByItemLoc.get(`${a.id}:${sourceLocationId}`)?.usableQty ?? 0) > 0 ? 1 : 0;
      const s2B = Number(balanceByItemLoc.get(`${b.id}:${destinationLocationId}`)?.usableQty ?? 0) > 0 ? 2 : 0;
      const s1B = Number(balanceByItemLoc.get(`${b.id}:${sourceLocationId}`)?.usableQty ?? 0) > 0 ? 1 : 0;
      const scoreA = s2A > 0 ? 2 : s1A;
      const scoreB = s2B > 0 ? 2 : s1B;
      if (scoreA !== scoreB) return scoreB - scoreA;
      return a.name.localeCompare(b.name);
    });
  }, [items, processedOnly, processedItemsExist, balanceByItemLoc, sourceLocationId, destinationLocationId]);

  const selectedSourceItem = items.find((i) => i.id === sourceItemId) ?? null;
  const isPassThroughItem = Boolean(
    selectedSourceItem && selectedSourceItem.handlingMode === "PASS_THROUGH",
  );
  const sourcePacks = selectedSourceItem?.packConversions ?? [];
  const compatUnits = getCompatibleInputUnits(selectedSourceItem?.baseUnit ?? "PIECE");

  const activeMoveVirtualUnit = isVirtualUnitValue(movePackId)
    ? compatUnits.find((u) => u.value === movePackId) ?? null
    : null;
  const selectedMovePack = !activeMoveVirtualUnit && movePackId
    ? sourcePacks.find((p) => p.id === movePackId) ?? null
    : null;
  const activeMoveUnitLabel = activeMoveVirtualUnit
    ? activeMoveVirtualUnit.shortLabel
    : selectedMovePack
      ? selectedMovePack.packName
      : selectedSourceItem?.baseUnit ?? "unit";
  const activeMoveFactor = activeMoveVirtualUnit
    ? new Decimal(activeMoveVirtualUnit.factorToBase)
    : selectedMovePack
      ? new Decimal(selectedMovePack.baseUnitsPerPack)
      : new Decimal(1);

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
  const activePortionFactor = activeVirtualUnit
    ? new Decimal(activeVirtualUnit.factorToBase)
    : selectedPack
      ? new Decimal(selectedPack.baseUnitsPerPack)
      : new Decimal(1);

  const sub1Balance = selectedSourceItem && sourceLocationId
    ? balanceByItemLoc.get(`${selectedSourceItem.id}:${sourceLocationId}`) ?? null
    : null;
  const sub2Balance = selectedSourceItem && destinationLocationId
    ? balanceByItemLoc.get(`${selectedSourceItem.id}:${destinationLocationId}`) ?? null
    : null;

  const sub1UsableDec = useMemo(() => {
    if (!sub1Balance) return new Decimal(0);
    try {
      return new Decimal(sub1Balance.usableQty);
    } catch {
      return new Decimal(0);
    }
  }, [sub1Balance]);

  const sub2UsableDec = useMemo(() => {
    if (!sub2Balance) return new Decimal(0);
    try {
      return new Decimal(sub2Balance.usableQty);
    } catch {
      return new Decimal(0);
    }
  }, [sub2Balance]);

  const sub1AvgCostDec = useMemo(() => {
    const raw = sub1Balance?.avgUnitCost ?? selectedSourceItem?.latestCostPerBase ?? null;
    if (!raw) return null;
    try {
      const dec = new Decimal(raw);
      return dec.isFinite() ? dec : null;
    } catch {
      return null;
    }
  }, [sub1Balance, selectedSourceItem]);

  const sub2AvgCostDec = useMemo(() => {
    const raw = sub2Balance?.avgUnitCost ?? sub1Balance?.avgUnitCost ?? selectedSourceItem?.latestCostPerBase ?? null;
    if (!raw) return null;
    try {
      const dec = new Decimal(raw);
      return dec.isFinite() ? dec : null;
    } catch {
      return null;
    }
  }, [sub2Balance, sub1Balance, selectedSourceItem]);

  const hasSub1Stock = Boolean(selectedSourceItem && sub1UsableDec.gt(0));
  const hasSub2Stock = Boolean(selectedSourceItem && sub2UsableDec.gt(0));
  const noSub2Stock = !hasSub2Stock;
  const step1Disabled = isPassThroughItem || !hasSub1Stock;
  const step2Disabled = isPassThroughItem || noSub2Stock;
  const movePanelVisible = (!hasSub2Stock && !isPassThroughItem) || showMovePanel;

  const movePreview = useMemo(() => {
    if (!selectedSourceItem || !moveQty.trim()) return null;
    try {
      const qtyDec = new Decimal(moveQty.trim());
      if (!qtyDec.isFinite() || qtyDec.lte(0)) return null;
      const moveBaseQty = qtyDec.mul(activeMoveFactor);
      const moveValue = sub1AvgCostDec ? moveBaseQty.mul(sub1AvgCostDec) : null;
      return {
        moveBaseQty,
        moveValue,
        exceedsStock: moveBaseQty.gt(sub1UsableDec),
      };
    } catch {
      return null;
    }
  }, [selectedSourceItem, moveQty, activeMoveFactor, sub1AvgCostDec, sub1UsableDec]);

  const livePreview = useMemo(() => {
    if (!selectedSourceItem || !sourceQty.trim() || !sub2AvgCostDec) return null;
    try {
      const qtyDec = new Decimal(sourceQty.trim());
      if (!qtyDec.isFinite() || qtyDec.lte(0)) return null;
      const sourceBaseQty = qtyDec.mul(activePortionFactor);
      const wasteDec =
        wasteOpen && wasteQtyBase.trim() ? new Decimal(wasteQtyBase.trim()) : new Decimal(0);
      const goodBaseQty = Decimal.max(0, sourceBaseQty.minus(wasteDec));
      const wasteVal = wasteDec.gt(0) ? wasteDec.mul(sub2AvgCostDec) : new Decimal(0);
      const movedVal = goodBaseQty.mul(sub2AvgCostDec);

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
        wasteVal,
        movedVal,
        portionTotal: hasPortions ? portionTotal : 0,
        costPerPortion,
        exceedsStock: sourceBaseQty.gt(sub2UsableDec),
      };
    } catch {
      return null;
    }
  }, [
    selectedSourceItem,
    sourceQty,
    sub2AvgCostDec,
    activePortionFactor,
    wasteOpen,
    wasteQtyBase,
    multiCutOpen,
    outputs,
    simplePortionCount,
    sub2UsableDec,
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

  async function handleMoveToSubStore2(e: FormEvent) {
    e.preventDefault();
    setMoveStatusMsg(null);
    setMoveErrorMsg(null);
    setStatusMsg(null);
    setErrorMsg(null);

    if (!sourceLocationId || !destinationLocationId) {
      setMoveErrorMsg("Main Store or Sub-store 2 location is missing.");
      return;
    }
    if (sourceLocationId === destinationLocationId) {
      setMoveErrorMsg("Main Store and Sub-store 2 must be different locations.");
      return;
    }
    if (!selectedSourceItem) {
      setMoveErrorMsg("Please select an item to move.");
      return;
    }
    if (isPassThroughItem) {
      setMoveErrorMsg(
        `${selectedSourceItem.name} is set to Pass-Through (1 → 3) and cannot enter Sub-store 2. Change its Stock Flow Path in Stock Items if it requires portioning.`,
      );
      return;
    }
    if (!hasSub1Stock) {
      setMoveErrorMsg("No stock available in Main Store to move. Receive goods first.");
      return;
    }
    const qtyNum = Number(moveQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setMoveErrorMsg("Enter a quantity greater than 0 to move to Sub-store 2.");
      return;
    }
    if (movePreview?.exceedsStock) {
      setMoveErrorMsg("Requested move quantity exceeds available stock in Main Store.");
      return;
    }

    const token = getStoredToken();
    if (!token) return;

    const isVirtual = isVirtualUnitValue(movePackId);
    const apiMoveQty =
      isVirtual && activeMoveVirtualUnit
        ? toBaseQuantity(moveQty.trim(), activeMoveVirtualUnit.factorToBase)
        : moveQty.trim();

    setMoving(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/inventory/transfers`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          businessDate: new Date().toISOString().slice(0, 10),
          sourceLocationId,
          destinationLocationId,
          transferType: "TRANSFER",
          reason: "Moved from Main Store to Sub-store 2 for portioning",
          lines: [
            {
              itemId: selectedSourceItem.id,
              ...(movePackId && !isVirtual ? { packConversionId: movePackId } : {}),
              inputQty: apiMoveQty,
            },
          ],
        }),
      });

      const data = (await res.json()) as {
        transferNumber?: string;
        error?: { message: string };
      };
      if (!res.ok) {
        setMoveErrorMsg(data.error?.message ?? "Failed to move stock to Sub-store 2.");
        return;
      }

      setMoveStatusMsg(
        `Moved ${fmtQtyCompact(moveQty, 4)} ${activeMoveUnitLabel} of ${selectedSourceItem.name} to ${destLocObj?.name ?? "Sub-store 2"}` +
          (data.transferNumber ? ` (${data.transferNumber})` : "") +
          "! You can now portion it below.",
      );
      setMoveQty("");
      setShowMovePanel(false);
      await loadData(true);
    } catch {
      setMoveErrorMsg("Network error while moving stock to Sub-store 2.");
    } finally {
      setMoving(false);
    }
  }

  async function handleSubmitPortion(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);
    setMoveStatusMsg(null);

    if (!destinationLocationId) {
      setErrorMsg("Sub-store 2 location is missing. Check your location assignments.");
      return;
    }
    if (!sourceItemId) {
      setErrorMsg("Please select the item to portion.");
      return;
    }
    if (isPassThroughItem) {
      setErrorMsg(
        `${selectedSourceItem?.name} is set to Pass-Through (1 → 3) and cannot be portioned in Sub-store 2.`,
      );
      return;
    }
    if (noSub2Stock) {
      setErrorMsg("Nothing of this item in Sub-store 2 yet. Move stock from Main Store (Step 1) and save first.");
      return;
    }
    const srcNum = Number(sourceQty);
    if (!Number.isFinite(srcNum) || srcNum <= 0) {
      setErrorMsg("Quantity to portion from Sub-store 2 must be greater than 0.");
      return;
    }
    if (livePreview?.exceedsStock) {
      setErrorMsg("Requested quantity exceeds available stock in Sub-store 2.");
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
          sourceLocationId: destinationLocationId,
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
        setErrorMsg(data.error?.message ?? "Failed to save portioning.");
        return;
      }

      setStatusMsg(
        `Portioning saved in Sub-store 2! Value allocated: ${fmtGhs(data.transferredValueGhs)}` +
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
        <div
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
              <strong>1.</strong> Move stock from <strong>Main Store (Sub-store 1)</strong> to{" "}
              <strong>Sub-store 2</strong> and save (if it&apos;s not already there).{" "}
              <strong>2.</strong> Portion it inside <strong>Sub-store 2</strong>.
            </p>
          </div>

          {/* Route Bar: Store 1 -> Store 2 */}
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
                Main Store (Sub-store 1)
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
                Sub-store 2 (Portioned)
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

          {/* Item Selector + 2-column Stock Status */}
          <div style={{ display: "grid", gap: "0.65rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", fontSize: "0.8rem", fontWeight: 700, color: oystaTheme.colors.navy[900], cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={processedOnly}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setProcessedOnly(checked);
                    if (checked && processedItemsExist && selectedSourceItem?.handlingMode !== "PROCESSED") {
                      const nextProc = items.find((i) => i.handlingMode === "PROCESSED");
                      if (nextProc) {
                        const defaultUnit = getDefaultInputUnitValue(nextProc.baseUnit);
                        setSourceItemId(nextProc.id);
                        setMovePackId(defaultUnit);
                        setSourcePackId(defaultUnit);
                        setMoveQty("");
                        setSourceQty("");
                        if (!customOutputChosen) setSimpleOutputItemId(nextProc.id);
                      }
                    }
                  }}
                />
                Processed items only (1 → 2 → 3)
              </label>
              <Link
                href="/inventory/items"
                style={{
                  color: oystaTheme.colors.orange[600],
                  textDecoration: "underline",
                  fontSize: "0.78rem",
                  fontWeight: 700,
                }}
              >
                Set item to Processed in Stock Items →
              </Link>
            </div>
            <label style={{ display: "grid", gap: "0.25rem" }}>
              <span style={{ fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>Item</span>
              <SearchableSelect
                value={sourceItemId}
                onChange={(val) => {
                  setSourceItemId(val);
                  const next = items.find((i) => i.id === val);
                  const defaultUnit = next ? getDefaultInputUnitValue(next.baseUnit) : "";
                  setMovePackId(defaultUnit);
                  setSourcePackId(defaultUnit);
                  setMoveQty("");
                  setSourceQty("");
                  if (!customOutputChosen) {
                    setSimpleOutputItemId(val);
                  }
                  if (!multiCutOpen) {
                    setOutputs([{ outputItemId: val, portionCount: "", weightPerPortionBase: "" }]);
                  }
                  setMoveStatusMsg(null);
                  setMoveErrorMsg(null);
                  setStatusMsg(null);
                  setErrorMsg(null);
                }}
                required
                placeholder="Select item..."
                searchPlaceholder="Search item name or code..."
                options={sortedSourceItems.map((item) => {
                  const s2Bal = balanceByItemLoc.get(`${item.id}:${destinationLocationId}`);
                  const s1Bal = balanceByItemLoc.get(`${item.id}:${sourceLocationId}`);
                  const s2Qty = Number(s2Bal?.usableQty ?? 0);
                  const s1Qty = Number(s1Bal?.usableQty ?? 0);
                  const stockBadge =
                    s2Qty > 0
                      ? ` — ${fmtQtyCompact(s2Bal?.usableQty, 2)} ${item.baseUnit} in Sub-store 2`
                      : s1Qty > 0
                        ? ` — ${fmtQtyCompact(s1Bal?.usableQty, 2)} ${item.baseUnit} in Main Store`
                        : "";
                  return {
                    value: item.id,
                    label: `${item.name} (${item.code})${stockBadge}`,
                    keywords: `${item.code} ${item.name} ${item.baseUnit}`,
                  };
                })}
              />
            </label>

            {isPassThroughItem && selectedSourceItem && (
              <div
                style={{
                  padding: "0.7rem 0.85rem",
                  borderRadius: "0.55rem",
                  backgroundColor: "#FEF2F2",
                  border: "1px solid #FECACA",
                  color: "#991B1B",
                  fontSize: "0.84rem",
                  fontWeight: 700,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                }}
              >
                <span>
                  Blocked: <strong>{selectedSourceItem.name}</strong> is set to Pass-Through (1 → 3) and cannot enter or
                  be portioned in Sub-store 2.
                </span>
                <Link
                  href="/inventory/items"
                  style={{
                    color: oystaTheme.colors.orange[600],
                    textDecoration: "underline",
                    fontWeight: 700,
                    fontSize: "0.8rem",
                    whiteSpace: "nowrap",
                  }}
                >
                  Change to Processed (1 → 2 → 3) in Stock Items →
                </Link>
              </div>
            )}

            {selectedSourceItem && (
              <div className="oysta-grid-2">
                <div
                  style={{
                    padding: "0.6rem 0.75rem",
                    borderRadius: "0.5rem",
                    backgroundColor: hasSub1Stock ? "#F8FAFC" : "#FFFBEB",
                    border: hasSub1Stock ? "1px solid #CBD5E1" : "1px solid #FDE68A",
                    color: hasSub1Stock ? oystaTheme.colors.navy[900] : "#92400E",
                    fontSize: "0.82rem",
                    display: "grid",
                    gap: "0.2rem",
                  }}
                >
                  <span style={{ fontSize: "0.72rem", fontWeight: 700, textTransform: "uppercase", color: "#64748B" }}>
                    Main Store ({sourceLocObj?.name ?? "Sub-store 1"})
                  </span>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.35rem" }}>
                    <strong>
                      {fmtQtyCompact(sub1UsableDec.toString(), 4)} {selectedSourceItem.baseUnit}
                    </strong>
                    {hasSub1Stock ? (
                      <span style={{ fontSize: "0.76rem", color: "#475569", fontWeight: 600 }}>
                        {sub1AvgCostDec ? `${fmtUnitCost(sub1AvgCostDec)} / ${selectedSourceItem.baseUnit}` : "UNCOSTED"}
                      </span>
                    ) : (
                      <Link
                        href="/tablet/receive"
                        style={{
                          color: oystaTheme.colors.orange[600],
                          textDecoration: "underline",
                          fontWeight: 700,
                          fontSize: "0.76rem",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Receive Goods (GRN) →
                      </Link>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    padding: "0.6rem 0.75rem",
                    borderRadius: "0.5rem",
                    backgroundColor: hasSub2Stock ? "#F0FDF4" : "#FFFBEB",
                    border: hasSub2Stock ? "1px solid #BBF7D0" : "1px solid #FDE68A",
                    color: hasSub2Stock ? "#166534" : "#92400E",
                    fontSize: "0.82rem",
                    display: "grid",
                    gap: "0.2rem",
                  }}
                >
                  <span style={{ fontSize: "0.72rem", fontWeight: 700, textTransform: "uppercase", color: hasSub2Stock ? "#15803D" : "#B45309" }}>
                    Sub-store 2 (Ready to Portion)
                  </span>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.35rem" }}>
                    <strong>
                      {fmtQtyCompact(sub2UsableDec.toString(), 4)} {selectedSourceItem.baseUnit}
                    </strong>
                    <span style={{ fontSize: "0.76rem", fontWeight: 600 }}>
                      {hasSub2Stock
                        ? sub2AvgCostDec
                          ? `${fmtUnitCost(sub2AvgCostDec)} / ${selectedSourceItem.baseUnit}`
                          : "Ready"
                        : "Move from Main Store first"}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {moveStatusMsg && (
            <div
              style={{
                padding: "0.65rem 0.85rem",
                borderRadius: "0.5rem",
                backgroundColor: "#DCFCE7",
                border: "1px solid #86EFAC",
                color: "#166534",
                fontWeight: 700,
                fontSize: "0.86rem",
              }}
            >
              {moveStatusMsg}
            </div>
          )}

          {/* Step 1: Move from Main Store -> Sub-store 2 */}
          {!movePanelVisible ? (
            <div>
              <button
                type="button"
                onClick={() => setShowMovePanel(true)}
                style={{
                  padding: "0.42rem 0.8rem",
                  borderRadius: "999px",
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#F8FAFC",
                  color: oystaTheme.colors.navy[900],
                  fontSize: "0.8rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                + Move more from Main Store to Sub-store 2
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleMoveToSubStore2}
              style={{
                border: "1px solid #CBD5E1",
                borderLeft: `4px solid ${oystaTheme.colors.navy[900]}`,
                borderRadius: "0.65rem",
                padding: "0.9rem",
                backgroundColor: "#F8FAFC",
                display: "grid",
                gap: "0.75rem",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                <div>
                  <div style={{ fontSize: "0.9rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                    Step 1 — Move from Main Store to Sub-store 2
                  </div>
                  <div style={{ fontSize: "0.78rem", color: "#475569" }}>
                    Save this transfer first so the item sits inside Sub-store 2 before you portion it.
                  </div>
                </div>
                {hasSub2Stock && (
                  <button
                    type="button"
                    onClick={() => setShowMovePanel(false)}
                    style={{
                      background: "none",
                      border: "none",
                      color: "#64748B",
                      fontSize: "0.78rem",
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    Hide
                  </button>
                )}
              </div>

              <div className="oysta-grid-2">
                <label style={{ display: "grid", gap: "0.25rem", opacity: hasSub1Stock ? 1 : 0.6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>Quantity to Move ({activeMoveUnitLabel})</span>
                    {hasSub1Stock && (
                      <button
                        type="button"
                        onClick={() => {
                          setMoveQty(
                            sub1UsableDec.div(activeMoveFactor).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
                          );
                          setMoveErrorMsg(null);
                        }}
                        style={{
                          background: "none",
                          border: "none",
                          color: oystaTheme.colors.orange[600],
                          fontSize: "0.76rem",
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        Move all
                      </button>
                    )}
                  </div>
                  <input
                    value={moveQty}
                    onChange={(e) => setMoveQty(e.target.value)}
                    disabled={!hasSub1Stock}
                    required
                    inputMode="decimal"
                    placeholder="e.g. 1 or 4"
                    style={{
                      padding: "0.65rem",
                      border: "1px solid #CBD5E1",
                      borderRadius: "0.5rem",
                      backgroundColor: hasSub1Stock ? "#FFFFFF" : "#F1F5F9",
                      cursor: hasSub1Stock ? "text" : "not-allowed",
                    }}
                  />
                </label>

                <label style={{ display: "grid", gap: "0.25rem", opacity: hasSub1Stock ? 1 : 0.6 }}>
                  <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>Unit / Pack</span>
                  <SearchableSelect
                    value={movePackId}
                    onChange={setMovePackId}
                    disabled={!hasSub1Stock}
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

              {movePreview && hasSub1Stock && (
                <div
                  style={{
                    padding: "0.55rem 0.75rem",
                    borderRadius: "0.45rem",
                    backgroundColor: movePreview.exceedsStock ? "#FEF2F2" : "#EEF2FF",
                    border: movePreview.exceedsStock ? "1px solid #FECACA" : "1px solid #C7D2FE",
                    color: movePreview.exceedsStock ? "#991B1B" : oystaTheme.colors.navy[900],
                    fontSize: "0.82rem",
                    fontWeight: 700,
                  }}
                >
                  {movePreview.exceedsStock
                    ? `Requested ${fmtQtyCompact(movePreview.moveBaseQty.toString(), 4)} ${selectedSourceItem?.baseUnit} exceeds Main Store stock (${fmtQtyCompact(sub1UsableDec.toString(), 4)} ${selectedSourceItem?.baseUnit}).`
                    : `Moving ${fmtQtyCompact(movePreview.moveBaseQty.toString(), 4)} ${selectedSourceItem?.baseUnit}${movePreview.moveValue ? ` (${fmtGhs(movePreview.moveValue.toFixed(2))})` : ""} from ${sourceLocObj?.name ?? "Main Store"} → ${destLocObj?.name ?? "Sub-store 2"}.`}
                </div>
              )}

              <button
                type="submit"
                disabled={moving || step1Disabled || Boolean(movePreview?.exceedsStock)}
                style={{
                  padding: "0.75rem",
                  borderRadius: "0.5rem",
                  backgroundColor: step1Disabled ? "#94A3B8" : oystaTheme.colors.navy[900],
                  color: "#FFFFFF",
                  fontWeight: 800,
                  fontSize: "0.9rem",
                  border: "none",
                  cursor: moving || step1Disabled || Boolean(movePreview?.exceedsStock) ? "not-allowed" : "pointer",
                  opacity: moving || step1Disabled || Boolean(movePreview?.exceedsStock) ? 0.65 : 1,
                }}
              >
                {moving
                  ? "Moving to Sub-store 2..."
                  : isPassThroughItem
                    ? "Blocked: Pass-Through Item (1 → 3 Only)"
                    : hasSub1Stock
                      ? "Move to Sub-store 2 & Save"
                      : "No Stock in Main Store to Move"}
              </button>

              {moveErrorMsg && <p style={{ margin: 0, color: oystaTheme.colors.status.danger, fontWeight: 600, fontSize: "0.84rem" }}>{moveErrorMsg}</p>}
            </form>
          )}

          {/* Step 2: Portion inside Sub-store 2 */}
          <form
            onSubmit={handleSubmitPortion}
            style={{
              border: "1px solid #E2E8F0",
              borderLeft: `4px solid ${step2Disabled ? "#CBD5E1" : oystaTheme.colors.orange[500]}`,
              borderRadius: "0.65rem",
              padding: "0.9rem",
              display: "grid",
              gap: "0.75rem",
              opacity: step2Disabled ? 0.55 : 1,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
              <div>
                <div style={{ fontSize: "0.9rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                  Step 2 — Portion / Break Down Inside Sub-store 2
                </div>
                <div style={{ fontSize: "0.78rem", color: "#475569" }}>
                  Turn stock sitting in <strong>{destLocObj?.name ?? "Sub-store 2"}</strong> into ready portions.
                </div>
              </div>
              <button
                type="button"
                disabled={step2Disabled}
                onClick={() => setShowAddItem((v) => !v)}
                style={{
                  background: "none",
                  border: "none",
                  color: step2Disabled ? "#94A3B8" : oystaTheme.colors.orange[600],
                  fontWeight: 700,
                  fontSize: "0.8rem",
                  cursor: step2Disabled ? "not-allowed" : "pointer",
                }}
              >
                + New Portioned Item
              </button>
            </div>

            {noSub2Stock && !isPassThroughItem && selectedSourceItem && (
              <div
                style={{
                  padding: "0.55rem 0.75rem",
                  borderRadius: "0.45rem",
                  backgroundColor: "#FFFBEB",
                  border: "1px solid #FDE68A",
                  color: "#92400E",
                  fontSize: "0.82rem",
                  fontWeight: 700,
                }}
              >
                Nothing of this item in Sub-store 2 yet. Move stock from Main Store (Step 1) and save first, then portion it here.
              </div>
            )}

            {showAddItem && !step2Disabled && (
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

            <div className="oysta-grid-2">
              <label style={{ display: "grid", gap: "0.25rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>Quantity to Portion ({activeUnitLabel})</span>
                  {hasSub2Stock && (
                    <button
                      type="button"
                      onClick={() => {
                        setSourceQty(
                          sub2UsableDec.div(activePortionFactor).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toString(),
                        );
                        setErrorMsg(null);
                      }}
                      style={{
                        background: "none",
                        border: "none",
                        color: oystaTheme.colors.orange[600],
                        fontSize: "0.76rem",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      Use all
                    </button>
                  )}
                </div>
                <input
                  value={sourceQty}
                  onChange={(e) => setSourceQty(e.target.value)}
                  disabled={step2Disabled}
                  required
                  inputMode="decimal"
                  placeholder="e.g. 1 or 4"
                  style={{
                    padding: "0.65rem",
                    border: "1px solid #CBD5E1",
                    borderRadius: "0.5rem",
                    backgroundColor: step2Disabled ? "#F1F5F9" : "#FFFFFF",
                    cursor: step2Disabled ? "not-allowed" : "text",
                  }}
                />
              </label>

              <label style={{ display: "grid", gap: "0.25rem" }}>
                <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>Unit / Pack</span>
                <SearchableSelect
                  value={sourcePackId}
                  onChange={setSourcePackId}
                  disabled={step2Disabled}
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
                    disabled={step2Disabled}
                    required
                    placeholder="e.g. 20 or 80"
                    style={{
                      padding: "0.65rem",
                      border: "1px solid #CBD5E1",
                      borderRadius: "0.5rem",
                      backgroundColor: step2Disabled ? "#F1F5F9" : "#FFFFFF",
                      cursor: step2Disabled ? "not-allowed" : "text",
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
                    disabled={step2Disabled}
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
                        disabled={step2Disabled}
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
                        disabled={step2Disabled}
                        required
                        placeholder="e.g. 20"
                        style={{
                          padding: "0.55rem",
                          border: "1px solid #CBD5E1",
                          borderRadius: "0.45rem",
                          backgroundColor: step2Disabled ? "#F1F5F9" : "#FFFFFF",
                          cursor: step2Disabled ? "not-allowed" : "text",
                        }}
                      />
                    </label>
                    <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
                      <span>Wt / portion (opt.)</span>
                      <input
                        inputMode="decimal"
                        value={row.weightPerPortionBase}
                        onChange={(e) => updateOutputRow(idx, { weightPerPortionBase: e.target.value })}
                        disabled={step2Disabled}
                        placeholder="Auto"
                        style={{
                          padding: "0.55rem",
                          border: "1px solid #CBD5E1",
                          borderRadius: "0.45rem",
                          backgroundColor: step2Disabled ? "#F1F5F9" : "#FFFFFF",
                          cursor: step2Disabled ? "not-allowed" : "text",
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => removeOutputRow(idx)}
                      disabled={step2Disabled || outputs.length <= 1}
                      style={{
                        padding: "0.55rem 0.7rem",
                        borderRadius: "0.45rem",
                        backgroundColor: "#FEE2E2",
                        color: "#991B1B",
                        border: "none",
                        fontWeight: 700,
                        cursor: step2Disabled || outputs.length <= 1 ? "not-allowed" : "pointer",
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div>
                  <button
                    type="button"
                    disabled={step2Disabled}
                    onClick={addOutputRow}
                    style={{
                      padding: "0.35rem 0.7rem",
                      borderRadius: "0.4rem",
                      backgroundColor: "#E2E8F0",
                      border: "none",
                      fontSize: "0.8rem",
                      fontWeight: 700,
                      cursor: step2Disabled ? "not-allowed" : "pointer",
                    }}
                  >
                    + Add Another Cut
                  </button>
                </div>
              </div>
            )}

            {/* Live Cost Preview */}
            {livePreview && !step2Disabled && (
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
                    {selectedSourceItem?.baseUnit} exceeds Sub-store 2 stock (
                    {fmtQtyCompact(sub2UsableDec.toString(), 4)} {selectedSourceItem?.baseUnit}).
                  </span>
                ) : (
                  <span>
                    Value allocated in Sub-store 2: {fmtGhs(livePreview.movedVal.toFixed(2))}
                    {livePreview.portionTotal > 0 && livePreview.costPerPortion
                      ? ` → ${fmtInt(livePreview.portionTotal)} portion(s) @ ${fmtUnitCost(livePreview.costPerPortion)} per portion`
                      : ""}
                    {livePreview.wasteVal.gt(0)
                      ? ` · Waste Loss: ${fmtGhs(livePreview.wasteVal.toFixed(2))}`
                      : " (no double counting)"}
                  </span>
                )}
              </div>
            )}

            {/* Optional Toggles */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
              <button
                type="button"
                disabled={step2Disabled}
                onClick={() => setMultiCutOpen((v) => !v)}
                style={{
                  padding: "0.35rem 0.75rem",
                  borderRadius: "999px",
                  border: multiCutOpen ? `1px solid ${oystaTheme.colors.navy[900]}` : "1px solid #CBD5E1",
                  backgroundColor: step2Disabled ? "#F1F5F9" : multiCutOpen ? "#EEF2FF" : "#FFFFFF",
                  color: step2Disabled ? "#94A3B8" : oystaTheme.colors.navy[900],
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  cursor: step2Disabled ? "not-allowed" : "pointer",
                }}
              >
                {multiCutOpen ? "− Hide multiple cuts" : "+ Split into multiple cuts"}
              </button>
              <button
                type="button"
                disabled={step2Disabled}
                onClick={() => setWasteOpen((v) => !v)}
                style={{
                  padding: "0.35rem 0.75rem",
                  borderRadius: "999px",
                  border: wasteOpen ? "1px solid #DC2626" : "1px solid #CBD5E1",
                  backgroundColor: step2Disabled ? "#F1F5F9" : wasteOpen ? "#FEF2F2" : "#FFFFFF",
                  color: step2Disabled ? "#94A3B8" : wasteOpen ? "#991B1B" : oystaTheme.colors.navy[900],
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  cursor: step2Disabled ? "not-allowed" : "pointer",
                }}
              >
                {wasteOpen ? "− Hide spoiled stock" : "+ Record spoiled stock"}
              </button>
              <button
                type="button"
                disabled={step2Disabled}
                onClick={() => setNotesOpen((v) => !v)}
                style={{
                  padding: "0.35rem 0.75rem",
                  borderRadius: "999px",
                  border: notesOpen ? `1px solid ${oystaTheme.colors.navy[900]}` : "1px solid #CBD5E1",
                  backgroundColor: step2Disabled ? "#F1F5F9" : notesOpen ? "#EEF2FF" : "#FFFFFF",
                  color: step2Disabled ? "#94A3B8" : oystaTheme.colors.navy[900],
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  cursor: step2Disabled ? "not-allowed" : "pointer",
                }}
              >
                {notesOpen ? "− Hide note" : "+ Add note"}
              </button>
            </div>

            {wasteOpen && !step2Disabled && (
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
                      disabled={step2Disabled}
                      placeholder="0"
                      style={{ padding: "0.5rem", border: "1px solid #FCA5A5", borderRadius: "0.4rem", backgroundColor: "#fff" }}
                    />
                  </label>
                  <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem" }}>
                    <span>Loss Type</span>
                    <SearchableSelect
                      value={wasteType}
                      disabled={step2Disabled}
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
                      disabled={step2Disabled}
                      placeholder="e.g. Rotten / damaged"
                      style={{ padding: "0.5rem", border: "1px solid #FCA5A5", borderRadius: "0.4rem", backgroundColor: "#fff" }}
                    />
                  </label>
                </div>
              </div>
            )}

            {notesOpen && !step2Disabled && (
              <label style={{ display: "grid", gap: "0.25rem" }}>
                <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>Notes (optional)</span>
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  disabled={step2Disabled}
                  placeholder="e.g. Portioned half box gizzard into 80 pieces"
                  style={{ padding: "0.6rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
              </label>
            )}

            <button
              type="submit"
              disabled={
                submitting ||
                step2Disabled ||
                !destinationLocationId ||
                !sourceItemId ||
                Boolean(livePreview?.exceedsStock)
              }
              style={{
                padding: "0.85rem",
                borderRadius: "0.5rem",
                backgroundColor: step2Disabled ? "#94A3B8" : oystaTheme.colors.orange[500],
                color: "#FFFFFF",
                fontWeight: 800,
                fontSize: "0.95rem",
                border: "none",
                cursor:
                  submitting ||
                  step2Disabled ||
                  !destinationLocationId ||
                  !sourceItemId ||
                  Boolean(livePreview?.exceedsStock)
                    ? "not-allowed"
                    : "pointer",
                opacity:
                  submitting ||
                  step2Disabled ||
                  !destinationLocationId ||
                  !sourceItemId ||
                  Boolean(livePreview?.exceedsStock)
                    ? 0.65
                    : 1,
              }}
            >
              {submitting
                ? "Saving portioning..."
                : isPassThroughItem
                  ? "Blocked: Pass-Through Item (1 → 3 Only)"
                  : noSub2Stock
                    ? "Move Stock to Sub-store 2 First"
                    : "Save Portioning in Sub-store 2"}
            </button>

            {statusMsg && <p style={{ margin: 0, color: oystaTheme.colors.status.ok, fontWeight: 700 }}>{statusMsg}</p>}
            {errorMsg && <p style={{ margin: 0, color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{errorMsg}</p>}
          </form>
        </div>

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
                Recent Portioning History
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
                  <th style={{ padding: "0.65rem 0.7rem" }}>Store / Route</th>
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
                    const sameStore = row.sourceLocationCode === row.destinationLocationCode;
                    return (
                      <tr key={row.id} style={{ borderTop: "1px solid #E2E8F0", verticalAlign: "top" }}>
                        <td style={{ padding: "0.65rem 0.7rem", whiteSpace: "nowrap" }}>
                          <div style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>{row.businessDate}</div>
                          {timeText && <div style={{ fontSize: "0.74rem", color: "#64748B" }}>{timeText}</div>}
                        </td>
                        <td style={{ padding: "0.65rem 0.7rem" }}>
                          {sameStore ? (
                            <>
                              <div style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>{row.destinationLocationName}</div>
                              <div style={{ fontSize: "0.74rem", color: "#64748B" }}>{row.destinationLocationCode}</div>
                            </>
                          ) : (
                            <>
                              <div style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>
                                {row.sourceLocationName} → {row.destinationLocationName}
                              </div>
                              <div style={{ fontSize: "0.74rem", color: "#64748B" }}>
                                {row.sourceLocationCode} → {row.destinationLocationCode}
                              </div>
                            </>
                          )}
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
