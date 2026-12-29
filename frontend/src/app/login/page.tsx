"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { oystaTheme } from "@oysta/ui";
import { Modal } from "../../components/Modal";
import {
  cacheOfflineCredentials,
  getApiUrl,
  getHomeRouteForUser,
  saveAuthSession,
  startOfflineSession,
  verifyOfflineCredentials,
  type ClientAuthUser,
} from "../../lib/auth-client";
import { NETWORK_OFFLINE_EVENT, NETWORK_ONLINE_EVENT } from "../../lib/offline/sync";

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idleNotice, setIdleNotice] = useState(false);
  const [idleClosing, setIdleClosing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotIdentifier, setForgotIdentifier] = useState("");
  const [forgotNote, setForgotNote] = useState("");
  const [forgotSubmitting, setForgotSubmitting] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [forgotSuccess, setForgotSuccess] = useState<string | null>(null);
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

  function openForgotModal() {
    setForgotIdentifier(identifier.trim());
    setForgotNote("");
    setForgotError(null);
    setForgotSuccess(null);
    setForgotOpen(true);
  }

  function closeForgotModal() {
    if (forgotSubmitting) return;
    setForgotOpen(false);
  }

  async function handleForgotSubmit(e: FormEvent) {
    e.preventDefault();
    setForgotError(null);
    setForgotSuccess(null);

    const cleanedIdentifier = forgotIdentifier.trim();
    if (cleanedIdentifier.length < 2) {
      setForgotError("Please enter your username, email, or phone number.");
      return;
    }

    setForgotSubmitting(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: cleanedIdentifier,
          ...(forgotNote.trim() ? { note: forgotNote.trim() } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        error?: { message?: string };
      } | null;

      if (!res.ok) {
        setForgotError(data?.error?.message ?? "Could not submit password reset request.");
        return;
      }

      setForgotSuccess(
        data?.message ??
          "If an active account matches your details, your password reset request has been reported to the Super Admin.",
      );
    } catch {
      setForgotError(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "You are currently offline. Connect to the internet to report a forgotten password to the Super Admin."
          : "Cannot reach the server right now. Please check your connection and try again.",
      );
    } finally {
      setForgotSubmitting(false);
    }
  }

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
      await cacheOfflineCredentials(identifier, password, data.user).catch(() => undefined);
      saveAuthSession(data.accessToken, data.user);
      window.dispatchEvent(new Event(NETWORK_ONLINE_EVENT));
      router.push(getHomeRouteForUser(data.user));
    } catch {
      const offline = await verifyOfflineCredentials(identifier, password);
      if (offline.status === "matched") {
        startOfflineSession(offline.user);
        window.dispatchEvent(new Event(NETWORK_OFFLINE_EVENT));
        router.push(getHomeRouteForUser(offline.user, { ignorePasswordChange: true }));
        return;
      }
      if (offline.status === "wrong_password") {
        setError("Offline sign-in failed: incorrect password for this cached account.");
        return;
      }
      if (offline.status === "expired") {
        setError("Your cached offline sign-in has expired. Connect to the internet to sign in again.");
        return;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setError(
          "You are currently offline. Connect to the internet once to sign in on this device — after that, offline sign-in will work automatically.",
        );
        return;
      }
      setError("Cannot reach API server. Check your internet connection or wait a moment for the server to come online.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        padding: "1.5rem 1rem",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif",
        backgroundColor: "#F6F7FB",
        backgroundImage:
          "radial-gradient(ellipse 65% 50% at 15% 10%, rgba(40, 32, 80, 0.08), transparent 65%), radial-gradient(ellipse 55% 45% at 88% 88%, rgba(212, 175, 55, 0.11), transparent 62%)",
      }}
    >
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

      <div
        style={{
          width: "100%",
          maxWidth: "416px",
          animation: "oysta-fade-up 0.35s ease both",
        }}
      >
        <form
          onSubmit={handleSubmit}
          style={{
            width: "100%",
            backgroundColor: "#FFFFFF",
            borderRadius: "1.15rem",
            border: "1px solid rgba(40, 32, 80, 0.09)",
            boxShadow:
              "0 20px 50px -18px rgba(40, 32, 80, 0.16), 0 4px 12px -4px rgba(15, 23, 42, 0.05)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              height: "3px",
              width: "100%",
              background: "linear-gradient(90deg, #282050 0%, #D4AF37 55%, #D89040 100%)",
            }}
          />

          <div
            style={{
              padding: "2.25rem 2rem 2rem",
              display: "grid",
              gap: "1.2rem",
            }}
          >
            <div style={{ textAlign: "center", display: "grid", justifyItems: "center", gap: "0.75rem" }}>
              <img
                src="/oysta-logo.png"
                alt="OYSTA-Marida"
                style={{ height: "56px", width: "auto", objectFit: "contain", display: "block" }}
              />
              <div
                style={{
                  width: "40px",
                  height: "2px",
                  borderRadius: "999px",
                  background: "linear-gradient(90deg, #D4AF37 0%, #D89040 100%)",
                }}
              />
              <h1
                style={{
                  color: oystaTheme.colors.navy[900],
                  fontSize: "1.3rem",
                  fontWeight: 700,
                  letterSpacing: "-0.02em",
                  margin: 0,
                }}
              >
                Sign In
              </h1>
            </div>

            <label style={{ display: "grid", gap: "0.4rem" }}>
              <span style={{ fontSize: "0.8rem", fontWeight: 600, color: "#334155" }}>
                Username or Email
              </span>
              <input
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                autoComplete="username"
                placeholder="Enter your username or email"
                required
                style={{
                  padding: "0.72rem 0.9rem",
                  border: "1px solid #DCE2EC",
                  borderRadius: "0.6rem",
                  fontSize: "0.92rem",
                }}
              />
            </label>

            <div style={{ display: "grid", gap: "0.4rem" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                <label htmlFor="login-password" style={{ fontSize: "0.8rem", fontWeight: 600, color: "#334155" }}>
                  Password
                </label>
                <button
                  type="button"
                  onClick={openForgotModal}
                  style={{
                    border: "none",
                    background: "none",
                    padding: 0,
                    fontSize: "0.78rem",
                    fontWeight: 600,
                    color: oystaTheme.colors.orange[600],
                    cursor: "pointer",
                  }}
                >
                  Forgot password?
                </button>
              </div>
              <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  required
                  style={{
                    padding: "0.72rem 2.75rem 0.72rem 0.9rem",
                    border: "1px solid #DCE2EC",
                    borderRadius: "0.6rem",
                    fontSize: "0.92rem",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  style={{
                    position: "absolute",
                    right: "0.55rem",
                    width: "30px",
                    height: "30px",
                    borderRadius: "0.45rem",
                    border: "none",
                    backgroundColor: "transparent",
                    color: "#64748B",
                    display: "grid",
                    placeItems: "center",
                    cursor: "pointer",
                  }}
                >
                  {showPassword ? (
                    <svg
                      width="17"
                      height="17"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.8 21.8 0 0 1 5.06-5.94" />
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-2.16 3.19" />
                      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg
                      width="17"
                      height="17"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                style={{
                  backgroundColor: "#FEF2F2",
                  border: "1px solid #FECACA",
                  color: "#991B1B",
                  borderRadius: "0.6rem",
                  padding: "0.65rem 0.85rem",
                  fontSize: "0.82rem",
                  fontWeight: 600,
                  lineHeight: 1.4,
                }}
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              style={{
                marginTop: "0.2rem",
                padding: "0.85rem 1rem",
                borderRadius: "0.65rem",
                background: "linear-gradient(135deg, #282050 0%, #1C163B 100%)",
                color: "#FFFFFF",
                fontSize: "0.92rem",
                fontWeight: 700,
                letterSpacing: "0.01em",
                border: "none",
                cursor: loading ? "wait" : "pointer",
                opacity: loading ? 0.85 : 1,
                boxShadow: "0 10px 22px -10px rgba(40, 32, 80, 0.55)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "0.55rem",
              }}
            >
              {loading && (
                <span
                  aria-hidden="true"
                  style={{
                    width: "15px",
                    height: "15px",
                    borderRadius: "999px",
                    border: "2px solid rgba(255,255,255,0.35)",
                    borderTopColor: "#FFFFFF",
                    display: "inline-block",
                    animation: "oysta-spin 0.7s linear infinite",
                  }}
                />
              )}
              <span>{loading ? "Signing in..." : "Sign In"}</span>
            </button>
          </div>
        </form>

        <p
          style={{
            marginTop: "1.1rem",
            marginBottom: 0,
            textAlign: "center",
            fontSize: "0.75rem",
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: "#94A3B8",
            fontWeight: 600,
          }}
        >
          OYSTA-Marida Operations
        </p>
      </div>

      <Modal
        open={forgotOpen}
        onClose={closeForgotModal}
        disableClose={forgotSubmitting}
        maxWidth="440px"
        ariaLabel="Request Password Reset"
      >
        <div
          style={{
            height: "3px",
            width: "100%",
            background: "linear-gradient(90deg, #282050 0%, #D4AF37 55%, #D89040 100%)",
          }}
        />
        <div style={{ padding: "1.5rem 1.5rem 1.4rem", display: "grid", gap: "1rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem" }}>
            <div>
              <h2 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
                Report Forgotten Password
              </h2>
              <p style={{ margin: "0.25rem 0 0", fontSize: "0.83rem", color: "#64748B", lineHeight: 1.45 }}>
                Your request will be sent to the Super Admin to reset your password and share a temporary one.
              </p>
            </div>
            <button
              type="button"
              onClick={closeForgotModal}
              aria-label="Close"
              style={{
                border: "1px solid #E2E8F0",
                backgroundColor: "#F8FAFC",
                color: "#475569",
                borderRadius: "0.45rem",
                width: "30px",
                height: "30px",
                fontSize: "1.05rem",
                lineHeight: 1,
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              ×
            </button>
          </div>

          {forgotSuccess ? (
            <div style={{ display: "grid", gap: "1rem" }}>
              <div
                role="status"
                style={{
                  backgroundColor: "#ECFDF5",
                  border: "1px solid #A7F3D0",
                  color: "#065F46",
                  borderRadius: "0.65rem",
                  padding: "0.9rem 1rem",
                  fontSize: "0.86rem",
                  fontWeight: 600,
                  lineHeight: 1.45,
                }}
              >
                {forgotSuccess}
              </div>
              <button
                type="button"
                onClick={closeForgotModal}
                style={{
                  padding: "0.75rem 1rem",
                  borderRadius: "0.6rem",
                  backgroundColor: oystaTheme.colors.navy[900],
                  color: "#FFFFFF",
                  fontSize: "0.9rem",
                  fontWeight: 700,
                  border: "none",
                  cursor: "pointer",
                }}
              >
                Back to Sign In
              </button>
            </div>
          ) : (
            <form onSubmit={handleForgotSubmit} style={{ display: "grid", gap: "0.95rem" }}>
              <label style={{ display: "grid", gap: "0.35rem" }}>
                <span style={{ fontSize: "0.8rem", fontWeight: 600, color: "#334155" }}>
                  Username, Email, or Phone Number
                </span>
                <input
                  value={forgotIdentifier}
                  onChange={(e) => setForgotIdentifier(e.target.value)}
                  placeholder="e.g. g.twene or 0241234567"
                  required
                  style={{
                    padding: "0.68rem 0.85rem",
                    border: "1px solid #DCE2EC",
                    borderRadius: "0.6rem",
                    fontSize: "0.9rem",
                  }}
                />
              </label>

              <label style={{ display: "grid", gap: "0.35rem" }}>
                <span style={{ fontSize: "0.8rem", fontWeight: 600, color: "#334155" }}>
                  Note for Admin (optional)
                </span>
                <textarea
                  value={forgotNote}
                  onChange={(e) => setForgotNote(e.target.value)}
                  placeholder="e.g. Locked out before morning shift at Tayiba"
                  rows={3}
                  maxLength={250}
                  style={{
                    padding: "0.65rem 0.85rem",
                    border: "1px solid #DCE2EC",
                    borderRadius: "0.6rem",
                    fontSize: "0.88rem",
                    fontFamily: "inherit",
                    resize: "vertical",
                  }}
                />
              </label>

              {forgotError && (
                <div
                  role="alert"
                  style={{
                    backgroundColor: "#FEF2F2",
                    border: "1px solid #FECACA",
                    color: "#991B1B",
                    borderRadius: "0.6rem",
                    padding: "0.65rem 0.85rem",
                    fontSize: "0.82rem",
                    fontWeight: 600,
                    lineHeight: 1.4,
                  }}
                >
                  {forgotError}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem", marginTop: "0.15rem" }}>
                <button
                  type="button"
                  onClick={closeForgotModal}
                  disabled={forgotSubmitting}
                  style={{
                    padding: "0.68rem 1rem",
                    borderRadius: "0.6rem",
                    border: "1px solid #CBD5E1",
                    backgroundColor: "#FFFFFF",
                    color: "#334155",
                    fontSize: "0.88rem",
                    fontWeight: 600,
                    cursor: forgotSubmitting ? "not-allowed" : "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={forgotSubmitting}
                  style={{
                    padding: "0.68rem 1.15rem",
                    borderRadius: "0.6rem",
                    border: "none",
                    backgroundColor: oystaTheme.colors.orange[500],
                    color: "#FFFFFF",
                    fontSize: "0.88rem",
                    fontWeight: 700,
                    cursor: forgotSubmitting ? "wait" : "pointer",
                    opacity: forgotSubmitting ? 0.8 : 1,
                  }}
                >
                  {forgotSubmitting ? "Sending..." : "Report to Admin"}
                </button>
              </div>
            </form>
          )}
        </div>
      </Modal>
    </main>
  );
}
