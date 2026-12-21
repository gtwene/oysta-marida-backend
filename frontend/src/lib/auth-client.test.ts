import { beforeEach, describe, expect, it } from "vitest";
import {
  cacheOfflineCredentials,
  getStoredToken,
  getStoredUser,
  isOfflineSessionToken,
  OFFLINE_CRED_CACHE_KEY,
  OFFLINE_CRED_TTL_MS,
  OFFLINE_SESSION_TOKEN,
  startOfflineSession,
  verifyOfflineCredentials,
  type ClientAuthUser,
} from "./auth-client";

const sampleUser: ClientAuthUser = {
  userId: "user-123",
  username: "SuperAdmin",
  fullName: "System Administrator",
  roles: ["ADMIN"],
  permissions: ["*"],
  outletIds: [],
  locationIds: [],
  hasGlobalScope: true,
};

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("offline credential caching and verification", () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    Object.defineProperty(globalThis, "window", {
      value: {},
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true,
    });
  });

  it("matches cached credentials by login identifier and username (case-insensitive) without storing plaintext", async () => {
    const secret = "CorrectHorse!2026";
    await cacheOfflineCredentials("Admin@OystaMarida.com", secret, sampleUser);

    const rawCache = storage.getItem(OFFLINE_CRED_CACHE_KEY) ?? "";
    expect(rawCache.length).toBeGreaterThan(0);
    expect(rawCache).not.toContain(secret);

    const byEmail = await verifyOfflineCredentials("  admin@oystamarida.com ", secret);
    expect(byEmail).toEqual({ status: "matched", user: sampleUser });

    const byUsername = await verifyOfflineCredentials("superadmin", secret);
    expect(byUsername).toEqual({ status: "matched", user: sampleUser });
  });

  it("returns wrong_password when password does not match", async () => {
    await cacheOfflineCredentials("superadmin", "RightPass!99", sampleUser);
    const res = await verifyOfflineCredentials("superadmin", "WrongPass!00");
    expect(res).toEqual({ status: "wrong_password" });
  });

  it("returns not_found for an uncached identifier", async () => {
    const res = await verifyOfflineCredentials("unknown@oystamarida.com", "AnyPass!1");
    expect(res).toEqual({ status: "not_found" });
  });

  it("returns expired when cached credential is older than OFFLINE_CRED_TTL_MS", async () => {
    await cacheOfflineCredentials("superadmin", "RightPass!99", sampleUser);
    const parsed = JSON.parse(storage.getItem(OFFLINE_CRED_CACHE_KEY) ?? "{}") as Record<
      string,
      { savedAt: number }
    >;
    parsed[sampleUser.userId]!.savedAt = Date.now() - OFFLINE_CRED_TTL_MS - 1000;
    storage.setItem(OFFLINE_CRED_CACHE_KEY, JSON.stringify(parsed));

    const res = await verifyOfflineCredentials("superadmin", "RightPass!99");
    expect(res).toEqual({ status: "expired" });
  });

  it("starts and identifies offline sessions with the sentinel token", () => {
    expect(isOfflineSessionToken(null)).toBe(false);
    expect(isOfflineSessionToken("jwt.header.sig")).toBe(false);
    expect(isOfflineSessionToken(OFFLINE_SESSION_TOKEN)).toBe(true);

    startOfflineSession(sampleUser);
    expect(getStoredToken()).toBe(OFFLINE_SESSION_TOKEN);
    expect(isOfflineSessionToken(getStoredToken())).toBe(true);
    expect(getStoredUser()).toEqual(sampleUser);
  });
});
