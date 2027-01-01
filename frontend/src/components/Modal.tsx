"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  disableClose?: boolean;
  maxWidth?: string;
  ariaLabel?: string;
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  disableClose = false,
  maxWidth = "540px",
  ariaLabel,
  children,
}: ModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !disableClose) {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, disableClose, onClose]);

  if (!mounted || !open) return null;

  return createPortal(
    <div
      className="oysta-modal-backdrop"
      onClick={() => {
        if (!disableClose) onClose();
      }}
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: "100vw",
        height: "100dvh",
        backgroundColor: "rgba(15, 23, 42, 0.56)",
        zIndex: 1000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "0.65rem",
        overflowY: "auto",
      }}
    >
      <div
        className="oysta-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: "#FFFFFF",
          borderRadius: "0.85rem",
          width: "100%",
          maxWidth: `min(${maxWidth}, calc(100vw - 1.3rem))`,
          maxHeight: "calc(100dvh - 1.3rem)",
          overflowY: "auto",
          margin: "auto",
          boxShadow: "0 24px 60px rgba(15, 23, 42, 0.28)",
        }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
