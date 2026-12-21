import Dexie, { type Table } from "dexie";

export type OutboxStatus =
  | "DRAFT"
  | "QUEUED_OFFLINE"
  | "SYNCING"
  | "SUBMITTED"
  | "POSTED"
  | "REJECTED";

export type OutboxMutationType = "RECEIPT" | "TRANSFER" | "STOCKOUT";

export interface OutboxEntry {
  requestId: string;
  type: OutboxMutationType;
  businessDate: string;
  localTimestamp: string;
  status: OutboxStatus;
  payload: Record<string, unknown>;
  errorCode?: string;
  errorMessage?: string;
}

export interface PendingRequestEntry {
  id: string;
  method: "POST" | "PATCH" | "PUT";
  url: string;
  label: string;
  body: string | null;
  status: "QUEUED_OFFLINE" | "SYNCING" | "POSTED" | "REJECTED";
  createdAt: string;
  errorMessage?: string;
}

export interface CachedItem {
  id: string;
  code: string;
  name: string;
  category: string;
  baseUnit: string;
  isCritical: boolean;
  isActive: boolean;
  updatedAt: string;
}

export interface CachedBalance {
  key: string; // `${itemId}:${locationId}`
  itemId: string;
  locationId: string;
  usableQty: string;
  asOf: string;
}

export interface SyncMeta {
  key: string;
  value: string;
}

export class OystaTabletDb extends Dexie {
  outbox!: Table<OutboxEntry, string>;
  pendingRequests!: Table<PendingRequestEntry, string>;
  items!: Table<CachedItem, string>;
  balances!: Table<CachedBalance, string>;
  meta!: Table<SyncMeta, string>;

  constructor() {
    super("oysta-tablet-db");
    this.version(1).stores({
      outbox: "requestId, type, status, localTimestamp",
      items: "id, code, name, category, isCritical",
      balances: "key, itemId, locationId",
      meta: "key",
    });
    this.version(2).stores({
      outbox: "requestId, type, status, localTimestamp",
      pendingRequests: "id, status, createdAt",
      items: "id, code, name, category, isCritical",
      balances: "key, itemId, locationId",
      meta: "key",
    });
  }
}

export const tabletDb = new OystaTabletDb();
