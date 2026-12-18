/**
 * OYSTA-Marida Brand & Status Theme Tokens (navy, gold, orange palette).
 * Kept centralized so branding can evolve without touching app components.
 */
export const oystaTheme = {
  colors: {
    navy: {
      950: "#1E1842",
      900: "#282050",
      800: "#302870",
      700: "#3D348B",
    },
    gold: {
      500: "#DFC16B",
      400: "#F2DF9B",
      100: "#FDF9EB",
    },
    orange: {
      600: "#C47B2B",
      500: "#D89040",
      100: "#FBF2E6",
    },
    status: {
      ok: "#15803D",
      warning: "#B45309",
      danger: "#B91C1C",
      neutral: "#475569",
    },
  },
} as const;
