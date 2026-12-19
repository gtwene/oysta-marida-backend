"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { oystaTheme } from "@oysta/ui";

export interface SearchableOption {
  value: string;
  label: string;
  keywords?: string;
}

interface SearchableSelectProps {
  options: SearchableOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  required?: boolean;
  disabled?: boolean;
  style?: React.CSSProperties;
}

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "Select an option...",
  searchPlaceholder = "Type to search...",
  emptyText = "No matching options",
  required = false,
  disabled = false,
  style,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      const hay = `${opt.label} ${opt.keywords ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => searchInputRef.current?.focus(), 0);
    } else {
      setQuery("");
    }
  }, [open]);

  return (
    <div ref={containerRef} style={{ position: "relative", width: "100%", minWidth: 0, maxWidth: "100%", ...style }}>
      {/* Hidden native input for HTML5 required validation */}
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          value={value}
          onChange={() => {}}
          required
          style={{
            position: "absolute",
            opacity: 0,
            width: 1,
            height: 1,
            pointerEvents: "none",
            bottom: 0,
            left: "50%",
          }}
        />
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.5rem",
          padding: "0.6rem 0.75rem",
          backgroundColor: disabled ? "#F1F5F9" : "#FFFFFF",
          border: `1px solid ${open ? oystaTheme.colors.orange[500] : "#CBD5E1"}`,
          borderRadius: "0.5rem",
          fontSize: "0.875rem",
          color: selectedOption ? oystaTheme.colors.navy[900] : oystaTheme.colors.status.neutral,
          cursor: disabled ? "not-allowed" : "pointer",
          textAlign: "left",
          minHeight: "44px",
          minWidth: 0,
          maxWidth: "100%",
        }}
      >
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <span style={{ fontSize: "0.7rem", color: oystaTheme.colors.status.neutral, flexShrink: 0 }}>
          {open ? "▲" : "▼"}
        </span>
      </button>

      {open && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            zIndex: 60,
            maxWidth: "100%",
            backgroundColor: "#FFFFFF",
            border: "1px solid #CBD5E1",
            borderRadius: "0.55rem",
            boxShadow: "0 12px 28px rgba(15, 23, 42, 0.14)",
            overflow: "hidden",
          }}
        >
          <div style={{ padding: "0.45rem", borderBottom: "1px solid #E2E8F0", backgroundColor: "#F8FAFC" }}>
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              style={{
                width: "100%",
                padding: "0.45rem 0.6rem",
                border: "1px solid #CBD5E1",
                borderRadius: "0.4rem",
                fontSize: "16px",
                minHeight: "40px",
                outline: "none",
                backgroundColor: "#FFFFFF",
              }}
            />
          </div>
          <div style={{ maxHeight: "230px", overflowY: "auto" }}>
            {filtered.length === 0 ? (
              <div style={{ padding: "0.75rem", fontSize: "0.84rem", color: oystaTheme.colors.status.neutral, textAlign: "center" }}>
                {emptyText}
              </div>
            ) : (
              filtered.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    style={{
                      display: "block",
                      width: "100%",
                      textAlign: "left",
                      padding: "0.65rem 0.75rem",
                      minHeight: "42px",
                      border: "none",
                      borderBottom: "1px solid #F1F5F9",
                      backgroundColor: isSelected ? "#FFF7ED" : "#FFFFFF",
                      color: isSelected ? oystaTheme.colors.orange[600] : oystaTheme.colors.navy[900],
                      fontWeight: isSelected ? 700 : 500,
                      fontSize: "0.85rem",
                      cursor: "pointer",
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
