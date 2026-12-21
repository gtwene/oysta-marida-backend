"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { oystaTheme } from "@oysta/ui";
import { getApiUrl, getStoredToken } from "../lib/auth-client";
import {
  saveCachedSidebarConfig,
  type SidebarMenuItem,
  type SidebarSection,
} from "../lib/sidebar-config";
import { PageLoader } from "./PageLoader";
import { SearchableSelect } from "./SearchableSelect";

interface RoleSummary {
  id: string;
  code: string;
  name: string;
}

interface AdminSidebarConfigResponse {
  items: SidebarMenuItem[];
  isCustom: boolean;
  updatedAt: string | null;
  roles: RoleSummary[];
}

const MGMT_DEFAULT_ROLES = ["ADMIN", "CEO", "COO", "FINANCE", "COSTING_ADMIN", "AUDITOR"];

export function SidebarConfigManager() {
  const [items, setItems] = useState<SidebarMenuItem[]>([]);
  const [roles, setRoles] = useState<RoleSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [isCustom, setIsCustom] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [sectionFilter, setSectionFilter] = useState<"ALL" | SidebarSection>("ALL");
  const [previewRole, setPreviewRole] = useState("ALL");
  const [search, setSearch] = useState("");
  const [dragHref, setDragHref] = useState<string | null>(null);
  const [dropTargetHref, setDropTargetHref] = useState<string | null>(null);

  const loadConfig = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/admin/sidebar-config`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = (await res.json().catch(() => null)) as AdminSidebarConfigResponse & {
        error?: { message?: string };
      } | null;
      if (!res.ok || !body) {
        setErr(body?.error?.message ?? `Failed to load sidebar configuration (${res.status})`);
        return;
      }
      setItems([...body.items].sort((a, b) => a.order - b.order));
      setRoles(body.roles);
      setIsCustom(body.isCustom);
      setUpdatedAt(body.updatedAt);
      setDirty(false);
    } catch {
      setErr("Network error while loading sidebar configuration.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  function reindex(next: SidebarMenuItem[]): SidebarMenuItem[] {
    return next.map((item, idx) => ({ ...item, order: idx }));
  }

  function moveItem(href: string, direction: -1 | 1) {
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.href === href);
      if (idx === -1) return prev;
      const targetIdx = idx + direction;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      if (!moved) return prev;
      copy.splice(targetIdx, 0, moved);
      return reindex(copy);
    });
    setDirty(true);
    setMsg(null);
  }

  function dropBefore(sourceHref: string, targetHref: string) {
    if (sourceHref === targetHref) return;
    setItems((prev) => {
      const fromIdx = prev.findIndex((i) => i.href === sourceHref);
      const toIdx = prev.findIndex((i) => i.href === targetHref);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      if (!moved) return prev;
      copy.splice(toIdx, 0, moved);
      return reindex(copy);
    });
    setDirty(true);
    setMsg(null);
  }

  function updateItem(href: string, patch: Partial<SidebarMenuItem>) {
    setItems((prev) =>
      prev.map((item) => {
        if (item.href !== href) return item;
        const next = { ...item, ...patch };
        if (href === "/admin/users") {
          next.visible = true;
          next.allowedRoles = Array.from(new Set(["ADMIN", ...next.allowedRoles]));
        }
        return next;
      }),
    );
    setDirty(true);
    setMsg(null);
  }

  function toggleRole(href: string, roleCode: string) {
    if (href === "/admin/users" && roleCode === "ADMIN") return;
    setItems((prev) =>
      prev.map((item) => {
        if (item.href !== href) return item;
        const has = item.allowedRoles.includes(roleCode);
        const nextRoles = has
          ? item.allowedRoles.filter((r) => r !== roleCode)
          : [...item.allowedRoles, roleCode];
        return { ...item, allowedRoles: nextRoles };
      }),
    );
    setDirty(true);
    setMsg(null);
  }

  function setQuickRoles(href: string, mode: "ALL" | "MGMT" | "CLEAR") {
    const allCodes = roles.map((r) => r.code);
    let nextRoles: string[] = [];
    if (mode === "ALL") {
      nextRoles = allCodes;
    } else if (mode === "MGMT") {
      nextRoles = allCodes.filter((c) => MGMT_DEFAULT_ROLES.includes(c));
    } else {
      nextRoles = href === "/admin/users" ? ["ADMIN"] : [];
    }
    if (href === "/admin/users" && !nextRoles.includes("ADMIN")) {
      nextRoles.unshift("ADMIN");
    }
    updateItem(href, { allowedRoles: nextRoles });
  }

  async function handleSave() {
    const token = getStoredToken();
    if (!token) return;
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      const payload = {
        items: reindex(items).map((i) => ({
          href: i.href,
          label: i.label.trim() || i.href,
          section: i.section,
          order: i.order,
          visible: i.visible,
          allowedRoles: i.allowedRoles,
        })),
        reason: "Updated sidebar arrangement and role menu assignments",
      };
      const res = await fetch(`${getApiUrl()}/api/v1/admin/sidebar-config`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => null)) as {
        items?: SidebarMenuItem[];
        updatedAt?: string | null;
        error?: { message?: string };
      } | null;
      if (!res.ok || !body?.items) {
        setErr(body?.error?.message ?? `Failed to save sidebar layout (${res.status})`);
        return;
      }
      setItems(body.items);
      setIsCustom(true);
      setUpdatedAt(body.updatedAt ?? new Date().toISOString());
      setDirty(false);
      saveCachedSidebarConfig(body.items);
      setMsg("Saved! Sidebar menu order and role permissions updated immediately across the platform.");
    } catch {
      setErr("Network error while saving sidebar configuration.");
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    const token = getStoredToken();
    if (!token) return;
    setResetting(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/admin/sidebar-config/reset`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = (await res.json().catch(() => null)) as {
        items?: SidebarMenuItem[];
        updatedAt?: string | null;
        error?: { message?: string };
      } | null;
      if (!res.ok || !body?.items) {
        setErr(body?.error?.message ?? `Failed to reset sidebar (${res.status})`);
        return;
      }
      setItems(body.items);
      setUpdatedAt(body.updatedAt ?? new Date().toISOString());
      setDirty(false);
      saveCachedSidebarConfig(body.items);
      setMsg("Sidebar layout reset to default order.");
    } catch {
      setErr("Network error while resetting sidebar layout.");
    } finally {
      setResetting(false);
    }
  }

  const displayedItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (sectionFilter !== "ALL" && item.section !== sectionFilter) return false;
      if (previewRole !== "ALL") {
        const adminLock = item.href === "/admin/users" && previewRole === "ADMIN";
        if (!adminLock && (!item.visible || !item.allowedRoles.includes(previewRole))) {
          return false;
        }
      }
      if (q) {
        return (
          item.label.toLowerCase().includes(q) ||
          item.href.toLowerCase().includes(q) ||
          item.section.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, sectionFilter, previewRole, search]);

  if (loading) {
    return <PageLoader label="Loading sidebar & role menu settings..." />;
  }

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <section
        style={{
          backgroundColor: "#FFFFFF",
          border: "1px solid #E2E8F0",
          borderRadius: "0.85rem",
          padding: "1.1rem 1.25rem",
          display: "grid",
          gap: "0.85rem",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "0.75rem" }}>
          <div>
            <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.08rem", fontWeight: 800 }}>
              Arrange Sidebar &amp; Assign Menus to Roles
            </h2>
            <p style={{ margin: "0.2rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.84rem" }}>
              Drag items (or use <strong>↑ / ↓</strong>) to reorder the sidebar, switch sections, rename labels, or toggle which roles can see and access each menu. Saving also updates backend role permissions and writes an audit record.
            </p>
            {updatedAt && (
              <div style={{ marginTop: "0.3rem", fontSize: "0.75rem", color: oystaTheme.colors.status.neutral }}>
                {isCustom ? "Custom layout" : "Default layout"} · Last updated {new Date(updatedAt).toLocaleString()}
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: "0.55rem", alignItems: "center", flexWrap: "wrap" }}>
            {dirty && (
              <span
                style={{
                  padding: "0.22rem 0.6rem",
                  borderRadius: "999px",
                  backgroundColor: "#FEF3C7",
                  color: "#92400E",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                }}
              >
                Unsaved changes
              </span>
            )}
            <button
              type="button"
              disabled={resetting || saving}
              onClick={() => void handleReset()}
              style={{
                padding: "0.55rem 0.9rem",
                borderRadius: "0.45rem",
                border: "1px solid #CBD5E1",
                backgroundColor: "#FFFFFF",
                color: oystaTheme.colors.navy[900],
                fontWeight: 700,
                fontSize: "0.82rem",
                cursor: resetting ? "wait" : "pointer",
              }}
            >
              {resetting ? "Resetting..." : "Reset Order"}
            </button>
            <button
              type="button"
              disabled={saving || resetting}
              onClick={() => void handleSave()}
              style={{
                padding: "0.58rem 1.15rem",
                borderRadius: "0.45rem",
                border: "none",
                backgroundColor: oystaTheme.colors.orange[500],
                color: "#FFFFFF",
                fontWeight: 800,
                fontSize: "0.84rem",
                cursor: saving ? "wait" : "pointer",
              }}
            >
              {saving ? "Saving..." : "Save Sidebar & Role Access"}
            </button>
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            gap: "0.65rem",
            alignItems: "center",
          }}
        >
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search menu label or path..."
            style={{
              padding: "0.5rem 0.7rem",
              border: "1px solid #CBD5E1",
              borderRadius: "0.45rem",
              fontSize: "0.83rem",
            }}
          />
          <SearchableSelect
            value={sectionFilter}
            onChange={(v) => setSectionFilter(v as "ALL" | SidebarSection)}
            options={[
              { value: "ALL", label: "All Sections" },
              { value: "MANAGEMENT", label: "Management" },
              { value: "OPERATIONS", label: "Store & Outlet Ops" },
            ]}
          />
          <SearchableSelect
            value={previewRole}
            onChange={setPreviewRole}
            searchPlaceholder="Preview sidebar for role..."
            options={[
              { value: "ALL", label: "Show All Menus (Edit Mode)" },
              ...roles.map((r) => ({
                value: r.code,
                label: `Preview as: ${r.name} (${r.code})`,
                keywords: `${r.code} ${r.name}`,
              })),
            ]}
          />
        </div>

        {msg && (
          <div style={{ padding: "0.65rem 0.9rem", borderRadius: "0.5rem", backgroundColor: "#DCFCE7", color: "#166534", fontSize: "0.84rem", fontWeight: 600 }}>
            {msg}
          </div>
        )}
        {err && (
          <div style={{ padding: "0.65rem 0.9rem", borderRadius: "0.5rem", backgroundColor: "#FEE2E2", color: "#991B1B", fontSize: "0.84rem", fontWeight: 600 }}>
            {err}
          </div>
        )}
      </section>

      <div style={{ display: "grid", gap: "0.65rem" }}>
        {displayedItems.length === 0 ? (
          <div
            style={{
              backgroundColor: "#FFFFFF",
              border: "1px solid #E2E8F0",
              borderRadius: "0.75rem",
              padding: "2rem",
              textAlign: "center",
              color: oystaTheme.colors.status.neutral,
              fontSize: "0.88rem",
            }}
          >
            No menu items match this filter or role preview.
          </div>
        ) : (
          displayedItems.map((item) => {
            const globalIndex = items.findIndex((i) => i.href === item.href);
            const isAdminLock = item.href === "/admin/users";
            const isDropTarget = dropTargetHref === item.href && dragHref !== item.href;

            return (
              <div
                key={item.href}
                draggable
                onDragStart={() => setDragHref(item.href)}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dropTargetHref !== item.href) setDropTargetHref(item.href);
                }}
                onDragLeave={() => {
                  if (dropTargetHref === item.href) setDropTargetHref(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragHref) dropBefore(dragHref, item.href);
                  setDragHref(null);
                  setDropTargetHref(null);
                }}
                onDragEnd={() => {
                  setDragHref(null);
                  setDropTargetHref(null);
                }}
                style={{
                  backgroundColor: item.visible ? "#FFFFFF" : "#F8FAFC",
                  border: isDropTarget
                    ? `2px dashed ${oystaTheme.colors.orange[500]}`
                    : "1px solid #E2E8F0",
                  borderRadius: "0.75rem",
                  padding: "0.9rem 1rem",
                  display: "grid",
                  gap: "0.7rem",
                  opacity: item.visible ? 1 : 0.72,
                  transition: "border-color 0.15s ease, opacity 0.15s ease",
                }}
              >
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.65rem", alignItems: "center", justifyContent: "space-between" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flex: "1 1 320px", minWidth: 0 }}>
                    <span
                      title="Drag to reorder"
                      style={{
                        cursor: "grab",
                        padding: "0.3rem 0.45rem",
                        borderRadius: "0.35rem",
                        backgroundColor: "#F1F5F9",
                        color: "#475569",
                        fontSize: "0.85rem",
                        fontWeight: 700,
                        userSelect: "none",
                      }}
                    >
                      ⋮⋮
                    </span>
                    <span
                      style={{
                        fontFamily: "monospace",
                        fontSize: "0.74rem",
                        fontWeight: 700,
                        color: oystaTheme.colors.navy[900],
                        backgroundColor: "#E2E8F0",
                        padding: "0.18rem 0.45rem",
                        borderRadius: "0.35rem",
                      }}
                    >
                      #{globalIndex + 1}
                    </span>
                    <div style={{ display: "grid", gap: "0.15rem", flex: 1, minWidth: "160px" }}>
                      <input
                        value={item.label}
                        onChange={(e) => updateItem(item.href, { label: e.target.value })}
                        aria-label={`Menu label for ${item.href}`}
                        style={{
                          padding: "0.38rem 0.55rem",
                          border: "1px solid #CBD5E1",
                          borderRadius: "0.4rem",
                          fontWeight: 700,
                          fontSize: "0.86rem",
                          color: oystaTheme.colors.navy[900],
                        }}
                      />
                      <span style={{ fontSize: "0.72rem", fontFamily: "monospace", color: oystaTheme.colors.status.neutral }}>
                        {item.href}
                        {item.requiredPermission ? ` · perm: ${item.requiredPermission}` : " · open to assigned roles"}
                      </span>
                    </div>
                  </div>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", alignItems: "center" }}>
                    <select
                      value={item.section}
                      onChange={(e) => updateItem(item.href, { section: e.target.value as SidebarSection })}
                      aria-label={`Section for ${item.label}`}
                      style={{
                        padding: "0.38rem 0.55rem",
                        border: "1px solid #CBD5E1",
                        borderRadius: "0.4rem",
                        fontSize: "0.78rem",
                        fontWeight: 600,
                        color: oystaTheme.colors.navy[900],
                        backgroundColor: "#FFFFFF",
                      }}
                    >
                      <option value="MANAGEMENT">Management</option>
                      <option value="OPERATIONS">Store &amp; Outlet Ops</option>
                    </select>

                    <button
                      type="button"
                      disabled={globalIndex === 0}
                      onClick={() => moveItem(item.href, -1)}
                      title="Move up"
                      style={{
                        padding: "0.35rem 0.55rem",
                        borderRadius: "0.38rem",
                        border: "1px solid #CBD5E1",
                        backgroundColor: globalIndex === 0 ? "#F1F5F9" : "#FFFFFF",
                        color: globalIndex === 0 ? "#94A3B8" : oystaTheme.colors.navy[900],
                        fontWeight: 800,
                        cursor: globalIndex === 0 ? "not-allowed" : "pointer",
                        fontSize: "0.8rem",
                      }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={globalIndex === items.length - 1}
                      onClick={() => moveItem(item.href, 1)}
                      title="Move down"
                      style={{
                        padding: "0.35rem 0.55rem",
                        borderRadius: "0.38rem",
                        border: "1px solid #CBD5E1",
                        backgroundColor: globalIndex === items.length - 1 ? "#F1F5F9" : "#FFFFFF",
                        color: globalIndex === items.length - 1 ? "#94A3B8" : oystaTheme.colors.navy[900],
                        fontWeight: 800,
                        cursor: globalIndex === items.length - 1 ? "not-allowed" : "pointer",
                        fontSize: "0.8rem",
                      }}
                    >
                      ↓
                    </button>

                    <button
                      type="button"
                      disabled={isAdminLock}
                      onClick={() => updateItem(item.href, { visible: !item.visible })}
                      title={isAdminLock ? "Users & Locations must remain visible for Admins" : "Show or hide menu item"}
                      style={{
                        padding: "0.36rem 0.65rem",
                        borderRadius: "0.38rem",
                        border: "none",
                        backgroundColor: item.visible ? "#DCFCE7" : "#FEE2E2",
                        color: item.visible ? "#166534" : "#991B1B",
                        fontWeight: 700,
                        fontSize: "0.75rem",
                        cursor: isAdminLock ? "not-allowed" : "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {isAdminLock ? "Locked On" : item.visible ? "Shown" : "Hidden"}
                    </button>
                  </div>
                </div>

                <div style={{ display: "grid", gap: "0.4rem", paddingTop: "0.55rem", borderTop: "1px solid #F1F5F9" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.4rem" }}>
                    <span style={{ fontSize: "0.74rem", fontWeight: 700, color: "#475569" }}>
                      Assigned Roles ({item.allowedRoles.length} / {roles.length}):
                    </span>
                    <div style={{ display: "flex", gap: "0.35rem" }}>
                      <button
                        type="button"
                        onClick={() => setQuickRoles(item.href, "ALL")}
                        style={{ padding: "0.18rem 0.48rem", borderRadius: "0.35rem", border: "1px solid #CBD5E1", backgroundColor: "#F8FAFC", fontSize: "0.7rem", fontWeight: 600, cursor: "pointer" }}
                      >
                        All Roles
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuickRoles(item.href, "MGMT")}
                        style={{ padding: "0.18rem 0.48rem", borderRadius: "0.35rem", border: "1px solid #CBD5E1", backgroundColor: "#F8FAFC", fontSize: "0.7rem", fontWeight: 600, cursor: "pointer" }}
                      >
                        Mgmt Only
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuickRoles(item.href, "CLEAR")}
                        style={{ padding: "0.18rem 0.48rem", borderRadius: "0.35rem", border: "1px solid #CBD5E1", backgroundColor: "#F8FAFC", fontSize: "0.7rem", fontWeight: 600, cursor: "pointer" }}
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.38rem" }}>
                    {roles.map((role) => {
                      const active = item.allowedRoles.includes(role.code);
                      const locked = isAdminLock && role.code === "ADMIN";
                      return (
                        <button
                          key={role.code}
                          type="button"
                          disabled={locked}
                          onClick={() => toggleRole(item.href, role.code)}
                          title={locked ? "ADMIN always keeps access to Users & Locations" : `${active ? "Remove" : "Assign"} ${role.name}`}
                          style={{
                            padding: "0.24rem 0.6rem",
                            borderRadius: "999px",
                            border: active ? `1px solid ${oystaTheme.colors.navy[900]}` : "1px solid #CBD5E1",
                            backgroundColor: active ? oystaTheme.colors.navy[900] : "#FFFFFF",
                            color: active ? "#FFFFFF" : "#475569",
                            fontSize: "0.72rem",
                            fontWeight: 700,
                            cursor: locked ? "not-allowed" : "pointer",
                          }}
                        >
                          {active ? "✓ " : ""}
                          {role.code}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
