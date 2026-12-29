"use client";

import { useMemo } from "react";
import { oystaTheme } from "@oysta/ui";
import { SearchableSelect } from "./SearchableSelect";

export type StockStageKey =
  | "SUB_STORE_1_BULK"
  | "SUB_STORE_2_PROCESSED"
  | "SUB_STORE_3_OPERATING";

export interface LocationPickerOption {
  id: string;
  code: string;
  name: string;
  stockStage?: string;
  locationType?: string;
}

const STAGE_META: Array<{
  key: StockStageKey;
  label: string;
  subLabel: string;
  accent: string;
}> = [
  {
    key: "SUB_STORE_1_BULK",
    label: "Main Store (Sub-store 1 · Bulk)",
    subLabel: "Main Store — Section / Category",
    accent: oystaTheme.colors.navy[900],
  },
  {
    key: "SUB_STORE_2_PROCESSED",
    label: "Sub-store 2 (Processed & Portioned)",
    subLabel: "Sub-store 2 — Section / Category",
    accent: oystaTheme.colors.gold[500],
  },
  {
    key: "SUB_STORE_3_OPERATING",
    label: "Sub-store 3 (Operating Units)",
    subLabel: "Sub-store 3 — Operating Unit / Outlet",
    accent: oystaTheme.colors.orange[500],
  },
];

export function inferStockStage(loc: LocationPickerOption): StockStageKey {
  if (
    loc.stockStage === "SUB_STORE_1_BULK" ||
    loc.stockStage === "SUB_STORE_2_PROCESSED" ||
    loc.stockStage === "SUB_STORE_3_OPERATING"
  ) {
    return loc.stockStage;
  }
  const code = loc.code.toUpperCase();
  if (code === "CENTRAL-PROCESSED" || code.includes("PROCESSED")) {
    return "SUB_STORE_2_PROCESSED";
  }
  if (
    code.startsWith("CENTRAL") ||
    loc.locationType === "CENTRAL_STORE" ||
    loc.locationType === "COLD_ROOM"
  ) {
    return "SUB_STORE_1_BULK";
  }
  return "SUB_STORE_3_OPERATING";
}

function sortLocationsInStage(list: LocationPickerOption[], stage: StockStageKey): LocationPickerOption[] {
  return [...list].sort((a, b) => {
    if (stage === "SUB_STORE_1_BULK") {
      if (a.code === "CENTRAL-STORE") return -1;
      if (b.code === "CENTRAL-STORE") return 1;
    }
    return a.name.localeCompare(b.name);
  });
}

export function pickDefaultLocation(
  locations: LocationPickerOption[],
  preferredStage: StockStageKey,
  preferredCode?: string,
): LocationPickerOption | undefined {
  if (locations.length === 0) return undefined;
  if (preferredCode) {
    const exact = locations.find((l) => l.code === preferredCode);
    if (exact) return exact;
  }
  const inStage = sortLocationsInStage(
    locations.filter((l) => inferStockStage(l) === preferredStage),
    preferredStage,
  );
  return inStage[0] ?? locations[0];
}

interface LocationPickerProps {
  label: string;
  locations: LocationPickerOption[];
  value: string;
  onChange: (locationId: string) => void;
  disabled?: boolean;
  required?: boolean;
  loading?: boolean;
  emptyHint?: string;
  layout?: "stack" | "row";
}

export function LocationPicker({
  label,
  locations,
  value,
  onChange,
  disabled = false,
  required = false,
  loading = false,
  emptyHint,
  layout = "stack",
}: LocationPickerProps) {
  const grouped = useMemo(() => {
    const map = new Map<StockStageKey, LocationPickerOption[]>([
      ["SUB_STORE_1_BULK", []],
      ["SUB_STORE_2_PROCESSED", []],
      ["SUB_STORE_3_OPERATING", []],
    ]);
    for (const loc of locations) {
      const stage = inferStockStage(loc);
      map.get(stage)!.push(loc);
    }
    for (const meta of STAGE_META) {
      map.set(meta.key, sortLocationsInStage(map.get(meta.key)!, meta.key));
    }
    return map;
  }, [locations]);

  const availableStages = useMemo(
    () => STAGE_META.filter((meta) => (grouped.get(meta.key)?.length ?? 0) > 0),
    [grouped],
  );

  const selectedLoc = useMemo(
    () => locations.find((l) => l.id === value) ?? null,
    [locations, value],
  );

  const activeStage: StockStageKey = useMemo(() => {
    if (selectedLoc) return inferStockStage(selectedLoc);
    return availableStages[0]?.key ?? "SUB_STORE_1_BULK";
  }, [selectedLoc, availableStages]);

  const activeMeta =
    STAGE_META.find((m) => m.key === activeStage) ?? STAGE_META[0]!;
  const stageLocations = grouped.get(activeStage) ?? [];

  if (loading && locations.length === 0) {
    return (
      <div style={{ display: "grid", gap: "0.25rem" }}>
        <span style={{ fontSize: "0.85rem", fontWeight: 600, color: oystaTheme.colors.navy[900] }}>
          {label}
        </span>
        <div
          style={{
            padding: "0.6rem 0.75rem",
            borderRadius: "0.5rem",
            border: "1px solid #E2E8F0",
            backgroundColor: "#F8FAFC",
            color: "#64748B",
            fontSize: "0.85rem",
          }}
        >
          Loading stores &amp; locations...
        </div>
      </div>
    );
  }

  if (locations.length === 0) {
    return (
      <div style={{ display: "grid", gap: "0.25rem" }}>
        <span style={{ fontSize: "0.85rem", fontWeight: 600, color: oystaTheme.colors.navy[900] }}>
          {label}
        </span>
        <div
          style={{
            padding: "0.6rem 0.75rem",
            borderRadius: "0.5rem",
            border: "1px solid #FECACA",
            backgroundColor: "#FEF2F2",
            color: "#991B1B",
            fontSize: "0.82rem",
            fontWeight: 600,
          }}
        >
          {emptyHint ?? "No locations assigned to your account."}
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        display: "grid",
        gap: "0.55rem",
        backgroundColor: "#F8FAFC",
        border: "1px solid #E2E8F0",
        borderLeft: `3px solid ${activeMeta.accent}`,
        borderRadius: "0.6rem",
        padding: "0.65rem 0.75rem",
        opacity: disabled ? 0.65 : 1,
      }}
    >
      <span style={{ fontSize: "0.82rem", fontWeight: 700, color: oystaTheme.colors.navy[900] }}>
        {label}
      </span>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: layout === "row" ? "repeat(auto-fit, minmax(210px, 1fr))" : "1fr",
          gap: "0.55rem",
        }}
      >
        <div style={{ display: "grid", gap: "0.2rem" }}>
          <span style={{ fontSize: "0.73rem", fontWeight: 600, color: "#475569" }}>
            1. Store
          </span>
          <SearchableSelect
            value={activeStage}
            disabled={disabled}
            required={required}
            searchPlaceholder="Search store..."
            onChange={(nextStage) => {
              const list = grouped.get(nextStage as StockStageKey) ?? [];
              if (list[0]) {
                onChange(list[0].id);
              }
            }}
            options={availableStages.map((meta) => ({
              value: meta.key,
              label: `${meta.label} — ${grouped.get(meta.key)?.length ?? 0}`,
              keywords: `${meta.label} ${meta.key}`,
            }))}
          />
        </div>

        <div style={{ display: "grid", gap: "0.2rem" }}>
          <span style={{ fontSize: "0.73rem", fontWeight: 600, color: "#475569" }}>
            2. {activeMeta.subLabel}
          </span>
          <SearchableSelect
            value={selectedLoc && inferStockStage(selectedLoc) === activeStage ? value : stageLocations[0]?.id ?? ""}
            disabled={disabled}
            required={required}
            placeholder={`Select under ${activeMeta.label}...`}
            searchPlaceholder="Search section or location..."
            onChange={onChange}
            options={stageLocations.map((loc) => ({
              value: loc.id,
              label: `${loc.name} (${loc.code})`,
              keywords: `${loc.code} ${loc.name} ${loc.locationType ?? ""}`,
            }))}
          />
        </div>
      </div>
    </div>
  );
}
