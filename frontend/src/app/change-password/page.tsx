"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { oystaTheme } from "@oysta/ui";
import {
  cacheOfflineCredentials,
  clearAuthSession,
  getApiUrl,
  getStoredToken,
  saveAuthSession,
  type ClientAuthUser,
} from "../../lib/auth-client";

export default function ChangePasswordPage() {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("New password must be different from your temporary password.");
      return;
    }

    const token = getStoredToken();
    if (!token) {
      router.replace("/login");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/auth/change-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        credentials: "include",
        body: JSON.stringify({ currentPassword, newPassword }),
      });

      const data = (await res.json()) as {
        accessToken?: string;
        user?: ClientAuthUser;
        error?: { message: string };
      };

      if (!res.ok || !data.accessToken || !data.user) {
        setError(data.error?.message ?? "Failed to update password.");
        return;
      }

      await cacheOfflineCredentials(data.user.username, newPassword, data.user).catch(() => undefined);
      saveAuthSession(data.accessToken, data.user);
      if (data.user.roles.includes("ADMIN")) {
        router.replace("/admin/users");
      } else if (
        data.user.permissions.includes("*") ||
        data.user.permissions.includes("reports:read")
      ) {
        router.replace("/dashboard");
      } else {
        router.replace("/tablet");
      }
    } catch {
      setError("Cannot reach API server.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", backgroundColor: "#F1F5F9", padding: "1rem" }}>
      <form
        onSubmit={handleSubmit}
        style={{
          width: "100%",
          maxWidth: "420px",
          backgroundColor: "#FFFFFF",
          padding: "2rem",
          borderRadius: "0.85rem",
          border: "1px solid #E2E8F0",
          display: "grid",
          gap: "1rem",
        }}
      >
        <div style={{ textAlign: "center" }}>
          <img
            src="/oysta-logo.png"
            alt="OYSTA-Marida"
            style={{ height: "48px", width: "auto", margin: "0 auto 0.75rem", objectFit: "contain", display: "block" }}
          />
          <h1 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700, margin: 0 }}>
            Change Temporary Password
          </h1>
          <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.85rem", marginTop: "0.3rem" }}>
            For security, you must set a personal password before accessing the platform.
          </p>
        </div>

        <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.85rem", fontWeight: 600 }}>
          <span>Temporary / Current Password</span>
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
            style={{ padding: "0.65rem" }}
          />
        </label>

        <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.85rem", fontWeight: 600 }}>
          <span>New Password (min 8 characters)</span>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
            style={{ padding: "0.65rem" }}
          />
        </label>

        <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.85rem", fontWeight: 600 }}>
          <span>Confirm New Password</span>
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            style={{ padding: "0.65rem" }}
          />
        </label>

        {error && (
          <p style={{ color: oystaTheme.colors.status.danger, fontSize: "0.85rem", fontWeight: 600, margin: 0 }}>
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={saving}
          style={{
            padding: "0.8rem",
            borderRadius: "0.55rem",
            backgroundColor: oystaTheme.colors.navy[900],
            color: "#FFFFFF",
            fontWeight: 700,
            border: "none",
            cursor: saving ? "wait" : "pointer",
          }}
        >
          {saving ? "Updating Password..." : "Update Password & Continue"}
        </button>

        <button
          type="button"
          onClick={() => {
            clearAuthSession();
            router.replace("/login");
          }}
          style={{
            background: "none",
            border: "none",
            color: oystaTheme.colors.status.neutral,
            fontSize: "0.82rem",
            cursor: "pointer",
          }}
        >
          Back to Sign In
        </button>
      </form>
    </main>
  );
}
