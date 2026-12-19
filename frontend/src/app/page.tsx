"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AuthGuard } from "../components/AuthGuard";
import { PageLoader } from "../components/PageLoader";
import { getStoredUser } from "../lib/auth-client";

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    const user = getStoredUser();
    if (!user) return;
    const isManagement =
      user.roles.includes("ADMIN") ||
      user.permissions.includes("*") ||
      user.permissions.includes("reports:read");
    router.replace(isManagement ? "/dashboard" : "/tablet");
  }, [router]);

  return (
    <AuthGuard>
      <main style={{ minHeight: "70dvh", display: "grid", placeItems: "center", padding: "1rem" }}>
        <div style={{ width: "100%", maxWidth: "460px" }}>
          <PageLoader label="Opening your workspace..." />
        </div>
      </main>
    </AuthGuard>
  );
}
