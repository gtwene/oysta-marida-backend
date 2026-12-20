"use client";

import { useEffect, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { getApiUrl, getStoredToken } from "../lib/auth-client";
import { fmtMoney } from "../lib/format";
import { Modal } from "./Modal";
import { PageLoader } from "./PageLoader";
import type { MarginDetailRow } from "./RecipeMarginModal";
import { SearchableSelect } from "./SearchableSelect";

export type VariantPreset =
  | "STD"
  | "BTL"
  | "GLS175"
  | "GLS250"
  | "SHOT30"
  | "DBL60"
  | "HALF"
  | "CUSTOM_ML";

const PRESET_OPTIONS: Array<{ value: VariantPreset; label: string; defaultName: string }> = [
  { value: "BTL", label: "Bottle (750ml)", defaultName: "Bottle (750ml)" },
  { value: "GLS175", label: "Glass (175ml)", defaultName: "Glass (175ml)" },
  { value: "GLS250", label: "Large Glass (250ml)", defaultName: "Large Glass (250ml)" },
  { value: "SHOT30", label: "Single Shot (30ml)", defaultName: "Shot (30ml)" },
  { value: "DBL60", label: "Double Shot (60ml)", defaultName: "Double Shot (60ml)" },
  { value: "HALF", label: "Half Portion / Bottle", defaultName: "Half" },
  { value: "CUSTOM_ML", label: "Custom ml Pour", defaultName: "Custom Pour" },
  { value: "STD", label: "Standard (1 serving / bottle)", defaultName: "Standard" },
];

const CATEGORY_OPTIONS = [
  "Drinks - Bottled",
  "Drinks - Wine",
  "Drinks - Spirits",
  "Cocktail",
  "Mocktail",
  "Main",
  "Side",
  "Pastry",
  "Platter",
  "Stick",
  "Breakfast",
  "Finger food",
  "Pack",
  "Component",
  "Package item",
].map((c) => ({ value: c, label: c }));

interface OutletOption {
  id: string;
  code: string;
  name: string;
}

interface CatalogItemLite {
  id: string;
  code: string;
  name: string;
  baseUnit: string;
  unitCostGhs: string | null;
}

function useRecipeCatalogLite(open: boolean) {
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [outlets, setOutlets] = useState<OutletOption[]>([]);
  const [items, setItems] = useState<CatalogItemLite[]>([]);

  useEffect(() => {
    if (!open || loaded || loading) return;
    const token = getStoredToken();
    if (!token) return;
    setLoading(true);
    fetch(`${getApiUrl()}/api/v1/recipes/catalog`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { outlets?: OutletOption[]; items?: CatalogItemLite[] } | null) => {
        if (data) {
          setOutlets(data.outlets ?? []);
          setItems(data.items ?? []);
          setLoaded(true);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open, loaded, loading]);

  return { loading, outlets, items };
}

/* ============================================================================
 * 1. Copy Product to Another Outlet (Different price per location)
 * ============================================================================ */

interface CopyToOutletModalProps {
  sourceRow: MarginDetailRow | null;
  allProductVariants: MarginDetailRow[];
  existingOutletCodesForName: string[];
  onClose: () => void;
  onSuccess: (message: string) => Promise<void>;
}

export function CopyToOutletModal({
  sourceRow,
  allProductVariants,
  existingOutletCodesForName,
  onClose,
  onSuccess,
}: CopyToOutletModalProps) {
  const { loading, outlets } = useRecipeCatalogLite(!!sourceRow);
  const [targetOutletId, setTargetOutletId] = useState("");
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!sourceRow) return;
    setTargetOutletId("");
    setErr(null);
    const nextPrices: Record<string, string> = {};
    for (const v of allProductVariants) {
      nextPrices[v.variantId] = Number(v.sellingPriceGhs) > 0 ? v.sellingPriceGhs : "";
    }
    setPrices(nextPrices);
    setReason(`Set outlet-specific price for ${sourceRow.item}`);
  }, [sourceRow, allProductVariants]);

  const availableOutlets = outlets.filter(
    (o) => o.code !== sourceRow?.outlet && !existingOutletCodesForName.includes(o.code),
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!sourceRow) return;
    const token = getStoredToken();
    if (!token) return;
    setErr(null);

    if (!targetOutletId) {
      setErr("Choose the target outlet / location.");
      return;
    }

    const variantPrices: Array<{ sourceVariantId: string; sellingPriceGhs: string }> = [];
    for (const v of allProductVariants) {
      const val = (prices[v.variantId] ?? "").trim();
      const num = Number(val);
      if (!val || !Number.isFinite(num) || num <= 0) {
        setErr(`Enter a valid selling price (> 0) for "${v.item}".`);
        return;
      }
      variantPrices.push({ sourceVariantId: v.variantId, sellingPriceGhs: val });
    }

    setSaving(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/recipes/products/${sourceRow.productId}/copy-to-outlet`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          targetOutletId,
          variantPrices,
          reason: reason.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => null)) as { outletCode?: string; error?: { message?: string } } | null;
      if (!res.ok) {
        throw new Error(data?.error?.message ?? `Failed to copy product (${res.status})`);
      }
      await onSuccess(`Added "${sourceRow.item.replace(/\s*\([^)]*\)$/, "")}" for ${data?.outletCode ?? "target outlet"} with its own selling price and linked recipe.`);
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not copy item to outlet.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={!!sourceRow}
      onClose={onClose}
      disableClose={saving}
      maxWidth="560px"
      ariaLabel="Price item for another outlet"
    >
      {sourceRow && (
        <div style={{ padding: "1.35rem", display: "grid", gap: "0.95rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem" }}>
            <div>
              <h2 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                Price for Another Outlet / Location
              </h2>
              <div style={{ fontSize: "0.82rem", color: oystaTheme.colors.status.neutral, marginTop: "0.15rem" }}>
                Currently priced in <strong>{sourceRow.outlet}</strong> ({sourceRow.outletName}). The recipe &amp; Unit Cost stay linked automatically.
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              style={{ border: "1px solid #CBD5E1", backgroundColor: "#F8FAFC", borderRadius: "0.4rem", padding: "0.3rem 0.65rem", fontWeight: 700, cursor: "pointer" }}
            >
              Close
            </button>
          </div>

          {loading ? (
            <PageLoader label="Loading outlets..." />
          ) : availableOutlets.length === 0 ? (
            <div style={{ backgroundColor: "#FEF3C7", border: "1px solid #FCD34D", color: "#92400E", borderRadius: "0.5rem", padding: "0.75rem", fontSize: "0.84rem" }}>
              This item is already configured in all available outlets. Edit its price directly in the table.
            </div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: "grid", gap: "0.9rem", padding: 0 }}>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                <span>Target Outlet / Location</span>
                <SearchableSelect
                  value={targetOutletId}
                  onChange={setTargetOutletId}
                  placeholder="Select outlet (e.g. HWK, HOOCH, TAY)..."
                  searchPlaceholder="Search outlet..."
                  options={availableOutlets.map((o) => ({ value: o.id, label: `${o.code} — ${o.name}` }))}
                />
              </label>

              <div style={{ display: "grid", gap: "0.5rem" }}>
                <div style={{ fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                  Selling Price per Size / Pour (GHS)
                </div>
                {allProductVariants.map((v) => (
                  <div
                    key={v.variantId}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 140px",
                      gap: "0.6rem",
                      alignItems: "center",
                      padding: "0.55rem 0.7rem",
                      backgroundColor: "#F8FAFC",
                      border: "1px solid #E2E8F0",
                      borderRadius: "0.5rem",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: "0.85rem", color: oystaTheme.colors.navy[900] }}>{v.item}</div>
                      <div style={{ fontSize: "0.72rem", color: oystaTheme.colors.status.neutral }}>
                        {v.code} · {v.outlet} price: {Number(v.sellingPriceGhs) > 0 ? `GHS ${fmtMoney(v.sellingPriceGhs)}` : "Not set"}
                        {v.totalCostGhs ? ` · Cost: GHS ${fmtMoney(v.totalCostGhs)}` : ""}
                      </div>
                    </div>
                    <input
                      value={prices[v.variantId] ?? ""}
                      onChange={(e) => setPrices((prev) => ({ ...prev, [v.variantId]: e.target.value }))}
                      inputMode="decimal"
                      placeholder="GHS 0.00"
                      style={{ padding: "0.45rem 0.6rem", fontSize: "0.86rem" }}
                    />
                  </div>
                ))}
              </div>

              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                <span>Audit Reason</span>
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  required
                  style={{ padding: "0.55rem 0.7rem" }}
                />
              </label>

              {err && (
                <div style={{ backgroundColor: "#FEF2F2", border: "1px solid #FCA5A5", color: "#991B1B", borderRadius: "0.45rem", padding: "0.55rem 0.75rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  {err}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.55rem" }}>
                <button
                  type="button"
                  onClick={onClose}
                  disabled={saving}
                  style={{ padding: "0.5rem 0.9rem", borderRadius: "0.45rem", border: "1px solid #CBD5E1", backgroundColor: "#FFFFFF", fontWeight: 700, cursor: "pointer" }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  style={{ padding: "0.55rem 1.15rem", borderRadius: "0.45rem", border: "none", backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", fontWeight: 700, cursor: saving ? "wait" : "pointer" }}
                >
                  {saving ? "Saving..." : "Add to Outlet & Calculate Margin"}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}

/* ============================================================================
 * 2. Add Serving / Pour Size Variant (e.g. Wine Glass 175ml, Bottle 750ml, Double 60ml)
 * ============================================================================ */

interface AddVariantModalProps {
  sourceRow: MarginDetailRow | null;
  onClose: () => void;
  onSuccess: (message: string) => Promise<void>;
}

export function AddVariantModal({ sourceRow, onClose, onSuccess }: AddVariantModalProps) {
  const [preset, setPreset] = useState<VariantPreset>("GLS175");
  const [customMl, setCustomMl] = useState("150");
  const [label, setLabel] = useState("Glass (175ml)");
  const [price, setPrice] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!sourceRow) return;
    setPreset("GLS175");
    setCustomMl("150");
    setLabel("Glass (175ml)");
    setPrice("");
    setErr(null);
  }, [sourceRow]);

  function handlePresetChange(next: VariantPreset) {
    setPreset(next);
    const found = PRESET_OPTIONS.find((p) => p.value === next);
    if (found) {
      setLabel(next === "CUSTOM_ML" ? `Pour (${customMl}ml)` : found.defaultName);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!sourceRow) return;
    const token = getStoredToken();
    if (!token) return;
    setErr(null);

    const numPrice = Number(price.trim());
    if (!price.trim() || !Number.isFinite(numPrice) || numPrice <= 0) {
      setErr("Enter a valid selling price greater than 0.");
      return;
    }

    const customMlNum = preset === "CUSTOM_ML" ? Number(customMl) : undefined;
    if (preset === "CUSTOM_ML" && (!customMlNum || !Number.isFinite(customMlNum) || customMlNum <= 0)) {
      setErr("Enter a positive ml pour size.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/recipes/products/${sourceRow.productId}/variants`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: label.trim() || "Standard",
          variantPreset: preset,
          customMl: customMlNum,
          sellingPriceGhs: price.trim(),
        }),
      });
      const data = (await res.json().catch(() => null)) as { code?: string; error?: { message?: string } } | null;
      if (!res.ok) {
        throw new Error(data?.error?.message ?? `Failed to add size/pour (${res.status})`);
      }
      await onSuccess(`Added "${label.trim()}" (${data?.code ?? ""}) at GHS ${fmtMoney(numPrice)}. Cost & margin scaled automatically.`);
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not add size/pour variant.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={!!sourceRow}
      onClose={onClose}
      disableClose={saving}
      maxWidth="480px"
      ariaLabel="Add serving size or pour variant"
    >
      {sourceRow && (
        <div style={{ padding: "1.35rem", display: "grid", gap: "0.95rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem" }}>
            <div>
              <h2 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
                Add Size / Pour Variant
              </h2>
              <div style={{ fontSize: "0.82rem", color: oystaTheme.colors.status.neutral, marginTop: "0.15rem" }}>
                For <strong>{sourceRow.item.replace(/\s*\([^)]*\)$/, "")}</strong> ({sourceRow.outlet}). Proportional cost is calculated automatically from the base bottle/recipe.
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              style={{ border: "1px solid #CBD5E1", backgroundColor: "#F8FAFC", borderRadius: "0.4rem", padding: "0.3rem 0.65rem", fontWeight: 700, cursor: "pointer" }}
            >
              Close
            </button>
          </div>

          <form onSubmit={handleSubmit} style={{ display: "grid", gap: "0.85rem", padding: 0 }}>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
              <span>Serving / Pour Preset</span>
              <select
                value={preset}
                onChange={(e) => handlePresetChange(e.target.value as VariantPreset)}
                style={{ padding: "0.55rem 0.7rem" }}
              >
                {PRESET_OPTIONS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            {preset === "CUSTOM_ML" && (
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                <span>Custom Pour Size (ml)</span>
                <input
                  value={customMl}
                  onChange={(e) => {
                    setCustomMl(e.target.value);
                    setLabel(`Pour (${e.target.value}ml)`);
                  }}
                  inputMode="numeric"
                  placeholder="e.g. 150"
                  required
                  style={{ padding: "0.55rem 0.7rem" }}
                />
              </label>
            )}

            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
              <span>Display Label</span>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                required
                placeholder="e.g. Glass (175ml)"
                style={{ padding: "0.55rem 0.7rem" }}
              />
            </label>

            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.84rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
              <span>Selling Price (GHS)</span>
              <input
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                inputMode="decimal"
                placeholder="e.g. 95.00"
                required
                style={{ padding: "0.55rem 0.7rem" }}
              />
            </label>

            {err && (
              <div style={{ backgroundColor: "#FEF2F2", border: "1px solid #FCA5A5", color: "#991B1B", borderRadius: "0.45rem", padding: "0.55rem 0.75rem", fontSize: "0.82rem", fontWeight: 600 }}>
                {err}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.55rem" }}>
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                style={{ padding: "0.5rem 0.9rem", borderRadius: "0.45rem", border: "1px solid #CBD5E1", backgroundColor: "#FFFFFF", fontWeight: 700, cursor: "pointer" }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                style={{ padding: "0.55rem 1.15rem", borderRadius: "0.45rem", border: "none", backgroundColor: oystaTheme.colors.orange[500], color: "#FFFFFF", fontWeight: 700, cursor: saving ? "wait" : "pointer" }}
              >
                {saving ? "Adding..." : "Add Size / Pour"}
              </button>
            </div>
          </form>
        </div>
      )}
    </Modal>
  );
}

/* ============================================================================
 * 3. Create New Menu / Bar Item across 1+ Outlets with Separate Variant Prices
 * ============================================================================ */

interface NewVariantDraft {
  key: string;
  preset: VariantPreset;
  name: string;
  customMl: string;
  price: string;
}

interface CreateMenuProductModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (message: string) => Promise<void>;
}

export function CreateMenuProductModal({ open, onClose, onSuccess }: CreateMenuProductModalProps) {
  const { loading, outlets, items } = useRecipeCatalogLite(open);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Drinks - Wine");
  const [selectedOutletIds, setSelectedOutletIds] = useState<string[]>([]);
  const [linkedItemId, setLinkedItemId] = useState("");
  const [linkedQty, setLinkedQty] = useState("1");
  const [linkedUnit, setLinkedUnit] = useState("piece");
  const [variants, setVariants] = useState<NewVariantDraft[]>([
    { key: "v1", preset: "BTL", name: "Bottle (750ml)", customMl: "", price: "" },
    { key: "v2", preset: "GLS175", name: "Glass (175ml)", customMl: "", price: "" },
  ]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setCategory("Drinks - Bottled");
    setSelectedOutletIds([]);
    setLinkedItemId("");
    setLinkedQty("1");
    setLinkedUnit("piece");
    setVariants([{ key: `v-${Date.now()}`, preset: "STD", name: "Standard", customMl: "", price: "" }]);
    setErr(null);
  }, [open]);

  function toggleOutlet(id: string) {
    setSelectedOutletIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function addVariantRow() {
    setVariants((prev) => [
      ...prev,
      { key: `v-${Date.now()}-${prev.length}`, preset: "GLS175", name: "Glass (175ml)", customMl: "", price: "" },
    ]);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const token = getStoredToken();
    if (!token) return;
    setErr(null);

    if (!name.trim()) {
      setErr("Enter the menu or bar item name.");
      return;
    }
    if (selectedOutletIds.length === 0) {
      setErr("Select at least one outlet.");
      return;
    }

    const preparedVariants = variants.map((v) => ({
      name: v.name.trim() || "Standard",
      variantPreset: v.preset,
      customMl: v.preset === "CUSTOM_ML" ? Number(v.customMl) : undefined,
      sellingPriceGhs: v.price.trim(),
    }));
    for (const pv of preparedVariants) {
      const p = Number(pv.sellingPriceGhs);
      if (!pv.sellingPriceGhs || !Number.isFinite(p) || p <= 0) {
        setErr(`Enter a valid selling price (> 0) for "${pv.name}".`);
        return;
      }
    }

    setSaving(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/recipes/products`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: name.trim(),
          category,
          outletIds: selectedOutletIds,
          variants: preparedVariants,
          itemId: linkedItemId || undefined,
          quantity: linkedItemId ? linkedQty.trim() || "1" : undefined,
          unit: linkedItemId ? linkedUnit.trim() || "piece" : undefined,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        createdProducts?: Array<{ outletCode: string }>;
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        throw new Error(data?.error?.message ?? `Failed to create item (${res.status})`);
      }
      const codes = (data?.createdProducts ?? []).map((c) => c.outletCode).join(", ");
      await onSuccess(`Created "${name.trim()}" in ${codes} with ${preparedVariants.length} price variant(s).`);
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not create menu/bar item.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      disableClose={saving}
      maxWidth="680px"
      ariaLabel="Add menu or bar item"
    >
      <div style={{ padding: "1.35rem", display: "grid", gap: "0.95rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: oystaTheme.colors.navy[900] }}>
              Add Menu / Bar Item
            </h2>
            <div style={{ fontSize: "0.82rem", color: oystaTheme.colors.status.neutral, marginTop: "0.15rem" }}>
              Add a dish, drink, or wine with separate sizes (e.g. Bottle &amp; Glass) across one or more outlets.
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            style={{ border: "1px solid #CBD5E1", backgroundColor: "#F8FAFC", borderRadius: "0.4rem", padding: "0.3rem 0.65rem", fontWeight: 700, cursor: "pointer" }}
          >
            Close
          </button>
        </div>

        {loading ? (
          <PageLoader label="Loading outlets & items..." />
        ) : (
          <form onSubmit={handleSubmit} style={{ display: "grid", gap: "0.9rem", padding: 0 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.75rem" }}>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                <span>Item Name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="e.g. Bottled Water 500ml or Merlot"
                  style={{ padding: "0.55rem 0.7rem" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                <span>Category</span>
                <SearchableSelect
                  value={category}
                  onChange={setCategory}
                  placeholder="Select category..."
                  searchPlaceholder="Search category..."
                  options={CATEGORY_OPTIONS}
                />
              </label>
            </div>

            <div style={{ display: "grid", gap: "0.35rem" }}>
              <span style={{ fontSize: "0.82rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                Outlets / Locations (select one or more)
              </span>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
                {outlets.map((o) => {
                  const active = selectedOutletIds.includes(o.id);
                  return (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => toggleOutlet(o.id)}
                      style={{
                        padding: "0.35rem 0.75rem",
                        borderRadius: "999px",
                        border: `1px solid ${active ? oystaTheme.colors.navy[900] : "#CBD5E1"}`,
                        backgroundColor: active ? oystaTheme.colors.navy[900] : "#FFFFFF",
                        color: active ? "#FFFFFF" : oystaTheme.colors.navy[900],
                        fontSize: "0.78rem",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      {o.code} — {o.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: "grid", gap: "0.5rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: "0.82rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                  Sizes / Pours &amp; Selling Prices
                </span>
                <button
                  type="button"
                  onClick={addVariantRow}
                  style={{ padding: "0.3rem 0.65rem", borderRadius: "0.4rem", border: "1px solid #CBD5E1", backgroundColor: "#F8FAFC", fontSize: "0.76rem", fontWeight: 700, cursor: "pointer" }}
                >
                  + Add Size / Pour
                </button>
              </div>
              {variants.map((v) => (
                <div
                  key={v.key}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "155px 1fr 110px auto",
                    gap: "0.45rem",
                    alignItems: "center",
                    padding: "0.5rem",
                    border: "1px solid #E2E8F0",
                    borderRadius: "0.5rem",
                    backgroundColor: "#F8FAFC",
                  }}
                >
                  <select
                    value={v.preset}
                    onChange={(e) => {
                      const next = e.target.value as VariantPreset;
                      const found = PRESET_OPTIONS.find((p) => p.value === next);
                      setVariants((prev) =>
                        prev.map((row) =>
                          row.key === v.key
                            ? { ...row, preset: next, name: found?.defaultName ?? row.name }
                            : row,
                        ),
                      );
                    }}
                    style={{ padding: "0.42rem", fontSize: "0.78rem" }}
                  >
                    {PRESET_OPTIONS.map((p) => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                  <input
                    value={v.name}
                    onChange={(e) =>
                      setVariants((prev) => prev.map((row) => (row.key === v.key ? { ...row, name: e.target.value } : row)))
                    }
                    placeholder="Label"
                    style={{ padding: "0.42rem 0.5rem", fontSize: "0.82rem" }}
                  />
                  <input
                    value={v.price}
                    onChange={(e) =>
                      setVariants((prev) => prev.map((row) => (row.key === v.key ? { ...row, price: e.target.value } : row)))
                    }
                    inputMode="decimal"
                    placeholder="Price GHS"
                    style={{ padding: "0.42rem 0.5rem", fontSize: "0.82rem" }}
                  />
                  {variants.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setVariants((prev) => prev.filter((row) => row.key !== v.key))}
                      style={{ padding: "0.35rem 0.5rem", borderRadius: "0.35rem", border: "1px solid #FCA5A5", backgroundColor: "#FEF2F2", color: "#991B1B", fontWeight: 700, cursor: "pointer" }}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "0.55rem", padding: "0.7rem", display: "grid", gap: "0.45rem" }}>
              <span style={{ fontSize: "0.8rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                Optional: Link Inventory Item (auto-picks Unit Cost for margins)
              </span>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 85px 75px", gap: "0.45rem" }}>
                <SearchableSelect
                  value={linkedItemId}
                  onChange={(val) => {
                    setLinkedItemId(val);
                    const found = items.find((i) => i.id === val);
                    if (found) setLinkedUnit(found.baseUnit.toLowerCase());
                  }}
                  placeholder="Pick stock item (optional)..."
                  searchPlaceholder="Search stock item..."
                  options={[
                    { value: "", label: "None (link recipe later)" },
                    ...items.map((it) => ({
                      value: it.id,
                      label: `${it.code} — ${it.name} (${it.baseUnit}${it.unitCostGhs ? ` · GHS ${fmtMoney(it.unitCostGhs)}` : " · UNCOSTED"})`,
                    })),
                  ]}
                />
                <input
                  value={linkedQty}
                  onChange={(e) => setLinkedQty(e.target.value)}
                  disabled={!linkedItemId}
                  inputMode="decimal"
                  placeholder="Qty"
                  style={{ padding: "0.45rem 0.5rem", fontSize: "0.82rem" }}
                />
                <input
                  value={linkedUnit}
                  onChange={(e) => setLinkedUnit(e.target.value)}
                  disabled={!linkedItemId}
                  placeholder="unit"
                  style={{ padding: "0.45rem 0.5rem", fontSize: "0.82rem" }}
                />
              </div>
            </div>

            {err && (
              <div style={{ backgroundColor: "#FEF2F2", border: "1px solid #FCA5A5", color: "#991B1B", borderRadius: "0.45rem", padding: "0.55rem 0.75rem", fontSize: "0.82rem", fontWeight: 600 }}>
                {err}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.55rem" }}>
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                style={{ padding: "0.5rem 0.9rem", borderRadius: "0.45rem", border: "1px solid #CBD5E1", backgroundColor: "#FFFFFF", fontWeight: 700, cursor: "pointer" }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                style={{ padding: "0.55rem 1.2rem", borderRadius: "0.45rem", border: "none", backgroundColor: oystaTheme.colors.navy[900], color: "#FFFFFF", fontWeight: 700, cursor: saving ? "wait" : "pointer" }}
              >
                {saving ? "Creating..." : "Create Item & Prices"}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
