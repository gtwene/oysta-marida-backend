import { tabletDb, type OutboxEntry, type OutboxMutationType } from "./db";

export const OFFLINE_QUEUE_UPDATED_EVENT = "oysta:offline-queue-updated";
export const NETWORK_OFFLINE_EVENT = "oysta:network-offline";
export const NETWORK_ONLINE_EVENT = "oysta:network-online";

let originalFetch: typeof window.fetch | null = null;
let interceptorInstalled = false;
let inFlightFlushAll: Promise<{ posted: number; rejected: number; remaining: number }> | null = null;

export function notifyOfflineQueueChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(OFFLINE_QUEUE_UPDATED_EVENT));
}

function getRawFetch(): typeof fetch {
  if (originalFetch) return originalFetch;
  return fetch;
}

export function generateRequestId(): string {
  // UUIDv7-style timestamp-ordered UUID
  const tsHex = Date.now().toString(16).padStart(12, "0");
  const rand = crypto.randomUUID().replace(/-/g, "");
  return `${tsHex.slice(0, 8)}-${tsHex.slice(8, 12)}-7${rand.slice(13, 16)}-${rand.slice(16, 20)}-${rand.slice(20, 32)}`;
}

export function inferActionLabel(method: string, url: string): string {
  const path = url.split("?")[0] ?? url;
  if (path.includes("/sales")) return "Daily Sales Close";
  if (path.includes("/waste")) return "Record Wastage";
  if (path.includes("/counts")) return "Stock Count";
  if (path.includes("/receipts")) return "Goods Receipt (GRN)";
  if (path.includes("/portioning")) return "Portion / Break Down";
  if (path.includes("/requisitions")) return "Requisition";
  if (path.includes("/transfers")) return "Transfer / Store Issue";
  if (path.includes("/stockouts")) return "Stockout Incident";
  if (path.includes("/masters/items")) return method === "POST" ? "Create Stock Item" : "Update Stock Item";
  if (path.includes("/inventory/adjust-balance")) return "Stock / Cost Adjustment";
  if (path.includes("/inventory/clear-book-qty")) return "Clear Book Qty";
  if (path.includes("/recipes")) return "Recipe / Pricing Update";
  if (path.includes("/finance/invoices")) return "Supplier Invoice";
  if (path.includes("/finance/payments")) return "Supplier Payment";
  if (path.includes("/approvals")) return "Approval Decision";
  if (path.includes("/admin/sidebar-config")) return "Sidebar Settings";
  if (path.includes("/admin/users")) return "User Management";
  if (path.includes("/admin/locations")) return "Location Management";
  return `${method} ${path.replace(/^.*\/api\/v1/, "")}`;
}

export interface OfflineQueueItemSummary {
  kind: "outbox" | "request";
  id: string;
  label: string;
  status: "QUEUED_OFFLINE" | "SYNCING" | "REJECTED";
  timestamp: string;
  errorMessage?: string;
}

export interface OfflineQueueSummary {
  pendingCount: number;
  rejectedCount: number;
  outboxPending: number;
  requestsPending: number;
  lastSyncAt: string | null;
  items: OfflineQueueItemSummary[];
}

export async function getOfflineQueueSummary(): Promise<OfflineQueueSummary> {
  const [outboxRows, requestRows, meta] = await Promise.all([
    tabletDb.outbox.where("status").anyOf(["QUEUED_OFFLINE", "SYNCING", "REJECTED"]).toArray(),
    tabletDb.pendingRequests.where("status").anyOf(["QUEUED_OFFLINE", "SYNCING", "REJECTED"]).toArray(),
    tabletDb.meta.get("lastSyncAt"),
  ]);

  const outboxPending = outboxRows.filter((r) => r.status !== "REJECTED").length;
  const requestsPending = requestRows.filter((r) => r.status !== "REJECTED").length;

  const items: OfflineQueueItemSummary[] = [
    ...outboxRows.map((r) => ({
      kind: "outbox" as const,
      id: r.requestId,
      label:
        r.type === "RECEIPT"
          ? "Goods Receipt (GRN)"
          : r.type === "TRANSFER"
            ? "Transfer / Store Issue"
            : "Stockout Incident",
      status: r.status === "REJECTED" ? ("REJECTED" as const) : r.status === "SYNCING" ? ("SYNCING" as const) : ("QUEUED_OFFLINE" as const),
      timestamp: r.localTimestamp,
      errorMessage: r.errorMessage,
    })),
    ...requestRows.map((r) => ({
      kind: "request" as const,
      id: r.id,
      label: r.label,
      status: r.status === "REJECTED" ? ("REJECTED" as const) : r.status === "SYNCING" ? ("SYNCING" as const) : ("QUEUED_OFFLINE" as const),
      timestamp: r.createdAt,
      errorMessage: r.errorMessage,
    })),
  ].sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  const rejectedCount = items.filter((i) => i.status === "REJECTED").length;

  return {
    pendingCount: outboxPending + requestsPending,
    rejectedCount,
    outboxPending,
    requestsPending,
    lastSyncAt: meta?.value ?? null,
    items,
  };
}

export async function enqueueMutation(
  type: OutboxMutationType,
  businessDate: string,
  payload: Record<string, unknown>,
  requestId: string = generateRequestId(),
): Promise<OutboxEntry> {
  const entry: OutboxEntry = {
    requestId,
    type,
    businessDate,
    localTimestamp: new Date().toISOString(),
    status: "QUEUED_OFFLINE",
    payload,
  };
  await tabletDb.outbox.put(entry);
  notifyOfflineQueueChanged();
  return entry;
}

export async function enqueuePendingRequest(input: {
  method: "POST" | "PATCH" | "PUT";
  url: string;
  body: string | null;
  label?: string;
}): Promise<{ id: string; label: string }> {
  const id = generateRequestId();
  const label = input.label ?? inferActionLabel(input.method, input.url);
  await tabletDb.pendingRequests.put({
    id,
    method: input.method,
    url: input.url,
    label,
    body: input.body,
    status: "QUEUED_OFFLINE",
    createdAt: new Date().toISOString(),
  });
  notifyOfflineQueueChanged();
  return { id, label };
}

export async function flushOutbox(apiUrl: string, accessToken: string): Promise<{
  posted: number;
  rejected: number;
}> {
  const queued = await tabletDb.outbox
    .where("status")
    .anyOf(["QUEUED_OFFLINE", "SYNCING"])
    .toArray();

  if (queued.length === 0) {
    return { posted: 0, rejected: 0 };
  }

  for (const item of queued) {
    await tabletDb.outbox.update(item.requestId, { status: "SYNCING" });
  }
  notifyOfflineQueueChanged();

  const res = await getRawFetch()(`${apiUrl}/api/v1/sync/batch`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      mutations: queued.map((q) => ({
        requestId: q.requestId,
        type: q.type,
        payload: q.payload,
      })),
    }),
  });

  if (!res.ok) {
    for (const item of queued) {
      await tabletDb.outbox.update(item.requestId, { status: "QUEUED_OFFLINE" });
    }
    notifyOfflineQueueChanged();
    throw new Error(`Sync failed with HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    results: Array<{
      requestId: string;
      status: "POSTED" | "REPLAYED" | "REJECTED";
      errorCode?: string;
      message?: string;
    }>;
  };

  let posted = 0;
  let rejected = 0;

  for (const r of data.results) {
    if (r.status === "REJECTED") {
      rejected++;
      await tabletDb.outbox.update(r.requestId, {
        status: "REJECTED",
        errorCode: r.errorCode,
        errorMessage: r.message,
      });
    } else {
      posted++;
      await tabletDb.outbox.update(r.requestId, { status: "POSTED" });
    }
  }

  await tabletDb.meta.put({ key: "lastSyncAt", value: new Date().toISOString() });
  notifyOfflineQueueChanged();
  return { posted, rejected };
}

export async function flushAllOfflineBackups(
  apiUrl: string,
  accessToken: string,
): Promise<{ posted: number; rejected: number; remaining: number }> {
  if (inFlightFlushAll) return inFlightFlushAll;

  inFlightFlushAll = (async () => {
    let posted = 0;
    let rejected = 0;

    try {
      const outboxRes = await flushOutbox(apiUrl, accessToken);
      posted += outboxRes.posted;
      rejected += outboxRes.rejected;
    } catch {
      // keep queued and proceed to summary
      const summary = await getOfflineQueueSummary();
      return { posted, rejected, remaining: summary.pendingCount };
    }

    const reqRows = await tabletDb.pendingRequests
      .where("status")
      .anyOf(["QUEUED_OFFLINE", "SYNCING"])
      .sortBy("createdAt");

    const rawFetch = getRawFetch();
    for (const row of reqRows) {
      await tabletDb.pendingRequests.update(row.id, { status: "SYNCING" });
      notifyOfflineQueueChanged();
      try {
        const res = await rawFetch(row.url, {
          method: row.method,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
            "X-Request-Id": row.id,
          },
          credentials: "include",
          body: row.body ?? undefined,
        });

        if (res.ok) {
          posted += 1;
          await tabletDb.pendingRequests.update(row.id, { status: "POSTED", errorMessage: undefined });
        } else if (res.status === 401 || res.status === 408 || res.status === 429 || res.status >= 500) {
          await tabletDb.pendingRequests.update(row.id, { status: "QUEUED_OFFLINE" });
          break;
        } else {
          rejected += 1;
          const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
          await tabletDb.pendingRequests.update(row.id, {
            status: "REJECTED",
            errorMessage: body?.error?.message ?? `Server rejected (${res.status})`,
          });
        }
      } catch {
        await tabletDb.pendingRequests.update(row.id, { status: "QUEUED_OFFLINE" });
        break;
      }
    }

    if (posted > 0 || reqRows.length > 0) {
      await tabletDb.meta.put({ key: "lastSyncAt", value: new Date().toISOString() });
    }
    notifyOfflineQueueChanged();

    const summary = await getOfflineQueueSummary();
    return { posted, rejected, remaining: summary.pendingCount };
  })().finally(() => {
    inFlightFlushAll = null;
  });

  return inFlightFlushAll;
}

export async function retryRejectedOfflineItem(
  kind: "outbox" | "request",
  id: string,
  apiUrl: string,
  accessToken: string,
): Promise<{ posted: number; rejected: number; remaining: number }> {
  if (kind === "outbox") {
    await tabletDb.outbox.update(id, { status: "QUEUED_OFFLINE", errorMessage: undefined, errorCode: undefined });
  } else {
    await tabletDb.pendingRequests.update(id, { status: "QUEUED_OFFLINE", errorMessage: undefined });
  }
  notifyOfflineQueueChanged();
  return flushAllOfflineBackups(apiUrl, accessToken);
}

export async function discardRejectedOfflineItem(
  kind: "outbox" | "request",
  id: string,
): Promise<void> {
  if (kind === "outbox") {
    await tabletDb.outbox.delete(id);
  } else {
    await tabletDb.pendingRequests.delete(id);
  }
  notifyOfflineQueueChanged();
}

export function installOfflineWriteInterceptor(apiUrl: string): () => void {
  if (typeof window === "undefined") return () => {};
  if (interceptorInstalled) return () => {};

  const nativeFetch = window.fetch.bind(window);
  originalFetch = nativeFetch;
  interceptorInstalled = true;

  const apiBase = apiUrl.replace(/\/$/, "");

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (
      init?.method ??
      (input instanceof Request ? input.method : "GET")
    ).toUpperCase();

    const isApiMutation =
      (method === "POST" || method === "PATCH" || method === "PUT") &&
      url.startsWith(`${apiBase}/api/v1/`) &&
      !url.includes("/api/v1/auth/") &&
      !url.includes("/api/v1/sync/");

    if (!isApiMutation) {
      return nativeFetch(input, init);
    }

    const serializedBody = typeof init?.body === "string" ? init.body : null;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const queued = await enqueuePendingRequest({
        method: method as "POST" | "PATCH" | "PUT",
        url,
        body: serializedBody,
      });
      window.dispatchEvent(new Event(NETWORK_OFFLINE_EVENT));
      return new Response(
        JSON.stringify({
          offlineQueued: true,
          queuedOffline: true,
          requestId: queued.id,
          message: `"${queued.label}" saved locally offline — it will automatically back up when internet returns.`,
        }),
        {
          status: 202,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    try {
      return await nativeFetch(input, init);
    } catch (err) {
      const isNetworkError = err instanceof TypeError;
      if (!isNetworkError) throw err;
      const queued = await enqueuePendingRequest({
        method: method as "POST" | "PATCH" | "PUT",
        url,
        body: serializedBody,
      });
      window.dispatchEvent(new Event(NETWORK_OFFLINE_EVENT));
      return new Response(
        JSON.stringify({
          offlineQueued: true,
          queuedOffline: true,
          requestId: queued.id,
          message: `"${queued.label}" saved locally offline — it will automatically back up when internet returns.`,
        }),
        {
          status: 202,
          headers: { "Content-Type": "application/json" },
        },
      );
    }
  };

  return () => {
    if (originalFetch) {
      window.fetch = originalFetch;
    }
    originalFetch = null;
    interceptorInstalled = false;
  };
}

export async function enqueueAndSyncIfOnline(
  type: OutboxMutationType,
  businessDate: string,
  payload: Record<string, unknown>,
  apiUrl: string,
  accessToken: string | null,
): Promise<{
  requestId: string;
  status: "POSTED" | "QUEUED_OFFLINE" | "REJECTED";
  errorMessage?: string;
}> {
  const entry = await enqueueMutation(type, businessDate, payload);
  if (!accessToken || (typeof navigator !== "undefined" && !navigator.onLine)) {
    return { requestId: entry.requestId, status: "QUEUED_OFFLINE" };
  }

  try {
    await flushOutbox(apiUrl, accessToken);
    const updated = await tabletDb.outbox.get(entry.requestId);
    if (updated?.status === "REJECTED") {
      return {
        requestId: entry.requestId,
        status: "REJECTED",
        errorMessage: updated.errorMessage ?? "Rejected by server",
      };
    }
    if (updated?.status === "POSTED") {
      return { requestId: entry.requestId, status: "POSTED" };
    }
    return { requestId: entry.requestId, status: "QUEUED_OFFLINE" };
  } catch {
    return { requestId: entry.requestId, status: "QUEUED_OFFLINE" };
  }
}
