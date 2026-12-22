import {
  extendOrRefreshSession,
  getApiUrl,
  getStoredToken,
  isOfflineSessionToken,
} from "./auth-client";
import { NETWORK_ONLINE_EVENT } from "./offline/sync";

export type RealtimeTopic =
  | "all"
  | "dashboard"
  | "inventory"
  | "stock"
  | "availability"
  | "recipes"
  | "margins"
  | "sales"
  | "finance"
  | "exceptions"
  | "reports"
  | "audit"
  | "admin"
  | "sidebar";

export type RealtimeConnectionStatus = "live" | "connecting" | "reconnecting" | "offline";

export interface RealtimeEventDetail {
  id: string;
  type: "DATA_CHANGED";
  topics: RealtimeTopic[];
  path: string;
  method: string;
  actorId: string | null;
  timestamp: string;
}

export const REALTIME_EVENT = "oysta:realtime-event";
export const REALTIME_STATUS_EVENT = "oysta:realtime-status";

let status: RealtimeConnectionStatus = "connecting";
let lastUpdatedAt: string | null = null;
let refCount = 0;
let stopRequested = false;
let activeController: AbortController | null = null;
let reconnectTimer: number | null = null;
let retryAttempt = 0;
let listenersAttached = false;
let runningLoop = false;

function setStatus(next: RealtimeConnectionStatus): void {
  if (status === next) return;
  status = next;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(REALTIME_STATUS_EVENT, { detail: { status, lastUpdatedAt } }));
  }
}

export function getRealtimeState(): {
  status: RealtimeConnectionStatus;
  lastUpdatedAt: string | null;
} {
  return { status, lastUpdatedAt };
}

export function emitLocalRealtimeEvent(topics: RealtimeTopic[]): void {
  if (typeof window === "undefined") return;
  lastUpdatedAt = new Date().toISOString();
  const detail: RealtimeEventDetail = {
    id: `local-${Date.now()}`,
    type: "DATA_CHANGED",
    topics,
    path: "local",
    method: "LOCAL",
    actorId: null,
    timestamp: lastUpdatedAt,
  };
  window.dispatchEvent(new CustomEvent(REALTIME_EVENT, { detail }));
  window.dispatchEvent(new CustomEvent(REALTIME_STATUS_EVENT, { detail: { status, lastUpdatedAt } }));
}

function scheduleReconnect(): void {
  if (stopRequested || refCount <= 0) return;
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
  }
  const delay = Math.min(2000 * 2 ** retryAttempt, 30_000);
  retryAttempt = Math.min(retryAttempt + 1, 5);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    void connectLoop();
  }, delay);
}

async function connectLoop(): Promise<void> {
  if (stopRequested || refCount <= 0 || runningLoop) return;
  if (typeof window === "undefined") return;

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setStatus("offline");
    return;
  }

  let token = getStoredToken();
  if (!token || isOfflineSessionToken(token)) {
    setStatus("offline");
    scheduleReconnect();
    return;
  }

  runningLoop = true;
  const controller = new AbortController();
  activeController = controller;
  setStatus(retryAttempt === 0 ? "connecting" : "reconnecting");

  try {
    let res = await fetch(`${getApiUrl()}/api/v1/events/stream`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "text/event-stream",
      },
      cache: "no-store",
      signal: controller.signal,
    });

    if (res.status === 401) {
      const refreshed = await extendOrRefreshSession();
      if (refreshed?.accessToken && !stopRequested) {
        token = refreshed.accessToken;
        res = await fetch(`${getApiUrl()}/api/v1/events/stream`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "text/event-stream",
          },
          cache: "no-store",
          signal: controller.signal,
        });
      }
    }

    if (!res.ok || !res.body) {
      setStatus("reconnecting");
      return;
    }

    retryAttempt = 0;
    setStatus("live");

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let currentEvent = "message";

    while (!stopRequested) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
          currentEvent = "message";
          continue;
        }
        if (line.startsWith(":")) {
          // heartbeat ping
          continue;
        }
        if (line.startsWith("event:")) {
          currentEvent = line.slice(6).trim();
          continue;
        }
        if (line.startsWith("data:") && currentEvent === "update") {
          const jsonText = line.slice(5).trim();
          try {
            const parsed = JSON.parse(jsonText) as RealtimeEventDetail;
            lastUpdatedAt = parsed.timestamp ?? new Date().toISOString();
            window.dispatchEvent(new CustomEvent(REALTIME_EVENT, { detail: parsed }));
            window.dispatchEvent(
              new CustomEvent(REALTIME_STATUS_EVENT, { detail: { status, lastUpdatedAt } }),
            );
          } catch {
            // ignore malformed event payload
          }
        }
      }
    }
  } catch {
    if (!stopRequested) {
      setStatus(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "reconnecting");
    }
  } finally {
    runningLoop = false;
    if (activeController === controller) {
      activeController = null;
    }
    if (!stopRequested && refCount > 0 && (typeof navigator === "undefined" || navigator.onLine)) {
      scheduleReconnect();
    }
  }
}

function onOnline() {
  retryAttempt = 0;
  emitLocalRealtimeEvent(["all"]);
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  void connectLoop();
}

function onOffline() {
  setStatus("offline");
  if (activeController) {
    activeController.abort();
    activeController = null;
  }
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function onVisibilityChange() {
  if (typeof document !== "undefined" && !document.hidden) {
    emitLocalRealtimeEvent(["all"]);
    if (status !== "live" && (typeof navigator === "undefined" || navigator.onLine)) {
      retryAttempt = 0;
      void connectLoop();
    }
  }
}

export function startRealtimeStream(): () => void {
  if (typeof window === "undefined") return () => {};

  refCount += 1;
  stopRequested = false;

  if (!listenersAttached) {
    listenersAttached = true;
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener(NETWORK_ONLINE_EVENT, onOnline);
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  void connectLoop();

  return () => {
    refCount = Math.max(0, refCount - 1);
    if (refCount > 0) return;
    stopRequested = true;
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    if (listenersAttached) {
      listenersAttached = false;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener(NETWORK_ONLINE_EVENT, onOnline);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
  };
}
