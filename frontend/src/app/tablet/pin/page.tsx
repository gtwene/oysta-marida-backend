"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { oystaTheme } from "@oysta/ui";
import { getApiUrl, saveAuthSession, type ClientAuthUser } from "../../../lib/auth-client";

export default function TabletPinSwitchPage() {
  const router = useRouter();
  const [deviceCode, setDeviceCode] = useState("TAB-CENTRAL-01");
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/auth/pin-switch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceCode, username, pin }),
      });
      const data = (await res.json()) as {
        accessToken?: string;
        user?: ClientAuthUser;
        error?: { message: string };
      };
      if (!res.ok || !data.accessToken || !data.user) {
        setError(data.error?.message ?? "PIN switch failed");
        return;
      }
      saveAuthSession(data.accessToken, data.user);
      router.push("/tablet");
    } catch {
      setError("Offline or API unreachable — cached tablet session required.");
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      style={{
        width: "100%",
        maxWidth: "420px",
        margin: 0,
        backgroundColor: "#fff",
        padding: "1.75rem",
        borderRadius: "0.85rem",
        display: "grid",
        gap: "0.9rem",
      }}
    >
      <div style={{ textAlign: "center" }}>
        <img
          src="/oysta-logo.png"
          alt="OYSTA-Marida"
          style={{ height: "48px", width: "auto", margin: "0 auto 0.75rem", objectFit: "contain", display: "block" }}
        />
        <h2 style={{ color: oystaTheme.colors.navy[900], fontSize: "1.25rem", fontWeight: 700, margin: 0 }}>
          Tablet User PIN Switch
        </h2>
        <p style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.85rem", margin: "0.25rem 0 0" }}>
          Every entry is attributed to your personal account on this shared tablet.
        </p>
      </div>
      <input placeholder="Device Code" value={deviceCode} onChange={(e) => setDeviceCode(e.target.value)} required style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
      <input placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} required style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
      <input type="password" inputMode="numeric" placeholder="Personal PIN" value={pin} onChange={(e) => setPin(e.target.value)} required style={{ padding: "0.65rem", border: "1px solid #CBD5E1", borderRadius: "0.5rem" }} />
      {error && <p style={{ color: oystaTheme.colors.status.danger, fontSize: "0.85rem", fontWeight: 600 }}>{error}</p>}
      <button type="submit" style={{ padding: "0.85rem", borderRadius: "0.5rem", backgroundColor: oystaTheme.colors.orange[500], color: "#fff", fontWeight: 700, border: "none" }}>
        Switch Operator
      </button>
    </form>
  );
}
