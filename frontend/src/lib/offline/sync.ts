import { tabletDb, type OutboxEntry, type OutboxMutationType } from "./db";

export function generateRequestId(): string {
  // UUIDv7-style timestamp-ordered UUID
  const tsHex = Date.now().toString(16).padStart(12, "0");
  const rand = crypto.randomUUID().replace(/-/g, "");
  return `${tsHex.slice(0, 8)}-${tsHex.slice(8, 12)}-7${rand.slice(13, 16)}-${rand.slice(16, 20)}-${rand.slice(20, 32)}`;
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
  return entry;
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

  const res = await fetch(`${apiUrl}/api/v1/sync/batch`, {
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
  return { posted, rejected };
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
