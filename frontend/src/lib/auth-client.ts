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
export const OFFLINE_CRED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const TOKEN_KEY = "oysta_access_token";
export const USER_KEY = "oysta_auth_user";
export const LAST_ACTIVITY_KEY = "oysta_last_activity_at";
export const OFFLINE_SESSION_TOKEN = "__OYSTA_OFFLINE_SESSION__";
export const OFFLINE_CRED_CACHE_KEY = "oysta_offline_creds_v1";

interface CachedOfflineCredential {
  userId: string;
  identifiers: string[];
  saltHex: string;
  hashHex: string;
  user: ClientAuthUser;
  savedAt: number;
}

export type OfflineCredentialResult =
  | { status: "matched"; user: ClientAuthUser }
  | { status: "wrong_password" }
  | { status: "expired" }
  | { status: "not_found" };

export function isOfflineSessionToken(token: string | null): boolean {
  return token === OFFLINE_SESSION_TOKEN;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(Math.floor(hex.length / 2));
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function derivePasswordHashHex(password: string, saltBytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto API unavailable");
  }
  const keyMaterial = await subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const derived = await subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: 100_000,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  );
  return bytesToHex(new Uint8Array(derived));
}

function readOfflineCredentialMap(): Record<string, CachedOfflineCredential> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(OFFLINE_CRED_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, CachedOfflineCredential>;
  } catch {
    return {};
  }
}

export async function cacheOfflineCredentials(
  identifier: string,
  password: string,
  user: ClientAuthUser,
): Promise<void> {
  if (typeof window === "undefined" || !globalThis.crypto?.subtle) return;
  try {
    const saltBuffer = new ArrayBuffer(16);
    const saltBytes = new Uint8Array(saltBuffer);
    globalThis.crypto.getRandomValues(saltBytes);
    const saltHex = bytesToHex(saltBytes);
    const hashHex = await derivePasswordHashHex(password, saltBytes);

    const map = readOfflineCredentialMap();
    const existing = map[user.userId];
    const idSet = new Set<string>(existing?.identifiers ?? []);
    const trimmedIdentifier = identifier.trim().toLowerCase();
    const trimmedUsername = user.username.trim().toLowerCase();
    if (trimmedIdentifier) idSet.add(trimmedIdentifier);
    if (trimmedUsername) idSet.add(trimmedUsername);

    map[user.userId] = {
      userId: user.userId,
      identifiers: Array.from(idSet),
      saltHex,
      hashHex,
      user,
      savedAt: Date.now(),
    };
    localStorage.setItem(OFFLINE_CRED_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage or crypto errors
  }
}

export async function verifyOfflineCredentials(
  identifier: string,
  password: string,
): Promise<OfflineCredentialResult> {
  if (typeof window === "undefined" || !globalThis.crypto?.subtle) {
    return { status: "not_found" };
  }
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) return { status: "not_found" };

  const map = readOfflineCredentialMap();
  const entry = Object.values(map).find((item) => item.identifiers.includes(normalized));
  if (!entry) return { status: "not_found" };

  if (Date.now() - entry.savedAt > OFFLINE_CRED_TTL_MS) {
    return { status: "expired" };
  }

  try {
    const saltBytes = hexToBytes(entry.saltHex);
    const derivedHex = await derivePasswordHashHex(password, saltBytes);
    if (constantTimeEqualHex(derivedHex, entry.hashHex)) {
      return { status: "matched", user: entry.user };
    }
    return { status: "wrong_password" };
  } catch {
    return { status: "not_found" };
  }
}

export function startOfflineSession(user: ClientAuthUser): void {
  saveAuthSession(OFFLINE_SESSION_TOKEN, user);
}

export function getHomeRouteForUser(
  user: ClientAuthUser,
  options?: { ignorePasswordChange?: boolean },
): string {
  if (!options?.ignorePasswordChange && user.mustChangePassword) {
    return "/change-password";
  }
  if (
    user.roles.includes("ADMIN") ||
    user.permissions.includes("*") ||
    user.permissions.includes("reports:read")
  ) {
    return "/dashboard";
  }
  return "/tablet";
}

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
      const tokenIsOffline = isOfflineSessionToken(token);
      const expMs = token && !tokenIsOffline ? getTokenExpMs(token) : null;
      const tokenStillValid = Boolean(token && !tokenIsOffline && (expMs === null || expMs > Date.now()));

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
