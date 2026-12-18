/**
 * OYSTA-Marida Brand & Status Theme Tokens (navy, gold, orange palette).
 * Kept centralized so branding can evolve without touching app components.
 */
export const oystaTheme = {
  colors: {
    navy: {
      950: "#0A1628",
      900: "#0F213E",
      800: "#17325C",
      700: "#1F447A",
    },
    gold: {
      500: "#D4A017",
      400: "#E5B93C",
      100: "#FDF6DF",
    },
    orange: {
      600: "#D95D16",
      500: "#F06D22",
      100: "#FDECE2",
    },
    status: {
      ok: "#15803D",
      warning: "#B45309",
      danger: "#B91C1C",
      neutral: "#475569",
    },
  },
} as const;
