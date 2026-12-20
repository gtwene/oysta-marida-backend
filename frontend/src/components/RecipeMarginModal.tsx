"use client";

import { useEffect, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { getApiUrl, getStoredToken } from "../lib/auth-client";
import { fmtGhs, fmtMoney, fmtQtyCompact } from "../lib/format";
import { Modal } from "./Modal";
import { PageLoader } from "./PageLoader";
import { SearchableSelect } from "./SearchableSelect";

export interface RecipeBreakdownLine {
  id: string;
  kind: "ITEM" | "BATCH";
  itemId: string | null;
  subRecipeId: string | null;
  code: string;
  name: string;
  quantity: string;
  unit: string;
  prepYieldFraction: string;
  unitCostGhs: string | null;
  lineCostGhs: string | null;
  isPackaging: boolean;
  isOptionalGarnish: boolean;
  costStatus: "COSTED" | "UNCOSTED";
  subLines?: RecipeBreakdownLine[];
}

export interface MarginDetailRow {
  productId: string;
  variantId: string;
  code: string;
  productCode: string;
  outlet: string;
  outletName: string;
  category: string;
  item: string;
  sellingPriceGhs: string;
  ingredientCostGhs: string | null;
  packagingCostGhs: string;
  totalCostGhs: string | null;
  gpPerUnitGhs: string | null;
  gpPct: string | null;
  foodCostPct: string | null;
  suggestedPriceGhs: string | null;
  status: string;
  rawStatus?: string;
  marginVerified?: boolean;
  marginVerifiedBy?: string | null;
  marginVerifiedAt?: string | null;
  isSample: boolean;
  recipeId: string | null;
  recipeCode: string | null;
  recipeStatus: "PUBLISHED" | "DRAFT_SAMPLE" | "DRAFT" | "NO_RECIPE";
  recipeNotes: string | null;
  ingredientCount: number;
  missingCostItems: string[];
  recipeLines: RecipeBreakdownLine[];
}

interface CatalogItem {
  id: string;
  code: string;
  name: string;
  category: string;
  baseUnit: string;
  unitCostGhs: string | null;
  yieldFraction: string;
  usableUnitCostGhs: string | null;
}

interface CatalogBatch {
  id: string;
  code: string;
  name: string;
  batchYieldQty: string;
  batchYieldUnit: string;
  unitCostGhs: string | null;
}

interface DraftLine {
  key: string;
  kind: "ITEM" | "BATCH";
  refId: string;
  quantity: string;
  unit: string;
  isPackaging: boolean;
  isOptionalGarnish: boolean;
}

function StatusPill({ label }: { label: string }) {
  const isOk = label === "OK" || label === "PUBLISHED" || label === "COSTED";
  const isWarn =
    label === "REPRICE" ||
    label === "WATCH" ||
    label === "CHECK" ||
    label === "RE_ENGINEER_PORTION" ||
    label === "DRAFT_SAMPLE" ||
    label === "DRAFT";
  const bg = isOk ? "#DCFCE7" : isWarn ? "#FEF3C7" : "#FEE2E2";
  const fg = isOk ? "#166534" : isWarn ? "#92400E" : "#991B1B";
  return (
    <span
      style={{
        display: "inline-block",
        padding: "0.15rem 0.5rem",
        borderRadius: "999px",
        fontSize: "0.72rem",
        fontWeight: 700,
        backgroundColor: bg,
        color: fg,
        whiteSpace: "nowrap",
      }}
    >
      {label}
    </span>
  );
}

interface RecipeMarginModalProps {
  row: MarginDetailRow | null;
  canEdit: boolean;
  initialEditMode?: boolean;
  onClose: () => void;
  onSaved: (variantId: string, message: string) => Promise<void>;
  onCopyToOutlet?: (row: MarginDetailRow) => void;
  onAddVariant?: (row: MarginDetailRow) => void;
  onApproveMargin?: (row: MarginDetailRow) => Promise<void>;
  approvingMargin?: boolean;
}

export function RecipeMarginModal({
  row,
  canEdit,
  initialEditMode = false,
  onClose,
  onSaved,
  onCopyToOutlet,
  onAddVariant,
  onApproveMargin,
  approvingMargin = false,
}: RecipeMarginModalProps) {
  const [editMode, setEditMode] = useState(initialEditMode);
  const [expandedBatchIds, setExpandedBatchIds] = useState<Set<string>>(new Set());
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [catalogBatches, setCatalogBatches] = useState<CatalogBatch[]>([]);

  const [draftLines, setDraftLines] = useState<DraftLine[]>([]);
  const [draftPrice, setDraftPrice] = useState("");
  const [draftNotes, setDraftNotes] = useState("");
  const [draftReason, setDraftReason] = useState("Recipe / price update from CEO Command Center");
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!row) return;
    setEditMode(initialEditMode && canEdit);
    setExpandedBatchIds(new Set());
    setErrorMsg(null);
    setDraftPrice(Number(row.sellingPriceGhs) > 0 ? row.sellingPriceGhs : "");
    setDraftNotes(row.recipeNotes ?? "");
    setDraftReason("Recipe / price update from CEO Command Center");
    setDraftLines(
      row.recipeLines.length > 0
        ? row.recipeLines.map((l, idx) => ({
            key: `${l.id}-${idx}`,
            kind: l.kind,
            refId: (l.kind === "ITEM" ? l.itemId : l.subRecipeId) ?? "",
            quantity: l.quantity,
            unit: l.unit,
            isPackaging: l.isPackaging,
            isOptionalGarnish: l.isOptionalGarnish,
          }))
        : [
            {
              key: `new-${Date.now()}`,
              kind: "ITEM",
              refId: "",
              quantity: "1",
              unit: "g",
              isPackaging: false,
              isOptionalGarnish: false,
            },
          ],
    );
  }, [row, initialEditMode, canEdit]);

  async function ensureCatalog() {
    if (catalogLoaded || loadingCatalog) return;
    const token = getStoredToken();
    if (!token) return;
    setLoadingCatalog(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/recipes/catalog`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          items: CatalogItem[];
          batchRecipes: CatalogBatch[];
        };
        setCatalogItems(data.items);
        setCatalogBatches(data.batchRecipes);
        setCatalogLoaded(true);
      } else {
        setErrorMsg("Could not load ingredients & sub-recipes catalog.");
      }
    } catch {
      setErrorMsg("Network error loading ingredients catalog.");
    } finally {
      setLoadingCatalog(false);
    }
  }

  useEffect(() => {
    if (row && editMode && !catalogLoaded) {
      void ensureCatalog();
    }
  }, [row, editMode, catalogLoaded]);

  function toggleBatch(lineId: string) {
    setExpandedBatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(lineId)) next.delete(lineId);
      else next.add(lineId);
      return next;
    });
  }

  function addDraftLine() {
    setDraftLines((prev) => [
      ...prev,
      {
        key: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: "ITEM",
        refId: "",
        quantity: "1",
        unit: "g",
        isPackaging: false,
        isOptionalGarnish: false,
      },
    ]);
  }

  function updateDraftLine(key: string, patch: Partial<DraftLine>) {
    setDraftLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function removeDraftLine(key: string) {
    setDraftLines((prev) => prev.filter((l) => l.key !== key));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!row) return;
    const token = getStoredToken();
    if (!token) return;
    setErrorMsg(null);

    const validLines = draftLines.filter((l) => l.refId && Number(l.quantity) > 0);
    if (validLines.length === 0) {
      if (draftPrice.trim() !== "") {
        const num = Number(draftPrice.trim());
        if (!Number.isFinite(num) || num <= 0) {
          setErrorMsg("Enter a valid selling price greater than 0.");
          return;
        }
        setSaving(true);
        try {
          const res = await fetch(`${getApiUrl()}/api/v1/recipes/variants/${row.variantId}/price`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              sellingPriceGhs: draftPrice.trim(),
              reason: draftReason.trim() || "Selling price update from CEO Command Center",
            }),
          });
          const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
          if (!res.ok) {
            throw new Error(data?.error?.message ?? `Failed to save selling price (${res.status})`);
          }
          setEditMode(false);
          await onSaved(row.variantId, `Updated selling price for ${row.item} to GHS ${fmtMoney(num)}.`);
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : "Could not save selling price.");
        } finally {
          setSaving(false);
        }
        return;
      }
      setErrorMsg("Add at least one ingredient or batch sub-recipe with a quantity greater than 0.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        variantId: row.variantId,
        sellingPriceGhs: draftPrice.trim() !== "" ? draftPrice.trim() : undefined,
        notes: draftNotes.trim() || undefined,
        reason: draftReason.trim() || "Recipe / price update from CEO Command Center",
        lines: validLines.map((l) => ({
          itemId: l.kind === "ITEM" ? l.refId : undefined,
          subRecipeId: l.kind === "BATCH" ? l.refId : undefined,
          quantity: l.quantity.trim(),
          unit: l.unit.trim() || "g",
          isPackaging: l.isPackaging,
          isOptionalGarnish: l.isOptionalGarnish,
        })),
      };

      const res = await fetch(`${getApiUrl()}/api/v1/recipes/by-product/${row.productId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        throw new Error(data?.error?.message ?? `Failed to save recipe (${res.status})`);
      }
      setEditMode(false);
      await onSaved(row.variantId, `Saved recipe for ${row.item} and recalculated profit margin.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not save recipe.");
    } finally {
      setSaving(false);
    }
  }

  function renderBreakdownRows(lines: RecipeBreakdownLine[], depth = 0): React.ReactNode[] {
    const nodes: React.ReactNode[] = [];
    for (const line of lines) {
      const isBatch = line.kind === "BATCH" && (line.subLines?.length ?? 0) > 0;
      const expanded = expandedBatchIds.has(line.id);
      nodes.push(
        <tr
          key={`${depth}-${line.id}`}
          style={{
            borderTop: "1px solid #E2E8F0",
            backgroundColor: depth > 0 ? "#F8FAFC" : "#FFFFFF",
          }}
        >
          <td
            style={{
              padding: "0.55rem 0.65rem",
              fontFamily: "monospace",
              fontSize: "0.78rem",
              paddingLeft: `${0.65 + depth * 1.15}rem`,
              whiteSpace: "nowrap",
            }}
          >
            {isBatch ? (
              <button
                type="button"
                onClick={() => toggleBatch(line.id)}
                style={{
                  border: "none",
                  background: "none",
                  color: oystaTheme.colors.navy[900],
                  fontWeight: 800,
                  cursor: "pointer",
                  padding: "0 0.3rem 0 0",
                }}
              >
                {expanded ? "▾" : "▸"}
              </button>
            ) : depth > 0 ? (
              <span style={{ color: "#94A3B8", marginRight: "0.3rem" }}>└</span>
            ) : null}
            {line.code}
          </td>
          <td style={{ padding: "0.55rem 0.65rem", fontWeight: depth === 0 ? 600 : 500 }}>
            {line.name}
            {line.kind === "BATCH" && (
              <span style={{ marginLeft: "0.35rem", fontSize: "0.68rem", fontWeight: 700, color: "#4338CA", backgroundColor: "#E0E7FF", padding: "0.1rem 0.4rem", borderRadius: "999px" }}>
                BATCH
              </span>
            )}
            {line.isPackaging && (
              <span style={{ marginLeft: "0.35rem", fontSize: "0.68rem", fontWeight: 700, color: "#92400E", backgroundColor: "#FEF3C7", padding: "0.1rem 0.4rem", borderRadius: "999px" }}>
                PACK
              </span>
            )}
            {line.isOptionalGarnish && (
              <span style={{ marginLeft: "0.35rem", fontSize: "0.68rem", fontWeight: 700, color: "#0369A1", backgroundColor: "#E0F2FE", padding: "0.1rem 0.4rem", borderRadius: "999px" }}>
                GARNISH
              </span>
            )}
          </td>
          <td style={{ padding: "0.55rem 0.65rem", whiteSpace: "nowrap" }}>
            {fmtQtyCompact(line.quantity)} {line.unit}
          </td>
          <td style={{ padding: "0.55rem 0.65rem", whiteSpace: "nowrap", color: oystaTheme.colors.status.neutral }}>
            {Number(line.prepYieldFraction) < 1 ? `${(Number(line.prepYieldFraction) * 100).toFixed(0)}%` : "100%"}
          </td>
          <td style={{ padding: "0.55rem 0.65rem", whiteSpace: "nowrap" }}>
            {line.unitCostGhs !== null ? fmtMoney(line.unitCostGhs) : "—"}
          </td>
          <td style={{ padding: "0.55rem 0.65rem", fontWeight: 700, whiteSpace: "nowrap" }}>
            {line.lineCostGhs !== null ? fmtMoney(line.lineCostGhs) : "—"}
          </td>
          <td style={{ padding: "0.55rem 0.65rem" }}>
            <StatusPill label={line.costStatus} />
          </td>
        </tr>,
      );
      if (isBatch && expanded && line.subLines) {
        nodes.push(...renderBreakdownRows(line.subLines, depth + 1));
      }
    }
    return nodes;
  }

  return (
    <Modal
      open={!!row}
      onClose={onClose}
      disableClose={saving}
      maxWidth="840px"
      ariaLabel={row ? `Recipe and margin breakdown for ${row.item}` : "Recipe breakdown"}
    >
      {row && (
        <div style={{ padding: "1.35rem", display: "grid", gap: "1rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem", flexWrap: "wrap" }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.2rem", fontWeight: 800 }}>
                  {row.item}
                </h2>
                <StatusPill label={row.status} />
                <StatusPill label={row.recipeStatus} />
              </div>
              <div style={{ fontSize: "0.82rem", color: oystaTheme.colors.status.neutral, marginTop: "0.2rem" }}>
                {row.code} · {row.outlet} ({row.outletName}) · {row.category}
                {row.recipeCode ? ` · Recipe ${row.recipeCode}` : ""}
              </div>
              {row.recipeNotes && !editMode && (
                <div style={{ fontSize: "0.8rem", color: "#334155", marginTop: "0.3rem", backgroundColor: "#F8FAFC", padding: "0.35rem 0.6rem", borderRadius: "0.4rem", border: "1px solid #E2E8F0" }}>
                  {row.recipeNotes}
                </div>
              )}
            </div>
            <div style={{ display: "flex", gap: "0.45rem", alignItems: "center", flexWrap: "wrap" }}>
              {canEdit && !editMode && onCopyToOutlet && (
                <button
                  type="button"
                  onClick={() => onCopyToOutlet(row)}
                  style={{
                    padding: "0.38rem 0.7rem",
                    borderRadius: "0.45rem",
                    border: "1px solid #C7D2FE",
                    backgroundColor: "#EEF2FF",
                    color: "#312E81",
                    fontSize: "0.78rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  + Price for Another Outlet
                </button>
              )}
              {canEdit && !editMode && onAddVariant && (
                <button
                  type="button"
                  onClick={() => onAddVariant(row)}
                  style={{
                    padding: "0.38rem 0.7rem",
                    borderRadius: "0.45rem",
                    border: "1px solid #FDE68A",
                    backgroundColor: "#FFFBEB",
                    color: "#92400E",
                    fontSize: "0.78rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  + Add Size / Pour
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !editMode;
                    setEditMode(next);
                    if (next) void ensureCatalog();
                  }}
                  style={{
                    padding: "0.4rem 0.8rem",
                    borderRadius: "0.45rem",
                    border: editMode ? "1px solid #CBD5E1" : "none",
                    backgroundColor: editMode ? "#FFFFFF" : oystaTheme.colors.orange[500],
                    color: editMode ? oystaTheme.colors.navy[900] : "#FFFFFF",
                    fontSize: "0.82rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {editMode ? "← Back to Breakdown" : row.recipeStatus === "NO_RECIPE" ? "+ Link Recipe" : "Edit / Link Recipe & Price"}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                style={{
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#F8FAFC",
                  borderRadius: "0.45rem",
                  padding: "0.4rem 0.7rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </div>

          {/* 5-Tile Margin KPI Strip */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))", gap: "0.6rem" }}>
            <div style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "0.6rem", padding: "0.65rem 0.8rem" }}>
              <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Selling Price</div>
              <div style={{ fontSize: "1.05rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                {Number(row.sellingPriceGhs) > 0 ? fmtGhs(row.sellingPriceGhs) : "Not set"}
              </div>
              {row.suggestedPriceGhs && (
                <div style={{ fontSize: "0.7rem", color: "#0369A1" }}>Target: {fmtGhs(row.suggestedPriceGhs)}</div>
              )}
            </div>
            <div style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "0.6rem", padding: "0.65rem 0.8rem" }}>
              <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Ingredient Cost</div>
              <div style={{ fontSize: "1.05rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                {row.ingredientCostGhs !== null ? fmtGhs(row.ingredientCostGhs) : "UNCOSTED"}
              </div>
            </div>
            <div style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "0.6rem", padding: "0.65rem 0.8rem" }}>
              <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Packaging Cost</div>
              <div style={{ fontSize: "1.05rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                {fmtGhs(row.packagingCostGhs)}
              </div>
            </div>
            <div style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "0.6rem", padding: "0.65rem 0.8rem" }}>
              <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.status.neutral, fontWeight: 600 }}>Total Cost</div>
              <div style={{ fontSize: "1.05rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                {row.totalCostGhs !== null ? fmtGhs(row.totalCostGhs) : "UNCOSTED"}
              </div>
              {row.foodCostPct && (
                <div style={{ fontSize: "0.7rem", color: oystaTheme.colors.status.neutral }}>Cost %: {row.foodCostPct}%</div>
              )}
            </div>
            <div style={{ backgroundColor: row.gpPerUnitGhs ? "#ECFDF5" : "#FFFBEB", border: `1px solid ${row.gpPerUnitGhs ? "#A7F3D0" : "#FDE68A"}`, borderRadius: "0.6rem", padding: "0.65rem 0.8rem" }}>
              <div style={{ fontSize: "0.72rem", color: row.gpPerUnitGhs ? "#065F46" : "#92400E", fontWeight: 600 }}>GP / Unit</div>
              <div style={{ fontSize: "1.05rem", fontWeight: 800, color: row.gpPerUnitGhs ? "#047857" : "#92400E" }}>
                {row.gpPerUnitGhs !== null ? fmtGhs(row.gpPerUnitGhs) : "N/A"}
              </div>
              <div style={{ fontSize: "0.72rem", fontWeight: 700, color: row.gpPerUnitGhs ? "#065F46" : "#92400E" }}>
                GP%: {row.gpPct !== null ? `${row.gpPct}%` : "N/A"}
              </div>
            </div>
          </div>

          {!editMode && (row.status === "CHECK" || row.status === "WATCH") && canEdit && row.totalCostGhs !== null && onApproveMargin && (
            <div
              style={{
                backgroundColor: "#FFFBEB",
                border: "1px solid #FCD34D",
                color: "#92400E",
                borderRadius: "0.55rem",
                padding: "0.65rem 0.85rem",
                fontSize: "0.82rem",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.75rem",
                flexWrap: "wrap",
              }}
            >
              <span>
                <strong>{row.status}:</strong>{" "}
                {row.status === "CHECK"
                  ? "Margin is higher than target — double-check the recipe & selling price, then confirm if everything is right."
                  : "Cost % is slightly above target — confirm if this price & cost are acceptable."}
              </span>
              <button
                type="button"
                disabled={approvingMargin}
                onClick={() => void onApproveMargin(row)}
                style={{
                  padding: "0.4rem 0.85rem",
                  borderRadius: "0.4rem",
                  border: "1px solid #16A34A",
                  backgroundColor: "#16A34A",
                  color: "#FFFFFF",
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  cursor: approvingMargin ? "wait" : "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {approvingMargin ? "Confirming..." : "Confirm & Mark OK"}
              </button>
            </div>
          )}

          {!editMode && row.marginVerified && (
            <div
              style={{
                backgroundColor: "#ECFDF5",
                border: "1px solid #A7F3D0",
                color: "#065F46",
                borderRadius: "0.55rem",
                padding: "0.55rem 0.85rem",
                fontSize: "0.8rem",
                fontWeight: 600,
              }}
            >
              Verified OK{row.marginVerifiedBy ? ` by ${row.marginVerifiedBy}` : ""} — will automatically re-check if selling price or ingredient cost changes.
            </div>
          )}

          {!editMode && row.missingCostItems.length > 0 && (
            <div style={{ backgroundColor: "#FFFBEB", border: "1px solid #FCD34D", color: "#92400E", borderRadius: "0.55rem", padding: "0.65rem 0.85rem", fontSize: "0.82rem" }}>
              <strong>Needs attention to unlock profit margin:</strong>{" "}
              {row.missingCostItems.join(", ")}
            </div>
          )}

          {errorMsg && (
            <div style={{ backgroundColor: "#FEF2F2", border: "1px solid #FCA5A5", color: "#991B1B", borderRadius: "0.5rem", padding: "0.6rem 0.8rem", fontSize: "0.82rem", fontWeight: 600 }}>
              {errorMsg}
            </div>
          )}

          {!editMode ? (
            <div style={{ overflowX: "auto", border: "1px solid #E2E8F0", borderRadius: "0.6rem" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
                <thead>
                  <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", textAlign: "left" }}>
                    <th style={{ padding: "0.6rem 0.65rem" }}>Code</th>
                    <th style={{ padding: "0.6rem 0.65rem" }}>Ingredient / Sub-Recipe</th>
                    <th style={{ padding: "0.6rem 0.65rem" }}>Qty</th>
                    <th style={{ padding: "0.6rem 0.65rem" }}>Yield</th>
                    <th style={{ padding: "0.6rem 0.65rem" }}>Unit Cost (GHS)</th>
                    <th style={{ padding: "0.6rem 0.65rem" }}>Line Cost (GHS)</th>
                    <th style={{ padding: "0.6rem 0.65rem" }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {row.recipeLines.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ padding: "1.6rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                        No recipe linked yet. {canEdit ? 'Click "+ Link Recipe" above to link ingredients and calculate profit margin.' : ""}
                      </td>
                    </tr>
                  ) : (
                    renderBreakdownRows(row.recipeLines)
                  )}
                </tbody>
              </table>
            </div>
          ) : loadingCatalog ? (
            <PageLoader label="Loading ingredients & batch recipes..." />
          ) : (
            <form onSubmit={handleSave} style={{ display: "grid", gap: "0.9rem", padding: 0 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.75rem" }}>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                  <span>Selling Price (GHS) — optional update</span>
                  <input
                    value={draftPrice}
                    onChange={(e) => setDraftPrice(e.target.value)}
                    inputMode="decimal"
                    placeholder="e.g. 65.00"
                    style={{ padding: "0.55rem 0.7rem" }}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                  <span>Recipe Notes (glassware / method / prep)</span>
                  <input
                    value={draftNotes}
                    onChange={(e) => setDraftNotes(e.target.value)}
                    placeholder="Optional notes"
                    style={{ padding: "0.55rem 0.7rem" }}
                  />
                </label>
              </div>

              <div style={{ display: "grid", gap: "0.55rem" }}>
                {(() => {
                  let estIng = 0;
                  let estPack = 0;
                  const missingNames: string[] = [];
                  for (const dl of draftLines) {
                    const q = Number(dl.quantity);
                    if (!dl.refId || !Number.isFinite(q) || q <= 0) continue;
                    if (dl.kind === "ITEM") {
                      const it = catalogItems.find((i) => i.id === dl.refId);
                      const uc = it?.usableUnitCostGhs ?? it?.unitCostGhs ?? null;
                      if (uc === null) {
                        if (!dl.isOptionalGarnish) missingNames.push(it?.name ?? "Item");
                      } else {
                        const cost = q * Number(uc);
                        if (dl.isPackaging) estPack += cost;
                        else estIng += cost;
                      }
                    } else {
                      const b = catalogBatches.find((x) => x.id === dl.refId);
                      if (!b?.unitCostGhs) {
                        if (!dl.isOptionalGarnish) missingNames.push(b?.name ?? "Batch");
                      } else {
                        const cost = q * Number(b.unitCostGhs);
                        if (dl.isPackaging) estPack += cost;
                        else estIng += cost;
                      }
                    }
                  }
                  const hasSelected = draftLines.some((dl) => dl.refId && Number(dl.quantity) > 0);
                  const estTotal = estIng + estPack;
                  const sellNum = Number(draftPrice);
                  const hasSell = Number.isFinite(sellNum) && sellNum > 0;
                  const estGp = hasSell && missingNames.length === 0 && hasSelected ? sellNum - estTotal : null;
                  const estGpPct = estGp !== null && hasSell ? (estGp / sellNum) * 100 : null;

                  return (
                    <div
                      style={{
                        backgroundColor: missingNames.length > 0 ? "#FFFBEB" : "#ECFDF5",
                        border: `1px solid ${missingNames.length > 0 ? "#FCD34D" : "#A7F3D0"}`,
                        borderRadius: "0.55rem",
                        padding: "0.65rem 0.85rem",
                        display: "grid",
                        gap: "0.3rem",
                        fontSize: "0.79rem",
                      }}
                    >
                      <div style={{ fontWeight: 700, color: missingNames.length > 0 ? "#92400E" : "#065F46" }}>
                        Auto-Cost Preview (picked automatically from each item&apos;s Unit Cost)
                      </div>
                      {!hasSelected ? (
                        <div style={{ color: "#475569" }}>
                          Select ingredients below — unit costs and profit margin calculate automatically.
                        </div>
                      ) : missingNames.length > 0 ? (
                        <div style={{ color: "#92400E" }}>
                          Missing Unit Cost on: <strong>{missingNames.join(", ")}</strong>. Set Unit Cost on those items and margins will compute automatically.
                        </div>
                      ) : (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", color: "#064E3B", fontWeight: 600 }}>
                          <span>Est. Ing. Cost: <strong>{fmtGhs(estIng)}</strong></span>
                          <span>Est. Packaging Cost: <strong>{fmtGhs(estPack)}</strong></span>
                          <span>Est. Total: <strong>{fmtGhs(estTotal)}</strong></span>
                          <span>Est. GP / Unit: <strong>{estGp !== null ? fmtGhs(estGp) : "Enter selling price"}</strong></span>
                          {estGpPct !== null && (
                            <span>Est. GP %: <strong>{estGpPct.toFixed(2)}%</strong></span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: "0.86rem", color: oystaTheme.colors.navy[900] }}>
                    Recipe Lines ({draftLines.length})
                  </strong>
                  <button
                    type="button"
                    onClick={addDraftLine}
                    style={{
                      padding: "0.35rem 0.7rem",
                      borderRadius: "0.4rem",
                      border: "1px solid #CBD5E1",
                      backgroundColor: "#F8FAFC",
                      color: oystaTheme.colors.navy[900],
                      fontSize: "0.78rem",
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    + Add Ingredient / Sub-Recipe
                  </button>
                </div>

                {draftLines.map((line) => {
                  const options =
                    line.kind === "ITEM"
                      ? catalogItems.map((it) => ({
                          value: it.id,
                          label: `${it.code} — ${it.name} (${it.baseUnit}${it.unitCostGhs ? ` · ${fmtGhs(it.unitCostGhs)}` : " · UNCOSTED"})`,
                        }))
                      : catalogBatches.map((b) => ({
                          value: b.id,
                          label: `${b.code} — ${b.name} (${b.batchYieldUnit}${b.unitCostGhs ? ` · ${fmtGhs(b.unitCostGhs)}` : " · UNCOSTED"})`,
                        }));

                  const pickedItem = line.kind === "ITEM" ? catalogItems.find((i) => i.id === line.refId) : undefined;
                  const pickedBatch = line.kind === "BATCH" ? catalogBatches.find((b) => b.id === line.refId) : undefined;
                  const autoUnitCost = line.kind === "ITEM" ? (pickedItem?.usableUnitCostGhs ?? pickedItem?.unitCostGhs ?? null) : (pickedBatch?.unitCostGhs ?? null);
                  const qtyNum = Number(line.quantity);
                  const autoLineCost = autoUnitCost !== null && Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum * Number(autoUnitCost) : null;

                  return (
                    <div
                      key={line.key}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "95px minmax(180px, 1fr) 85px 70px auto",
                        gap: "0.45rem",
                        alignItems: "center",
                        padding: "0.55rem",
                        border: "1px solid #E2E8F0",
                        borderRadius: "0.5rem",
                        backgroundColor: "#F8FAFC",
                      }}
                    >
                      <select
                        value={line.kind}
                        onChange={(e) =>
                          updateDraftLine(line.key, {
                            kind: e.target.value as "ITEM" | "BATCH",
                            refId: "",
                          })
                        }
                        style={{ padding: "0.45rem", fontSize: "0.78rem" }}
                      >
                        <option value="ITEM">Raw Item</option>
                        <option value="BATCH">Batch</option>
                      </select>

                      <SearchableSelect
                        value={line.refId}
                        onChange={(val) => {
                          let nextUnit = line.unit;
                          if (line.kind === "ITEM") {
                            const found = catalogItems.find((i) => i.id === val);
                            if (found) nextUnit = found.baseUnit.toLowerCase();
                          } else {
                            const found = catalogBatches.find((b) => b.id === val);
                            if (found) nextUnit = found.batchYieldUnit;
                          }
                          updateDraftLine(line.key, { refId: val, unit: nextUnit });
                        }}
                        placeholder={line.kind === "ITEM" ? "Select item..." : "Select batch..."}
                        searchPlaceholder="Search..."
                        options={options}
                      />

                      <input
                        value={line.quantity}
                        onChange={(e) => updateDraftLine(line.key, { quantity: e.target.value })}
                        inputMode="decimal"
                        placeholder="Qty"
                        style={{ padding: "0.45rem 0.5rem", fontSize: "0.82rem" }}
                      />

                      <input
                        value={line.unit}
                        onChange={(e) => updateDraftLine(line.key, { unit: e.target.value })}
                        placeholder="unit"
                        style={{ padding: "0.45rem 0.5rem", fontSize: "0.82rem" }}
                      />

                      <button
                        type="button"
                        onClick={() => removeDraftLine(line.key)}
                        aria-label="Remove line"
                        style={{
                          padding: "0.35rem 0.55rem",
                          borderRadius: "0.35rem",
                          border: "1px solid #FCA5A5",
                          backgroundColor: "#FEF2F2",
                          color: "#991B1B",
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        ×
                      </button>

                      <div style={{ gridColumn: "1 / -1", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.6rem", fontSize: "0.76rem", color: "#475569", paddingLeft: "0.15rem" }}>
                        <div style={{ display: "flex", gap: "1.1rem" }}>
                          <label style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", cursor: "pointer" }}>
                            <input
                              type="checkbox"
                              checked={line.isPackaging}
                              onChange={(e) => updateDraftLine(line.key, { isPackaging: e.target.checked })}
                              style={{ width: "14px", height: "14px", minHeight: "14px" }}
                            />
                            Packaging
                          </label>
                          <label style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", cursor: "pointer" }}>
                            <input
                              type="checkbox"
                              checked={line.isOptionalGarnish}
                              onChange={(e) => updateDraftLine(line.key, { isOptionalGarnish: e.target.checked })}
                              style={{ width: "14px", height: "14px", minHeight: "14px" }}
                            />
                            Optional Garnish
                          </label>
                        </div>
                        {line.refId && (
                          <span
                            style={{
                              fontSize: "0.73rem",
                              fontWeight: 700,
                              padding: "0.15rem 0.5rem",
                              borderRadius: "999px",
                              backgroundColor: autoUnitCost !== null ? "#DCFCE7" : "#FEF3C7",
                              color: autoUnitCost !== null ? "#166534" : "#92400E",
                            }}
                          >
                            {autoUnitCost !== null
                              ? `@ ${fmtGhs(autoUnitCost)}/${line.unit}${autoLineCost !== null ? ` → ${fmtGhs(autoLineCost)}` : ""}`
                              : "UNCOSTED — set Unit Cost on item"}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                <span>Audit Reason</span>
                <input
                  value={draftReason}
                  onChange={(e) => setDraftReason(e.target.value)}
                  required
                  style={{ padding: "0.55rem 0.7rem" }}
                />
              </label>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem" }}>
                <button
                  type="button"
                  onClick={() => setEditMode(false)}
                  disabled={saving}
                  style={{
                    padding: "0.5rem 0.9rem",
                    borderRadius: "0.45rem",
                    border: "1px solid #CBD5E1",
                    backgroundColor: "#FFFFFF",
                    color: oystaTheme.colors.navy[900],
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  style={{
                    padding: "0.55rem 1.2rem",
                    borderRadius: "0.45rem",
                    border: "none",
                    backgroundColor: oystaTheme.colors.navy[900],
                    color: "#FFFFFF",
                    fontWeight: 700,
                    cursor: saving ? "wait" : "pointer",
                  }}
                >
                  {saving ? "Saving & Calculating..." : "Save & Recalculate Margin"}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}
