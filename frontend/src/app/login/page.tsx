"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { oystaTheme } from "@oysta/ui";
import { getApiUrl, saveAuthSession, type ClientAuthUser } from "../../lib/auth-client";

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          identifier,
          password,
          ...(twoFactorCode ? { twoFactorCode } : {}),
        }),
      });
      const data = (await res.json()) as {
        accessToken?: string;
        user?: ClientAuthUser;
        error?: { message: string };
      };
      if (!res.ok || !data.accessToken || !data.user) {
        setError(data.error?.message ?? "Login failed");
        return;
      }
      saveAuthSession(data.accessToken, data.user);
      if (data.user.roles.includes("ADMIN")) {
        router.push("/admin/users");
      } else if (
        data.user.permissions.includes("*") ||
        data.user.permissions.includes("reports:read")
      ) {
        router.push("/dashboard");
      } else {
        router.push("/tablet");
      }
    } catch {
      setError("Cannot reach API server. Check that backend is running.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", backgroundColor: "#F8FAFC", fontFamily: "system-ui, sans-serif", padding: "1rem" }}>
      <form
        onSubmit={handleSubmit}
        style={{
          width: "100%",
          maxWidth: "400px",
          backgroundColor: "#FFFFFF",
          padding: "2rem",
          borderRadius: "0.75rem",
          border: "1px solid #E2E8F0",
          display: "grid",
          gap: "1rem",
        }}
      >
        <div>
          <h1 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.35rem", fontWeight: 700 }}>
            OYSTA-Marida Sign In
          </h1>
          <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.85rem", marginTop: "0.25rem" }}>
            Individual account required — permissions and outlet scope are enforced by your role.
          </p>
        </div>

        <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.875rem" }}>
          <span>Username or Email</span>
          <input
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="superadmin or admin@oystamarida.com"
            required
            style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
          />
        </label>

        <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.875rem" }}>
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
          />
        </label>

        <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.875rem" }}>
          <span>2FA Code (Admin/Finance if enabled)</span>
          <input
            value={twoFactorCode}
            onChange={(e) => setTwoFactorCode(e.target.value)}
            placeholder="Optional"
            style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }}
          />
        </label>

        {error && (
          <p style={{ color: oystaTheme.colors.status.danger, fontSize: "0.85rem", fontWeight: 600 }}>
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          style={{
            padding: "0.8rem",
            borderRadius: "0.5rem",
            backgroundColor: oystaTheme.colors.navy[900],
            color: "#FFFFFF",
            fontWeight: 700,
            border: "none",
            cursor: "pointer",
          }}
        >
          {loading ? "Signing in..." : "Sign In"}
        </button>
      </form>
    </main>
  );
}
