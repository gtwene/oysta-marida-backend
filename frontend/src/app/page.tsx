"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AuthGuard } from "../components/AuthGuard";
import { PageLoader } from "../components/PageLoader";
import { getHomeRouteForUser, getStoredUser } from "../lib/auth-client";

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    const user = getStoredUser();
    if (!user) return;
    router.replace(getHomeRouteForUser(user, { ignorePasswordChange: true }));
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
