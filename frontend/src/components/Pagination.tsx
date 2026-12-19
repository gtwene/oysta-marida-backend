"use client";

import { oystaTheme } from "@oysta/ui";
import { fmtInt } from "../lib/format";

interface PaginationProps {
  totalItems: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
}

export function Pagination({
  totalItems,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50, 100],
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "0.75rem",
        padding: "0.75rem 0.9rem",
        borderTop: "1px solid #E2E8F0",
        backgroundColor: "#F8FAFC",
        fontSize: "0.84rem",
        color: oystaTheme.colors.status.neutral,
      }}
    >
      <div>
        Showing <strong style={{ color: oystaTheme.colors.navy[900] }}>{fmtInt(start)}</strong>–
        <strong style={{ color: oystaTheme.colors.navy[900] }}>{fmtInt(end)}</strong> of{" "}
        <strong style={{ color: oystaTheme.colors.navy[900] }}>{fmtInt(totalItems)}</strong>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
        {onPageSizeChange && (
          <label style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
            <span>Rows:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                onPageSizeChange(Number(e.target.value));
                onPageChange(1);
              }}
              style={{
                padding: "0.28rem 0.45rem",
                borderRadius: "0.35rem",
                border: "1px solid #CBD5E1",
                backgroundColor: "#FFFFFF",
                fontSize: "0.82rem",
              }}
            >
              {pageSizeOptions.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
          </label>
        )}

        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          style={{
            padding: "0.32rem 0.7rem",
            borderRadius: "0.35rem",
            border: "1px solid #CBD5E1",
            backgroundColor: safePage <= 1 ? "#F1F5F9" : "#FFFFFF",
            color: safePage <= 1 ? "#94A3B8" : oystaTheme.colors.navy[900],
            cursor: safePage <= 1 ? "not-allowed" : "pointer",
            fontWeight: 600,
          }}
        >
          ← Prev
        </button>

        <span style={{ fontWeight: 600, color: oystaTheme.colors.navy[900] }}>
          Page {fmtInt(safePage)} / {fmtInt(totalPages)}
        </span>

        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          style={{
            padding: "0.32rem 0.7rem",
            borderRadius: "0.35rem",
            border: "1px solid #CBD5E1",
            backgroundColor: safePage >= totalPages ? "#F1F5F9" : "#FFFFFF",
            color: safePage >= totalPages ? "#94A3B8" : oystaTheme.colors.navy[900],
            cursor: safePage >= totalPages ? "not-allowed" : "pointer",
            fontWeight: 600,
          }}
        >
          Next →
        </button>
      </div>
    </div>
  );
}
