"use client";

import { useEffect, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { PageLoader } from "../../../components/PageLoader";
import { Pagination } from "../../../components/Pagination";
import { SearchableSelect } from "../../../components/SearchableSelect";
import { SidebarConfigManager } from "../../../components/SidebarConfigManager";
import { useRealtimeRefresh } from "../../../hooks/useRealtimeRefresh";
import { getApiUrl, getStoredToken } from "../../../lib/auth-client";

interface RoleDto {
  id: string;
  code: string;
  name: string;
}

interface UserDto {
  id: string;
  username: string;
  email: string | null;
  phone: string | null;
  fullName: string;
  isActive: boolean;
  roles: Array<{ role: RoleDto }>;
  outletScopes?: Array<{ locationId: string | null; outletId: string | null }>;
}

interface LocationDto {
  id: string;
  code: string;
  name: string;
  locationType: string;
  stockStage?: string;
  outletId?: string | null;
  outlet?: { code: string; name: string } | null;
}

interface OutletDto {
  id: string;
  code: string;
  name: string;
}

function generateUsernameFromFullName(name: string, existingUsernames: string[]): string {
  const parts = name
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((p) => p.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);
  if (parts.length === 0) return "";
  const base = parts.length === 1 ? parts[0]! : `${parts[0]![0]}.${parts[parts.length - 1]}`;
  const taken = new Set(existingUsernames.map((u) => u.toLowerCase()));
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}${suffix}`)) {
    suffix += 1;
  }
  return `${base}${suffix}`;
}

export default function AdminUsersPage() {
  const [roles, setRoles] = useState<RoleDto[]>([]);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [locations, setLocations] = useState<LocationDto[]>([]);
  const [outlets, setOutlets] = useState<OutletDto[]>([]);
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const [selectedLocationId, setSelectedLocationId] = useState("");
  const [locCode, setLocCode] = useState("");
  const [locName, setLocName] = useState("");
  const [locType, setLocType] = useState("UNIT_STORE");
  const [locStage, setLocStage] = useState("SUB_STORE_3_OPERATING");
  const [locOutletId, setLocOutletId] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"users" | "locations" | "sidebar">("users");
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editFullName, setEditFullName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPin, setEditPin] = useState("");
  const [editResetPassword, setEditResetPassword] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  const [creatingLocation, setCreatingLocation] = useState(false);
  const [userPage, setUserPage] = useState(1);
  const [userPageSize, setUserPageSize] = useState(10);
  const [locPage, setLocPage] = useState(1);
  const [locPageSize, setLocPageSize] = useState(12);

  async function loadData(silent = false) {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const [rolesRes, usersRes, locsRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/admin/roles`, { headers }),
        fetch(`${getApiUrl()}/api/v1/admin/users`, { headers }),
        fetch(`${getApiUrl()}/api/v1/admin/locations`, { headers }),
      ]);
      if (rolesRes.ok) {
        const rData = (await rolesRes.json()) as { roles: RoleDto[] };
        setRoles(rData.roles);
        if (rData.roles[0] && !selectedRoleId) {
          setSelectedRoleId(rData.roles[0].id);
        }
      }
      if (usersRes.ok) {
        const uData = (await usersRes.json()) as { users: UserDto[] };
        setUsers(uData.users);
      }
      if (locsRes.ok) {
        const lData = (await locsRes.json()) as { locations: LocationDto[]; outlets: OutletDto[] };
        setLocations(lData.locations);
        setOutlets(lData.outlets);
      }
    } catch {
      if (!silent) {
        setError("Cannot reach API server on port 4000. Ensure backend is running (npm run dev in backend/).");
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  useRealtimeRefresh(["admin", "sidebar"], () => loadData(true));

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const token = getStoredToken();
    if (!token) return;

    const resolvedUsername = generateUsernameFromFullName(
      fullName,
      users.map((u) => u.username),
    );
    if (resolvedUsername.length < 3) {
      setError("Enter a full name (e.g. Godfrey Twene) so username can be generated.");
      return;
    }

    setCreatingUser(true);
    try {
      const locObj = locations.find((l) => l.id === selectedLocationId);
      const res = await fetch(`${getApiUrl()}/api/v1/admin/users`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          username: resolvedUsername,
          fullName,
          ...(phone.trim() ? { phone: phone.trim(), sendSms: true } : {}),
          ...(password ? { password } : {}),
          ...(pin ? { pin } : {}),
          roleIds: [selectedRoleId],
          ...(selectedLocationId
            ? {
                outletScopes: [
                  {
                    locationId: selectedLocationId,
                    ...(locObj?.outletId ? { outletId: locObj.outletId } : {}),
                  },
                ],
              }
            : {}),
        }),
      });

      const data = (await res.json()) as {
        user?: UserDto;
        temporaryPassword?: string;
        smsStatus?: { sent: boolean; recipient?: string; error?: string };
        error?: { message: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? "Failed to create user");
        return;
      }

      const smsNote = data.smsStatus?.sent
        ? `SMS sent to ${data.smsStatus.recipient} with temporary password.`
        : `Temp password: ${data.temporaryPassword ?? "(set)"} (${data.smsStatus?.error ?? "no SMS sent"})`;
      setMessage(`Created user "${data.user?.username}". ${smsNote}`);
      setUsername("");
      setFullName("");
      setPhone("");
      setPassword("");
      setPin("");
      await loadData();
    } catch {
      setError("Network error while creating user.");
    } finally {
      setCreatingUser(false);
    }
  }

  function startEditUser(u: UserDto) {
    setEditingUserId(u.id);
    setEditFullName(u.fullName);
    setEditPhone(u.phone ?? "");
    setEditEmail(u.email ?? "");
    setEditPin("");
    setEditResetPassword(false);
  }

  async function handleSaveUserEdit(userId: string, uname: string) {
    setError(null);
    setMessage(null);
    const token = getStoredToken();
    if (!token) return;

    setSavingUserId(userId);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/admin/users/${userId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fullName: editFullName,
          phone: editPhone.trim() || null,
          email: editEmail.trim() || null,
          ...(editPin.trim() ? { pin: editPin.trim() } : {}),
          resetPassword: editResetPassword,
        }),
      });
      const data = (await res.json()) as {
        temporaryPassword?: string;
        smsStatus?: { sent: boolean; recipient?: string; error?: string };
        error?: { message: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? "Failed to update user");
        return;
      }

      const extra = data.temporaryPassword
        ? data.smsStatus?.sent
          ? ` Temp password sent via SMS to ${data.smsStatus.recipient}.`
          : ` Temp password: ${data.temporaryPassword} (${data.smsStatus?.error ?? "no SMS"})`
        : "";
      setMessage(`Updated user "${uname}".${extra}`);
      setEditingUserId(null);
      await loadData();
    } catch {
      setError("Network error while updating user.");
    } finally {
      setSavingUserId(null);
    }
  }

  async function handleDeleteUser(userId: string, uname: string) {
    setError(null);
    setMessage(null);
    const token = getStoredToken();
    if (!token) return;

    setDeletingUserId(userId);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/admin/users/${userId}`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason: `Deleted by Super Admin` }),
      });
      const data = (await res.json()) as { error?: { message: string } };
      if (!res.ok) {
        setError(data.error?.message ?? "Failed to delete user");
        return;
      }
      setMessage(`Deleted user "${uname}"`);
      await loadData();
    } catch {
      setError("Network error while deleting user.");
    } finally {
      setDeletingUserId(null);
    }
  }

  async function handleChangeRole(userId: string, uname: string, newRoleId: string, locationId?: string) {
    setError(null);
    setMessage(null);
    const token = getStoredToken();
    if (!token) return;

    const locObj = locations.find((l) => l.id === locationId);
    const res = await fetch(`${getApiUrl()}/api/v1/admin/users/${userId}/roles`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        roleIds: [newRoleId],
        outletScopes: locationId
          ? [{ locationId, ...(locObj?.outletId ? { outletId: locObj.outletId } : {}) }]
          : [],
        reason: "Role/location updated by Super Admin",
      }),
    });
    const data = (await res.json()) as { error?: { message: string } };
    if (!res.ok) {
      setError(data.error?.message ?? "Failed to update role");
      return;
    }
    setMessage(`Updated role for "${uname}"`);
    await loadData();
  }

  async function handleCreateLocation(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const token = getStoredToken();
    if (!token) return;

    setCreatingLocation(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/admin/locations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          code: locCode,
          name: locName,
          locationType: locType,
          stockStage: locStage,
          outletId: locOutletId || null,
        }),
      });
      const data = (await res.json()) as { error?: { message: string } };
      if (!res.ok) {
        setError(data.error?.message ?? "Failed to create location");
        return;
      }
      setMessage(`Added location "${locName}"`);
      setLocCode("");
      setLocName("");
      await loadData();
    } catch {
      setError("Network error while creating location.");
    } finally {
      setCreatingLocation(false);
    }
  }

  async function handleDeleteLocation(id: string, name: string) {
    setError(null);
    setMessage(null);
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${getApiUrl()}/api/v1/admin/locations/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      setError("Failed to delete location");
      return;
    }
    setMessage(`Removed location "${name}"`);
    await loadData();
  }

  return (
    <AuthGuard requiredRoles={["ADMIN"]}>
      <main style={{ width: "100%", display: "grid", gap: "1.25rem" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
          <div>
            <h1 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.55rem", fontWeight: 800, margin: 0 }}>
              Users, Roles &amp; Locations
            </h1>
            <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.88rem", marginTop: "0.2rem" }}>
              Manage staff accounts, tablet PINs, role permissions, and store/kitchen locations. Every change is audited.
            </p>
          </div>

          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button
              type="button"
              onClick={() => setActiveTab("users")}
              style={{
                padding: "0.55rem 1rem",
                borderRadius: "0.5rem",
                border: "none",
                fontWeight: 700,
                cursor: "pointer",
                backgroundColor: activeTab === "users" ? oystaTheme.colors.navy[900] : "#E2E8F0",
                color: activeTab === "users" ? "#FFFFFF" : oystaTheme.colors.navy[900],
              }}
            >
              Staff &amp; Roles ({users.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("locations")}
              style={{
                padding: "0.55rem 1rem",
                borderRadius: "0.5rem",
                border: "none",
                fontWeight: 700,
                cursor: "pointer",
                backgroundColor: activeTab === "locations" ? oystaTheme.colors.navy[900] : "#E2E8F0",
                color: activeTab === "locations" ? "#FFFFFF" : oystaTheme.colors.navy[900],
              }}
            >
              Locations ({locations.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("sidebar")}
              style={{
                padding: "0.55rem 1rem",
                borderRadius: "0.5rem",
                border: "none",
                fontWeight: 700,
                cursor: "pointer",
                backgroundColor: activeTab === "sidebar" ? oystaTheme.colors.navy[900] : "#E2E8F0",
                color: activeTab === "sidebar" ? "#FFFFFF" : oystaTheme.colors.navy[900],
              }}
            >
              Sidebar &amp; Menus
            </button>
          </div>
        </header>

        {message && (
          <div style={{ padding: "0.75rem 1rem", borderRadius: "0.6rem", backgroundColor: "#DCFCE7", color: "#166534", fontWeight: 600, fontSize: "0.9rem" }}>
            {message}
          </div>
        )}
        {error && (
          <div style={{ padding: "0.75rem 1rem", borderRadius: "0.6rem", backgroundColor: "#FEE2E2", color: "#991B1B", fontWeight: 600, fontSize: "0.9rem" }}>
            {error}
          </div>
        )}

        {activeTab === "sidebar" ? (
          <SidebarConfigManager />
        ) : activeTab === "users" ? (
          <>
            <form
              onSubmit={handleCreateUser}
              style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", display: "grid", gap: "0.9rem" }}
            >
              <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem" }}>
                Create Staff Account
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.85rem" }}>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Full Name</span>
                  <input
                    value={fullName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFullName(val);
                      setUsername(generateUsernameFromFullName(val, users.map((u) => u.username)));
                    }}
                    required
                    placeholder="e.g. Godfrey Twene"
                    style={{ padding: "0.55rem 0.65rem" }}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Username (Auto-generated)</span>
                  <input
                    value={username}
                    readOnly
                    placeholder="e.g. g.twene"
                    style={{ padding: "0.55rem 0.65rem", backgroundColor: "#F8FAFC", color: oystaTheme.colors.navy[800], fontWeight: 600 }}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Phone (for SMS Temp Password)</span>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="e.g. 0241234567"
                    style={{ padding: "0.55rem 0.65rem" }}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Password (Optional — auto-temp if blank)</span>
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Auto-generated if blank" style={{ padding: "0.55rem 0.65rem" }} />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Tablet PIN</span>
                  <input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="4-12 digits" style={{ padding: "0.55rem 0.65rem" }} />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Role</span>
                  <SearchableSelect
                    value={selectedRoleId}
                    onChange={setSelectedRoleId}
                    placeholder="Select role..."
                    searchPlaceholder="Search role..."
                    options={roles.map((r) => ({
                      value: r.id,
                      label: `${r.name} (${r.code})`,
                      keywords: `${r.name} ${r.code}`,
                    }))}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Location Scope</span>
                  <SearchableSelect
                    value={selectedLocationId}
                    onChange={setSelectedLocationId}
                    placeholder="All / Global"
                    searchPlaceholder="Search location..."
                    options={[
                      { value: "", label: "All / Global" },
                      ...locations.map((loc) => ({
                        value: loc.id,
                        label: `${loc.name} (${loc.code})`,
                        keywords: `${loc.name} ${loc.code}`,
                      })),
                    ]}
                  />
                </label>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="submit"
                  disabled={creatingUser}
                  style={{
                    padding: "0.65rem 1.35rem",
                    borderRadius: "0.55rem",
                    backgroundColor: oystaTheme.colors.orange[500],
                    color: "#fff",
                    fontWeight: 700,
                    border: "none",
                    cursor: creatingUser ? "wait" : "pointer",
                    opacity: creatingUser ? 0.65 : 1,
                  }}
                >
                  {creatingUser ? "Creating User & Sending SMS..." : "+ Create User"}
                </button>
              </div>
            </form>

            <section style={{ display: "grid", gap: "0.65rem" }}>
              <h2 style={{ fontSize: "1.05rem", fontWeight: 700, color: oystaTheme.colors.navy[900], margin: 0 }}>
                Active Users ({users.length})
              </h2>
              {loading ? (
                <PageLoader label="Loading users, roles & locations..." />
              ) : (
                <div style={{ display: "grid", gap: "0.6rem" }}>
                  {users.slice((userPage - 1) * userPageSize, userPage * userPageSize).map((u) => {
                    const initials = u.fullName
                      .split(" ")
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((p) => p[0]?.toUpperCase() ?? "")
                      .join("");
                    return (
                      <div
                        key={u.id}
                        style={{
                          padding: "0.9rem 1rem",
                          backgroundColor: "#FFFFFF",
                          border: "1px solid #E2E8F0",
                          borderRadius: "0.75rem",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: "0.75rem",
                          boxShadow: "0 1px 2px rgba(15,23,42,0.04)",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                          <div
                            style={{
                              width: "36px",
                              height: "36px",
                              borderRadius: "999px",
                              backgroundColor: oystaTheme.colors.navy[900],
                              color: oystaTheme.colors.gold[400],
                              display: "grid",
                              placeItems: "center",
                              fontWeight: 800,
                              fontSize: "0.8rem",
                              flexShrink: 0,
                            }}
                          >
                            {initials}
                          </div>
                          <div>
                            <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900] }}>{u.fullName}</div>
                            <div style={{ fontSize: "0.8rem", color: oystaTheme.colors.status.neutral }}>
                              @{u.username}{u.phone ? ` · ${u.phone}` : ""}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                          {u.username !== "superadmin" ? (
                            <>
                              <div style={{ minWidth: "200px" }}>
                                <SearchableSelect
                                  value={u.roles[0]?.role.id ?? ""}
                                  onChange={(val) =>
                                    void handleChangeRole(
                                      u.id,
                                      u.username,
                                      val,
                                      u.outletScopes?.[0]?.locationId ?? undefined,
                                    )
                                  }
                                  placeholder="Select role..."
                                  searchPlaceholder="Search role..."
                                  options={roles.map((r) => ({
                                    value: r.id,
                                    label: `${r.name} (${r.code})`,
                                    keywords: `${r.name} ${r.code}`,
                                  }))}
                                />
                              </div>
                              <div style={{ minWidth: "190px" }}>
                                <SearchableSelect
                                  value={u.outletScopes?.[0]?.locationId ?? ""}
                                  onChange={(val) =>
                                    void handleChangeRole(
                                      u.id,
                                      u.username,
                                      u.roles[0]?.role.id ?? "",
                                      val || undefined,
                                    )
                                  }
                                  placeholder="No Location Scope"
                                  searchPlaceholder="Search location..."
                                  options={[
                                    { value: "", label: "No Location Scope" },
                                    ...locations.map((loc) => ({
                                      value: loc.id,
                                      label: loc.name,
                                      keywords: `${loc.name} ${loc.code}`,
                                    })),
                                  ]}
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => startEditUser(u)}
                                style={{
                                  padding: "0.45rem 0.75rem",
                                  borderRadius: "0.45rem",
                                  backgroundColor: "#F1F5F9",
                                  color: oystaTheme.colors.navy[900],
                                  border: "1px solid #CBD5E1",
                                  fontSize: "0.82rem",
                                  fontWeight: 700,
                                  cursor: "pointer",
                                }}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={deletingUserId === u.id}
                                onClick={() => void handleDeleteUser(u.id, u.username)}
                                style={{
                                  padding: "0.45rem 0.75rem",
                                  borderRadius: "0.45rem",
                                  backgroundColor: "#FEE2E2",
                                  color: "#991B1B",
                                  border: "1px solid #FCA5A5",
                                  fontSize: "0.82rem",
                                  fontWeight: 700,
                                  cursor: deletingUserId === u.id ? "wait" : "pointer",
                                  opacity: deletingUserId === u.id ? 0.6 : 1,
                                }}
                              >
                                {deletingUserId === u.id ? "Deleting..." : "Delete"}
                              </button>
                            </>
                          ) : (
                            <span
                              style={{
                                padding: "0.25rem 0.65rem",
                                borderRadius: "999px",
                                backgroundColor: "#FFF7ED",
                                color: oystaTheme.colors.orange[600],
                                fontSize: "0.78rem",
                                fontWeight: 700,
                              }}
                            >
                              {u.roles.map((r) => r.role.code).join(", ")} (Protected)
                            </span>
                          )}
                        </div>
                        {editingUserId === u.id && (
                          <div
                            style={{
                              width: "100%",
                              marginTop: "0.5rem",
                              paddingTop: "0.75rem",
                              borderTop: "1px solid #E2E8F0",
                              display: "grid",
                              gap: "0.75rem",
                            }}
                          >
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "0.65rem" }}>
                              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem", fontWeight: 600 }}>
                                <span>Full Name</span>
                                <input value={editFullName} onChange={(e) => setEditFullName(e.target.value)} style={{ padding: "0.45rem 0.55rem" }} />
                              </label>
                              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem", fontWeight: 600 }}>
                                <span>Phone (SMS)</span>
                                <input value={editPhone} onChange={(e) => setEditPhone(e.target.value)} placeholder="e.g. 0241234567" style={{ padding: "0.45rem 0.55rem" }} />
                              </label>
                              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem", fontWeight: 600 }}>
                                <span>Email</span>
                                <input value={editEmail} onChange={(e) => setEditEmail(e.target.value)} placeholder="Optional" style={{ padding: "0.45rem 0.55rem" }} />
                              </label>
                              <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.8rem", fontWeight: 600 }}>
                                <span>New Tablet PIN (Optional)</span>
                                <input type="password" inputMode="numeric" value={editPin} onChange={(e) => setEditPin(e.target.value)} placeholder="Leave blank to keep" style={{ padding: "0.45rem 0.55rem" }} />
                              </label>
                            </div>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
                              <label style={{ display: "flex", alignItems: "center", gap: "0.45rem", fontSize: "0.82rem", fontWeight: 600 }}>
                                <input
                                  type="checkbox"
                                  checked={editResetPassword}
                                  onChange={(e) => setEditResetPassword(e.target.checked)}
                                  style={{ width: "auto" }}
                                />
                                <span>Reset &amp; SMS new temporary password (forces change on login)</span>
                              </label>
                              <div style={{ display: "flex", gap: "0.5rem" }}>
                                <button
                                  type="button"
                                  onClick={() => setEditingUserId(null)}
                                  style={{ padding: "0.45rem 0.85rem", borderRadius: "0.45rem", backgroundColor: "#E2E8F0", color: oystaTheme.colors.navy[900], border: "none", fontWeight: 600, cursor: "pointer" }}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={savingUserId === u.id}
                                  onClick={() => void handleSaveUserEdit(u.id, u.username)}
                                  style={{
                                    padding: "0.45rem 0.95rem",
                                    borderRadius: "0.45rem",
                                    backgroundColor: oystaTheme.colors.navy[900],
                                    color: "#FFFFFF",
                                    border: "none",
                                    fontWeight: 700,
                                    cursor: savingUserId === u.id ? "wait" : "pointer",
                                    opacity: savingUserId === u.id ? 0.65 : 1,
                                  }}
                                >
                                  {savingUserId === u.id ? "Saving..." : "Save Changes"}
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <Pagination
                    totalItems={users.length}
                    page={userPage}
                    pageSize={userPageSize}
                    onPageChange={setUserPage}
                    onPageSizeChange={setUserPageSize}
                  />
                </div>
              )}
            </section>
          </>
        ) : (
          <section style={{ display: "grid", gap: "1rem" }}>
            <form
              onSubmit={handleCreateLocation}
              style={{ backgroundColor: "#FFFFFF", padding: "1.25rem", borderRadius: "0.85rem", display: "grid", gap: "0.9rem" }}
            >
              <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900], fontSize: "1rem" }}>
                Add Store / Kitchen / Bar Location
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "0.85rem" }}>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Code</span>
                  <input placeholder="e.g. TAY-BAR" value={locCode} onChange={(e) => setLocCode(e.target.value)} required style={{ padding: "0.55rem 0.65rem" }} />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Location Name</span>
                  <input placeholder="e.g. Tayiba Bar" value={locName} onChange={(e) => setLocName(e.target.value)} required style={{ padding: "0.55rem 0.65rem" }} />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Type</span>
                  <SearchableSelect
                    value={locType}
                    onChange={setLocType}
                    placeholder="Select type..."
                    searchPlaceholder="Search type..."
                    options={[
                      { value: "CENTRAL_STORE", label: "Central Store" },
                      { value: "UNIT_STORE", label: "Unit Store" },
                      { value: "BAR", label: "Bar" },
                      { value: "KITCHEN", label: "Kitchen" },
                      { value: "COLD_ROOM", label: "Cold Room" },
                      { value: "HOUSEKEEPING", label: "Housekeeping" },
                    ]}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Stock Stage</span>
                  <SearchableSelect
                    value={locStage}
                    onChange={setLocStage}
                    placeholder="Select stock stage..."
                    searchPlaceholder="Search stage..."
                    options={[
                      { value: "SUB_STORE_1_BULK", label: "Sub-store 1 · Bulk / Receiving" },
                      { value: "SUB_STORE_2_PROCESSED", label: "Sub-store 2 · Processed / Portioned" },
                      { value: "SUB_STORE_3_OPERATING", label: "Sub-store 3 · Operating Unit" },
                    ]}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Outlet</span>
                  <SearchableSelect
                    value={locOutletId}
                    onChange={setLocOutletId}
                    placeholder="Central (No Outlet)"
                    searchPlaceholder="Search outlet..."
                    options={[
                      { value: "", label: "Central (No Outlet)" },
                      ...outlets.map((o) => ({
                        value: o.id,
                        label: `${o.name} (${o.code})`,
                        keywords: `${o.name} ${o.code}`,
                      })),
                    ]}
                  />
                </label>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="submit"
                  disabled={creatingLocation}
                  style={{
                    padding: "0.65rem 1.35rem",
                    borderRadius: "0.55rem",
                    backgroundColor: oystaTheme.colors.orange[500],
                    color: "#fff",
                    fontWeight: 700,
                    border: "none",
                    cursor: creatingLocation ? "wait" : "pointer",
                    opacity: creatingLocation ? 0.65 : 1,
                  }}
                >
                  {creatingLocation ? "Adding Location..." : "+ Add Location"}
                </button>
              </div>
            </form>

            {loading ? (
              <PageLoader label="Loading locations..." />
            ) : (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "0.75rem" }}>
                  {locations.slice((locPage - 1) * locPageSize, locPage * locPageSize).map((loc) => (
                  <div
                    key={loc.id}
                    style={{
                      padding: "1rem",
                      backgroundColor: "#FFFFFF",
                      border: "1px solid #E2E8F0",
                      borderRadius: "0.75rem",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "0.75rem",
                      boxShadow: "0 1px 2px rgba(15,23,42,0.04)",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, color: oystaTheme.colors.navy[900] }}>{loc.name}</div>
                      <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", marginTop: "0.3rem", flexWrap: "wrap" }}>
                        <span style={{ fontFamily: "monospace", fontSize: "0.76rem", padding: "0.15rem 0.45rem", backgroundColor: "#F1F5F9", borderRadius: "0.35rem", color: oystaTheme.colors.navy[900] }}>
                          {loc.code}
                        </span>
                        <span style={{ fontSize: "0.74rem", fontWeight: 600, padding: "0.15rem 0.45rem", backgroundColor: "#EFF6FF", color: "#1D4ED8", borderRadius: "999px" }}>
                          {loc.locationType}
                        </span>
                        {loc.stockStage && (
                          <span style={{ fontSize: "0.72rem", fontWeight: 700, padding: "0.15rem 0.45rem", backgroundColor: loc.stockStage === "SUB_STORE_1_BULK" ? "#E0E7FF" : loc.stockStage === "SUB_STORE_2_PROCESSED" ? "#FEF3C7" : "#DCFCE7", color: loc.stockStage === "SUB_STORE_1_BULK" ? "#1E3A8A" : loc.stockStage === "SUB_STORE_2_PROCESSED" ? "#92400E" : "#166534", borderRadius: "999px" }}>
                            {loc.stockStage === "SUB_STORE_1_BULK" ? "Sub-store 1 · Bulk" : loc.stockStage === "SUB_STORE_2_PROCESSED" ? "Sub-store 2 · Processed" : "Sub-store 3 · Unit"}
                          </span>
                        )}
                        {loc.outlet && (
                          <span style={{ fontSize: "0.75rem", color: oystaTheme.colors.status.neutral }}>
                            {loc.outlet.name}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteLocation(loc.id, loc.name)}
                      style={{
                        padding: "0.4rem 0.7rem",
                        borderRadius: "0.45rem",
                        backgroundColor: "#FEE2E2",
                        color: "#991B1B",
                        border: "1px solid #FCA5A5",
                        fontSize: "0.8rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        flexShrink: 0,
                      }}
                    >
                      Delete
                    </button>
                  </div>
                ))}
                </div>
                <Pagination
                  totalItems={locations.length}
                  page={locPage}
                  pageSize={locPageSize}
                  onPageChange={setLocPage}
                  onPageSizeChange={setLocPageSize}
                  pageSizeOptions={[12, 24, 48]}
                />
              </>
            )}
          </section>
        )}
      </main>
    </AuthGuard>
  );
}
