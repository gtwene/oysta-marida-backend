"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { oystaTheme } from "@oysta/ui";
import { getApiUrl, saveAuthSession, type ClientAuthUser } from "../../lib/auth-client";

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [idleNotice, setIdleNotice] = useState(false);
  const [idleClosing, setIdleClosing] = useState(false);
  const [loading, setLoading] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  const dismissIdleNotice = useCallback(() => {
    setIdleClosing(true);
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      setIdleNotice(false);
      setIdleClosing(false);
      closeTimerRef.current = null;
    }, 260);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    let autoDismissTimer: number | null = null;
    if (params.get("reason") === "idle") {
      setIdleNotice(true);
      setIdleClosing(false);
      window.history.replaceState({}, "", "/login");
      autoDismissTimer = window.setTimeout(() => {
        dismissIdleNotice();
      }, 8000);
    }
    return () => {
      if (autoDismissTimer !== null) window.clearTimeout(autoDismissTimer);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, [dismissIdleNotice]);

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
      {idleNotice && (
        <div
          style={{
            position: "fixed",
            top: "1.25rem",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1100,
            width: "calc(100% - 2rem)",
            maxWidth: "430px",
            pointerEvents: "none",
          }}
        >
          <div
            role="status"
            aria-live="polite"
            className={`oysta-idle-toast${idleClosing ? " closing" : ""}`}
            style={{
              pointerEvents: "auto",
              position: "relative",
              backgroundColor: oystaTheme.colors.navy[900],
              border: "1px solid rgba(212, 175, 55, 0.45)",
              borderRadius: "0.9rem",
              padding: "0.95rem 1rem 1.1rem",
              boxShadow: "0 20px 44px rgba(15, 23, 42, 0.28)",
              display: "flex",
              alignItems: "center",
              gap: "0.85rem",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                position: "relative",
                width: "38px",
                height: "38px",
                borderRadius: "999px",
                backgroundColor: "rgba(216, 144, 64, 0.18)",
                display: "grid",
                placeItems: "center",
                flexShrink: 0,
              }}
            >
              <span className="oysta-idle-pulse-ring" />
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#FBBF24"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ color: "#FFFFFF", fontSize: "0.9rem", fontWeight: 700, letterSpacing: "-0.01em" }}>
                Session Timed Out
              </div>
              <div style={{ color: "#CBD5E1", fontSize: "0.8rem", marginTop: "0.15rem", lineHeight: 1.35 }}>
                Signed out after 10 minutes of inactivity. Sign in to continue.
              </div>
            </div>
            <button
              type="button"
              onClick={dismissIdleNotice}
              aria-label="Dismiss notification"
              style={{
                width: "28px",
                height: "28px",
                borderRadius: "999px",
                border: "none",
                backgroundColor: "rgba(255, 255, 255, 0.08)",
                color: "#CBD5E1",
                fontSize: "1.1rem",
                lineHeight: 1,
                display: "grid",
                placeItems: "center",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              ×
            </button>
            <div
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                height: "3px",
                backgroundColor: "rgba(255, 255, 255, 0.12)",
              }}
            >
              <div
                className="oysta-idle-progress"
                style={{
                  height: "100%",
                  width: "100%",
                  background: "linear-gradient(90deg, #D4AF37 0%, #D89040 100%)",
                }}
              />
            </div>
          </div>
        </div>
      )}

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
