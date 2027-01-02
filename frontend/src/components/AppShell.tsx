"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { oystaTheme } from "@oysta/ui";
import { clearAuthSession, getApiUrl, getStoredToken, type ClientAuthUser } from "../lib/auth-client";
import { getOfflineQueueSummary } from "../lib/offline/sync";
import { useRealtimeRefresh } from "../hooks/useRealtimeRefresh";
import {
  getRealtimeState,
  REALTIME_STATUS_EVENT,
  startRealtimeStream,
  type RealtimeConnectionStatus,
} from "../lib/realtime";
import {
  DEFAULT_SIDEBAR_ITEMS,
  fetchSidebarConfig,
  getCachedSidebarConfig,
  SIDEBAR_UPDATED_EVENT,
  type SidebarIconName,
  type SidebarMenuItem,
} from "../lib/sidebar-config";

function NavIcon({ name }: { name: SidebarIconName }) {
  const paths: Record<SidebarIconName, string> = {
    home: "M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5z",
    chart: "M4 19h16M7 16V9m5 7V5m5 11v-4",
    calendar: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
    wallet: "M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zm13 5h4",
    scissors: "M6 6l12 12M6 18L18 6",
    alert: "M12 9v4m0 4h.01M10.3 3.9L1.8 18.5A1.5 1.5 0 0 0 3.1 20.8h17.8a1.5 1.5 0 0 0 1.3-2.3L13.7 3.9a1.5 1.5 0 0 0-2.6 0z",
    shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
    users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m7-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm11 10v-2a4 4 0 0 0-3-3.87",
    grid: "M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z",
    box: "M21 8l-9-5-9 5v8l9 5 9-5V8zm-9 4L3 8m9 4l9-4m-9 4v9",
    receive: "M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
    cut: "M14.5 4.5L19.5 9.5M4 20l4.5-1.5L19 8l-3-3L5.5 15.5 4 20z",
    clipboard: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1H9V5z",
    transfer: "M7 16l-4-4m0 0l4-4m-4 4h18m-4 4l4-4m0 0l-4-4",
    check: "M9 12l2 2 4-4m6 2a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
    cash: "M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8V6m0 12v-2",
    trash: "M4 7h16m-10 4v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3",
  };
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.9 }}>
      <path d={paths[name]} />
    </svg>
  );
}

function hasAccess(user: ClientAuthUser | null, permission?: string): boolean {
  if (!permission) return true;
  if (!user) return false;
  if (user.roles.includes("ADMIN") || user.permissions.includes("*")) return true;
  return user.permissions.includes(permission);
}

interface StockAlertItem {
  id: string;
  alertType: string;
  severity: string;
  outletId: string | null;
  title: string;
  message: string;
  entityType: string | null;
  entityId: string | null;
  isRead: boolean;
  resolvedAt: string | null;
  createdAt: string;
}

const OUTLET_REQUESTER_ROLES = [
  "ADMIN",
  "CHEF",
  "CASHIER",
  "BAR_ATTENDANT",
  "OUTLET_SUPERVISOR",
  "HOUSEKEEPING",
];

function isPureStorekeeperUser(user: ClientAuthUser | null): boolean {
  if (!user) return false;
  return (
    user.roles.includes("STOREKEEPER") &&
    !user.roles.some((r) => OUTLET_REQUESTER_ROLES.includes(r))
  );
}

interface AppShellProps {
  user: ClientAuthUser | null;
  headerRight?: ReactNode;
  children: ReactNode;
}

export function AppShell({ user, headerRight, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [sidebarItems, setSidebarItems] = useState<SidebarMenuItem[]>(DEFAULT_SIDEBAR_ITEMS);
  const [rtStatus, setRtStatus] = useState<RealtimeConnectionStatus>("connecting");
  const [rtLastUpdate, setRtLastUpdate] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);

  // Notifications driven by server RBAC & Admin-configured escalation roles
  const pureStorekeeper = isPureStorekeeperUser(user);
  const [canReceiveStockAlerts, setCanReceiveStockAlerts] = useState(false);
  const [canReceiveEscalationAlerts, setCanReceiveEscalationAlerts] = useState(false);
  const showAlertsBell = canReceiveStockAlerts || canReceiveEscalationAlerts;
  const [alerts, setAlerts] = useState<StockAlertItem[]>([]);
  const [unreadAlertsCount, setUnreadAlertsCount] = useState(0);
  const [pendingRequisitionsCount, setPendingRequisitionsCount] = useState(0);
  const [bellOpen, setBellOpen] = useState(false);
  const [toastAlert, setToastAlert] = useState<StockAlertItem | null>(null);
  const seenAlertIdsRef = useRef<Set<string> | null>(null);
  const bellWrapRef = useRef<HTMLDivElement>(null);

  const loadStockAlerts = useCallback(async () => {
    if (!user) return;
    const token = getStoredToken();
    if (!token) return;
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/alerts?limit=25`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        alerts?: StockAlertItem[];
        unreadCount?: number;
        pendingRequisitionsCount?: number;
        canReceiveStockAlerts?: boolean;
        canReceiveEscalationAlerts?: boolean;
      };
      setCanReceiveStockAlerts(Boolean(data.canReceiveStockAlerts));
      setCanReceiveEscalationAlerts(Boolean(data.canReceiveEscalationAlerts));
      const incoming = data.alerts ?? [];
      setAlerts(incoming);
      setUnreadAlertsCount(data.unreadCount ?? 0);
      setPendingRequisitionsCount(data.pendingRequisitionsCount ?? 0);

      if (seenAlertIdsRef.current === null) {
        seenAlertIdsRef.current = new Set(incoming.map((a) => a.id));
      } else {
        const freshUnread = incoming.find(
          (a) => !a.isRead && !a.resolvedAt && !seenAlertIdsRef.current!.has(a.id),
        );
        for (const a of incoming) {
          seenAlertIdsRef.current.add(a.id);
        }
        if (freshUnread) {
          setToastAlert(freshUnread);
        }
      }
    } catch {
      // ignore transient network errors
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    void loadStockAlerts();
  }, [user, loadStockAlerts]);

  useRealtimeRefresh(
    ["inventory", "stock", "exceptions", "dashboard", "admin"],
    () => {
      void loadStockAlerts();
    },
    { enabled: Boolean(user), fallbackPollMs: 30000 },
  );

  useEffect(() => {
    if (!toastAlert) return;
    const timer = setTimeout(() => setToastAlert(null), 12000);
    return () => clearTimeout(timer);
  }, [toastAlert]);

  useEffect(() => {
    if (!bellOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (bellWrapRef.current && !bellWrapRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBellOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onEsc);
    };
  }, [bellOpen]);

  async function handleOpenAlert(alert: StockAlertItem) {
    setBellOpen(false);
    setToastAlert((prev) => (prev?.id === alert.id ? null : prev));
    const token = getStoredToken();
    if (token && !alert.isRead) {
      await fetch(`${getApiUrl()}/api/v1/alerts/${alert.id}/read`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => undefined);
      setAlerts((prev) => prev.map((a) => (a.id === alert.id ? { ...a, isRead: true } : a)));
      setUnreadAlertsCount((prev) => Math.max(0, prev - 1));
    }
    const target = alert.entityId ? `/ops/requisitions?req=${alert.entityId}` : "/ops/requisitions";
    router.push(target);
  }

  async function handleMarkAllRead() {
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${getApiUrl()}/api/v1/alerts/read-all`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({}),
    }).catch(() => null);
    if (res?.ok) {
      setAlerts((prev) => prev.map((a) => ({ ...a, isRead: true })));
      setUnreadAlertsCount(0);
    }
  }

  useEffect(() => {
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const refreshQueue = async () => {
      try {
        const summary = await getOfflineQueueSummary();
        setPendingSyncCount(summary.pendingCount);
      } catch {
        // ignore IndexedDB errors
      }
    };
    void refreshQueue();
    const timer = setInterval(() => void refreshQueue(), 5000);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    const stop = startRealtimeStream();
    const initial = getRealtimeState();
    setRtStatus(initial.status);
    setRtLastUpdate(initial.lastUpdatedAt);
    const onStatus = (evt: Event) => {
      const detail = (evt as CustomEvent<{ status: RealtimeConnectionStatus; lastUpdatedAt: string | null }>).detail;
      if (!detail) return;
      setRtStatus(detail.status);
      setRtLastUpdate(detail.lastUpdatedAt);
    };
    window.addEventListener(REALTIME_STATUS_EVENT, onStatus);
    return () => {
      stop();
      window.removeEventListener(REALTIME_STATUS_EVENT, onStatus);
    };
  }, [user]);

  useRealtimeRefresh(["sidebar"], () => {
    const token = getStoredToken();
    if (!token) return;
    void fetchSidebarConfig(token).then((fresh) => {
      if (fresh) setSidebarItems(fresh);
    });
  }, { enabled: Boolean(user), fallbackPollMs: 0 });

  useEffect(() => {
    setMounted(true);
    try {
      setSidebarHidden(window.localStorage.getItem("oysta_sidebar_hidden") === "true");
    } catch {
      // ignore storage errors
    }
    const cached = getCachedSidebarConfig();
    if (cached) {
      setSidebarItems(cached);
    }
    const token = getStoredToken();
    if (token) {
      void fetchSidebarConfig(token).then((fresh) => {
        if (fresh) setSidebarItems(fresh);
      });
    }

    const onUpdated = () => {
      const next = getCachedSidebarConfig();
      if (next) setSidebarItems(next);
    };
    window.addEventListener(SIDEBAR_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(SIDEBAR_UPDATED_EVENT, onUpdated);
  }, []);

  function toggleDesktopSidebar() {
    setSidebarHidden((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("oysta_sidebar_hidden", String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  const orderedItems = [...sidebarItems].sort((a, b) => a.order - b.order);
  const canSeeMenuItem = (item: SidebarMenuItem): boolean => {
    if (!user) return false;
    if (item.href === "/admin/users" && user.roles.includes("ADMIN")) return true;
    if (!item.visible) return false;
    if (item.allowedRoles && item.allowedRoles.length > 0) {
      return user.roles.some((r) => item.allowedRoles.includes(r));
    }
    return hasAccess(user, item.requiredPermission ?? undefined);
  };

  const mgmtLinks = orderedItems.filter((item) => item.section === "MANAGEMENT" && canSeeMenuItem(item));
  const opsLinks = orderedItems.filter((item) => item.section === "OPERATIONS" && canSeeMenuItem(item));

  const allLinks = [...mgmtLinks, ...opsLinks];
  const currentTitle =
    allLinks.find((item) => item.href === pathname)?.label ??
    orderedItems.find((item) => item.href === pathname)?.label ??
    "OYSTA-Marida Platform";

  const initials = (user?.fullName ?? "OY")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

  async function handleSignOut() {
    const token = getStoredToken();
    if (token) {
      await fetch(`${getApiUrl()}/api/v1/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        credentials: "include",
      }).catch(() => undefined);
    }
    clearAuthSession();
    router.replace("/login");
  }

  const sidebarContent = (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", justifyContent: "space-between" }}>
      <div>
        <div style={{ padding: "1.15rem 1rem", borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
          <Link href="/" style={{ textDecoration: "none", display: "flex", alignItems: "center", gap: "0.65rem" }}>
            <img
              src="/oysta-mark.png"
              alt="OYSTA-Marida"
              className="oysta-logo-mark"
              style={{ width: "38px", height: "38px", objectFit: "contain", flexShrink: 0 }}
            />
            <div>
              <div style={{ fontWeight: 800, fontSize: "1.05rem", letterSpacing: "0.01em" }}>
                <span style={{ color: "#FFFFFF" }}>OYSTA</span>
                <span style={{ color: oystaTheme.colors.orange[500] }}>Marida</span>
              </div>
              <div style={{ color: "#CBD5E1", fontSize: "0.7rem", marginTop: "0.1rem" }}>
                Operations &amp; Margin Control
              </div>
            </div>
          </Link>
        </div>

        <nav style={{ padding: "0.95rem 0.7rem", display: "grid", gap: "1.1rem" }}>
          {mgmtLinks.length > 0 && (
            <div>
              <div style={{ color: "#64748B", fontSize: "0.68rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.09em", padding: "0 0.6rem 0.4rem" }}>
                {mgmtLinks.length === 1 && mgmtLinks[0]?.href === "/dashboard" ? "Overview" : "Management"}
              </div>
              <div style={{ display: "grid", gap: "0.2rem" }}>
                {mgmtLinks.map((item) => {
                  const active = pathname === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className="oysta-nav-link"
                      onClick={() => setMobileOpen(false)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.65rem",
                        padding: "0.58rem 0.75rem",
                        borderRadius: "0.5rem",
                        textDecoration: "none",
                        fontSize: "0.865rem",
                        fontWeight: active ? 700 : 500,
                        backgroundColor: active ? oystaTheme.colors.orange[500] : "transparent",
                        color: active ? "#FFFFFF" : "#CBD5E1",
                        boxShadow: active ? "0 4px 12px rgba(216, 144, 64, 0.35)" : "none",
                      }}
                    >
                      <NavIcon name={item.icon} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        {pureStorekeeper && item.href === "/ops/requisitions"
                          ? "Incoming Requests"
                          : item.label}
                      </span>
                      {showAlertsBell &&
                        item.href === "/ops/requisitions" &&
                        pendingRequisitionsCount > 0 && (
                          <span
                            style={{
                              minWidth: "20px",
                              height: "20px",
                              padding: "0 0.35rem",
                              borderRadius: "999px",
                              backgroundColor: "#DC2626",
                              color: "#FFFFFF",
                              fontSize: "0.68rem",
                              fontWeight: 800,
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontVariantNumeric: "tabular-nums",
                              flexShrink: 0,
                            }}
                          >
                            {pendingRequisitionsCount > 99 ? "99+" : pendingRequisitionsCount}
                          </span>
                        )}
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {opsLinks.length > 0 && (
            <div>
              <div style={{ color: "#64748B", fontSize: "0.68rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.09em", padding: "0 0.6rem 0.4rem" }}>
                Store &amp; Outlet Ops
              </div>
              <div style={{ display: "grid", gap: "0.2rem" }}>
                {opsLinks.map((item) => {
                  const active = pathname === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className="oysta-nav-link"
                      onClick={() => setMobileOpen(false)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.65rem",
                        padding: "0.58rem 0.75rem",
                        borderRadius: "0.5rem",
                        textDecoration: "none",
                        fontSize: "0.865rem",
                        fontWeight: active ? 700 : 500,
                        backgroundColor: active ? oystaTheme.colors.orange[500] : "transparent",
                        color: active ? "#FFFFFF" : "#CBD5E1",
                        boxShadow: active ? "0 4px 12px rgba(216, 144, 64, 0.35)" : "none",
                      }}
                    >
                      <NavIcon name={item.icon} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        {pureStorekeeper && item.href === "/ops/requisitions"
                          ? "Incoming Requests"
                          : item.label}
                      </span>
                      {showAlertsBell &&
                        item.href === "/ops/requisitions" &&
                        pendingRequisitionsCount > 0 && (
                          <span
                            style={{
                              minWidth: "20px",
                              height: "20px",
                              padding: "0 0.35rem",
                              borderRadius: "999px",
                              backgroundColor: "#DC2626",
                              color: "#FFFFFF",
                              fontSize: "0.68rem",
                              fontWeight: 800,
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontVariantNumeric: "tabular-nums",
                              flexShrink: 0,
                            }}
                          >
                            {pendingRequisitionsCount > 99 ? "99+" : pendingRequisitionsCount}
                          </span>
                        )}
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </nav>
      </div>

      <div style={{ padding: "0.9rem", borderTop: "1px solid rgba(255,255,255,0.08)", backgroundColor: "rgba(0,0,0,0.18)", display: "grid", gap: "0.65rem" }}>
        {user && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <div
              style={{
                width: "34px",
                height: "34px",
                borderRadius: "999px",
                backgroundColor: "rgba(255,255,255,0.12)",
                color: oystaTheme.colors.gold[400],
                display: "grid",
                placeItems: "center",
                fontWeight: 800,
                fontSize: "0.8rem",
                flexShrink: 0,
              }}
            >
              {initials}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: "0.82rem", color: "#F8FAFC", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {user.fullName}
              </div>
              <div style={{ color: oystaTheme.colors.gold[400], fontSize: "0.7rem", fontWeight: 600 }}>
                {user.roles.join(", ")}
              </div>
            </div>
          </div>
        )}
        <div style={{ display: "flex", gap: "0.45rem" }}>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            style={{
              flex: 1,
              padding: "0.45rem 0.5rem",
              borderRadius: "0.4rem",
              backgroundColor: "#DC2626",
              color: "#fff",
              fontSize: "0.75rem",
              fontWeight: 600,
              border: "none",
              cursor: "pointer",
            }}
          >
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div style={{ minHeight: "100vh", display: "flex", backgroundColor: "#F1F5F9" }}>
      <style>{`
        .oysta-sidebar-desktop { display: none; }
        .oysta-mobile-menu-btn { display: inline-flex; align-items: center; gap: 0.35rem; }
        .oysta-desktop-sidebar-btn { display: none !important; }
        .oysta-app-main { flex: 1; min-width: 0; display: flex; flex-direction: column; margin-left: 0; transition: margin-left 0.28s cubic-bezier(0.16, 1, 0.3, 1); }
        @media (min-width: 1024px) {
          .oysta-sidebar-desktop {
            display: block;
            position: fixed;
            top: 0;
            left: 0;
            bottom: 0;
            width: 256px;
            z-index: 40;
            overflow-y: auto;
            transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.22s ease;
          }
          .oysta-sidebar-desktop.is-hidden {
            transform: translateX(-100%);
            opacity: 0;
            pointer-events: none;
          }
          .oysta-app-main.with-sidebar {
            margin-left: 256px;
          }
          .oysta-mobile-menu-btn { display: none !important; }
          .oysta-desktop-sidebar-btn { display: inline-flex !important; align-items: center; gap: 0.35rem; }
        }
      `}</style>

      <aside
        className={`oysta-sidebar-desktop${sidebarHidden ? " is-hidden" : ""}`}
        aria-hidden={sidebarHidden}
        style={{
          background: "linear-gradient(180deg, #1E1842 0%, #282050 100%)",
          color: "#FFFFFF",
          borderRight: "1px solid rgba(255,255,255,0.08)",
          boxShadow: sidebarHidden ? "none" : "4px 0 24px rgba(15, 23, 42, 0.14)",
        }}
      >
        {sidebarContent}
      </aside>

      {mounted && mobileOpen && createPortal(
        <div
          className="oysta-modal-backdrop"
          onClick={() => setMobileOpen(false)}
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            width: "100vw",
            height: "100dvh",
            backgroundColor: "rgba(15, 23, 42, 0.55)",
            zIndex: 900,
            display: "flex",
          }}
        >
          <aside
            className="oysta-drawer"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "268px",
              maxWidth: "86vw",
              height: "100%",
              background: "linear-gradient(180deg, #1E1842 0%, #282050 100%)",
              color: "#FFFFFF",
              overflowY: "auto",
              position: "relative",
            }}
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close menu"
              style={{
                position: "absolute",
                top: "0.75rem",
                right: "0.75rem",
                width: "32px",
                height: "32px",
                minHeight: "32px",
                borderRadius: "999px",
                border: "1px solid rgba(255,255,255,0.2)",
                backgroundColor: "rgba(255,255,255,0.08)",
                color: "#FFFFFF",
                fontWeight: 700,
                cursor: "pointer",
                zIndex: 5,
              }}
            >
              ✕
            </button>
            {sidebarContent}
          </aside>
        </div>,
        document.body,
      )}

      <div className={`oysta-app-main${sidebarHidden ? "" : " with-sidebar"}`}>
        <header
          className="oysta-header-bar"
          style={{
            backgroundColor: "rgba(255, 255, 255, 0.94)",
            backdropFilter: "blur(8px)",
            borderBottom: "1px solid #E2E8F0",
            position: "sticky",
            top: 0,
            zIndex: 30,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", minWidth: 0, flex: 1 }}>
            <button
              type="button"
              className="oysta-mobile-menu-btn"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              style={{
                padding: "0.38rem 0.65rem",
                borderRadius: "0.45rem",
                border: "1px solid #CBD5E1",
                backgroundColor: "#FFFFFF",
                color: oystaTheme.colors.navy[900],
                fontWeight: 700,
                fontSize: "0.84rem",
                cursor: "pointer",
                flexShrink: 0,
                whiteSpace: "nowrap",
              }}
            >
              ☰ Menu
            </button>
            <button
              type="button"
              className="oysta-desktop-sidebar-btn"
              onClick={toggleDesktopSidebar}
              title={sidebarHidden ? "Show navigation sidebar" : "Hide navigation sidebar"}
              style={{
                padding: "0.4rem 0.7rem",
                borderRadius: "0.45rem",
                border: "1px solid #CBD5E1",
                backgroundColor: sidebarHidden ? oystaTheme.colors.navy[900] : "#FFFFFF",
                color: sidebarHidden ? "#FFFFFF" : oystaTheme.colors.navy[900],
                fontWeight: 700,
                fontSize: "0.82rem",
                cursor: "pointer",
                flexShrink: 0,
                whiteSpace: "nowrap",
              }}
            >
              {sidebarHidden ? "☰ Show Menu" : "« Hide Menu"}
            </button>
            <span
              style={{
                fontWeight: 700,
                color: oystaTheme.colors.navy[900],
                fontSize: "clamp(0.92rem, 2.2vw, 1.05rem)",
                letterSpacing: "-0.01em",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                minWidth: 0,
              }}
            >
              {currentTitle}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexShrink: 0 }}>
            {(!isOnline || pendingSyncCount > 0) && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.3rem",
                  padding: "0.2rem 0.55rem",
                  borderRadius: "999px",
                  fontSize: "0.7rem",
                  fontWeight: 700,
                  backgroundColor: !isOnline ? "#FEF2F2" : "#FFF7ED",
                  color: !isOnline ? "#991B1B" : "#C2410C",
                  border: `1px solid ${!isOnline ? "#FECACA" : "#FDBA74"}`,
                  whiteSpace: "nowrap",
                }}
              >
                {!isOnline ? "Offline" : "Sync"}
                {pendingSyncCount > 0 ? ` · ${pendingSyncCount}` : ""}
              </span>
            )}
            {user && (
              <span
                title={
                  rtLastUpdate
                    ? `Real-time sync: ${rtStatus} · Last update ${new Date(rtLastUpdate).toLocaleTimeString()}`
                    : `Real-time sync: ${rtStatus}`
                }
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.35rem",
                  padding: "0.2rem 0.55rem",
                  borderRadius: "999px",
                  fontSize: "0.72rem",
                  fontWeight: 700,
                  backgroundColor:
                    rtStatus === "live"
                      ? "#ECFDF5"
                      : rtStatus === "offline"
                        ? "#F1F5F9"
                        : "#FFFBEB",
                  color:
                    rtStatus === "live"
                      ? "#065F46"
                      : rtStatus === "offline"
                        ? "#64748B"
                        : "#92400E",
                  border: `1px solid ${
                    rtStatus === "live"
                      ? "#A7F3D0"
                      : rtStatus === "offline"
                        ? "#CBD5E1"
                        : "#FCD34D"
                  }`,
                  whiteSpace: "nowrap",
                }}
              >
                <span
                  style={{
                    width: "7px",
                    height: "7px",
                    borderRadius: "999px",
                    backgroundColor:
                      rtStatus === "live"
                        ? "#10B981"
                        : rtStatus === "offline"
                          ? "#94A3B8"
                          : "#F59E0B",
                    boxShadow: rtStatus === "live" ? "0 0 0 3px rgba(16, 185, 129, 0.22)" : "none",
                    display: "inline-block",
                  }}
                />
                {rtStatus === "live"
                  ? "Live"
                  : rtStatus === "offline"
                    ? "Offline"
                    : "Connecting…"}
              </span>
            )}
            {showAlertsBell && (
              <div ref={bellWrapRef} style={{ position: "relative" }}>
                <button
                  type="button"
                  aria-label="Stock & escalation notifications"
                  onClick={() => {
                    setBellOpen((prev) => {
                      const next = !prev;
                      if (next) void loadStockAlerts();
                      return next;
                    });
                  }}
                  style={{
                    position: "relative",
                    width: "34px",
                    height: "34px",
                    borderRadius: "999px",
                    border: "1px solid #CBD5E1",
                    backgroundColor: unreadAlertsCount > 0 ? "#FEF2F2" : "#FFFFFF",
                    color: unreadAlertsCount > 0 ? "#991B1B" : oystaTheme.colors.navy[900],
                    display: "grid",
                    placeItems: "center",
                    cursor: "pointer",
                    flexShrink: 0,
                  }}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                  </svg>
                  {(unreadAlertsCount > 0 || pendingRequisitionsCount > 0) && (
                    <span
                      style={{
                        position: "absolute",
                        top: "-4px",
                        right: "-4px",
                        minWidth: "18px",
                        height: "18px",
                        padding: "0 0.28rem",
                        borderRadius: "999px",
                        backgroundColor: unreadAlertsCount > 0 ? "#DC2626" : "#D97706",
                        color: "#FFFFFF",
                        fontSize: "0.64rem",
                        fontWeight: 800,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        border: "2px solid #FFFFFF",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {unreadAlertsCount > 0
                        ? unreadAlertsCount > 99
                          ? "99+"
                          : unreadAlertsCount
                        : pendingRequisitionsCount > 99
                          ? "99+"
                          : pendingRequisitionsCount}
                    </span>
                  )}
                </button>

                {bellOpen && (
                  <div
                    className="oysta-dropdown-menu"
                    style={{
                      position: "fixed",
                      top: "3.35rem",
                      right: "0.75rem",
                      width: "min(360px, calc(100vw - 1.5rem))",
                      backgroundColor: "#FFFFFF",
                      border: "1px solid #CBD5E1",
                      borderRadius: "0.85rem",
                      boxShadow: "0 20px 45px rgba(15,23,42,0.22)",
                      zIndex: 850,
                      overflow: "hidden",
                      display: "grid",
                    }}
                  >
                    <div
                      style={{
                        padding: "0.75rem 0.95rem",
                        backgroundColor: oystaTheme.colors.navy[900],
                        color: "#FFFFFF",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "0.5rem",
                      }}
                    >
                      <div>
                        <div style={{ fontSize: "0.88rem", fontWeight: 800 }}>
                          {canReceiveEscalationAlerts && !canReceiveStockAlerts
                            ? "Procurement Escalations"
                            : "Stock & Escalation Alerts"}
                        </div>
                        <div style={{ fontSize: "0.7rem", color: "#CBD5E1" }}>
                          {unreadAlertsCount} unread · {pendingRequisitionsCount} pending request{pendingRequisitionsCount === 1 ? "" : "s"}
                        </div>
                      </div>
                      {unreadAlertsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAllRead()}
                          style={{
                            border: "1px solid rgba(255,255,255,0.25)",
                            backgroundColor: "transparent",
                            color: "#E2E8F0",
                            fontSize: "0.68rem",
                            fontWeight: 700,
                            padding: "0.22rem 0.5rem",
                            borderRadius: "0.38rem",
                            cursor: "pointer",
                          }}
                        >
                          Mark all read
                        </button>
                      )}
                    </div>

                    <div style={{ maxHeight: "340px", overflowY: "auto", display: "grid" }}>
                      {alerts.length === 0 ? (
                        <div style={{ padding: "1.5rem 1rem", textAlign: "center", color: "#64748B", fontSize: "0.82rem" }}>
                          No stock request notifications yet.
                        </div>
                      ) : (
                        alerts.map((alert) => {
                          const isUnread = !alert.isRead && !alert.resolvedAt;
                          const isEscalation = alert.alertType === "PROCUREMENT_ESCALATION";
                          return (
                            <div
                              key={alert.id}
                              style={{
                                padding: "0.72rem 0.9rem",
                                borderBottom: "1px solid #F1F5F9",
                                backgroundColor: isUnread
                                  ? isEscalation
                                    ? "#FEF2F2"
                                    : "#FFFBEB"
                                  : "#FFFFFF",
                                display: "grid",
                                gap: "0.3rem",
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "flex-start", gap: "0.45rem", justifyContent: "space-between" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", minWidth: 0 }}>
                                  {isUnread && (
                                    <span
                                      style={{
                                        width: "7px",
                                        height: "7px",
                                        borderRadius: "999px",
                                        backgroundColor: "#DC2626",
                                        flexShrink: 0,
                                      }}
                                    />
                                  )}
                                  <span style={{ fontSize: "0.8rem", fontWeight: 800, color: isEscalation ? "#991B1B" : oystaTheme.colors.navy[900] }}>
                                    {alert.title}
                                  </span>
                                </div>
                                {alert.resolvedAt ? (
                                  <span
                                    style={{
                                      fontSize: "0.62rem",
                                      fontWeight: 800,
                                      padding: "0.1rem 0.38rem",
                                      borderRadius: "999px",
                                      backgroundColor: "#DCFCE7",
                                      color: "#166534",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    Issued
                                  </span>
                                ) : isEscalation ? (
                                  <span
                                    style={{
                                      fontSize: "0.6rem",
                                      fontWeight: 800,
                                      padding: "0.1rem 0.38rem",
                                      borderRadius: "999px",
                                      backgroundColor: "#DC2626",
                                      color: "#FFFFFF",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    UNAVAILABLE
                                  </span>
                                ) : null}
                              </div>
                              <div style={{ fontSize: "0.74rem", color: "#475569", lineHeight: 1.35 }}>
                                {alert.message}
                              </div>
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "0.15rem" }}>
                                <span style={{ fontSize: "0.68rem", color: "#94A3B8" }}>
                                  {new Date(alert.createdAt).toLocaleString([], {
                                    month: "short",
                                    day: "numeric",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleOpenAlert(alert)}
                                  style={{
                                    border: "none",
                                    backgroundColor: "transparent",
                                    color: oystaTheme.colors.orange[600],
                                    fontSize: "0.74rem",
                                    fontWeight: 800,
                                    cursor: "pointer",
                                    padding: 0,
                                  }}
                                >
                                  {alert.resolvedAt ? "View →" : "Stock & Issue →"}
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    <div style={{ padding: "0.6rem 0.9rem", backgroundColor: "#F8FAFC", borderTop: "1px solid #E2E8F0", textAlign: "center" }}>
                      <Link
                        href="/ops/requisitions"
                        onClick={() => setBellOpen(false)}
                        style={{
                          fontSize: "0.78rem",
                          fontWeight: 800,
                          color: oystaTheme.colors.navy[900],
                          textDecoration: "none",
                        }}
                      >
                        View all stock requests →
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            )}
            {headerRight}
          </div>
        </header>

        <div className="oysta-main-pad" style={{ flex: 1, width: "100%", minWidth: 0, maxWidth: "100%" }}>{children}</div>
      </div>

      {mounted && toastAlert && createPortal(
        <div
          className="oysta-toast"
          role="alert"
          style={{
            position: "fixed",
            top: "1rem",
            right: "1rem",
            width: "min(380px, calc(100vw - 2rem))",
            backgroundColor: "#FFFFFF",
            border: "1px solid #FCA5A5",
            borderLeft: "5px solid #DC2626",
            borderRadius: "0.75rem",
            boxShadow: "0 18px 40px rgba(15,23,42,0.22)",
            padding: "0.85rem 1rem",
            zIndex: 1100,
            display: "grid",
            gap: "0.45rem",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.5rem" }}>
            <div style={{ fontWeight: 800, fontSize: "0.88rem", color: "#991B1B" }}>
              {toastAlert.title}
            </div>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => setToastAlert(null)}
              style={{
                border: "none",
                background: "transparent",
                color: "#94A3B8",
                fontWeight: 800,
                fontSize: "1rem",
                cursor: "pointer",
                padding: 0,
                lineHeight: 1,
              }}
            >
              ×
            </button>
          </div>
          <div style={{ fontSize: "0.78rem", color: "#334155", lineHeight: 1.4 }}>
            {toastAlert.message}
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem", marginTop: "0.15rem" }}>
            <button
              type="button"
              onClick={() => void handleOpenAlert(toastAlert)}
              style={{
                padding: "0.4rem 0.78rem",
                borderRadius: "0.45rem",
                border: "none",
                backgroundColor: oystaTheme.colors.orange[500],
                color: "#FFFFFF",
                fontSize: "0.76rem",
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              View &amp; Stock Now →
            </button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
