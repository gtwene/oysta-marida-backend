"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { oystaTheme } from "@oysta/ui";
import { getApiUrl, saveAuthSession, type ClientAuthUser } from "../../lib/auth-client";

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [idleNotice, setIdleNotice] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("reason") === "idle") {
      setIdleNotice(true);
    }
  }, []);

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
      if (data.user.mustChangePassword) {
        router.push("/change-password");
      } else if (data.user.roles.includes("ADMIN")) {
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
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", backgroundColor: "#F8FAFC", fontFamily: "system-ui, sans-serif", padding: "1rem" }}>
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
        <div style={{ textAlign: "center" }}>
          <img
            src="/oysta-logo.png"
            alt="OYSTA-Marida"
            style={{ height: "54px", width: "auto", margin: "0 auto 0.75rem", objectFit: "contain", display: "block" }}
          />
          <h1 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700, margin: 0 }}>
            Management &amp; Operations Sign In
          </h1>
          <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.85rem", marginTop: "0.25rem" }}>
            Individual account required — permissions and outlet scope are enforced by your role.
          </p>
        </div>

        {idleNotice && (
          <div
            role="status"
            style={{
              backgroundColor: "#FFFBEB",
              border: "1px solid #FCD34D",
              color: "#92400E",
              borderRadius: "0.5rem",
              padding: "0.65rem 0.85rem",
              fontSize: "0.84rem",
              fontWeight: 600,
            }}
          >
            You were signed out after 10 minutes of inactivity. Please sign in to continue.
          </div>
        )}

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

        {idleNotice && (
          <div
            role="status"
            style={{
              backgroundColor: "#FFFBEB",
              border: "1px solid #FCD34D",
              color: "#92400E",
              borderRadius: "0.5rem",
              padding: "0.65rem 0.85rem",
              fontSize: "0.84rem",
              fontWeight: 600,
            }}
          >
            You were signed out after 10 minutes of inactivity. Please sign in to continue.
          </div>
        )}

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
