"use client";

import { oystaTheme } from "@oysta/ui";
import { fmtGhs, fmtInt } from "../lib/format";

function shortDayLabel(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}`;
}

export interface DualBarDatum {
  date: string;
  primaryValue: number;
  secondaryValue: number;
  meta?: string;
}

export function DualBarTrendChart({
  data,
  primaryLabel,
  secondaryLabel,
  primaryColor = oystaTheme.colors.navy[900],
  secondaryColor = "#10B981",
  emptyText = "No posted data recorded in the last 14 days.",
}: {
  data: DualBarDatum[];
  primaryLabel: string;
  secondaryLabel: string;
  primaryColor?: string;
  secondaryColor?: string;
  emptyText?: string;
}) {
  const maxVal = Math.max(
    ...data.flatMap((d) => [Math.max(0, d.primaryValue), Math.max(0, d.secondaryValue)]),
    0,
  );
  const hasAny = maxVal > 0;

  if (!hasAny) {
    return (
      <div
        style={{
          minHeight: "180px",
          display: "grid",
          placeItems: "center",
          textAlign: "center",
          color: oystaTheme.colors.status.neutral,
          fontSize: "0.86rem",
          backgroundColor: "#F8FAFC",
          borderRadius: "0.65rem",
          border: "1px dashed #CBD5E1",
          padding: "1rem",
        }}
      >
        {emptyText}
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: "0.75rem" }}>
      <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", fontSize: "0.76rem", fontWeight: 600, color: "#475569" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
          <span style={{ width: "10px", height: "10px", borderRadius: "2px", backgroundColor: primaryColor }} />
          {primaryLabel}
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
          <span style={{ width: "10px", height: "10px", borderRadius: "2px", backgroundColor: secondaryColor }} />
          {secondaryLabel}
        </span>
      </div>

      <div style={{ maxWidth: "100%", overflowX: "auto", paddingBottom: "0.25rem", WebkitOverflowScrolling: "touch" }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${data.length}, minmax(26px, 1fr))`,
            gap: "0.35rem",
            alignItems: "end",
            height: "170px",
            minWidth: "420px",
            borderBottom: "1px solid #E2E8F0",
            paddingBottom: "0.25rem",
          }}
        >
          {data.map((d) => {
            const pPct = d.primaryValue > 0 ? Math.max((d.primaryValue / maxVal) * 100, 4) : 0;
            const sPct = d.secondaryValue > 0 ? Math.max((d.secondaryValue / maxVal) * 100, 4) : 0;
            return (
              <div
                key={d.date}
                title={`${d.date}\n${primaryLabel}: ${fmtGhs(d.primaryValue)}\n${secondaryLabel}: ${fmtGhs(d.secondaryValue)}${d.meta ? `\n${d.meta}` : ""}`}
                style={{ display: "flex", flexDirection: "column", alignItems: "center", height: "100%", justifyContent: "flex-end", gap: "0.2rem" }}
              >
                <div style={{ display: "flex", alignItems: "flex-end", gap: "2px", height: "145px", width: "100%", justifyContent: "center" }}>
                  <div
                    style={{
                      width: "40%",
                      maxWidth: "13px",
                      height: `${pPct}%`,
                      backgroundColor: primaryColor,
                      borderRadius: "3px 3px 0 0",
                      transition: "height 0.25s ease",
                    }}
                  />
                  <div
                    style={{
                      width: "40%",
                      maxWidth: "13px",
                      height: `${sPct}%`,
                      backgroundColor: secondaryColor,
                      borderRadius: "3px 3px 0 0",
                      transition: "height 0.25s ease",
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${data.length}, minmax(26px, 1fr))`,
            gap: "0.35rem",
            minWidth: "420px",
            marginTop: "0.35rem",
          }}
        >
          {data.map((d) => (
            <div key={d.date} style={{ textAlign: "center", fontSize: "0.66rem", color: "#64748B", fontVariantNumeric: "tabular-nums" }}>
              {shortDayLabel(d.date)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface ActivityTrendDatum {
  date: string;
  receipts: number;
  transfers: number;
  production: number;
  waste: number;
  adjustments: number;
}

const ACTIVITY_SERIES = [
  { key: "receipts", label: "Receipts", color: "#282050" },
  { key: "transfers", label: "Transfers", color: "#3B82F6" },
  { key: "production", label: "Production", color: "#D89040" },
  { key: "waste", label: "Waste", color: "#DC2626" },
  { key: "adjustments", label: "Adjustments", color: "#94A3B8" },
] as const;

export function StackedActivityChart({
  data,
  emptyText = "No stock movements recorded in the last 14 days.",
}: {
  data: ActivityTrendDatum[];
  emptyText?: string;
}) {
  const totals = data.map(
    (d) => d.receipts + d.transfers + d.production + d.waste + d.adjustments,
  );
  const maxTotal = Math.max(...totals, 0);

  if (maxTotal === 0) {
    return (
      <div
        style={{
          minHeight: "170px",
          display: "grid",
          placeItems: "center",
          textAlign: "center",
          color: oystaTheme.colors.status.neutral,
          fontSize: "0.86rem",
          backgroundColor: "#F8FAFC",
          borderRadius: "0.65rem",
          border: "1px dashed #CBD5E1",
          padding: "1rem",
        }}
      >
        {emptyText}
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: "0.75rem" }}>
      <div style={{ display: "flex", gap: "0.85rem", flexWrap: "wrap", fontSize: "0.74rem", fontWeight: 600, color: "#475569" }}>
        {ACTIVITY_SERIES.map((s) => (
          <span key={s.key} style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
            <span style={{ width: "9px", height: "9px", borderRadius: "2px", backgroundColor: s.color }} />
            {s.label}
          </span>
        ))}
      </div>

      <div style={{ maxWidth: "100%", overflowX: "auto", paddingBottom: "0.25rem", WebkitOverflowScrolling: "touch" }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${data.length}, minmax(24px, 1fr))`,
            gap: "0.35rem",
            alignItems: "end",
            height: "155px",
            minWidth: "380px",
            borderBottom: "1px solid #E2E8F0",
            paddingBottom: "0.25rem",
          }}
        >
          {data.map((d, idx) => {
            const total = totals[idx] ?? 0;
            const barHeightPct = total > 0 ? Math.max((total / maxTotal) * 100, 5) : 0;
            const title = `${d.date} (${total} event${total === 1 ? "" : "s"})\nReceipts: ${d.receipts}\nTransfers: ${d.transfers}\nProduction: ${d.production}\nWaste: ${d.waste}\nAdjustments: ${d.adjustments}`;
            return (
              <div
                key={d.date}
                title={title}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "flex-end",
                  alignItems: "center",
                  height: "100%",
                }}
              >
                <div
                  style={{
                    width: "70%",
                    maxWidth: "22px",
                    height: `${barHeightPct}%`,
                    display: "flex",
                    flexDirection: "column-reverse",
                    borderRadius: "4px 4px 0 0",
                    overflow: "hidden",
                  }}
                >
                  {total > 0 &&
                    ACTIVITY_SERIES.map((s) => {
                      const val = d[s.key];
                      if (val <= 0) return null;
                      return (
                        <div
                          key={s.key}
                          style={{
                            height: `${(val / total) * 100}%`,
                            backgroundColor: s.color,
                            minHeight: "2px",
                          }}
                        />
                      );
                    })}
                </div>
              </div>
            );
          })}
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${data.length}, minmax(24px, 1fr))`,
            gap: "0.35rem",
            minWidth: "380px",
            marginTop: "0.3rem",
          }}
        >
          {data.map((d) => (
            <div key={d.date} style={{ textAlign: "center", fontSize: "0.66rem", color: "#64748B", fontVariantNumeric: "tabular-nums" }}>
              {shortDayLabel(d.date)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface DonutSliceDatum {
  key: string;
  label: string;
  value: number;
  color: string;
  onClick?: () => void;
}

export function DonutBreakdownChart({
  slices,
  centerLabel,
  centerValue,
  emptyText = "No data yet.",
  formatValue = (v: number) => fmtInt(v),
}: {
  slices: DonutSliceDatum[];
  centerLabel: string;
  centerValue: string;
  emptyText?: string;
  formatValue?: (v: number) => string;
}) {
  const positive = slices.filter((s) => s.value > 0);
  const total = positive.reduce((sum, s) => sum + s.value, 0);

  if (total <= 0) {
    return (
      <div
        style={{
          minHeight: "145px",
          display: "grid",
          placeItems: "center",
          textAlign: "center",
          color: oystaTheme.colors.status.neutral,
          fontSize: "0.86rem",
          backgroundColor: "#F8FAFC",
          borderRadius: "0.65rem",
          border: "1px dashed #CBD5E1",
          padding: "1rem",
        }}
      >
        {emptyText}
      </div>
    );
  }

  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;

  return (
    <div style={{ display: "flex", alignItems: "center", gap: "1.35rem", flexWrap: "wrap" }}>
      <svg width="132" height="132" viewBox="0 0 132 132" style={{ flexShrink: 0 }}>
        <circle cx="66" cy="66" r={radius} fill="none" stroke="#F1F5F9" strokeWidth="18" />
        {positive.map((slice) => {
          const dash = (slice.value / total) * circumference;
          const dashOffset = -cumulativeOffset;
          cumulativeOffset += dash;
          return (
            <circle
              key={slice.key}
              cx="66"
              cy="66"
              r={radius}
              fill="none"
              stroke={slice.color}
              strokeWidth="18"
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={dashOffset}
              transform="rotate(-90 66 66)"
              style={{ cursor: slice.onClick ? "pointer" : "default" }}
              onClick={slice.onClick}
            />
          );
        })}
        <text x="66" y="61" textAnchor="middle" fontSize="10" fontWeight="600" fill="#64748B">
          {centerLabel}
        </text>
        <text x="66" y="79" textAnchor="middle" fontSize="12" fontWeight="800" fill="#0F172A">
          {centerValue}
        </text>
      </svg>

      <div style={{ display: "grid", gap: "0.42rem", flex: 1, minWidth: "155px" }}>
        {slices.map((slice) => {
          const pct = total > 0 ? ((slice.value / total) * 100).toFixed(1) : "0.0";
          const content = (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                <span
                  style={{
                    width: "10px",
                    height: "10px",
                    borderRadius: "999px",
                    backgroundColor: slice.color,
                    display: "inline-block",
                    flexShrink: 0,
                  }}
                />
                <span style={{ color: oystaTheme.colors.navy[900], fontWeight: 600 }}>{slice.label}</span>
              </div>
              <span style={{ color: "#475569", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                {formatValue(slice.value)} ({pct}%)
              </span>
            </>
          );
          if (slice.onClick) {
            return (
              <button
                key={slice.key}
                type="button"
                onClick={slice.onClick}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.5rem",
                  fontSize: "0.82rem",
                  background: "none",
                  border: "none",
                  padding: "0.18rem 0",
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                {content}
              </button>
            );
          }
          return (
            <div
              key={slice.key}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.5rem",
                fontSize: "0.82rem",
                padding: "0.18rem 0",
              }}
            >
              {content}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface HorizontalRankDatum {
  key: string;
  label: string;
  value: number;
  valueLabel: string;
  subtitle?: string;
  badge?: { text: string; bg: string; fg: string };
  color?: string;
  onClick?: () => void;
}

export function HorizontalRankChart({
  items,
  emptyText = "No records available yet.",
}: {
  items: HorizontalRankDatum[];
  emptyText?: string;
}) {
  if (items.length === 0) {
    return (
      <div
        style={{
          minHeight: "120px",
          display: "grid",
          placeItems: "center",
          textAlign: "center",
          color: oystaTheme.colors.status.neutral,
          fontSize: "0.86rem",
          backgroundColor: "#F8FAFC",
          borderRadius: "0.65rem",
          border: "1px dashed #CBD5E1",
          padding: "1rem",
        }}
      >
        {emptyText}
      </div>
    );
  }

  const maxVal = Math.max(...items.map((i) => Math.max(0, i.value)), 1);
  const palette = ["#282050", "#D89040", "#DFC16B", "#302870", "#10B981", "#6366F1", "#EC4899"];

  return (
    <div style={{ display: "grid", gap: "0.7rem" }}>
      {items.map((item, idx) => {
        const pct = item.value > 0 ? Math.max((item.value / maxVal) * 100, 3) : 0;
        const barColor = item.color ?? palette[idx % palette.length];
        const inner = (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", fontSize: "0.82rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", minWidth: 0 }}>
                <span style={{ color: oystaTheme.colors.navy[900], fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {item.label}
                </span>
                {item.badge && (
                  <span
                    style={{
                      padding: "0.1rem 0.45rem",
                      borderRadius: "999px",
                      fontSize: "0.68rem",
                      fontWeight: 700,
                      backgroundColor: item.badge.bg,
                      color: item.badge.fg,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {item.badge.text}
                  </span>
                )}
              </div>
              <span style={{ color: oystaTheme.colors.navy[700], fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                {item.valueLabel}
              </span>
            </div>
            {item.subtitle && (
              <div style={{ fontSize: "0.72rem", color: "#64748B", marginTop: "0.08rem" }}>
                {item.subtitle}
              </div>
            )}
            <div style={{ height: "9px", backgroundColor: "#F1F5F9", borderRadius: "999px", overflow: "hidden", marginTop: "0.28rem" }}>
              <div
                style={{
                  width: `${pct}%`,
                  height: "100%",
                  borderRadius: "999px",
                  backgroundColor: barColor,
                  transition: "width 0.3s ease",
                }}
              />
            </div>
          </>
        );

        if (item.onClick) {
          return (
            <button
              key={item.key}
              type="button"
              onClick={item.onClick}
              style={{
                display: "block",
                width: "100%",
                background: "none",
                border: "none",
                padding: 0,
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              {inner}
            </button>
          );
        }

        return (
          <div key={item.key} style={{ display: "block" }}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}
