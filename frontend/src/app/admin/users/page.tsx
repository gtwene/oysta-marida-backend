"use client";

import { useEffect, useState, type FormEvent } from "react";
import { oystaTheme } from "@oysta/ui";
import { AuthGuard } from "../../../components/AuthGuard";
import { PageLoader } from "../../../components/PageLoader";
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
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const [selectedLocationId, setSelectedLocationId] = useState("");
  const [locCode, setLocCode] = useState("");
  const [locName, setLocName] = useState("");
  const [locType, setLocType] = useState("UNIT_STORE");
  const [locOutletId, setLocOutletId] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"users" | "locations">("users");

  async function loadData() {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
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
      setError("Cannot reach API server on port 4000. Ensure backend is running (npm run dev in backend/).");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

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

    const data = (await res.json()) as { user?: UserDto; error?: { message: string } };
    if (!res.ok) {
      setError(data.error?.message ?? "Failed to create user");
      return;
    }

    setMessage(`Created user "${data.user?.username}"`);
    setUsername("");
    setFullName("");
    setPassword("");
    setPin("");
    await loadData();
  }

  async function handleDeleteUser(userId: string, uname: string) {
    setError(null);
    setMessage(null);
    const token = getStoredToken();
    if (!token) return;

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

    const res = await fetch(`${getApiUrl()}/api/v1/admin/locations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        code: locCode,
        name: locName,
        locationType: locType,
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
      <main style={{ maxWidth: "1140px", margin: "0 auto", display: "grid", gap: "1.25rem" }}>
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

        {activeTab === "users" ? (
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
                  <span>Password (Web)</span>
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Min 8 chars" style={{ padding: "0.55rem 0.65rem" }} />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Tablet PIN</span>
                  <input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="4-12 digits" style={{ padding: "0.55rem 0.65rem" }} />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Role</span>
                  <select value={selectedRoleId} onChange={(e) => setSelectedRoleId(e.target.value)} style={{ padding: "0.55rem 0.65rem" }}>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>{r.name} ({r.code})</option>
                    ))}
                  </select>
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Location Scope</span>
                  <select value={selectedLocationId} onChange={(e) => setSelectedLocationId(e.target.value)} style={{ padding: "0.55rem 0.65rem" }}>
                    <option value="">All / Global</option>
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>{loc.name} ({loc.code})</option>
                    ))}
                  </select>
                </label>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="submit"
                  style={{
                    padding: "0.65rem 1.35rem",
                    borderRadius: "0.55rem",
                    backgroundColor: oystaTheme.colors.orange[500],
                    color: "#fff",
                    fontWeight: 700,
                    border: "none",
                    cursor: "pointer",
                  }}
                >
                  + Create User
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
                  {users.map((u) => {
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
                            <div style={{ fontSize: "0.8rem", color: oystaTheme.colors.status.neutral }}>@{u.username}</div>
                          </div>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                          {u.username !== "superadmin" ? (
                            <>
                              <select
                                aria-label={`Role for ${u.username}`}
                                value={u.roles[0]?.role.id ?? ""}
                                onChange={(e) =>
                                  void handleChangeRole(
                                    u.id,
                                    u.username,
                                    e.target.value,
                                    u.outletScopes?.[0]?.locationId ?? undefined,
                                  )
                                }
                                style={{ padding: "0.45rem 0.6rem", fontSize: "0.84rem", color: oystaTheme.colors.navy[900], width: "auto", maxWidth: "240px" }}
                              >
                                {roles.map((r) => (
                                  <option key={r.id} value={r.id}>
                                    {r.name} ({r.code})
                                  </option>
                                ))}
                              </select>
                              <select
                                aria-label={`Location for ${u.username}`}
                                value={u.outletScopes?.[0]?.locationId ?? ""}
                                onChange={(e) =>
                                  void handleChangeRole(
                                    u.id,
                                    u.username,
                                    u.roles[0]?.role.id ?? "",
                                    e.target.value || undefined,
                                  )
                                }
                                style={{ padding: "0.45rem 0.6rem", fontSize: "0.84rem", color: oystaTheme.colors.navy[900], width: "auto", maxWidth: "220px" }}
                              >
                                <option value="">No Location Scope</option>
                                {locations.map((loc) => (
                                  <option key={loc.id} value={loc.id}>
                                    {loc.name}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => void handleDeleteUser(u.id, u.username)}
                                style={{
                                  padding: "0.45rem 0.75rem",
                                  borderRadius: "0.45rem",
                                  backgroundColor: "#FEE2E2",
                                  color: "#991B1B",
                                  border: "1px solid #FCA5A5",
                                  fontSize: "0.82rem",
                                  fontWeight: 700,
                                  cursor: "pointer",
                                }}
                              >
                                Delete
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
                      </div>
                    );
                  })}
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
                  <select value={locType} onChange={(e) => setLocType(e.target.value)} style={{ padding: "0.55rem 0.65rem" }}>
                    <option value="CENTRAL_STORE">Central Store</option>
                    <option value="UNIT_STORE">Unit Store</option>
                    <option value="BAR">Bar</option>
                    <option value="KITCHEN">Kitchen</option>
                    <option value="COLD_ROOM">Cold Room</option>
                    <option value="HOUSEKEEPING">Housekeeping</option>
                  </select>
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Outlet</span>
                  <select value={locOutletId} onChange={(e) => setLocOutletId(e.target.value)} style={{ padding: "0.55rem 0.65rem" }}>
                    <option value="">Central (No Outlet)</option>
                    {outlets.map((o) => (
                      <option key={o.id} value={o.id}>{o.name} ({o.code})</option>
                    ))}
                  </select>
                </label>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="submit"
                  style={{
                    padding: "0.65rem 1.35rem",
                    borderRadius: "0.55rem",
                    backgroundColor: oystaTheme.colors.orange[500],
                    color: "#fff",
                    fontWeight: 700,
                    border: "none",
                    cursor: "pointer",
                  }}
                >
                  + Add Location
                </button>
              </div>
            </form>

            {loading ? (
              <PageLoader label="Loading locations..." />
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "0.75rem" }}>
                {locations.map((loc) => (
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
            )}
          </section>
        )}
      </main>
    </AuthGuard>
  );
}
