"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { oystaTheme } from "@oysta/ui";
import { AppShell } from "./AppShell";
import {
  clearAuthSession,
  getApiUrl,
  getStoredToken,
  getStoredUser,
  saveAuthSession,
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

  useEffect(() => {
    let active = true;

    async function verify() {
      const token = getStoredToken();
      if (!token) {
        router.replace(loginPath);
        return;
      }

      const cachedUser = getStoredUser();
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

      try {
        const res = await fetch(`${getApiUrl()}/api/v1/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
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
        saveAuthSession(token, data.user);
        setUser(data.user);

        if (data.user.mustChangePassword && pathname !== "/change-password") {
          router.replace("/change-password");
          return;
        }

        if (
          requiredRoles &&
          requiredRoles.length > 0 &&
          !data.user.roles.some((r) => requiredRoles.includes(r))
        ) {
          setStatus("forbidden");
          return;
        }

        if (
          requiredPermission &&
          !data.user.roles.includes("ADMIN") &&
          !data.user.permissions.includes("*") &&
          !data.user.permissions.includes(requiredPermission)
        ) {
          setStatus("forbidden");
          return;
        }

        setStatus("authorized");
      } catch {
        clearAuthSession();
        router.replace(loginPath);
      }
    }

    void verify();
    return () => {
      active = false;
    };
  }, [loginPath, pathname, requiredPermission, requiredRoles, router]);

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
              onClick={() => router.push(user?.permissions.includes("reports:read") ? "/dashboard" : "/tablet")}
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
    return <>{children}</>;
  }

  return <AppShell user={user}>{children}</AppShell>;
}
