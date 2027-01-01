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

interface PasswordResetRequestDto {
  id: string;
  userId: string;
  username: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  roles: string[];
  note: string;
  status: "OPEN" | "RESOLVED";
  createdAt: string;
  resolvedAt: string | null;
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
  const [activeTab, setActiveTab] = useState<"users" | "locations" | "sidebar" | "escalation">("users");
  const [escalationRoleCodes, setEscalationRoleCodes] = useState<string[]>(["CEO", "COO"]);
  const [escalationRolesList, setEscalationRolesList] = useState<
    Array<{ id: string; code: string; name: string; activeUserCount: number }>
  >([]);
  const [escalationReason, setEscalationReason] = useState("");
  const [escalationUpdatedAt, setEscalationUpdatedAt] = useState<string | null>(null);
  const [savingEscalation, setSavingEscalation] = useState(false);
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
  const [resetRequests, setResetRequests] = useState<PasswordResetRequestDto[]>([]);
  const [resettingRequestId, setResettingRequestId] = useState<string | null>(null);
  const [dismissingRequestId, setDismissingRequestId] = useState<string | null>(null);
  const [resetCredential, setResetCredential] = useState<{
    username: string;
    fullName: string;
    temporaryPassword: string;
    smsStatus?: { sent: boolean; recipient?: string; error?: string };
  } | null>(null);
  const [copiedPassword, setCopiedPassword] = useState(false);
  const [userPage, setUserPage] = useState(1);
  const [userPageSize, setUserPageSize] = useState(10);
  const [locPage, setLocPage] = useState(1);
  const [locPageSize, setLocPageSize] = useState(12);
  const [locStageTab, setLocStageTab] = useState<"ALL" | "SUB_STORE_1_BULK" | "SUB_STORE_2_PROCESSED" | "SUB_STORE_3_OPERATING">("ALL");
  const [locCategoryFilter, setLocCategoryFilter] = useState("ALL");

  async function loadData(silent = false) {
    const token = getStoredToken();
    if (!token) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const [rolesRes, usersRes, locsRes, resetRes, escRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/admin/roles`, { headers }),
        fetch(`${getApiUrl()}/api/v1/admin/users`, { headers }),
        fetch(`${getApiUrl()}/api/v1/admin/locations`, { headers }),
        fetch(`${getApiUrl()}/api/v1/admin/password-reset-requests`, { headers }),
        fetch(`${getApiUrl()}/api/v1/admin/escalation-config`, { headers }),
      ]);
      if (escRes.ok) {
        const eData = (await escRes.json()) as {
          recipientRoleCodes?: string[];
          updatedAt?: string | null;
          roles?: Array<{ id: string; code: string; name: string; activeUserCount: number }>;
        };
        if (eData.recipientRoleCodes) setEscalationRoleCodes(eData.recipientRoleCodes);
        if (eData.roles) setEscalationRolesList(eData.roles);
        setEscalationUpdatedAt(eData.updatedAt ?? null);
      }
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
      if (resetRes.ok) {
        const rrData = (await resetRes.json()) as { requests: PasswordResetRequestDto[] };
        setResetRequests(rrData.requests);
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

  async function handleResolveResetRequest(reqItem: PasswordResetRequestDto) {
    setError(null);
    setMessage(null);
    setResetCredential(null);
    setCopiedPassword(false);
    const token = getStoredToken();
    if (!token) return;

    setResettingRequestId(reqItem.id);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/admin/password-reset-requests/${reqItem.id}/reset`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
      const data = (await res.json().catch(() => null)) as {
        temporaryPassword?: string;
        smsStatus?: { sent: boolean; recipient?: string; error?: string };
        error?: { message?: string };
      } | null;

      if (!res.ok) {
        setError(data?.error?.message ?? "Failed to reset password");
        return;
      }

      if (data?.temporaryPassword) {
        setResetCredential({
          username: reqItem.username,
          fullName: reqItem.fullName,
          temporaryPassword: data.temporaryPassword,
          smsStatus: data.smsStatus,
        });
      }
      setMessage(`Password reset for "${reqItem.username}". User must change password on next sign-in.`);
      await loadData(true);
    } catch {
      setError("Network error while resetting password.");
    } finally {
      setResettingRequestId(null);
    }
  }

  async function handleDismissResetRequest(reqItem: PasswordResetRequestDto) {
    setError(null);
    setMessage(null);
    const token = getStoredToken();
    if (!token) return;

    setDismissingRequestId(reqItem.id);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/admin/password-reset-requests/${reqItem.id}/dismiss`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason: "Dismissed by Super Admin" }),
      });
      const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        setError(data?.error?.message ?? "Failed to dismiss request");
        return;
      }
      setMessage(`Dismissed password reset request for "${reqItem.username}".`);
      await loadData(true);
    } catch {
      setError("Network error while dismissing request.");
    } finally {
      setDismissingRequestId(null);
    }
  }

  async function handleCopyTempPassword(pwd: string) {
    try {
      await navigator.clipboard.writeText(pwd);
      setCopiedPassword(true);
      window.setTimeout(() => setCopiedPassword(false), 2500);
    } catch {
      setError("Could not copy automatically — please highlight and copy the temporary password.");
    }
  }

  const openResetRequests = resetRequests.filter((r) => r.status === "OPEN");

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
              Manage staff accounts, staff PINs, role permissions, and store/kitchen locations. Every change is audited.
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
              Staff &amp; Roles ({users.length}){openResetRequests.length > 0 ? ` · ${openResetRequests.length} reset` : ""}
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
            <button
              type="button"
              onClick={() => setActiveTab("escalation")}
              style={{
                padding: "0.55rem 1rem",
                borderRadius: "0.5rem",
                border: "none",
                fontWeight: 700,
                cursor: "pointer",
                backgroundColor: activeTab === "escalation" ? oystaTheme.colors.navy[900] : "#E2E8F0",
                color: activeTab === "escalation" ? "#FFFFFF" : oystaTheme.colors.navy[900],
              }}
            >
              Stock Escalation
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

        {resetCredential && (
          <div
            style={{
              padding: "0.95rem 1.1rem",
              borderRadius: "0.75rem",
              backgroundColor: "#EFF6FF",
              border: "1px solid #93C5FD",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "0.75rem",
            }}
          >
            <div style={{ display: "grid", gap: "0.2rem" }}>
              <div style={{ fontWeight: 800, color: oystaTheme.colors.navy[900], fontSize: "0.92rem" }}>
                Temporary Password for {resetCredential.fullName} (@{resetCredential.username})
              </div>
              <div style={{ fontSize: "0.82rem", color: "#1E3A8A" }}>
                {resetCredential.smsStatus?.sent
                  ? `SMS sent to ${resetCredential.smsStatus.recipient}.`
                  : resetCredential.smsStatus?.error
                    ? `SMS not sent (${resetCredential.smsStatus.error}). Share this password securely.`
                    : "Share this temporary password securely with the employee. They must change it after signing in."}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
              <code
                style={{
                  padding: "0.45rem 0.75rem",
                  borderRadius: "0.45rem",
                  backgroundColor: "#FFFFFF",
                  border: "1px solid #BFDBFE",
                  fontWeight: 800,
                  fontSize: "1rem",
                  letterSpacing: "0.08em",
                  color: oystaTheme.colors.navy[900],
                }}
              >
                {resetCredential.temporaryPassword}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyTempPassword(resetCredential.temporaryPassword)}
                style={{
                  padding: "0.45rem 0.8rem",
                  borderRadius: "0.45rem",
                  border: "none",
                  backgroundColor: oystaTheme.colors.navy[900],
                  color: "#FFFFFF",
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {copiedPassword ? "Copied!" : "Copy Password"}
              </button>
              <button
                type="button"
                onClick={() => setResetCredential(null)}
                style={{
                  padding: "0.45rem 0.7rem",
                  borderRadius: "0.45rem",
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#FFFFFF",
                  color: "#475569",
                  fontSize: "0.82rem",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </div>
        )}

        {activeTab === "sidebar" ? (
          <SidebarConfigManager />
        ) : activeTab === "users" ? (
          <>
            {openResetRequests.length > 0 && (
              <section
                style={{
                  backgroundColor: "#FFFBEB",
                  border: "1px solid #FCD34D",
                  borderLeft: "4px solid #D97706",
                  borderRadius: "0.85rem",
                  padding: "1.1rem 1.2rem",
                  display: "grid",
                  gap: "0.8rem",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: "1rem", fontWeight: 800, color: "#92400E" }}>
                      Pending Password Reset Requests ({openResetRequests.length})
                    </h2>
                    <p style={{ margin: "0.15rem 0 0", fontSize: "0.8rem", color: "#B45309" }}>
                      Employees reported forgotten passwords from the sign-in screen. Resetting generates a one-time temporary password and forces a password change at next login.
                    </p>
                  </div>
                </div>

                <div style={{ display: "grid", gap: "0.6rem" }}>
                  {openResetRequests.map((reqItem) => (
                    <div
                      key={reqItem.id}
                      style={{
                        backgroundColor: "#FFFFFF",
                        border: "1px solid #FDE68A",
                        borderRadius: "0.65rem",
                        padding: "0.85rem 1rem",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "0.75rem",
                      }}
                    >
                      <div style={{ display: "grid", gap: "0.2rem", minWidth: "220px", flex: 1 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                          <span style={{ fontWeight: 800, color: oystaTheme.colors.navy[900], fontSize: "0.92rem" }}>
                            {reqItem.fullName}
                          </span>
                          <span style={{ fontSize: "0.8rem", color: "#64748B", fontWeight: 600 }}>
                            @{reqItem.username}
                          </span>
                          {reqItem.roles.length > 0 && (
                            <span
                              style={{
                                fontSize: "0.7rem",
                                fontWeight: 700,
                                padding: "0.12rem 0.45rem",
                                borderRadius: "999px",
                                backgroundColor: "#EEF2FF",
                                color: oystaTheme.colors.navy[800],
                              }}
                            >
                              {reqItem.roles.join(", ")}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: "0.78rem", color: "#64748B" }}>
                          {reqItem.phone ? `Phone: ${reqItem.phone}` : "No phone"}
                          {reqItem.email ? ` · Email: ${reqItem.email}` : ""}
                          {` · Requested ${new Date(reqItem.createdAt).toLocaleString()}`}
                        </div>
                        <div style={{ fontSize: "0.82rem", color: "#334155", fontWeight: 500 }}>
                          {reqItem.note}
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                        <button
                          type="button"
                          disabled={resettingRequestId === reqItem.id || dismissingRequestId === reqItem.id}
                          onClick={() => void handleResolveResetRequest(reqItem)}
                          style={{
                            padding: "0.48rem 0.85rem",
                            borderRadius: "0.45rem",
                            border: "none",
                            backgroundColor: oystaTheme.colors.orange[500],
                            color: "#FFFFFF",
                            fontSize: "0.82rem",
                            fontWeight: 700,
                            cursor: resettingRequestId === reqItem.id ? "wait" : "pointer",
                            opacity: resettingRequestId === reqItem.id ? 0.65 : 1,
                          }}
                        >
                          {resettingRequestId === reqItem.id ? "Resetting..." : "Reset Password"}
                        </button>
                        <button
                          type="button"
                          disabled={resettingRequestId === reqItem.id || dismissingRequestId === reqItem.id}
                          onClick={() => void handleDismissResetRequest(reqItem)}
                          style={{
                            padding: "0.48rem 0.75rem",
                            borderRadius: "0.45rem",
                            border: "1px solid #CBD5E1",
                            backgroundColor: "#FFFFFF",
                            color: "#475569",
                            fontSize: "0.82rem",
                            fontWeight: 700,
                            cursor: dismissingRequestId === reqItem.id ? "wait" : "pointer",
                            opacity: dismissingRequestId === reqItem.id ? 0.65 : 1,
                          }}
                        >
                          {dismissingRequestId === reqItem.id ? "Dismissing..." : "Dismiss"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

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
                  <span>Staff PIN</span>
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
                                <span>New Staff PIN (Optional)</span>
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
                  <span>Stock Stage</span>
                  <SearchableSelect
                    value={locStage}
                    onChange={setLocStage}
                    placeholder="Select stock stage..."
                    searchPlaceholder="Search stage..."
                    options={[
                      { value: "SUB_STORE_1_BULK", label: "Main Store (Sub-store 1 · Bulk)" },
                      { value: "SUB_STORE_2_PROCESSED", label: "Sub-store 2 · Processed & Portioned" },
                      { value: "SUB_STORE_3_OPERATING", label: "Sub-store 3 · Operating Unit" },
                    ]}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.82rem", fontWeight: 600 }}>
                  <span>Location Category / Type</span>
                  <SearchableSelect
                    value={locType}
                    onChange={setLocType}
                    placeholder="Select category..."
                    searchPlaceholder="Search category..."
                    options={
                      locStage === "SUB_STORE_1_BULK"
                        ? [
                            { value: "CENTRAL_STORE", label: "Central Store" },
                            { value: "COLD_ROOM", label: "Cold Room" },
                            { value: "UNIT_STORE", label: "Unit Store" },
                            { value: "BAR", label: "Bar" },
                            { value: "KITCHEN", label: "Kitchen" },
                            { value: "HOUSEKEEPING", label: "Housekeeping" },
                          ]
                        : locStage === "SUB_STORE_2_PROCESSED"
                          ? [
                              { value: "UNIT_STORE", label: "Prep / Processed Store" },
                              { value: "COLD_ROOM", label: "Cold Room" },
                              { value: "KITCHEN", label: "Kitchen" },
                              { value: "CENTRAL_STORE", label: "Central Store" },
                              { value: "BAR", label: "Bar" },
                              { value: "HOUSEKEEPING", label: "Housekeeping" },
                            ]
                          : [
                              { value: "KITCHEN", label: "Kitchen" },
                              { value: "BAR", label: "Bar" },
                              { value: "UNIT_STORE", label: "Unit Store" },
                              { value: "HOUSEKEEPING", label: "Housekeeping" },
                              { value: "COLD_ROOM", label: "Cold Room" },
                              { value: "CENTRAL_STORE", label: "Central Store" },
                            ]
                    }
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
            ) : (() => {
              const stageLabelMap: Record<string, string> = {
                ALL: "All Stores",
                SUB_STORE_1_BULK: "Main Store (Sub-store 1)",
                SUB_STORE_2_PROCESSED: "Sub-store 2 (Processed)",
                SUB_STORE_3_OPERATING: "Sub-store 3 (Operating Units)",
              };
              const typeLabelMap: Record<string, string> = {
                CENTRAL_STORE: "Central Store",
                UNIT_STORE: "Unit / Processed Store",
                COLD_ROOM: "Cold Room",
                KITCHEN: "Kitchen",
                BAR: "Bar",
                HOUSEKEEPING: "Housekeeping",
              };
              const stageFilteredLocs =
                locStageTab === "ALL"
                  ? locations
                  : locations.filter((l) => l.stockStage === locStageTab);
              const locCategoryCounts = Array.from(
                stageFilteredLocs.reduce((map, l) => {
                  map.set(l.locationType, (map.get(l.locationType) ?? 0) + 1);
                  return map;
                }, new Map<string, number>()).entries(),
              ).sort((a, b) => a[0].localeCompare(b[0]));
              const filteredLocations =
                locCategoryFilter === "ALL"
                  ? stageFilteredLocs
                  : stageFilteredLocs.filter((l) => l.locationType === locCategoryFilter);

              return (
                <>
                  <div
                    style={{
                      backgroundColor: "#FFFFFF",
                      border: "1px solid #E2E8F0",
                      borderRadius: "0.75rem",
                      padding: "0.85rem 1rem",
                      display: "grid",
                      gap: "0.7rem",
                    }}
                  >
                    <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
                      {(
                        [
                          { id: "ALL", label: `All Locations (${locations.length})` },
                          {
                            id: "SUB_STORE_1_BULK",
                            label: `Main Store · Sub-store 1 (${locations.filter((l) => l.stockStage === "SUB_STORE_1_BULK").length})`,
                          },
                          {
                            id: "SUB_STORE_2_PROCESSED",
                            label: `Sub-store 2 · Processed (${locations.filter((l) => l.stockStage === "SUB_STORE_2_PROCESSED").length})`,
                          },
                          {
                            id: "SUB_STORE_3_OPERATING",
                            label: `Sub-store 3 · Operating Units (${locations.filter((l) => l.stockStage === "SUB_STORE_3_OPERATING").length})`,
                          },
                        ] as const
                      ).map((pill) => {
                        const active = locStageTab === pill.id;
                        return (
                          <button
                            key={pill.id}
                            type="button"
                            onClick={() => {
                              setLocStageTab(pill.id);
                              setLocCategoryFilter("ALL");
                              setLocPage(1);
                            }}
                            style={{
                              padding: "0.44rem 0.85rem",
                              borderRadius: "999px",
                              border: `1px solid ${active ? oystaTheme.colors.navy[900] : "#CBD5E1"}`,
                              backgroundColor: active ? oystaTheme.colors.navy[900] : "#FFFFFF",
                              color: active ? "#FFFFFF" : oystaTheme.colors.navy[900],
                              fontSize: "0.8rem",
                              fontWeight: 700,
                              cursor: "pointer",
                            }}
                          >
                            {pill.label}
                          </button>
                        );
                      })}
                    </div>

                    <div style={{ maxWidth: "320px" }}>
                      <label style={{ display: "grid", gap: "0.22rem", fontSize: "0.78rem", fontWeight: 600, color: "#334155" }}>
                        <span>Categories under {stageLabelMap[locStageTab]}</span>
                        <SearchableSelect
                          value={locCategoryFilter}
                          onChange={(v) => {
                            setLocCategoryFilter(v);
                            setLocPage(1);
                          }}
                          placeholder="All Categories"
                          options={[
                            { value: "ALL", label: `All Categories (${stageFilteredLocs.length})` },
                            ...locCategoryCounts.map(([type, count]) => ({
                              value: type,
                              label: `${typeLabelMap[type] ?? type} (${count})`,
                              keywords: `${type} ${typeLabelMap[type] ?? ""}`,
                            })),
                          ]}
                        />
                      </label>
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: "0.75rem" }}>
                    {filteredLocations.slice((locPage - 1) * locPageSize, locPage * locPageSize).map((loc) => (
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
                              {typeLabelMap[loc.locationType] ?? loc.locationType}
                            </span>
                            {loc.stockStage && (
                              <span style={{ fontSize: "0.72rem", fontWeight: 700, padding: "0.15rem 0.45rem", backgroundColor: loc.stockStage === "SUB_STORE_1_BULK" ? "#E0E7FF" : loc.stockStage === "SUB_STORE_2_PROCESSED" ? "#FEF3C7" : "#DCFCE7", color: loc.stockStage === "SUB_STORE_1_BULK" ? "#1E3A8A" : loc.stockStage === "SUB_STORE_2_PROCESSED" ? "#92400E" : "#166534", borderRadius: "999px" }}>
                                {loc.stockStage === "SUB_STORE_1_BULK" ? "Main Store · Bulk" : loc.stockStage === "SUB_STORE_2_PROCESSED" ? "Sub-store 2 · Processed" : "Sub-store 3 · Unit"}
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
                    totalItems={filteredLocations.length}
                    page={locPage}
                    pageSize={locPageSize}
                    onPageChange={setLocPage}
                    onPageSizeChange={setLocPageSize}
                    pageSizeOptions={[12, 24, 48]}
                  />
                </>
              );
            })()}
          </section>
        )}

        {activeTab === "escalation" && (
          <section
            style={{
              backgroundColor: "#FFFFFF",
              borderRadius: "0.85rem",
              border: "1px solid #E2E8F0",
              padding: "1.35rem",
              display: "grid",
              gap: "1rem",
            }}
          >
            <div>
              <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.2rem", fontWeight: 800 }}>
                Unavailable Stock Escalation Assignment
              </h2>
              <p style={{ margin: "0.25rem 0 0", fontSize: "0.86rem", color: "#64748B", lineHeight: 1.45 }}>
                Main Store Storekeepers only receive and issue requested items. When Main Store does not have a requested item, the Storekeeper reports it from Incoming Requests — choose which roles receive the urgent real-time alert and SMS to get the item stocked.
              </p>
              {escalationUpdatedAt && (
                <div style={{ marginTop: "0.35rem", fontSize: "0.75rem", color: "#64748B" }}>
                  Last updated: {new Date(escalationUpdatedAt).toLocaleString()}
                </div>
              )}
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 240px), 1fr))",
                gap: "0.7rem",
              }}
            >
              {escalationRolesList.map((r) => {
                const checked = escalationRoleCodes.includes(r.code);
                return (
                  <label
                    key={r.id}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: "0.65rem",
                      padding: "0.75rem 0.9rem",
                      borderRadius: "0.65rem",
                      border: checked ? `2px solid ${oystaTheme.colors.orange[500]}` : "1px solid #CBD5E1",
                      backgroundColor: checked ? "#FFFBEB" : "#F8FAFC",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setEscalationRoleCodes((prev) => {
                          if (e.target.checked) {
                            return Array.from(new Set([...prev, r.code]));
                          }
                          return prev.filter((c) => c !== r.code);
                        });
                      }}
                    />
                    <div style={{ display: "grid", gap: "0.15rem", minWidth: 0 }}>
                      <span style={{ fontWeight: 800, fontSize: "0.86rem", color: oystaTheme.colors.navy[900] }}>
                        {r.name}
                      </span>
                      <span style={{ fontSize: "0.72rem", color: "#64748B" }}>
                        <code>{r.code}</code> · {r.activeUserCount} staff account{r.activeUserCount === 1 ? "" : "s"}
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "end" }}>
              <label style={{ display: "grid", gap: "0.25rem", flex: "1 1 260px", fontSize: "0.82rem", fontWeight: 600 }}>
                <span>Change Reason / Audit Note (Optional)</span>
                <input
                  value={escalationReason}
                  onChange={(e) => setEscalationReason(e.target.value)}
                  placeholder="e.g. Assign CEO and COO to handle urgent store stockouts"
                  style={{ padding: "0.55rem 0.7rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
                />
              </label>

              <button
                type="button"
                disabled={savingEscalation || escalationRoleCodes.length === 0}
                onClick={async () => {
                  const token = getStoredToken();
                  if (!token) return;
                  setError(null);
                  setMessage(null);
                  setSavingEscalation(true);
                  try {
                    const res = await fetch(`${getApiUrl()}/api/v1/admin/escalation-config`, {
                      method: "PUT",
                      headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${token}`,
                      },
                      body: JSON.stringify({
                        recipientRoleCodes: escalationRoleCodes,
                        reason: escalationReason.trim() || undefined,
                      }),
                    });
                    const body = (await res.json().catch(() => ({}))) as {
                      recipientRoleCodes?: string[];
                      recipientRoleNames?: string[];
                      updatedAt?: string | null;
                      error?: { message?: string };
                    };
                    if (!res.ok) {
                      setError(body.error?.message ?? "Failed to save escalation assignment.");
                      return;
                    }
                    if (body.recipientRoleCodes) setEscalationRoleCodes(body.recipientRoleCodes);
                    setEscalationUpdatedAt(body.updatedAt ?? new Date().toISOString());
                    setEscalationReason("");
                    setMessage(
                      `Saved! Unavailable Main Store items will now be reported to: ${(body.recipientRoleNames ?? escalationRoleCodes).join(" / ")}.`,
                    );
                  } catch {
                    setError("Network error while saving escalation assignment.");
                  } finally {
                    setSavingEscalation(false);
                  }
                }}
                style={{
                  padding: "0.62rem 1.25rem",
                  borderRadius: "0.5rem",
                  border: "none",
                  backgroundColor: oystaTheme.colors.navy[900],
                  color: "#FFFFFF",
                  fontWeight: 800,
                  fontSize: "0.86rem",
                  cursor: savingEscalation || escalationRoleCodes.length === 0 ? "not-allowed" : "pointer",
                  opacity: savingEscalation || escalationRoleCodes.length === 0 ? 0.6 : 1,
                }}
              >
                {savingEscalation ? "Saving..." : "Save Escalation Assignment"}
              </button>
            </div>
          </section>
        )}
      </main>
    </AuthGuard>
  );
}
