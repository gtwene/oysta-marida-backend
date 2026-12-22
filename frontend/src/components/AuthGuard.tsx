"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { oystaTheme } from "@oysta/ui";
import { AppShell } from "./AppShell";
import {
  clearAuthSession,
  extendOrRefreshSession,
  getApiUrl,
  getHomeRouteForUser,
  getLastActivityAt,
  getStoredToken,
  getStoredUser,
  getTokenExpMs,
  IDLE_TIMEOUT_MS,
  IDLE_WARNING_MS,
  isOfflineSessionToken,
  LAST_ACTIVITY_KEY,
  TOKEN_KEY,
  TOKEN_REFRESH_LEAD_MS,
  touchActivity,
  type ClientAuthUser,
} from "../lib/auth-client";

interface AuthGuardProps {
  children: ReactNode;
  loginPath?: string;
  requiredRoles?: string[];
  requiredPermission?: string;
}

export function AuthGuard({
  children,
  loginPath = "/login",
  requiredRoles,
  requiredPermission,
}: AuthGuardProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [status, setStatus] = useState<"checking" | "authorized" | "forbidden">("checking");
  const [user, setUser] = useState<ClientAuthUser | null>(null);
  const [warningSecondsLeft, setWarningSecondsLeft] = useState<number | null>(null);
  const loggingOutRef = useRef(false);
  const lastTouchRef = useRef(0);

  const performIdleLogout = useCallback(async () => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    const token = getStoredToken();
    try {
      const canCallLogout =
        Boolean(token) &&
        !isOfflineSessionToken(token) &&
        (typeof navigator === "undefined" || navigator.onLine);
      if (canCallLogout && token) {
        await fetch(`${getApiUrl()}/api/v1/auth/logout`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          credentials: "include",
          body: JSON.stringify({ reason: "Auto-logout after 10 minutes of inactivity" }),
        });
      }
    } catch {
      // best-effort audit logout call
    } finally {
      clearAuthSession();
      setWarningSecondsLeft(null);
      router.replace(`${loginPath}?reason=idle`);
    }
  }, [loginPath, router]);

  useEffect(() => {
    let active = true;

    async function verify() {
      const token = getStoredToken();
      if (!token) {
        router.replace(loginPath);
        return;
      }

      if (Date.now() - getLastActivityAt() >= IDLE_TIMEOUT_MS) {
        void performIdleLogout();
        return;
      }

      const cachedUser = getStoredUser();
      const applyUser = (nextUser: ClientAuthUser) => {
        if (!active) return;
        setUser(nextUser);

        if (nextUser.mustChangePassword && pathname !== "/change-password") {
          router.replace("/change-password");
          return;
        }

        const hasRole =
          !requiredRoles ||
          requiredRoles.length === 0 ||
          nextUser.roles.some((r) => requiredRoles.includes(r));
        const hasPerm =
          !requiredPermission ||
          nextUser.roles.includes("ADMIN") ||
          nextUser.permissions.includes("*") ||
          nextUser.permissions.includes(requiredPermission);

        if (!hasRole || !hasPerm) {
          setStatus("forbidden");
          return;
        }
        setStatus("authorized");
      };

      if (cachedUser) {
        const hasRole =
          !requiredRoles ||
          requiredRoles.length === 0 ||
          cachedUser.roles.some((r) => requiredRoles.includes(r));
        const hasPerm =
          !requiredPermission ||
          cachedUser.roles.includes("ADMIN") ||
          cachedUser.permissions.includes("*") ||
          cachedUser.permissions.includes(requiredPermission);
        if (cachedUser.mustChangePassword && pathname !== "/change-password") {
          router.replace("/change-password");
          return;
        }
        if (hasRole && hasPerm) {
          setUser(cachedUser);
          setStatus("authorized");
        }
      }

      if (isOfflineSessionToken(token)) {
        if (!cachedUser) {
          clearAuthSession();
          router.replace(loginPath);
          return;
        }
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          return;
        }
        const extended = await extendOrRefreshSession();
        if (!active) return;
        if (extended) {
          touchActivity();
          applyUser(extended.user);
          return;
        }
        if (typeof navigator !== "undefined" && navigator.onLine) {
          try {
            const healthRes = await fetch(`${getApiUrl()}/health`, {
              method: "GET",
              cache: "no-store",
            });
            if (!active) return;
            if (healthRes.ok) {
              clearAuthSession();
              router.replace(loginPath);
              return;
            }
          } catch {
            // server unreachable — keep offline session alive
          }
        }
        return;
      }

      try {
        const res = await fetch(`${getApiUrl()}/api/v1/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401) {
          const extended = await extendOrRefreshSession();
          if (!active) return;
          if (!extended) {
            clearAuthSession();
            router.replace(loginPath);
            return;
          }
          touchActivity();
          applyUser(extended.user);
          return;
        }
        if (!res.ok) {
          if (cachedUser) return;
          clearAuthSession();
          router.replace(loginPath);
          return;
        }
        const data = (await res.json()) as { user?: ClientAuthUser };
        if (!data.user) {
          clearAuthSession();
          router.replace(loginPath);
          return;
        }

        if (!active) return;
        localStorage.setItem("oysta_auth_user", JSON.stringify(data.user));
        applyUser(data.user);
      } catch {
        // Keep session alive while offline/unreachable as long as user isn't idle
        const notIdle = Date.now() - getLastActivityAt() < IDLE_TIMEOUT_MS;
        if (cachedUser && notIdle) {
          return;
        }
        clearAuthSession();
        router.replace(loginPath);
      }
    }

    void verify();
    return () => {
      active = false;
    };
  }, [loginPath, pathname, performIdleLogout, requiredPermission, requiredRoles, router]);

  useEffect(() => {
    if (status !== "authorized") return;
    touchActivity();
    lastTouchRef.current = Date.now();

    const onActivity = () => {
      const now = Date.now();
      if (now - lastTouchRef.current < 5000) return;
      lastTouchRef.current = now;
      touchActivity(now);
      setWarningSecondsLeft(null);
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key === TOKEN_KEY && !e.newValue) {
        router.replace(loginPath);
      } else if (e.key === LAST_ACTIVITY_KEY && e.newValue) {
        setWarningSecondsLeft(null);
      }
    };

    const checkIdleAndRefresh = () => {
      const idleMs = Date.now() - getLastActivityAt();
      if (idleMs >= IDLE_TIMEOUT_MS) {
        void performIdleLogout();
        return;
      }
      if (idleMs >= IDLE_WARNING_MS) {
        setWarningSecondsLeft(Math.max(1, Math.ceil((IDLE_TIMEOUT_MS - idleMs) / 1000)));
        return;
      }
      setWarningSecondsLeft(null);

      const token = getStoredToken();
      if (token && (typeof navigator === "undefined" || navigator.onLine)) {
        const expMs = isOfflineSessionToken(token) ? 0 : getTokenExpMs(token);
        if (expMs !== null && expMs - Date.now() <= TOKEN_REFRESH_LEAD_MS) {
          void extendOrRefreshSession();
        }
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        checkIdleAndRefresh();
      }
    };

    const events = ["mousemove", "mousedown", "keydown", "scroll", "touchstart", "click", "pointerdown"] as const;
    events.forEach((evt) => window.addEventListener(evt, onActivity, { passive: true }));
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisibility);
    const interval = window.setInterval(checkIdleAndRefresh, 5000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, onActivity));
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(interval);
    };
  }, [loginPath, performIdleLogout, router, status]);

  const warningBanner =
    warningSecondsLeft !== null ? (
      <div
        role="alert"
        className="oysta-idle-toast"
        style={{
          position: "fixed",
          bottom: "1.25rem",
          right: "1.25rem",
          zIndex: 1100,
          backgroundColor: oystaTheme.colors.navy[900],
          border: "1px solid rgba(212, 175, 55, 0.45)",
          borderRadius: "0.85rem",
          padding: "0.9rem 1rem 1.05rem",
          boxShadow: "0 18px 36px rgba(15, 23, 42, 0.32)",
          display: "flex",
          alignItems: "center",
          gap: "0.85rem",
          maxWidth: "400px",
          fontFamily: "system-ui, sans-serif",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            position: "relative",
            width: "36px",
            height: "36px",
            borderRadius: "999px",
            backgroundColor: "rgba(216, 144, 64, 0.18)",
            display: "grid",
            placeItems: "center",
            flexShrink: 0,
          }}
        >
          <span className="oysta-idle-pulse-ring" />
          <svg
            width="18"
            height="18"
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
        <div style={{ fontSize: "0.82rem", color: "#E2E8F0", lineHeight: 1.35, flex: 1 }}>
          <strong style={{ color: "#FFFFFF", fontSize: "0.86rem" }}>Still working?</strong>
          <div>
            Signing out in <strong style={{ color: "#FBBF24" }}>{warningSecondsLeft}s</strong> due to inactivity.
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            const now = Date.now();
            lastTouchRef.current = now;
            touchActivity(now);
            setWarningSecondsLeft(null);
            const token = getStoredToken();
            const expMs = token ? getTokenExpMs(token) : null;
            if (token && expMs !== null && expMs - now <= TOKEN_REFRESH_LEAD_MS) {
              void extendOrRefreshSession();
            }
          }}
          style={{
            padding: "0.48rem 0.85rem",
            borderRadius: "0.45rem",
            border: "none",
            backgroundColor: oystaTheme.colors.gold[400],
            color: oystaTheme.colors.navy[900],
            fontSize: "0.78rem",
            fontWeight: 800,
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          Stay Signed In
        </button>
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: "3px",
            backgroundColor: "rgba(255,255,255,0.12)",
          }}
        >
          <div
            style={{
              height: "100%",
              width: `${Math.max(0, Math.min(100, (warningSecondsLeft / 60) * 100))}%`,
              background: "linear-gradient(90deg, #D4AF37 0%, #D89040 100%)",
              transition: "width 1s linear",
            }}
          />
        </div>
      </div>
    ) : null;

  if (status === "checking") {
    return (
      <div style={{ minHeight: "100dvh", display: "grid", placeItems: "center", backgroundColor: "#F1F5F9" }}>
        <div className="oysta-spinner" aria-label="Loading" />
      </div>
    );
  }

  if (status === "forbidden") {
    return (
      <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", fontFamily: "system-ui, sans-serif", padding: "2rem" }}>
        <div style={{ width: "100%", maxWidth: "460px", backgroundColor: "#fff", padding: "2rem", borderRadius: "0.75rem", border: "1px solid #FCA5A5" }}>
          <h1 style={{ color: oystaTheme.colors.status.danger, fontSize: "1.25rem", fontWeight: 700 }}>
            403 — Access Denied
          </h1>
          <p style={{ marginTop: "0.5rem", color: oystaTheme.colors.status.neutral }}>
            Signed in as <strong>{user?.fullName}</strong> ({user?.roles.join(", ")}), which does not have permission to access this screen.
          </p>
          <div style={{ display: "flex", gap: "0.75rem", marginTop: "1rem" }}>
            <button
              type="button"
              onClick={() => router.push(user ? getHomeRouteForUser(user, { ignorePasswordChange: true }) : "/login")}
              style={{ padding: "0.55rem 0.9rem", borderRadius: "0.4rem", backgroundColor: oystaTheme.colors.navy[900], color: "#fff", fontWeight: 600, border: "none", cursor: "pointer" }}
            >
              Go to My Home
            </button>
            <button
              type="button"
              onClick={() => {
                clearAuthSession();
                router.replace(loginPath);
              }}
              style={{ padding: "0.55rem 0.9rem", borderRadius: "0.4rem", backgroundColor: "#E2E8F0", color: oystaTheme.colors.navy[900], fontWeight: 600, border: "none", cursor: "pointer" }}
            >
              Sign Out
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (pathname?.startsWith("/tablet")) {
    return (
      <>
        {children}
        {warningBanner}
      </>
    );
  }

  return (
    <AppShell user={user}>
      {children}
      {warningBanner}
    </AppShell>
  );
}
