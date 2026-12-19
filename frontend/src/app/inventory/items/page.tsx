"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ALL_ITEM_CATEGORIES } from "@oysta/shared";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";

interface PackRow {
  id: string;
  packName: string;
  baseUnitsPerPack: string;
  isDefaultPurchase: boolean;
}

interface ItemRow {
  id: string;
  code: string;
  name: string;
  specification: string | null;
  category: string;
  baseUnit: "G" | "ML" | "PIECE";
  handlingMode: "PASS_THROUGH" | "PROCESSED";
  storageType: "DRY" | "CHILLED" | "FROZEN" | "AMBIENT";
  isPerishable: boolean;
  isCritical: boolean;
  isActive: boolean;
  packConversions: PackRow[];
  latestCostPerBase: string | null;
  latestCostStatus: string | null;
  latestCostDate: string | null;
}

const CATEGORIES: readonly string[] = ALL_ITEM_CATEGORIES;

export default function StockItemsManagementPage() {
  const [items, setItems] = useState<ItemRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [modeFilter, setModeFilter] = useState("ALL");
  const [catFilter, setCatFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Create / Edit modal state
  const [showForm, setShowForm] = useState(false);
  const [editingItem, setEditingItem] = useState<ItemRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Dry Foods");
  const [baseUnit, setBaseUnit] = useState<"G" | "ML" | "PIECE">("G");
  const [handlingMode, setHandlingMode] = useState<"PASS_THROUGH" | "PROCESSED">("PASS_THROUGH");
  const [storageType, setStorageType] = useState<"DRY" | "CHILLED" | "FROZEN" | "AMBIENT">("DRY");
  const [packName, setPackName] = useState("");
  const [baseUnitsPerPack, setBaseUnitsPerPack] = useState("");
  const [unitCostPerBase, setUnitCostPerBase] = useState("");
  const [isCritical, setIsCritical] = useState(false);

  const loadItems = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/masters/items?includeInactive=true`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = (await res.json()) as { items?: ItemRow[] };
        setItems(d.items ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const categoryOptions = useMemo(() => {
    const set = new Set([...CATEGORIES, ...items.map((i) => i.category)]);
    return Array.from(set)
      .sort()
      .map((c) => ({ value: c, label: c }));
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (modeFilter !== "ALL" && item.handlingMode !== modeFilter) return false;
      if (catFilter !== "ALL" && item.category !== catFilter) return false;
      if (q) {
        return (
          item.code.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, search, modeFilter, catFilter]);

  function openCreate() {
    setEditingItem(null);
    setCode("");
    setName("");
    setCategory("Dry Foods");
    setBaseUnit("G");
    setHandlingMode("PASS_THROUGH");
    setStorageType("DRY");
    setPackName("");
    setBaseUnitsPerPack("");
    setUnitCostPerBase("");
    setIsCritical(false);
    setErr(null);
    setMsg(null);
    setShowForm(true);
  }

  function openEdit(item: ItemRow) {
    const defPack = item.packConversions.find((p) => p.isDefaultPurchase) ?? item.packConversions[0];
    setEditingItem(item);
    setCode(item.code);
    setName(item.name);
    setCategory(item.category);
    setBaseUnit(item.baseUnit);
    setHandlingMode(item.handlingMode);
    setStorageType(item.storageType);
    setPackName(defPack?.packName ?? "");
    setBaseUnitsPerPack(defPack?.baseUnitsPerPack ?? "");
    setUnitCostPerBase("");
    setIsCritical(item.isCritical);
    setErr(null);
    setMsg(null);
    setShowForm(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const token = getStoredToken();
    if (!token) return;

    const packs =
      packName.trim() && Number(baseUnitsPerPack) > 0
        ? [{ packName: packName.trim(), baseUnitsPerPack: baseUnitsPerPack.trim(), isDefaultPurchase: true }]
        : [];

    setSaving(true);
    try {
      if (editingItem) {
        const res = await fetch(`${getApiUrl()}/api/v1/masters/items/${editingItem.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            name: name.trim(),
            category,
            baseUnit,
            handlingMode,
            storageType,
            isCritical,
            ...(packs.length > 0 ? { packs } : {}),
            ...(unitCostPerBase.trim() && Number(unitCostPerBase) > 0
              ? { newUnitCostPerBase: unitCostPerBase.trim() }
              : {}),
          }),
        });
        const body = (await res.json()) as { error?: { message: string } };
        if (!res.ok) {
          setErr(body.error?.message ?? "Failed to update item");
          return;
        }
        setMsg(`Updated stock item ${name.trim()} (${editingItem.code}).`);
      } else {
        const res = await fetch(`${getApiUrl()}/api/v1/masters/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            code: code.trim().toUpperCase(),
            name: name.trim(),
            category,
            baseUnit,
            handlingMode,
            storageType,
            isCritical,
            packs,
            ...(unitCostPerBase.trim() && Number(unitCostPerBase) > 0
              ? { initialUnitCostPerBase: unitCostPerBase.trim() }
              : {}),
          }),
        });
        const body = (await res.json()) as { error?: { message: string } };
        if (!res.ok) {
          setErr(body.error?.message ?? "Failed to create item");
          return;
        }
        setMsg(`Created stock item ${name.trim()} (${code.trim().toUpperCase()}).`);
      }
      setShowForm(false);
      await loadItems();
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(item: ItemRow) {
    const token = getStoredToken();
    if (!token) return;
    setErr(null);
    setMsg(null);
    const res = item.isActive
      ? await fetch(`${getApiUrl()}/api/v1/masters/items/${item.id}/deactivate`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ reason: "Deactivated from Stock Items management" }),
        })
      : await fetch(`${getApiUrl()}/api/v1/masters/items/${item.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ isActive: true }),
        });
    if (res.ok) {
      setMsg(`${item.name} ${item.isActive ? "deactivated" : "reactivated"}.`);
      await loadItems();
    } else {
      setErr("Failed to update item status.");
    }
  }

  return (
    <AuthGuard requiredPermission="masters:write">
      <main style={{ padding: "1.5rem", maxWidth: "1200px", margin: "0 auto", display: "grid", gap: "1.25rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
          <div>
            <h1 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.5rem", fontWeight: 800 }}>
              Stock Items (Add / Edit)
            </h1>
            <p style={{ margin: "0.2rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.875rem" }}>
              Configure whether each stock item is <strong>Pass-Through</strong> (Sub-store 1 → Sub-store 3 as-is, e.g. whisky, salt) or <strong>Processed</strong> (Sub-store 1 → Sub-store 2 → Sub-store 3, e.g. wings, goat, pineapple).
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            style={{
              padding: "0.65rem 1.2rem",
              borderRadius: "0.5rem",
              backgroundColor: oystaTheme.colors.orange[500],
              color: "#fff",
              border: "none",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            + Add Stock Item
          </button>
        </div>

        {msg && <p style={{ margin: 0, color: oystaTheme.colors.status.ok, fontWeight: 600 }}>{msg}</p>}
        {err && <p style={{ margin: 0, color: oystaTheme.colors.status.danger, fontWeight: 600 }}>{err}</p>}

        {showForm && (
          <form
            onSubmit={handleSave}
            style={{
              backgroundColor: "#fff",
              padding: "1.25rem",
              borderRadius: "0.75rem",
              border: `1px solid ${oystaTheme.colors.orange[500]}60`,
              display: "grid",
              gap: "0.9rem",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ margin: 0, fontSize: "1.1rem", color: oystaTheme.colors.navy[900] }}>
                {editingItem ? `Edit ${editingItem.name} (${editingItem.code})` : "Create New Stock Item"}
              </h2>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                style={{ background: "none", border: "1px solid #CBD5E1", borderRadius: "0.35rem", padding: "0.3rem 0.65rem", cursor: "pointer" }}
              >
                Cancel
              </button>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "0.75rem" }}>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Item Code</span>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={Boolean(editingItem)}
                  required
                  placeholder="e.g. WINGS-BOX"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Item Name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="e.g. Chicken Wings Box"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Category</span>
                <SearchableSelect value={category} onChange={setCategory} options={categoryOptions} />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Base Unit</span>
                <SearchableSelect
                  value={baseUnit}
                  onChange={(v) => setBaseUnit(v as "G" | "ML" | "PIECE")}
                  options={[
                    { value: "G", label: "Grams (G) — weight" },
                    { value: "ML", label: "Millilitres (ML) — volume" },
                    { value: "PIECE", label: "Piece (PIECE) — bottles/portions/boxes" },
                  ]}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Stock Flow Path</span>
                <SearchableSelect
                  value={handlingMode}
                  onChange={(v) => setHandlingMode(v as "PASS_THROUGH" | "PROCESSED")}
                  options={[
                    { value: "PASS_THROUGH", label: "Pass-Through (Sub-store 1 → Sub-store 3)" },
                    { value: "PROCESSED", label: "Processed (Sub-store 1 → Sub-store 2 → Sub-store 3)" },
                  ]}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Storage Type</span>
                <SearchableSelect
                  value={storageType}
                  onChange={(v) => setStorageType(v as "DRY" | "CHILLED" | "FROZEN" | "AMBIENT")}
                  options={[
                    { value: "DRY", label: "Dry Store" },
                    { value: "CHILLED", label: "Chilled / Fridge" },
                    { value: "FROZEN", label: "Frozen / Deep Freezer" },
                    { value: "AMBIENT", label: "Ambient" },
                  ]}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Default Pack Name (optional)</span>
                <input
                  value={packName}
                  onChange={(e) => setPackName(e.target.value)}
                  placeholder="e.g. 25kg bag / box"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Base Units per Pack</span>
                <input
                  value={baseUnitsPerPack}
                  onChange={(e) => setBaseUnitsPerPack(e.target.value)}
                  inputMode="decimal"
                  placeholder="e.g. 25000 or 20"
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>{editingItem ? "New Unit Cost / Base (GHS, optional)" : "Initial Unit Cost / Base (GHS)"}</span>
                <input
                  value={unitCostPerBase}
                  onChange={(e) => setUnitCostPerBase(e.target.value)}
                  inputMode="decimal"
                  placeholder={editingItem?.latestCostPerBase ? `Current: ${Number(editingItem.latestCostPerBase).toFixed(4)}` : "e.g. 0.025"}
                  style={{ padding: "0.55rem", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
                />
              </label>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", fontSize: "0.85rem", fontWeight: 600 }}>
                <input type="checkbox" checked={isCritical} onChange={(e) => setIsCritical(e.target.checked)} />
                Critical stock item (daily check)
              </label>
              <button
                type="submit"
                disabled={saving}
                style={{
                  padding: "0.65rem 1.35rem",
                  borderRadius: "0.5rem",
                  backgroundColor: oystaTheme.colors.navy[900],
                  color: "#fff",
                  border: "none",
                  fontWeight: 700,
                  cursor: saving ? "wait" : "pointer",
                  opacity: saving ? 0.7 : 1,
                }}
              >
                {saving ? "Saving..." : editingItem ? "Save Changes" : "Create Item"}
              </button>
            </div>
          </form>
        )}

        <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap", alignItems: "center" }}>
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search item code, name, or category..."
            style={{ padding: "0.55rem 0.75rem", flex: "1 1 240px", border: "1px solid #CBD5E1", borderRadius: "0.45rem" }}
          />
          <div style={{ minWidth: "200px" }}>
            <SearchableSelect
              value={modeFilter}
              onChange={(v) => {
                setModeFilter(v);
                setPage(1);
              }}
              options={[
                { value: "ALL", label: "All Flow Paths" },
                { value: "PASS_THROUGH", label: "Pass-Through Only" },
                { value: "PROCESSED", label: "Processed Only" },
              ]}
            />
          </div>
          <div style={{ minWidth: "200px" }}>
            <SearchableSelect
              value={catFilter}
              onChange={(v) => {
                setCatFilter(v);
                setPage(1);
              }}
              options={[{ value: "ALL", label: "All Categories" }, ...categoryOptions]}
            />
          </div>
        </div>

        {loading ? (
          <PageLoader label="Loading stock items..." />
        ) : (
          <div style={{ overflowX: "auto", backgroundColor: "#fff", border: "1px solid #E2E8F0", borderRadius: "0.75rem" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
              <thead>
                <tr style={{ backgroundColor: oystaTheme.colors.navy[900], color: "#fff", textAlign: "left" }}>
                  <th style={{ padding: "0.75rem" }}>Code</th>
                  <th style={{ padding: "0.75rem" }}>Item Name</th>
                  <th style={{ padding: "0.75rem" }}>Category</th>
                  <th style={{ padding: "0.75rem" }}>Base Unit</th>
                  <th style={{ padding: "0.75rem" }}>Flow Path</th>
                  <th style={{ padding: "0.75rem" }}>Default Pack</th>
                  <th style={{ padding: "0.75rem" }}>Latest Cost / Base</th>
                  <th style={{ padding: "0.75rem" }}>Status</th>
                  <th style={{ padding: "0.75rem" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ padding: "2rem", textAlign: "center", color: oystaTheme.colors.status.neutral }}>
                      No stock items match your filter.
                    </td>
                  </tr>
                ) : (
                  filtered.slice((page - 1) * pageSize, page * pageSize).map((item) => {
                    const defPack = item.packConversions.find((p) => p.isDefaultPurchase) ?? item.packConversions[0];
                    return (
                      <tr key={item.id} style={{ borderTop: "1px solid #E2E8F0" }}>
                        <td style={{ padding: "0.68rem", fontFamily: "monospace", fontWeight: 600 }}>{item.code}</td>
                        <td style={{ padding: "0.68rem", fontWeight: 700 }}>{item.name}</td>
                        <td style={{ padding: "0.68rem" }}>{item.category}</td>
                        <td style={{ padding: "0.68rem" }}>{item.baseUnit}</td>
                        <td style={{ padding: "0.68rem" }}>
                          <span
                            style={{
                              padding: "0.2rem 0.55rem",
                              borderRadius: "999px",
                              fontSize: "0.74rem",
                              fontWeight: 700,
                              backgroundColor: item.handlingMode === "PROCESSED" ? "#FEF3C7" : "#E0E7FF",
                              color: item.handlingMode === "PROCESSED" ? "#92400E" : "#1E3A8A",
                            }}
                          >
                            {item.handlingMode === "PROCESSED" ? "Processed (1→2→3)" : "Pass-Through (1→3)"}
                          </span>
                        </td>
                        <td style={{ padding: "0.68rem" }}>
                          {defPack ? `${defPack.packName} (${Number(defPack.baseUnitsPerPack)} ${item.baseUnit})` : "—"}
                        </td>
                        <td style={{ padding: "0.68rem" }}>
                          {item.latestCostPerBase ? `GHS ${Number(item.latestCostPerBase).toFixed(4)}` : "UNCOSTED"}
                        </td>
                        <td style={{ padding: "0.68rem" }}>
                          <span
                            style={{
                              padding: "0.18rem 0.5rem",
                              borderRadius: "999px",
                              fontSize: "0.72rem",
                              fontWeight: 700,
                              backgroundColor: item.isActive ? "#DCFCE7" : "#FEE2E2",
                              color: item.isActive ? "#166534" : "#991B1B",
                            }}
                          >
                            {item.isActive ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td style={{ padding: "0.68rem", display: "flex", gap: "0.4rem" }}>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            style={{ padding: "0.3rem 0.65rem", borderRadius: "0.35rem", backgroundColor: "#E2E8F0", border: "none", fontWeight: 600, cursor: "pointer" }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(item)}
                            style={{
                              padding: "0.3rem 0.65rem",
                              borderRadius: "0.35rem",
                              backgroundColor: item.isActive ? "#FEE2E2" : "#DCFCE7",
                              color: item.isActive ? "#991B1B" : "#166534",
                              border: "none",
                              fontWeight: 600,
                              cursor: "pointer",
                            }}
                          >
                            {item.isActive ? "Deactivate" : "Reactivate"}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            <Pagination
              totalItems={filtered.length}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </div>
        )}
      </main>
    </AuthGuard>
  );
}
