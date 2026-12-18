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

const TOKEN_KEY = "oysta_access_token";
const USER_KEY = "oysta_auth_user";

export function getApiUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
}

export function saveAuthSession(accessToken: string, user: ClientAuthUser): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_KEY, accessToken);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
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
}
