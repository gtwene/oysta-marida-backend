"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { AuthGuard } from "../../components/AuthGuard";
import { PageLoader } from "../../components/PageLoader";

export default function OpsHomeRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/dashboard");
  }, [router]);

  return (
    <AuthGuard>
      <PageLoader label="Opening your dashboard..." />
    </AuthGuard>
  );
}
