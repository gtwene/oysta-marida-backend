"use client";

import { useEffect, useRef } from "react";
import {
  getRealtimeState,
  REALTIME_EVENT,
  type RealtimeEventDetail,
  type RealtimeTopic,
} from "../lib/realtime";

interface UseRealtimeRefreshOptions {
  enabled?: boolean;
  debounceMs?: number;
  fallbackPollMs?: number;
}

export function useRealtimeRefresh(
  topics: RealtimeTopic[],
  onRefresh: () => void | Promise<void>,
  options?: UseRealtimeRefreshOptions,
): void {
  const enabled = options?.enabled ?? true;
  const debounceMs = options?.debounceMs ?? 450;
  const fallbackPollMs = options?.fallbackPollMs ?? 45_000;

  const callbackRef = useRef(onRefresh);
  const topicsKey = topics.join("|");
  const topicsRef = useRef(topics);

  callbackRef.current = onRefresh;
  topicsRef.current = topics;

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;

    let debounceTimer: number | null = null;
    let inFlight = false;
    let pendingAfterFlight = false;
    let pendingWhileHidden = false;

    const executeRefresh = () => {
      if (inFlight) {
        pendingAfterFlight = true;
        return;
      }
      inFlight = true;
      void Promise.resolve(callbackRef.current()).finally(() => {
        inFlight = false;
        if (pendingAfterFlight) {
          pendingAfterFlight = false;
          if (!document.hidden) {
            scheduleRefresh();
          } else {
            pendingWhileHidden = true;
          }
        }
      });
    };

    const scheduleRefresh = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        executeRefresh();
      }, debounceMs);
    };

    const handleRealtimeEvent = (evt: Event) => {
      const custom = evt as CustomEvent<RealtimeEventDetail>;
      const incoming = custom.detail?.topics ?? [];
      const subscribed = topicsRef.current;
      const matches =
        incoming.includes("all") ||
        subscribed.includes("all") ||
        incoming.some((t) => subscribed.includes(t));

      if (!matches) return;
      if (document.hidden) {
        pendingWhileHidden = true;
        return;
      }
      scheduleRefresh();
    };

    const handleVisibility = () => {
      if (!document.hidden && pendingWhileHidden) {
        pendingWhileHidden = false;
        scheduleRefresh();
      }
    };

    window.addEventListener(REALTIME_EVENT, handleRealtimeEvent);
    document.addEventListener("visibilitychange", handleVisibility);

    const pollTimer =
      fallbackPollMs > 0
        ? window.setInterval(() => {
            if (document.hidden) return;
            if (typeof navigator !== "undefined" && !navigator.onLine) return;
            if (getRealtimeState().status === "live") return;
            scheduleRefresh();
          }, fallbackPollMs)
        : null;

    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      if (pollTimer !== null) window.clearInterval(pollTimer);
      window.removeEventListener(REALTIME_EVENT, handleRealtimeEvent);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [enabled, debounceMs, fallbackPollMs, topicsKey]);
}
