"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { oystaTheme } from "@oysta/ui";
import { AppShell } from "../../components/AppShell";
import { AuthGuard } from "../../components/AuthGuard";
import { getStoredUser, type ClientAuthUser } from "../../lib/auth-client";
import { tabletDb } from "../../lib/offline/db";

export default function TabletLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [online, setOnline] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [user, setUser] = useState<ClientAuthUser | null>(null);

  useEffect(() => {
    setUser(getStoredUser());
    setOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const refreshMeta = async () => {
      const count = await tabletDb.outbox.where("status").anyOf(["QUEUED_OFFLINE", "SYNCING"]).count();
      const meta = await tabletDb.meta.get("lastSyncAt");
      setPendingCount(count);
      setLastSync(meta?.value ?? null);
    };
    void refreshMeta();
    const timer = setInterval(() => void refreshMeta(), 3000);

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      clearInterval(timer);
    };
  }, []);

  if (pathname === "/tablet/pin") {
    return (
      <div style={{ minHeight: "100dvh", display: "grid", placeItems: "center", backgroundColor: "#F8FAFC", fontFamily: "system-ui, sans-serif", padding: "1rem" }}>
        {children}
      </div>
    );
  }

  const syncBadges = (
    <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", fontSize: "0.8rem" }}>
      <span
        style={{
          padding: "0.2rem 0.55rem",
          borderRadius: "999px",
          backgroundColor: online ? oystaTheme.colors.status.ok : oystaTheme.colors.status.danger,
          color: "#FFFFFF",
          fontWeight: 600,
        }}
      >
        {online ? "ONLINE" : "OFFLINE"}
      </span>
      <span
        style={{
          padding: "0.2rem 0.55rem",
          borderRadius: "999px",
          backgroundColor: pendingCount > 0 ? oystaTheme.colors.orange[600] : "#E2E8F0",
          color: pendingCount > 0 ? "#FFFFFF" : oystaTheme.colors.navy[900],
          fontWeight: 600,
        }}
      >
        Pending Sync: {pendingCount}
      </span>
      <span style={{ color: oystaTheme.colors.status.neutral }}>
        As of: {lastSync ? new Date(lastSync).toLocaleTimeString() : "Not synced yet"}
      </span>
    </div>
  );

  return (
    <AuthGuard loginPath="/tablet/pin">
      <AppShell user={user} headerRight={syncBadges}>
        <div style={{ maxWidth: "1040px", margin: "0 auto" }}>{children}</div>
      </AppShell>
    </AuthGuard>
  );
}
