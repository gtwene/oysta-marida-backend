"use client";

import { oystaTheme } from "@oysta/ui";

export function PageLoader({ label = "Loading data..." }: { label?: string }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.75rem",
        padding: "2.5rem 1rem",
        backgroundColor: "#FFFFFF",
        borderRadius: "0.85rem",
        border: "1px solid #E2E8F0",
      }}
    >
      <div className="oysta-spinner" aria-label={label} />
      <span style={{ color: oystaTheme.colors.status.neutral, fontSize: "0.9rem", fontWeight: 600 }}>
        {label}
      </span>
    </div>
  );
}
