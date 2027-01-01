"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  getCompatibleInputUnits,
  getDefaultInputUnitValue,
  toBaseQuantity,
} from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { LocationPicker, pickDefaultLocation } from "../../../components/LocationPicker";
import { Modal } from "../../../components/Modal";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { QuickAddItemForm, type CreatedItemOption } from "../../../components/QuickAddItemForm";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { useRealtimeRefresh } from "../../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken, getStoredUser } from "../../../lib/auth-client";
import { fmtGhs, fmtInt, fmtQtyCompact } from "../../../lib/format";

interface LocationOption {
  id: string;
  code: string;
  name: string;
  stockStage?: string;
  locationType?: string;
}

interface ItemOption {
  id: string;
  code: string;
  name: string;
  baseUnit: string;
}

interface RequisitionLineDto {
  id: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit?: string;
  handlingMode?: string;
  unitCostGhs?: string | null;
  requestedQty: string;
  unit: string;
  sub1Qty?: string;
  sub2Qty?: string;
  destQty?: string;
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
  requestedById?: string;
  requestedByName?: string | null;
  escalatedAt?: string | null;
  escalationMessage?: string | null;
  escalationResolved?: boolean;
  createdAt: string;
  lines: RequisitionLineDto[];
}

function getLineReadiness(line: RequisitionLineDto): {
  status: "READY" | "NEEDS_PORTIONING" | "NEEDS_RESTOCK";
  shortageQty: number;
  isProcessed: boolean;
} {
  const reqQty = Number(line.requestedQty) || 0;
  const sub1 = Number(line.sub1Qty ?? 0);
  const sub2 = Number(line.sub2Qty ?? 0);
  const isProcessed = line.handlingMode === "PROCESSED";

  if (isProcessed) {
    if (sub2 >= reqQty) {
      return { status: "READY", shortageQty: 0, isProcessed: true };
    }
    const shortfallFromSub2 = Math.max(0, reqQty - sub2);
    if (sub1 >= shortfallFromSub2 && sub1 > 0) {
      return { status: "NEEDS_PORTIONING", shortageQty: shortfallFromSub2, isProcessed: true };
    }
    return {
      status: "NEEDS_RESTOCK",
      shortageQty: Math.max(0, reqQty - sub2 - sub1),
      isProcessed: true,
    };
  }

  if (sub1 >= reqQty) {
    return { status: "READY", shortageQty: 0, isProcessed: false };
  }
  return { status: "NEEDS_RESTOCK", shortageQty: Math.max(0, reqQty - sub1), isProcessed: false };
}

function getRequisitionReadiness(req: RequisitionDto): "FULFILLED" | "READY" | "NEEDS_PORTIONING" | "NEEDS_RESTOCK" {
  if (req.status !== "SUBMITTED" && req.status !== "APPROVED") {
    return "FULFILLED";
  }
  let sawPortion = false;
  for (const line of req.lines) {
    const r = getLineReadiness(line);
    if (r.status === "NEEDS_RESTOCK") return "NEEDS_RESTOCK";
    if (r.status === "NEEDS_PORTIONING") sawPortion = true;
  }
  return sawPortion ? "NEEDS_PORTIONING" : "READY";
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
  const [canReceive, setCanReceive] = useState(false);
  const [canSubmitRequest, setCanSubmitRequest] = useState(true);
  const [isPureStorekeeper, setIsPureStorekeeper] = useState(false);
  const [escalationLabel, setEscalationLabel] = useState("CEO / COO");
  const [showNewForm, setShowNewForm] = useState(true);
  const [statusFilter, setStatusFilter] = useState<"PENDING" | "FULFILLED" | "ALL">("ALL");
  const [highlightReqId, setHighlightReqId] = useState<string | null>(null);
  const scrolledRef = useRef<string | null>(null);
  const [reqPage, setReqPage] = useState(1);
  const [reqPageSize, setReqPageSize] = useState(10);

  // Escalate unavailable stock modal state
  const [escalateTarget, setEscalateTarget] = useState<{
    req: RequisitionDto;
    shortLines: RequisitionLineDto[];
    note: string;
  } | null>(null);
  const [escalating, setEscalating] = useState(false);
  const [escalateErr, setEscalateErr] = useState<string | null>(null);

  // Quick Receive Stock (GRN) modal state
  const [receiveTarget, setReceiveTarget] = useState<{
    reqNumber: string;
    line: RequisitionLineDto;
    locationId: string;
    qty: string;
    unitCost: string;
    deliveryNoteRef: string;
    hasAutoCost: boolean;
  } | null>(null);
  const [receiving, setReceiving] = useState(false);
  const [receiveErr, setReceiveErr] = useState<string | null>(null);

  const isStorekeeperFlow = canFulfill || canReceive || !canSubmitRequest;

  const loadData = useCallback(async (silent = false) => {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    const headers = { Authorization: `Bearer ${token}` };

    try {
      const [locRes, itemRes, reqRes, escRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/masters/locations`, { headers }),
        fetch(`${getApiUrl()}/api/v1/masters/items`, { headers }),
        fetch(`${getApiUrl()}/api/v1/inventory/requisitions`, { headers }),
        fetch(`${getApiUrl()}/api/v1/inventory/escalation-targets`, { headers }),
      ]);

      if (escRes.ok) {
        const d = (await escRes.json()) as {
          recipientRoleNames?: string[];
          recipientRoleCodes?: string[];
        };
        const labels =
          d.recipientRoleCodes && d.recipientRoleCodes.length > 0
            ? d.recipientRoleCodes
            : d.recipientRoleNames && d.recipientRoleNames.length > 0
              ? d.recipientRoleNames
              : [];
        if (labels.length > 0) {
          setEscalationLabel(labels.join(" / "));
        }
      }

      if (locRes.ok) {
        const d = (await locRes.json()) as { locations?: LocationOption[] };
        const locs = d.locations ?? [];
        setLocations(locs);
        if (locs.length > 0) {
          const defaultReqLoc = pickDefaultLocation(locs, "SUB_STORE_3_OPERATING");
          const defaultSrcLoc = pickDefaultLocation(locs, "SUB_STORE_1_BULK", "CENTRAL-STORE");
          if (defaultReqLoc) setLocationId((prev) => prev || defaultReqLoc.id);
          if (defaultSrcLoc) setSourceLocationId((prev) => prev || defaultSrcLoc.id);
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

  useRealtimeRefresh(["inventory", "stock", "exceptions", "dashboard"], () => loadData(true));

  useEffect(() => {
    const user = getStoredUser();
    const roles = user?.roles ?? [];
    const isAdminOrAll =
      roles.includes("ADMIN") || Boolean(user?.permissions.includes("*"));
    const hasTransferPerm = isAdminOrAll || Boolean(user?.permissions.includes("transfers:create"));
    const hasReceivePerm = isAdminOrAll || Boolean(user?.permissions.includes("receipts:create"));
    const isOutletRequester = roles.some((r) =>
      ["ADMIN", "CHEF", "CASHIER", "BAR_ATTENDANT", "OUTLET_SUPERVISOR", "HOUSEKEEPING"].includes(r),
    );
    const pureSk = roles.includes("STOREKEEPER") && !isOutletRequester;
    const isMgmtReviewer =
      !isOutletRequester &&
      roles.some((r) => ["CEO", "COO", "FINANCE", "PROCUREMENT", "AUDITOR"].includes(r));

    setCanFulfill(hasTransferPerm);
    setCanReceive(hasReceivePerm);
    setIsPureStorekeeper(pureSk);
    setCanSubmitRequest(!pureSk && !isMgmtReviewer);

    if (hasTransferPerm || hasReceivePerm || pureSk || isMgmtReviewer) {
      setShowNewForm(false);
      setStatusFilter("PENDING");
    }

    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const reqParam = params.get("req");
      if (reqParam) {
        setHighlightReqId(reqParam);
        setStatusFilter("ALL");
      }
    }

    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!highlightReqId || loading || scrolledRef.current === highlightReqId) return;
    const el = document.getElementById(`req-card-${highlightReqId}`);
    if (el) {
      scrolledRef.current = highlightReqId;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightReqId, loading, requisitions]);

  const counts = useMemo(() => {
    let pending = 0;
    let fulfilled = 0;
    for (const r of requisitions) {
      if (r.status === "SUBMITTED" || r.status === "APPROVED") pending++;
      else fulfilled++;
    }
    return { pending, fulfilled, all: requisitions.length };
  }, [requisitions]);

  const filteredRequisitions = useMemo(() => {
    if (statusFilter === "PENDING") {
      return requisitions.filter((r) => r.status === "SUBMITTED" || r.status === "APPROVED");
    }
    if (statusFilter === "FULFILLED") {
      return requisitions.filter((r) => r.status !== "SUBMITTED" && r.status !== "APPROVED");
    }
    return requisitions;
  }, [requisitions, statusFilter]);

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

      setStatusMsg(`Submitted request ${data.requisitionNumber}. Storekeeper has been notified.`);
      setRequestedQty("");
      setReason("");
      if (isStorekeeperFlow) setShowNewForm(false);
      await loadData(true);
    } catch {
      setErrorMsg("Network error while submitting request.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFulfill(req: RequisitionDto) {
    setStatusMsg(null);
    setErrorMsg(null);
    const token = getStoredToken();
    if (!token || !sourceLocationId) {
      setErrorMsg("Please select a source store location to issue from.");
      return;
    }

    setFulfillingId(req.id);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/inventory/requisitions/${req.id}/fulfill`, {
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

      setStatusMsg(
        `Issued & recorded stock for ${req.requisitionNumber} to ${req.locationName} (${data.transferNumber ?? "posted"}). Notification resolved.`,
      );
      await loadData(true);
    } catch {
      setErrorMsg("Network error while issuing stock.");
    } finally {
      setFulfillingId(null);
    }
  }

  async function handleEscalateSubmit(e: FormEvent) {
    e.preventDefault();
    if (!escalateTarget) return;
    const token = getStoredToken();
    if (!token) return;
    setEscalateErr(null);
    setEscalating(true);
    try {
      const res = await fetch(
        `${getApiUrl()}/api/v1/inventory/requisitions/${escalateTarget.req.id}/escalate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            itemIds: escalateTarget.shortLines.map((l) => l.itemId),
            note: escalateTarget.note.trim() || undefined,
          }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        recipientRoleCodes?: string[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setEscalateErr(body.error?.message ?? "Failed to report unavailable stock.");
        return;
      }
      const who =
        body.recipientRoleCodes && body.recipientRoleCodes.length > 0
          ? body.recipientRoleCodes.join(" / ")
          : escalationLabel;
      setStatusMsg(
        `Reported unavailable stock for ${escalateTarget.req.requisitionNumber} to ${who}. They have been notified immediately.`,
      );
      setEscalateTarget(null);
      await loadData(true);
    } catch {
      setEscalateErr("Network error while reporting unavailable stock.");
    } finally {
      setEscalating(false);
    }
  }

  function openQuickReceive(req: RequisitionDto, line: RequisitionLineDto, shortageQty: number) {
    const defaultMain = pickDefaultLocation(locations, "SUB_STORE_1_BULK", "CENTRAL-STORE");
    const targetLoc = defaultMain?.id ?? sourceLocationId ?? locations[0]?.id ?? "";
    const suggestedQty =
      shortageQty > 0
        ? line.baseUnit === "PIECE"
          ? String(Math.max(1, Math.ceil(shortageQty)))
          : Number(shortageQty.toFixed(2)).toString()
        : line.requestedQty;
    const autoCost = line.unitCostGhs ? Number(line.unitCostGhs) : 0;
    const hasAutoCost = Boolean(line.unitCostGhs) && Number.isFinite(autoCost) && autoCost > 0;

    setReceiveErr(null);
    setReceiveTarget({
      reqNumber: req.requisitionNumber,
      line,
      locationId: targetLoc,
      qty: suggestedQty,
      unitCost: hasAutoCost ? autoCost.toString() : "",
      deliveryNoteRef: `RESTOCK-${req.requisitionNumber}`,
      hasAutoCost,
    });
  }

  async function handleQuickReceiveSubmit(e: FormEvent) {
    e.preventDefault();
    if (!receiveTarget) return;
    setReceiveErr(null);
    const qtyNum = Number(receiveTarget.qty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setReceiveErr("Accepted quantity must be greater than 0.");
      return;
    }
    if (!receiveTarget.locationId) {
      setReceiveErr("Select the Main Store location to receive into.");
      return;
    }
    const token = getStoredToken();
    if (!token) return;

    setReceiving(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/receipts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          businessDate: new Date().toISOString().slice(0, 10),
          locationId: receiveTarget.locationId,
          deliveryNoteRef: receiveTarget.deliveryNoteRef.trim() || undefined,
          lines: [
            {
              itemId: receiveTarget.line.itemId,
              acceptedQty: receiveTarget.qty.trim(),
              ...(receiveTarget.unitCost.trim() ? { unitCost: receiveTarget.unitCost.trim() } : {}),
            },
          ],
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        grnNumber?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setReceiveErr(body.error?.message ?? "Failed to record goods receipt.");
        return;
      }

      setStatusMsg(
        `Received ${receiveTarget.qty} ${receiveTarget.line.baseUnit ?? receiveTarget.line.unit} of ${receiveTarget.line.itemName} into Main Store${body.grnNumber ? ` (${body.grnNumber})` : ""}. You can now issue stock!`,
      );
      setReceiveTarget(null);
      await loadData(true);
    } catch {
      setReceiveErr("Network error while recording stock receipt.");
    } finally {
      setReceiving(false);
    }
  }

  const requestFormCard = (
    <form
      onSubmit={handleSubmit}
      style={{ backgroundColor: "#fff", padding: "1.25rem", borderRadius: "0.85rem", border: "1px solid #E2E8F0", display: "grid", gap: "0.9rem" }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.15rem", fontWeight: 800 }}>
          Request Items from Store (Kitchen / Outlet Requisition)
        </h2>
        {isStorekeeperFlow && (
          <button
            type="button"
            onClick={() => setShowNewForm(false)}
            style={{
              padding: "0.3rem 0.7rem",
              borderRadius: "0.4rem",
              border: "1px solid #CBD5E1",
              backgroundColor: "#F8FAFC",
              color: "#475569",
              fontSize: "0.78rem",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Hide Form
          </button>
        )}
      </div>

      <LocationPicker
        label="Requesting Location"
        locations={locations}
        value={locationId}
        onChange={setLocationId}
        required
      />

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
    </form>
  );

  const requestsWorkbenchSection = (
    <section
      style={{
        backgroundColor: "#fff",
        padding: "1.25rem",
        borderRadius: "0.85rem",
        border: "1px solid #E2E8F0",
        display: "grid",
        gap: "0.95rem",
      }}
    >
      <div className="oysta-page-header">
        <div>
          <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 800 }}>
            {isStorekeeperFlow ? "Incoming Stock Requests & Restock Queue" : `Recent Stock Requests (${fmtInt(requisitions.length)})`}
          </h2>
          <p style={{ margin: "0.2rem 0 0", fontSize: "0.84rem", color: "#64748B" }}>
            {isPureStorekeeper
              ? `Main Store receives, stocks, and issues requested items only. If an item is unavailable in Main Store, report it directly to ${escalationLabel}.`
              : isStorekeeperFlow
                ? "Receive any missing items into Main Store (GRN), portion if needed, report shortages to management, and issue stock."
                : "Track the status of your stock requests sent to Central Stores."}
          </p>
        </div>

        <div className="oysta-page-header-actions">
          {canSubmitRequest && isStorekeeperFlow && !showNewForm && (
            <button
              type="button"
              onClick={() => setShowNewForm(true)}
              style={{
                padding: "0.5rem 0.9rem",
                borderRadius: "0.5rem",
                backgroundColor: oystaTheme.colors.orange[500],
                color: "#FFFFFF",
                fontWeight: 700,
                fontSize: "0.82rem",
                border: "none",
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              + New Stock Request
            </button>
          )}
        </div>
      </div>

      {/* Filter Pills + Source Location Picker */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
        <div
          className="oysta-pill-strip"
          role="group"
          aria-label="Filter stock requests by status"
          style={{ alignItems: "center" }}
        >
          {(
            [
              { key: "PENDING", label: `Pending (${fmtInt(counts.pending)})` },
              { key: "FULFILLED", label: `Fulfilled (${fmtInt(counts.fulfilled)})` },
              { key: "ALL", label: `All (${fmtInt(counts.all)})` },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.key);
                  setReqPage(1);
                }}
                style={{
                  padding: "0.42rem 0.85rem",
                  borderRadius: "999px",
                  border: active ? "1px solid transparent" : "1px solid #CBD5E1",
                  backgroundColor: active
                    ? tab.key === "PENDING" && counts.pending > 0
                      ? "#DC2626"
                      : oystaTheme.colors.navy[900]
                    : "#F8FAFC",
                  color: active ? "#FFFFFF" : "#334155",
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {canFulfill && locations.length > 0 && (
          <div style={{ minWidth: 0, flex: "1 1 240px", maxWidth: "460px", width: "100%" }}>
            <LocationPicker
              label="Issue From"
              locations={locations}
              value={sourceLocationId}
              onChange={setSourceLocationId}
              layout="row"
            />
          </div>
        )}
      </div>

      {loading ? (
        <PageLoader label="Loading stock requests & live store balances..." />
      ) : filteredRequisitions.length === 0 ? (
        <div
          style={{
            padding: "2rem 1rem",
            textAlign: "center",
            border: "1px dashed #CBD5E1",
            borderRadius: "0.7rem",
            color: "#64748B",
            fontSize: "0.88rem",
          }}
        >
          {statusFilter === "PENDING"
            ? "All caught up — no pending stock requests right now."
            : "No stock requests match this filter."}
        </div>
      ) : (
        <div style={{ display: "grid", gap: "0.85rem" }}>
          {filteredRequisitions
            .slice((reqPage - 1) * reqPageSize, reqPage * reqPageSize)
            .map((r) => {
              const readiness = getRequisitionReadiness(r);
              const isHighlighted = highlightReqId === r.id;
              const isPending = r.status === "SUBMITTED" || r.status === "APPROVED";

              const badgeStyle =
                readiness === "FULFILLED"
                  ? { bg: "#DCFCE7", fg: "#166534", label: "FULFILLED & ISSUED" }
                  : readiness === "READY"
                    ? { bg: "#ECFDF5", fg: "#047857", label: "READY TO ISSUE" }
                    : readiness === "NEEDS_PORTIONING"
                      ? { bg: "#FEF3C7", fg: "#92400E", label: "NEEDS PORTIONING (1→2)" }
                      : { bg: "#FEE2E2", fg: "#991B1B", label: "NEEDS STOCKING" };

              return (
                <article
                  key={r.id}
                  id={`req-card-${r.id}`}
                  style={{
                    border: isHighlighted
                      ? `2px solid ${oystaTheme.colors.orange[500]}`
                      : readiness === "NEEDS_RESTOCK"
                        ? "1px solid #FCA5A5"
                        : "1px solid #E2E8F0",
                    borderRadius: "0.75rem",
                    backgroundColor: isHighlighted ? "#FFFDF5" : "#FFFFFF",
                    overflow: "hidden",
                    display: "grid",
                    boxShadow: isHighlighted ? "0 8px 20px rgba(216,144,64,0.16)" : "none",
                  }}
                >
                  {/* Card Header */}
                  <div
                    style={{
                      padding: "0.75rem 0.95rem",
                      backgroundColor: "#F8FAFC",
                      borderBottom: "1px solid #E2E8F0",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "0.5rem",
                    }}
                  >
                    <div style={{ display: "grid", gap: "0.18rem" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                        <span style={{ fontFamily: "monospace", fontWeight: 800, fontSize: "0.88rem", color: oystaTheme.colors.navy[900] }}>
                          {r.requisitionNumber}
                        </span>
                        <span style={{ fontWeight: 700, fontSize: "0.88rem", color: oystaTheme.colors.navy[900] }}>
                          → {r.locationName}
                        </span>
                        <span
                          style={{
                            padding: "0.14rem 0.5rem",
                            borderRadius: "999px",
                            fontSize: "0.66rem",
                            fontWeight: 800,
                            backgroundColor: badgeStyle.bg,
                            color: badgeStyle.fg,
                          }}
                        >
                          {badgeStyle.label}
                        </span>
                        {r.escalatedAt && !r.escalationResolved && (
                          <span
                            style={{
                              padding: "0.14rem 0.5rem",
                              borderRadius: "999px",
                              fontSize: "0.64rem",
                              fontWeight: 800,
                              backgroundColor: "#7F1D1D",
                              color: "#FFFFFF",
                            }}
                          >
                            REPORTED TO {escalationLabel}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: "0.76rem", color: "#64748B" }}>
                        Needed by <strong>{r.neededByDate}</strong>
                        {r.requestedByName ? (
                          <>
                            {" · "}Requested by <strong>{r.requestedByName}</strong>
                          </>
                        ) : null}
                        {r.reason ? ` · Note: ${r.reason}` : ""}
                      </div>
                    </div>

                    <span style={{ fontSize: "0.72rem", color: "#94A3B8", whiteSpace: "nowrap" }}>
                      {new Date(r.createdAt).toLocaleString([], {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>

                  {/* Per-item stock readiness list */}
                  <div style={{ padding: "0.75rem 0.95rem", display: "grid", gap: "0.5rem" }}>
                    {r.lines.map((line) => {
                      const lr = getLineReadiness(line);
                      return (
                        <div
                          key={line.id}
                          style={{
                            padding: "0.6rem 0.75rem",
                            borderRadius: "0.55rem",
                            backgroundColor:
                              !isPending
                                ? "#F8FAFC"
                                : lr.status === "NEEDS_RESTOCK"
                                  ? "#FEF2F2"
                                  : lr.status === "NEEDS_PORTIONING"
                                    ? "#FFFBEB"
                                    : "#F0FDF4",
                            border: `1px solid ${
                              !isPending
                                ? "#E2E8F0"
                                : lr.status === "NEEDS_RESTOCK"
                                  ? "#FECACA"
                                  : lr.status === "NEEDS_PORTIONING"
                                    ? "#FCD34D"
                                    : "#BBF7D0"
                            }`,
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: "0.6rem",
                          }}
                        >
                          <div style={{ display: "grid", gap: "0.22rem", minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                              <strong style={{ fontSize: "0.86rem", color: oystaTheme.colors.navy[900] }}>
                                {line.itemName}
                              </strong>
                              {line.itemCode && (
                                <span style={{ fontSize: "0.72rem", color: "#64748B", fontFamily: "monospace" }}>
                                  ({line.itemCode})
                                </span>
                              )}
                              <span
                                style={{
                                  fontSize: "0.64rem",
                                  fontWeight: 700,
                                  padding: "0.08rem 0.42rem",
                                  borderRadius: "999px",
                                  backgroundColor: lr.isProcessed ? "#FEF3C7" : "#EEF2FF",
                                  color: lr.isProcessed ? "#92400E" : oystaTheme.colors.navy[800],
                                }}
                              >
                                {lr.isProcessed ? "1→2→3 Processed" : "1→3 Pass-Through"}
                              </span>
                            </div>
                            <div style={{ fontSize: "0.76rem", color: "#475569", display: "flex", flexWrap: "wrap", gap: "0.55rem" }}>
                              <span>
                                Requested: <strong>{fmtQtyCompact(line.requestedQty)} {line.unit}</strong>
                              </span>
                              <span>·</span>
                              <span>
                                Main Store: <strong>{fmtQtyCompact(line.sub1Qty ?? "0")}</strong>
                              </span>
                              <span>·</span>
                              <span>
                                Sub-store 2: <strong>{fmtQtyCompact(line.sub2Qty ?? "0")}</strong>
                              </span>
                              <span>·</span>
                              <span>
                                {r.locationCode || "Dest"}: <strong>{fmtQtyCompact(line.destQty ?? "0")}</strong>
                              </span>
                            </div>
                          </div>

                          {isPending && (
                            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                              {lr.status === "READY" ? (
                                <span
                                  style={{
                                    padding: "0.22rem 0.6rem",
                                    borderRadius: "999px",
                                    fontSize: "0.7rem",
                                    fontWeight: 800,
                                    backgroundColor: "#DCFCE7",
                                    color: "#166534",
                                  }}
                                >
                                  Ready
                                </span>
                              ) : lr.status === "NEEDS_PORTIONING" ? (
                                <>
                                  <span
                                    style={{
                                      padding: "0.22rem 0.55rem",
                                      borderRadius: "999px",
                                      fontSize: "0.68rem",
                                      fontWeight: 800,
                                      backgroundColor: "#FEF3C7",
                                      color: "#92400E",
                                    }}
                                  >
                                    Portion {fmtQtyCompact(lr.shortageQty)} more
                                  </span>
                                  <Link
                                    href="/ops/portioning"
                                    style={{
                                      padding: "0.36rem 0.7rem",
                                      borderRadius: "0.42rem",
                                      backgroundColor: "#D97706",
                                      color: "#FFFFFF",
                                      fontSize: "0.74rem",
                                      fontWeight: 800,
                                      textDecoration: "none",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    Portion in Sub-store 2 →
                                  </Link>
                                </>
                              ) : (
                                <>
                                  <span
                                    style={{
                                      padding: "0.22rem 0.55rem",
                                      borderRadius: "999px",
                                      fontSize: "0.68rem",
                                      fontWeight: 800,
                                      backgroundColor: "#FEE2E2",
                                      color: "#991B1B",
                                    }}
                                  >
                                    Short {fmtQtyCompact(lr.shortageQty)} {line.unit}
                                  </span>
                                  {canReceive && (
                                    <button
                                      type="button"
                                      onClick={() => openQuickReceive(r, line, lr.shortageQty)}
                                      style={{
                                        padding: "0.38rem 0.72rem",
                                        borderRadius: "0.42rem",
                                        border: "1px solid #DC2626",
                                        backgroundColor: "#FFFFFF",
                                        color: "#991B1B",
                                        fontSize: "0.74rem",
                                        fontWeight: 800,
                                        cursor: "pointer",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      + Receive Stock (GRN)
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Card Footer */}
                  {canFulfill && isPending && (
                    <div
                      style={{
                        padding: "0.7rem 0.95rem",
                        backgroundColor: "#F8FAFC",
                        borderTop: "1px solid #E2E8F0",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "0.5rem",
                      }}
                    >
                      <span style={{ fontSize: "0.75rem", color: "#64748B" }}>
                        {readiness === "READY"
                          ? "All items have enough stock and are ready to be issued."
                          : r.escalatedAt && !r.escalationResolved
                            ? `Reported to ${escalationLabel} on ${new Date(r.escalatedAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}.`
                            : `Missing stock? Receive a GRN above or report unavailable items to ${escalationLabel}.`}
                      </span>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                        {readiness === "NEEDS_RESTOCK" && (
                          <button
                            type="button"
                            onClick={() => {
                              const shortLines = r.lines.filter(
                                (l) => getLineReadiness(l).status === "NEEDS_RESTOCK",
                              );
                              setEscalateErr(null);
                              setEscalateTarget({
                                req: r,
                                shortLines: shortLines.length > 0 ? shortLines : r.lines,
                                note: "",
                              });
                            }}
                            style={{
                              padding: "0.52rem 0.95rem",
                              borderRadius: "0.5rem",
                              border: "1px solid #DC2626",
                              backgroundColor: "#FEF2F2",
                              color: "#991B1B",
                              fontWeight: 800,
                              fontSize: "0.8rem",
                              cursor: "pointer",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {r.escalatedAt && !r.escalationResolved
                              ? `Notify ${escalationLabel} Again`
                              : `Report Unavailable to ${escalationLabel}`}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={fulfillingId === r.id}
                          onClick={() => void handleFulfill(r)}
                          style={{
                            padding: "0.52rem 1rem",
                            borderRadius: "0.5rem",
                            backgroundColor: readiness === "READY" ? oystaTheme.colors.navy[900] : "#475569",
                            color: "#fff",
                            fontWeight: 700,
                            fontSize: "0.82rem",
                            border: "none",
                            cursor: fulfillingId === r.id ? "wait" : "pointer",
                            opacity: fulfillingId === r.id ? 0.65 : 1,
                          }}
                        >
                          {fulfillingId === r.id
                            ? "Issuing & Recording..."
                            : `Issue & Record Stock to ${r.locationName}`}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
        </div>
      )}

      {filteredRequisitions.length > 0 && (
        <Pagination
          totalItems={filteredRequisitions.length}
          page={reqPage}
          pageSize={reqPageSize}
          onPageChange={setReqPage}
          onPageSizeChange={setReqPageSize}
        />
      )}
    </section>
  );

  return (
    <AuthGuard>
      <div style={{ display: "grid", gap: "1.2rem" }}>
        {statusMsg && (
          <div
            role="status"
            style={{
              padding: "0.78rem 1rem",
              borderRadius: "0.65rem",
              backgroundColor: "#ECFDF5",
              border: "1px solid #86EFAC",
              color: "#166534",
              fontWeight: 600,
              fontSize: "0.86rem",
            }}
          >
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div
            role="alert"
            style={{
              padding: "0.78rem 1rem",
              borderRadius: "0.65rem",
              backgroundColor: "#FEF2F2",
              border: "1px solid #FCA5A5",
              color: "#991B1B",
              fontWeight: 600,
              fontSize: "0.86rem",
            }}
          >
            {errorMsg}
          </div>
        )}

        {isStorekeeperFlow ? (
          <>
            {requestsWorkbenchSection}
            {canSubmitRequest && showNewForm && requestFormCard}
          </>
        ) : (
          <>
            {canSubmitRequest && requestFormCard}
            {requestsWorkbenchSection}
          </>
        )}

        {/* Report Unavailable Stock to Management Modal */}
        <Modal
          open={Boolean(escalateTarget)}
          onClose={() => {
            if (!escalating) setEscalateTarget(null);
          }}
          disableClose={escalating}
          maxWidth="480px"
          ariaLabel="Report unavailable stock to management"
        >
          {escalateTarget && (
            <form onSubmit={handleEscalateSubmit} style={{ display: "grid", border: "none", boxShadow: "none" }}>
              <div
                style={{
                  backgroundColor: "#7F1D1D",
                  color: "#FFFFFF",
                  padding: "0.95rem 1.15rem",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.5rem",
                }}
              >
                <div>
                  <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 800 }}>
                    Report Unavailable to {escalationLabel}
                  </h3>
                  <div style={{ fontSize: "0.74rem", color: "#FECACA" }}>
                    {escalateTarget.req.requisitionNumber} · {escalateTarget.req.locationName}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={escalating}
                  aria-label="Close modal"
                  onClick={() => setEscalateTarget(null)}
                  style={{
                    width: "30px",
                    height: "30px",
                    borderRadius: "999px",
                    border: "1px solid rgba(255,255,255,0.28)",
                    backgroundColor: "rgba(255,255,255,0.1)",
                    color: "#FFFFFF",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  ×
                </button>
              </div>

              <div style={{ padding: "1.05rem 1.15rem", display: "grid", gap: "0.8rem" }}>
                <div style={{ fontSize: "0.82rem", color: "#475569", lineHeight: 1.4 }}>
                  Send an urgent notification &amp; SMS to <strong>{escalationLabel}</strong> so these unavailable item(s) can be procured and stocked in Main Store:
                </div>

                <div style={{ display: "grid", gap: "0.35rem" }}>
                  {escalateTarget.shortLines.map((l) => (
                    <div
                      key={l.id}
                      style={{
                        padding: "0.5rem 0.7rem",
                        borderRadius: "0.45rem",
                        backgroundColor: "#FEF2F2",
                        border: "1px solid #FECACA",
                        fontSize: "0.8rem",
                        color: "#7F1D1D",
                        fontWeight: 700,
                      }}
                    >
                      {l.itemName} — need {fmtQtyCompact(l.requestedQty)} {l.unit} (Main Store: {fmtQtyCompact(l.sub1Qty ?? "0")})
                    </div>
                  ))}
                </div>

                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Note for {escalationLabel} (Optional)</span>
                  <textarea
                    rows={3}
                    value={escalateTarget.note}
                    onChange={(e) =>
                      setEscalateTarget((prev) =>
                        prev ? { ...prev, note: e.target.value } : prev,
                      )
                    }
                    placeholder="e.g. Regular supplier is out of stock — urgent purchase needed before dinner service."
                    style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem", resize: "vertical" }}
                  />
                </label>

                {escalateErr && (
                  <div
                    role="alert"
                    style={{
                      padding: "0.55rem 0.75rem",
                      borderRadius: "0.45rem",
                      backgroundColor: "#FEF2F2",
                      border: "1px solid #FCA5A5",
                      color: "#991B1B",
                      fontSize: "0.8rem",
                      fontWeight: 600,
                    }}
                  >
                    {escalateErr}
                  </div>
                )}
              </div>

              <div
                style={{
                  padding: "0.8rem 1.15rem",
                  backgroundColor: "#F8FAFC",
                  borderTop: "1px solid #E2E8F0",
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: "0.55rem",
                }}
              >
                <button
                  type="button"
                  disabled={escalating}
                  onClick={() => setEscalateTarget(null)}
                  style={{
                    padding: "0.5rem 0.9rem",
                    borderRadius: "0.45rem",
                    border: "1px solid #CBD5E1",
                    backgroundColor: "#FFFFFF",
                    color: "#334155",
                    fontSize: "0.82rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={escalating}
                  style={{
                    padding: "0.5rem 1.05rem",
                    borderRadius: "0.45rem",
                    border: "none",
                    backgroundColor: "#DC2626",
                    color: "#FFFFFF",
                    fontSize: "0.82rem",
                    fontWeight: 800,
                    cursor: escalating ? "wait" : "pointer",
                  }}
                >
                  {escalating ? "Sending Alert..." : `Send Urgent Alert to ${escalationLabel}`}
                </button>
              </div>
            </form>
          )}
        </Modal>

        {/* Quick Receive Stock (GRN) Modal */}
        <Modal
          open={Boolean(receiveTarget)}
          onClose={() => {
            if (!receiving) setReceiveTarget(null);
          }}
          disableClose={receiving}
          maxWidth="480px"
          ariaLabel="Receive stock into Main Store"
        >
          {receiveTarget && (
            <form onSubmit={handleQuickReceiveSubmit} style={{ display: "grid", border: "none", boxShadow: "none" }}>
              <div
                style={{
                  backgroundColor: oystaTheme.colors.navy[900],
                  color: "#FFFFFF",
                  padding: "0.95rem 1.15rem",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.5rem",
                }}
              >
                <div>
                  <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 800 }}>
                    Receive Stock (GRN)
                  </h3>
                  <div style={{ fontSize: "0.74rem", color: "#CBD5E1" }}>
                    For {receiveTarget.reqNumber} · {receiveTarget.line.itemName}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={receiving}
                  aria-label="Close modal"
                  onClick={() => setReceiveTarget(null)}
                  style={{
                    width: "30px",
                    height: "30px",
                    borderRadius: "999px",
                    border: "1px solid rgba(255,255,255,0.24)",
                    backgroundColor: "rgba(255,255,255,0.08)",
                    color: "#FFFFFF",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  ×
                </button>
              </div>

              <div style={{ padding: "1.05rem 1.15rem", display: "grid", gap: "0.8rem" }}>
                <LocationPicker
                  label="Receive Into (Main Store)"
                  locations={locations}
                  value={receiveTarget.locationId}
                  onChange={(val) =>
                    setReceiveTarget((prev) => (prev ? { ...prev, locationId: val } : prev))
                  }
                  required
                />

                <div className="oysta-grid-2">
                  <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                    <span>Accepted Qty ({receiveTarget.line.baseUnit ?? receiveTarget.line.unit})</span>
                    <input
                      inputMode="decimal"
                      required
                      value={receiveTarget.qty}
                      onChange={(e) =>
                        setReceiveTarget((prev) => (prev ? { ...prev, qty: e.target.value } : prev))
                      }
                      style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                    />
                  </label>

                  <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                    <span>
                      Unit Cost (GHS / {receiveTarget.line.baseUnit ?? receiveTarget.line.unit})
                    </span>
                    {receiveTarget.hasAutoCost ? (
                      <div
                        style={{
                          padding: "0.55rem 0.7rem",
                          borderRadius: "0.45rem",
                          backgroundColor: "#F8FAFC",
                          border: "1px solid #E2E8F0",
                          fontWeight: 700,
                          color: oystaTheme.colors.navy[900],
                          fontSize: "0.88rem",
                        }}
                      >
                        {fmtGhs(receiveTarget.unitCost)}{" "}
                        <span style={{ fontSize: "0.7rem", color: "#64748B", fontWeight: 500 }}>
                          (auto)
                        </span>
                      </div>
                    ) : (
                      <input
                        inputMode="decimal"
                        placeholder="e.g. 12.50"
                        value={receiveTarget.unitCost}
                        onChange={(e) =>
                          setReceiveTarget((prev) =>
                            prev ? { ...prev, unitCost: e.target.value } : prev,
                          )
                        }
                        style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                      />
                    )}
                  </label>
                </div>

                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Delivery Note / Reference (Optional)</span>
                  <input
                    value={receiveTarget.deliveryNoteRef}
                    onChange={(e) =>
                      setReceiveTarget((prev) =>
                        prev ? { ...prev, deliveryNoteRef: e.target.value } : prev,
                      )
                    }
                    style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                  />
                </label>

                {receiveErr && (
                  <div
                    role="alert"
                    style={{
                      padding: "0.55rem 0.75rem",
                      borderRadius: "0.45rem",
                      backgroundColor: "#FEF2F2",
                      border: "1px solid #FCA5A5",
                      color: "#991B1B",
                      fontSize: "0.8rem",
                      fontWeight: 600,
                    }}
                  >
                    {receiveErr}
                  </div>
                )}
              </div>

              <div
                style={{
                  padding: "0.8rem 1.15rem",
                  backgroundColor: "#F8FAFC",
                  borderTop: "1px solid #E2E8F0",
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: "0.55rem",
                }}
              >
                <button
                  type="button"
                  disabled={receiving}
                  onClick={() => setReceiveTarget(null)}
                  style={{
                    padding: "0.5rem 0.9rem",
                    borderRadius: "0.45rem",
                    border: "1px solid #CBD5E1",
                    backgroundColor: "#FFFFFF",
                    color: "#334155",
                    fontSize: "0.82rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={receiving}
                  style={{
                    padding: "0.5rem 1.05rem",
                    borderRadius: "0.45rem",
                    border: "none",
                    backgroundColor: oystaTheme.colors.orange[500],
                    color: "#FFFFFF",
                    fontSize: "0.82rem",
                    fontWeight: 800,
                    cursor: receiving ? "wait" : "pointer",
                  }}
                >
                  {receiving ? "Recording GRN..." : "Save & Record Stock"}
                </button>
              </div>
            </form>
          )}
        </Modal>
      </div>
    </AuthGuard>
  );
}
