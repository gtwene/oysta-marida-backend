"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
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

interface MenuPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxListHeight: number;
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
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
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

  const updateMenuPosition = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 4;
    const searchHeaderHeight = 56;
    const spaceBelow = window.innerHeight - rect.bottom - gap - 12;
    const spaceAbove = rect.top - gap - 12;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const width = Math.min(Math.max(rect.width, 180), window.innerWidth - 16);
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8));

    if (openUp) {
      setMenuPos({
        left,
        width,
        bottom: window.innerHeight - rect.top + gap,
        maxListHeight: Math.max(120, Math.min(230, spaceAbove - searchHeaderHeight)),
      });
    } else {
      setMenuPos({
        left,
        width,
        top: rect.bottom + gap,
        maxListHeight: Math.max(120, Math.min(230, spaceBelow - searchHeaderHeight)),
      });
    }
  }, []);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setMenuPos(null);
      return;
    }
    updateMenuPosition();
    const timer = setTimeout(() => searchInputRef.current?.focus(), 0);
    const onScrollOrResize = () => updateMenuPosition();
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open, updateMenuPosition]);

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

      {open &&
        menuPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            className="oysta-dropdown-menu"
            style={{
              position: "fixed",
              left: `${menuPos.left}px`,
              width: `${menuPos.width}px`,
              ...(menuPos.top !== undefined ? { top: `${menuPos.top}px` } : {}),
              ...(menuPos.bottom !== undefined ? { bottom: `${menuPos.bottom}px` } : {}),
              zIndex: 9999,
              backgroundColor: "#FFFFFF",
              border: "1px solid #CBD5E1",
              borderRadius: "0.55rem",
              boxShadow: "0 14px 32px rgba(15, 23, 42, 0.18)",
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
            <div style={{ maxHeight: `${menuPos.maxListHeight}px`, overflowY: "auto" }}>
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
          </div>,
          document.body,
        )}
    </div>
  );
}
