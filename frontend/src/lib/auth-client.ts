export interface ClientAuthUser {
  userId: string;
  username: string;
  fullName: string;
  roles: string[];
  permissions: string[];
  outletIds: string[];
  locationIds: string[];
  hasGlobalScope: boolean;
  mustChangePassword?: boolean;
}

export const IDLE_TIMEOUT_MS = 10 * 60 * 1000;
export const IDLE_WARNING_MS = 9 * 60 * 1000;
export const TOKEN_REFRESH_LEAD_MS = 5 * 60 * 1000;

export const TOKEN_KEY = "oysta_access_token";
export const USER_KEY = "oysta_auth_user";
export const LAST_ACTIVITY_KEY = "oysta_last_activity_at";

export function getApiUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
}

export function touchActivity(now: number = Date.now()): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
  } catch {
    // ignore storage errors
  }
}

export function getLastActivityAt(): number {
  if (typeof window === "undefined") return Date.now();
  try {
    const raw = localStorage.getItem(LAST_ACTIVITY_KEY);
    if (!raw) return Date.now();
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : Date.now();
  } catch {
    return Date.now();
  }
}

export function getTokenExpMs(token: string): number | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null;
  } catch {
    return null;
  }
}

export function saveAuthSession(accessToken: string, user: ClientAuthUser): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_KEY, accessToken);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  touchActivity();
}

export function getStoredUser(): ClientAuthUser | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ClientAuthUser;
  } catch {
    return null;
  }
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function clearAuthSession(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(LAST_ACTIVITY_KEY);
}

let inFlightExtend: Promise<{ accessToken: string; user: ClientAuthUser } | null> | null = null;

export async function extendOrRefreshSession(): Promise<{
  accessToken: string;
  user: ClientAuthUser;
} | null> {
  if (typeof window === "undefined") return null;
  if (inFlightExtend) return inFlightExtend;

  inFlightExtend = (async () => {
    try {
      const token = getStoredToken();
      const expMs = token ? getTokenExpMs(token) : null;
      const tokenStillValid = Boolean(token && (expMs === null || expMs > Date.now()));

      if (tokenStillValid && token) {
        const res = await fetch(`${getApiUrl()}/api/v1/auth/extend`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          credentials: "include",
        });
        if (res.ok) {
          const data = (await res.json()) as { accessToken?: string; user?: ClientAuthUser };
          if (data.accessToken && data.user) {
            localStorage.setItem(TOKEN_KEY, data.accessToken);
            localStorage.setItem(USER_KEY, JSON.stringify(data.user));
            return { accessToken: data.accessToken, user: data.user };
          }
        }
        if (res.status !== 401) {
          return null;
        }
      }

      const refreshRes = await fetch(`${getApiUrl()}/api/v1/auth/refresh`, {
        method: "POST",
        credentials: "include",
      });
      if (!refreshRes.ok) return null;
      const refreshData = (await refreshRes.json()) as {
        accessToken?: string;
        user?: ClientAuthUser;
      };
      if (!refreshData.accessToken || !refreshData.user) return null;
      localStorage.setItem(TOKEN_KEY, refreshData.accessToken);
      localStorage.setItem(USER_KEY, JSON.stringify(refreshData.user));
      return { accessToken: refreshData.accessToken, user: refreshData.user };
    } catch {
      return null;
    } finally {
      inFlightExtend = null;
    }
  })();

  return inFlightExtend;
}
