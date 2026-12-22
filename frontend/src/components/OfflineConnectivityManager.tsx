"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { oystaTheme } from "@oysta/ui";
import {
  extendOrRefreshSession,
  getApiUrl,
  getStoredToken,
  getTokenExpMs,
  isOfflineSessionToken,
  TOKEN_REFRESH_LEAD_MS,
} from "../lib/auth-client";
import {
  discardRejectedOfflineItem,
  flushAllOfflineBackups,
  getOfflineQueueSummary,
  installOfflineWriteInterceptor,
  NETWORK_OFFLINE_EVENT,
  NETWORK_ONLINE_EVENT,
  OFFLINE_QUEUE_UPDATED_EVENT,
  retryRejectedOfflineItem,
  type OfflineQueueSummary,
} from "../lib/offline/sync";
import { emitLocalRealtimeEvent } from "../lib/realtime";
import { Modal } from "./Modal";

interface ToastState {
  title: string;
  message: string;
  kind: "online" | "synced" | "warning";
  closing?: boolean;
}

export function OfflineConnectivityManager() {
  const [isOffline, setIsOffline] = useState(false);
  const [showOfflinePrompt, setShowOfflinePrompt] = useState(false);
  const [showQueueModal, setShowQueueModal] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [summary, setSummary] = useState<OfflineQueueSummary>({
    pendingCount: 0,
    rejectedCount: 0,
    outboxPending: 0,
    requestsPending: 0,
    lastSyncAt: null,
    items: [],
  });
  const [toast, setToast] = useState<ToastState | null>(null);

  const wasOfflineRef = useRef(false);
  const promptDismissedForEpisodeRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const closeToastTimerRef = useRef<number | null>(null);

  const dismissToast = useCallback(() => {
    setToast((prev) => (prev ? { ...prev, closing: true } : null));
    if (closeToastTimerRef.current !== null) window.clearTimeout(closeToastTimerRef.current);
    closeToastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      closeToastTimerRef.current = null;
    }, 260);
  }, []);

  const showToast = useCallback(
    (next: Omit<ToastState, "closing">) => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (closeToastTimerRef.current !== null) window.clearTimeout(closeToastTimerRef.current);
      setToast({ ...next, closing: false });
      toastTimerRef.current = window.setTimeout(() => {
        dismissToast();
      }, 7000);
    },
    [dismissToast],
  );

  const refreshSummary = useCallback(async () => {
    try {
      const next = await getOfflineQueueSummary();
      setSummary(next);
      return next;
    } catch {
      return null;
    }
  }, []);

  const checkServerReachable = useCallback(async (): Promise<boolean> => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(`${getApiUrl()}/health`, {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      window.clearTimeout(timeout);
    }
  }, []);

  const syncBackupsNow = useCallback(
    async (announceWhenEmpty: boolean) => {
      let token = getStoredToken();
      const tokenIsOffline = isOfflineSessionToken(token);
      const expMs = token && !tokenIsOffline ? getTokenExpMs(token) : null;

      if (!token || tokenIsOffline || (expMs !== null && expMs - Date.now() <= TOKEN_REFRESH_LEAD_MS)) {
        const refreshed = await extendOrRefreshSession();
        if (refreshed?.accessToken) {
          token = refreshed.accessToken;
        }
      }

      if (!token || isOfflineSessionToken(token)) {
        const before = await refreshSummary();
        if (before && before.pendingCount > 0) {
          showToast({
            kind: "warning",
            title: "Back Online — Sign In to Sync",
            message: `Internet restored. Sign in to upload ${before.pendingCount} saved record${before.pendingCount === 1 ? "" : "s"}.`,
          });
        } else if (announceWhenEmpty) {
          showToast({
            kind: "online",
            title: "Back Online",
            message: "Internet connection restored. Sign in to sync any saved records.",
          });
        }
        return;
      }

      const before = await refreshSummary();
      if (!before || before.pendingCount === 0) {
        if (announceWhenEmpty) {
          showToast({
            kind: "online",
            title: "Back Online",
            message: "Internet connection restored. Live sync is active.",
          });
        }
        return;
      }

      setIsSyncing(true);
      try {
        const result = await flushAllOfflineBackups(getApiUrl(), token);
        await refreshSummary();
        if (result.posted > 0) {
          emitLocalRealtimeEvent(["all"]);
        }

        if (result.posted > 0 && result.rejected === 0 && result.remaining === 0) {
          showToast({
            kind: "synced",
            title: "Back Online — Backup Complete",
            message: `Backed up ${result.posted} saved record${result.posted === 1 ? "" : "s"} to the server.`,
          });
        } else if (result.posted > 0 || result.rejected > 0) {
          showToast({
            kind: "warning",
            title: "Back Online — Partial Backup",
            message: `Synced ${result.posted}, ${result.rejected} need${result.rejected === 1 ? "s" : ""} review, ${result.remaining} pending.`,
          });
        } else if (announceWhenEmpty) {
          showToast({
            kind: "online",
            title: "Back Online",
            message: "Internet restored. Saved records will retry automatically.",
          });
        }
      } finally {
        setIsSyncing(false);
      }
    },
    [refreshSummary, showToast],
  );

  const handleEnterOffline = useCallback(() => {
    setIsOffline(true);
    wasOfflineRef.current = true;
    void refreshSummary();
    if (!promptDismissedForEpisodeRef.current) {
      setShowOfflinePrompt(true);
    }
  }, [refreshSummary]);

  const handleReturnOnline = useCallback(async () => {
    const reachable = await checkServerReachable();
    if (!reachable) {
      handleEnterOffline();
      return;
    }
    const hadBeenOffline = wasOfflineRef.current;
    wasOfflineRef.current = false;
    promptDismissedForEpisodeRef.current = false;
    setIsOffline(false);
    setShowOfflinePrompt(false);
    await syncBackupsNow(hadBeenOffline);
  }, [checkServerReachable, handleEnterOffline, syncBackupsNow]);

  useEffect(() => {
    const uninstall = installOfflineWriteInterceptor(getApiUrl());
    void refreshSummary();

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      handleEnterOffline();
    }

    const onOffline = () => handleEnterOffline();
    const onOnline = () => {
      void handleReturnOnline();
    };
    const onNetworkOffline = () => handleEnterOffline();
    const onNetworkOnline = () => {
      wasOfflineRef.current = false;
      promptDismissedForEpisodeRef.current = false;
      setIsOffline(false);
      setShowOfflinePrompt(false);
      void syncBackupsNow(false);
    };
    const onQueueChanged = () => {
      void refreshSummary();
    };

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    window.addEventListener(NETWORK_OFFLINE_EVENT, onNetworkOffline);
    window.addEventListener(NETWORK_ONLINE_EVENT, onNetworkOnline);
    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, onQueueChanged);

    // Periodic background check: every 10s when offline to detect recovery, every 30s when online to auto-sync pending backups
    let tickCount = 0;
    const timer = window.setInterval(() => {
      tickCount += 1;
      void (async () => {
        if (wasOfflineRef.current) {
          await handleReturnOnline();
          return;
        }
        if (tickCount % 3 !== 0) return;
        const current = await refreshSummary();
        if (current && current.pendingCount > 0 && navigator.onLine) {
          await syncBackupsNow(false);
        }
      })();
    }, 10_000);

    return () => {
      uninstall();
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.removeEventListener(NETWORK_OFFLINE_EVENT, onNetworkOffline);
      window.removeEventListener(NETWORK_ONLINE_EVENT, onNetworkOnline);
      window.removeEventListener(OFFLINE_QUEUE_UPDATED_EVENT, onQueueChanged);
      window.clearInterval(timer);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (closeToastTimerRef.current !== null) window.clearTimeout(closeToastTimerRef.current);
    };
  }, [handleEnterOffline, handleReturnOnline, refreshSummary, syncBackupsNow]);

  const showTopStrip = isOffline || isSyncing || summary.pendingCount > 0 || summary.rejectedCount > 0;

  return (
    <>
      {/* Persistent compact status strip when offline, syncing, or holding local backups */}
      {showTopStrip && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: "sticky",
            top: 0,
            zIndex: 1050,
            backgroundColor: isOffline ? "#7C2D12" : isSyncing ? oystaTheme.colors.navy[900] : "#1E3A8A",
            color: "#FFFFFF",
            padding: "0.52rem 1rem",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "0.65rem",
            fontSize: "0.82rem",
            fontFamily: "system-ui, sans-serif",
            borderBottom: `2px solid ${isOffline ? "#F59E0B" : oystaTheme.colors.gold[400]}`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
            <span
              style={{
                width: "9px",
                height: "9px",
                borderRadius: "999px",
                backgroundColor: isOffline ? "#FBBF24" : isSyncing ? "#60A5FA" : "#34D399",
                display: "inline-block",
                flexShrink: 0,
              }}
            />
            {isOffline ? (
              <span>
                <strong>No Internet — Working Offline.</strong> All entries are being saved locally and will automatically back up when back online.
              </span>
            ) : isSyncing ? (
              <span>
                <strong>Back Online — Backing up {summary.pendingCount} saved record{summary.pendingCount === 1 ? "" : "s"}…</strong>
              </span>
            ) : (
              <span>
                {summary.pendingCount > 0 && (
                  <>
                    <strong>{summary.pendingCount} local backup{summary.pendingCount === 1 ? "" : "s"}</strong> waiting to sync.{" "}
                  </>
                )}
                {summary.rejectedCount > 0 && (
                  <strong style={{ color: "#FDE68A" }}>
                    {summary.rejectedCount} conflict{summary.rejectedCount === 1 ? "" : "s"} need review.
                  </strong>
                )}
              </span>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
            {summary.pendingCount > 0 && (
              <span
                style={{
                  padding: "0.16rem 0.55rem",
                  borderRadius: "999px",
                  backgroundColor: "rgba(255,255,255,0.16)",
                  fontWeight: 700,
                  fontSize: "0.74rem",
                }}
              >
                Saved locally: {summary.pendingCount}
              </span>
            )}
            {(summary.pendingCount > 0 || summary.rejectedCount > 0) && (
              <button
                type="button"
                onClick={() => setShowQueueModal(true)}
                style={{
                  padding: "0.28rem 0.65rem",
                  borderRadius: "0.38rem",
                  border: "1px solid rgba(255,255,255,0.4)",
                  backgroundColor: "rgba(255,255,255,0.12)",
                  color: "#FFFFFF",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                View Queue
              </button>
            )}
            {isOffline && (
              <button
                type="button"
                onClick={() => void handleReturnOnline()}
                style={{
                  padding: "0.28rem 0.7rem",
                  borderRadius: "0.38rem",
                  border: "1px solid rgba(255,255,255,0.45)",
                  backgroundColor: "rgba(255,255,255,0.16)",
                  color: "#FFFFFF",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Retry Connection
              </button>
            )}
            {!isOffline && !isSyncing && summary.pendingCount > 0 && (
              <button
                type="button"
                onClick={() => void syncBackupsNow(true)}
                style={{
                  padding: "0.28rem 0.7rem",
                  borderRadius: "0.38rem",
                  border: "none",
                  backgroundColor: oystaTheme.colors.gold[400],
                  color: oystaTheme.colors.navy[900],
                  fontSize: "0.75rem",
                  fontWeight: 800,
                  cursor: "pointer",
                }}
              >
                Sync Now
              </button>
            )}
          </div>
        </div>
      )}

      {/* Centered Animated Offline Mode Prompt */}
      <Modal
        open={showOfflinePrompt}
        onClose={() => {
          promptDismissedForEpisodeRef.current = true;
          setShowOfflinePrompt(false);
        }}
        maxWidth="460px"
        ariaLabel="Working Offline Notice"
      >
        <div style={{ padding: "1.6rem", display: "grid", gap: "1rem", textAlign: "center" }}>
          <div
            style={{
              position: "relative",
              width: "62px",
              height: "62px",
              borderRadius: "999px",
              backgroundColor: "#FEF3C7",
              display: "grid",
              placeItems: "center",
              margin: "0 auto",
            }}
          >
            <span className="oysta-idle-pulse-ring" />
            <svg
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#B45309"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M1 1l22 22" />
              <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" />
              <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" />
              <path d="M10.71 5.05A16 16 0 0 1 22.58 9" />
              <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" />
              <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
              <line x1="12" y1="20" x2="12.01" y2="20" />
            </svg>
          </div>

          <div>
            <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.2rem", fontWeight: 800 }}>
              No Internet — Working Offline
            </h2>
            <p style={{ margin: "0.45rem 0 0", color: "#475569", fontSize: "0.88rem", lineHeight: 1.5 }}>
              The system is currently offline. You can keep working normally — all your entries are saved safely on this device and will <strong>automatically back up to the server</strong> once internet returns.
            </p>
          </div>

          {summary.pendingCount > 0 && (
            <div
              style={{
                backgroundColor: "#FFFBEB",
                border: "1px solid #FCD34D",
                color: "#92400E",
                borderRadius: "0.55rem",
                padding: "0.55rem 0.85rem",
                fontSize: "0.82rem",
                fontWeight: 700,
              }}
            >
              {summary.pendingCount} saved record{summary.pendingCount === 1 ? "" : "s"} currently backed up on this device.
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              promptDismissedForEpisodeRef.current = true;
              setShowOfflinePrompt(false);
            }}
            style={{
              padding: "0.72rem 1.2rem",
              borderRadius: "0.55rem",
              border: "none",
              backgroundColor: oystaTheme.colors.navy[900],
              color: "#FFFFFF",
              fontWeight: 700,
              fontSize: "0.9rem",
              cursor: "pointer",
            }}
          >
            Continue Working Offline
          </button>
        </div>
      </Modal>

      {/* Local Backup Queue & Conflict Review Modal */}
      <Modal
        open={showQueueModal}
        onClose={() => setShowQueueModal(false)}
        maxWidth="680px"
        ariaLabel="Offline Backup Queue"
      >
        <div style={{ padding: "1.35rem", display: "grid", gap: "0.9rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
            <div>
              <h2 style={{ margin: 0, color: oystaTheme.colors.navy[900], fontSize: "1.1rem", fontWeight: 800 }}>
                Offline Backup Queue
              </h2>
              <p style={{ margin: "0.15rem 0 0", color: oystaTheme.colors.status.neutral, fontSize: "0.8rem" }}>
                {summary.lastSyncAt
                  ? `Last synced: ${new Date(summary.lastSyncAt).toLocaleString()}`
                  : "Records saved locally will upload automatically when internet returns."}
              </p>
            </div>
            <div style={{ display: "flex", gap: "0.45rem" }}>
              {!isOffline && summary.pendingCount > 0 && (
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => void syncBackupsNow(true)}
                  style={{
                    padding: "0.4rem 0.8rem",
                    borderRadius: "0.4rem",
                    border: "none",
                    backgroundColor: oystaTheme.colors.orange[500],
                    color: "#FFFFFF",
                    fontSize: "0.78rem",
                    fontWeight: 700,
                    cursor: isSyncing ? "wait" : "pointer",
                  }}
                >
                  {isSyncing ? "Syncing..." : "Sync All Now"}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowQueueModal(false)}
                style={{
                  padding: "0.4rem 0.75rem",
                  borderRadius: "0.4rem",
                  border: "1px solid #CBD5E1",
                  backgroundColor: "#F8FAFC",
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </div>

          {summary.items.length === 0 ? (
            <div style={{ padding: "1.5rem", textAlign: "center", color: oystaTheme.colors.status.neutral, fontSize: "0.86rem" }}>
              All entries are synced with the server.
            </div>
          ) : (
            <div style={{ display: "grid", gap: "0.55rem", maxHeight: "55vh", overflowY: "auto" }}>
              {summary.items.map((item) => (
                <div
                  key={`${item.kind}-${item.id}`}
                  style={{
                    border: "1px solid #E2E8F0",
                    borderRadius: "0.55rem",
                    padding: "0.7rem 0.85rem",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "0.75rem",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "grid", gap: "0.18rem", flex: 1, minWidth: "200px" }}>
                    <div style={{ fontWeight: 700, fontSize: "0.84rem", color: oystaTheme.colors.navy[900] }}>
                      {item.label}
                    </div>
                    <div style={{ fontSize: "0.74rem", color: oystaTheme.colors.status.neutral }}>
                      Saved {new Date(item.timestamp).toLocaleString()}
                    </div>
                    {item.errorMessage && (
                      <div style={{ fontSize: "0.75rem", color: "#B91C1C", fontWeight: 600 }}>
                        {item.errorMessage}
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                    <span
                      style={{
                        padding: "0.16rem 0.5rem",
                        borderRadius: "999px",
                        fontSize: "0.7rem",
                        fontWeight: 800,
                        backgroundColor:
                          item.status === "REJECTED"
                            ? "#FEE2E2"
                            : item.status === "SYNCING"
                              ? "#DBEAFE"
                              : "#FEF3C7",
                        color:
                          item.status === "REJECTED"
                            ? "#991B1B"
                            : item.status === "SYNCING"
                              ? "#1E40AF"
                              : "#92400E",
                      }}
                    >
                      {item.status === "QUEUED_OFFLINE" ? "SAVED OFFLINE" : item.status}
                    </span>
                    {item.status === "REJECTED" && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const token = getStoredToken();
                            if (!token) return;
                            void retryRejectedOfflineItem(item.kind, item.id, getApiUrl(), token).then(() =>
                              refreshSummary(),
                            );
                          }}
                          style={{
                            padding: "0.25rem 0.55rem",
                            borderRadius: "0.35rem",
                            border: "1px solid #CBD5E1",
                            backgroundColor: "#FFFFFF",
                            fontSize: "0.72rem",
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Retry
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void discardRejectedOfflineItem(item.kind, item.id).then(() => refreshSummary())
                          }
                          style={{
                            padding: "0.25rem 0.55rem",
                            borderRadius: "0.35rem",
                            border: "1px solid #FCA5A5",
                            backgroundColor: "#FEE2E2",
                            color: "#991B1B",
                            fontSize: "0.72rem",
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Discard
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      {/* Sleek Animated Back-Online / Backup Complete Toast */}
      {toast && (
        <div
          style={{
            position: "fixed",
            top: "1.25rem",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1150,
            width: "calc(100% - 2rem)",
            maxWidth: "430px",
            pointerEvents: "none",
          }}
        >
          <div
            role="status"
            aria-live="polite"
            className={`oysta-idle-toast${toast.closing ? " closing" : ""}`}
            style={{
              pointerEvents: "auto",
              position: "relative",
              backgroundColor: oystaTheme.colors.navy[900],
              border: `1px solid ${toast.kind === "warning" ? "rgba(245, 158, 11, 0.55)" : "rgba(52, 211, 153, 0.5)"}`,
              borderRadius: "0.9rem",
              padding: "0.95rem 1rem 1.1rem",
              boxShadow: "0 20px 44px rgba(15, 23, 42, 0.3)",
              display: "flex",
              alignItems: "center",
              gap: "0.85rem",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: "36px",
                height: "36px",
                borderRadius: "999px",
                backgroundColor:
                  toast.kind === "warning" ? "rgba(245, 158, 11, 0.2)" : "rgba(16, 185, 129, 0.2)",
                display: "grid",
                placeItems: "center",
                flexShrink: 0,
              }}
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke={toast.kind === "warning" ? "#FBBF24" : "#34D399"}
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M20 6L9 17l-5-5" />
              </svg>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ color: "#FFFFFF", fontSize: "0.9rem", fontWeight: 700 }}>{toast.title}</div>
              <div style={{ color: "#CBD5E1", fontSize: "0.8rem", marginTop: "0.15rem", lineHeight: 1.35 }}>
                {toast.message}
              </div>
            </div>
            <button
              type="button"
              onClick={dismissToast}
              aria-label="Dismiss notification"
              style={{
                width: "28px",
                height: "28px",
                borderRadius: "999px",
                border: "none",
                backgroundColor: "rgba(255,255,255,0.08)",
                color: "#CBD5E1",
                fontSize: "1.1rem",
                lineHeight: 1,
                display: "grid",
                placeItems: "center",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              ×
            </button>
            <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "3px", backgroundColor: "rgba(255,255,255,0.12)" }}>
              <div
                className="oysta-idle-progress"
                style={{
                  height: "100%",
                  width: "100%",
                  background:
                    toast.kind === "warning"
                      ? "linear-gradient(90deg, #F59E0B 0%, #D97706 100%)"
                      : "linear-gradient(90deg, #34D399 0%, #10B981 100%)",
                }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
