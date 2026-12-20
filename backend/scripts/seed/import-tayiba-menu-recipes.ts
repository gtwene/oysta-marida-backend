import crypto from "node:crypto";
import "dotenv/config";
import { Prisma, PrismaClient, type BaseUnit } from "@prisma/client";

interface NewItemDef {
  code: string;
  name: string;
  category: "Frozen Foods" | "Fresh Produce" | "Dry Foods";
  baseUnit: BaseUnit;
  storageType: "FROZEN" | "CHILLED" | "DRY";
}

const MISSING_ITEMS: NewItemDef[] = [
  // Proteins (Frozen Foods)
  { code: "PORK", name: "Pork", category: "Frozen Foods", baseUnit: "G", storageType: "FROZEN" },
  { code: "CHICK-WINGS", name: "Chicken wings", category: "Frozen Foods", baseUnit: "G", storageType: "FROZEN" },
  { code: "CHICK-BRST", name: "Chicken breast", category: "Frozen Foods", baseUnit: "G", storageType: "FROZEN" },
  { code: "SAUSAGE-K", name: "Sausage (kitchen)", category: "Frozen Foods", baseUnit: "G", storageType: "FROZEN" },
  { code: "SMOKED-FISH", name: "Smoked fish", category: "Frozen Foods", baseUnit: "G", storageType: "DRY" },
  { code: "DRY-FISH", name: "Dry fish", category: "Frozen Foods", baseUnit: "G", storageType: "DRY" },
  { code: "SNAPPER", name: "Fresh snapper", category: "Frozen Foods", baseUnit: "G", storageType: "FROZEN" },
  { code: "GOAT-INT", name: "Goat intestine", category: "Frozen Foods", baseUnit: "G", storageType: "FROZEN" },
  { code: "SNAIL", name: "Snail", category: "Frozen Foods", baseUnit: "G", storageType: "FROZEN" },
  { code: "CRAB", name: "Crab", category: "Frozen Foods", baseUnit: "G", storageType: "FROZEN" },

  // Produce (Fresh Produce)
  { code: "RED-PEP", name: "Red bell pepper", category: "Fresh Produce", baseUnit: "G", storageType: "CHILLED" },
  { code: "AVOCADO", name: "Avocado", category: "Fresh Produce", baseUnit: "G", storageType: "CHILLED" },
  { code: "KONTOMIRE", name: "Kontomire", category: "Fresh Produce", baseUnit: "G", storageType: "CHILLED" },
  { code: "OKRO", name: "Okro", category: "Fresh Produce", baseUnit: "G", storageType: "CHILLED" },
  { code: "GARDEN-EGG", name: "Garden eggs", category: "Fresh Produce", baseUnit: "G", storageType: "CHILLED" },
  { code: "GRN-BEANS", name: "Green beans", category: "Fresh Produce", baseUnit: "G", storageType: "CHILLED" },
  { code: "CASSAVA", name: "Fresh cassava", category: "Fresh Produce", baseUnit: "G", storageType: "DRY" },
  { code: "MIX-VEG", name: "Mixed vegetables", category: "Fresh Produce", baseUnit: "G", storageType: "FROZEN" },

  // Dry / Pantry / Spices (Dry Foods)
  { code: "PAPRIKA", name: "Paprika", category: "Dry Foods", baseUnit: "G", storageType: "DRY" },
  { code: "BLK-PEP", name: "Black pepper", category: "Dry Foods", baseUnit: "G", storageType: "DRY" },
  { code: "WHT-PEP", name: "White pepper", category: "Dry Foods", baseUnit: "G", storageType: "DRY" },
  { code: "ROSEMARY", name: "Rosemary", category: "Dry Foods", baseUnit: "G", storageType: "DRY" },
  { code: "CLOVES", name: "Cloves", category: "Dry Foods", baseUnit: "G", storageType: "DRY" },
  { code: "ANISEED", name: "Aniseed", category: "Dry Foods", baseUnit: "G", storageType: "DRY" },
  { code: "NUTMEG", name: "Nutmeg", category: "Dry Foods", baseUnit: "G", storageType: "DRY" },
  { code: "OYSTER-SC", name: "Oyster sauce", category: "Dry Foods", baseUnit: "ML", storageType: "DRY" },
  { code: "MAYO", name: "Mayonnaise", category: "Dry Foods", baseUnit: "G", storageType: "CHILLED" },
  { code: "SWEET-CORN", name: "Sweet corn", category: "Dry Foods", baseUnit: "G", storageType: "DRY" },
  { code: "GROUNDNUTS", name: "Roasted groundnuts", category: "Dry Foods", baseUnit: "G", storageType: "DRY" },
  { code: "SAMOSA-SHT", name: "Samosa sheets", category: "Dry Foods", baseUnit: "PIECE", storageType: "FROZEN" },
  { code: "SPRROLL-WRP", name: "Spring roll wrappers", category: "Dry Foods", baseUnit: "PIECE", storageType: "FROZEN" },
  { code: "AKYEKE", name: "Akyeke", category: "Dry Foods", baseUnit: "G", storageType: "CHILLED" },
  { code: "EGUSI", name: "Egusi (melon seeds)", category: "Dry Foods", baseUnit: "G", storageType: "DRY" },
  { code: "PALM-CREAM", name: "Palm nut cream", category: "Dry Foods", baseUnit: "G", storageType: "DRY" },
  { code: "PEPPER-SC", name: "Pepper sauce", category: "Dry Foods", baseUnit: "G", storageType: "CHILLED" },
];

type LineRef =
  | { item: string; qty: number; unit: "g" | "ml" | "piece" }
  | { batch: string; qty: number; unit: "g" | "ml" | "portion" };

interface DishDef {
  code: string;
  name: string;
  category: "Starters & Grills" | "Tayiba Specials" | "Stews & Sauces" | "Soups & Platters" | "Soup Extra" | "Sides & Extras";
  notes?: string;
  lines: LineRef[];
}

const i = (item: string, qty: number, unit: "g" | "ml" | "piece"): LineRef => ({ item, qty, unit });
const b = (batch: string, qty: number, unit: "g" | "ml" | "portion"): LineRef => ({ batch, qty, unit });

// Shorthand for existing lemon juice item code
const LEMON_JC = "HOO-ING-FRESH-LEMON-JUICE";

const LIGHT_SOUP_BATCH_LINES: LineRef[] = [
  i("TOMATO", 150, "g"),
  i("ONION", 70, "g"),
  i("PEPPER", 10, "g"),
  i("GINGER", 15, "g"),
  i("GARLIC", 5, "g"),
  i("GARDEN-EGG", 50, "g"),
  i("SALT", 6, "g"),
  i("SEASON", 4, "g"), // 1 cube = 4g
];

const DISHES: DishDef[] = [
  // =========================================================================
  // 1. STARTERS, GRILLS & BITES (13 dishes)
  // =========================================================================
  {
    code: "TAY-M-101",
    name: "Spicy grilled goat pieces",
    category: "Starters & Grills",
    lines: [
      i("GOAT", 350, "g"), i("ONION", 30, "g"), i("GARLIC", 10, "g"), i("GINGER", 10, "g"),
      i("PEPPER", 5, "g"), i("PAPRIKA", 5, "g"), i("CURRY", 5, "g"), i("THYME", 2, "g"),
      i("SEASON", 4, "g"), i("SALT", 5, "g"), i("OIL-VEG", 20, "ml"), i("SOY", 10, "ml"),
    ],
  },
  {
    code: "TAY-M-102",
    name: "Spicy chicken wings",
    category: "Starters & Grills",
    lines: [
      i("CHICK-WINGS", 400, "g"), i("GARLIC", 10, "g"), i("GINGER", 10, "g"), i("PAPRIKA", 5, "g"),
      i("PEP-DRY", 5, "g"), i("BLK-PEP", 3, "g"), i("CURRY", 5, "g"), i("SOY", 15, "ml"),
      i(LEMON_JC, 15, "ml"), i("SALT", 5, "g"), i("OIL-VEG", 30, "ml"),
    ],
  },
  {
    code: "TAY-M-103",
    name: "Spicy grilled pork",
    category: "Starters & Grills",
    lines: [
      i("PORK", 350, "g"), i("GARLIC", 10, "g"), i("GINGER", 10, "g"), i("ONION", 30, "g"),
      i("PEPPER", 5, "g"), i("PAPRIKA", 5, "g"), i("BLK-PEP", 3, "g"), i("THYME", 2, "g"),
      i("CURRY", 5, "g"), i("SOY", 10, "ml"), i("SEASON", 4, "g"), i("SALT", 5, "g"),
      i("OIL-VEG", 20, "ml"),
    ],
  },
  {
    code: "TAY-M-104",
    name: "Grilled chicken",
    category: "Starters & Grills",
    notes: "Chicken 350g–1.4kg depending on size (default 700g)",
    lines: [
      i("CHICKEN", 700, "g"), i("GARLIC", 10, "g"), i("GINGER", 10, "g"), i("ONION", 30, "g"),
      i("PAPRIKA", 5, "g"), i("CURRY", 5, "g"), i("THYME", 2, "g"), i("ROSEMARY", 2, "g"),
      i("BLK-PEP", 3, "g"), i(LEMON_JC, 15, "ml"), i("OIL-VEG", 20, "ml"), i("SALT", 5, "g"),
      i("SEASON", 4, "g"),
    ],
  },
  {
    code: "TAY-M-105",
    name: "Quarter chicken",
    category: "Starters & Grills",
    lines: [
      i("CHICKEN", 350, "g"), i("GARLIC", 10, "g"), i("GINGER", 10, "g"), i("ONION", 30, "g"),
      i("PAPRIKA", 5, "g"), i("CURRY", 5, "g"), i("THYME", 2, "g"), i("BLK-PEP", 3, "g"),
      i(LEMON_JC, 15, "ml"), i("OIL-VEG", 20, "ml"), i("SALT", 5, "g"), i("SEASON", 4, "g"),
    ],
  },
  {
    code: "TAY-M-106",
    name: "Half chicken",
    category: "Starters & Grills",
    lines: [
      i("CHICKEN", 700, "g"), i("GARLIC", 20, "g"), i("GINGER", 20, "g"), i("ONION", 60, "g"),
      i("PAPRIKA", 10, "g"), i("CURRY", 10, "g"), i("THYME", 4, "g"), i("ROSEMARY", 3, "g"),
      i(LEMON_JC, 30, "ml"), i("OIL-VEG", 40, "ml"), i("SALT", 10, "g"), i("SEASON", 8, "g"),
    ],
  },
  {
    code: "TAY-M-107",
    name: "Full chicken",
    category: "Starters & Grills",
    lines: [
      i("CHICKEN", 1400, "g"), i("GARLIC", 40, "g"), i("GINGER", 40, "g"), i("ONION", 100, "g"),
      i("PAPRIKA", 15, "g"), i("CURRY", 15, "g"), i("THYME", 6, "g"), i("ROSEMARY", 5, "g"),
      i("BLK-PEP", 6, "g"), i(LEMON_JC, 50, "ml"), i("OIL-VEG", 60, "ml"), i("SALT", 15, "g"),
      i("SEASON", 12, "g"),
    ],
  },
  {
    code: "TAY-M-108",
    name: "Spicy kebabs (chicken or beef)",
    category: "Starters & Grills",
    notes: "Protein: 150g chicken or beef (linked to beef; swap if chicken)",
    lines: [
      i("BEEF", 150, "g"), i("ONION", 30, "g"), i("GRN-PEP", 30, "g"), i("RED-PEP", 30, "g"),
      i("GARLIC", 5, "g"), i("GINGER", 5, "g"), i("PAPRIKA", 5, "g"), i("PEP-DRY", 3, "g"),
      i("BLK-PEP", 2, "g"), i("SOY", 10, "ml"), i("OIL-VEG", 15, "ml"), i("SALT", 4, "g"),
      i("SEASON", 2, "g"),
    ],
  },
  {
    code: "TAY-M-109",
    name: "Samosa",
    category: "Starters & Grills",
    notes: "6 pieces. Filling: 120g minced beef or chicken (linked to beef)",
    lines: [
      i("SAMOSA-SHT", 6, "piece"), i("BEEF", 120, "g"), i("ONION", 30, "g"), i("CARROT", 40, "g"),
      i("GRN-PEP", 30, "g"), i("GARLIC", 5, "g"), i("GINGER", 5, "g"), i("CURRY", 3, "g"),
      i("BLK-PEP", 2, "g"), i("SEASON", 2, "g"), i("SALT", 4, "g"), i("FLOUR", 20, "g"),
      i("OIL-VEG", 200, "ml"),
    ],
  },
  {
    code: "TAY-M-110",
    name: "Spring rolls",
    category: "Starters & Grills",
    notes: "6 pieces",
    lines: [
      i("SPRROLL-WRP", 6, "piece"), i("CABBAGE", 80, "g"), i("CARROT", 50, "g"), i("ONION", 30, "g"),
      i("GRN-PEP", 30, "g"), i("GARLIC", 5, "g"), i("GINGER", 5, "g"), i("SOY", 10, "ml"),
      i("BLK-PEP", 2, "g"), i("SEASON", 2, "g"), i("FLOUR", 20, "g"), i("OIL-VEG", 200, "ml"),
    ],
  },
  {
    code: "TAY-M-111",
    name: "Chicken salad (Tayiba)",
    category: "Starters & Grills",
    lines: [
      i("CHICK-BRST", 150, "g"), i("LETTUCE", 80, "g"), i("CABBAGE", 50, "g"), i("CUCUMBER", 50, "g"),
      i("CARROT", 30, "g"), i("TOMATO", 50, "g"), i("SWEET-CORN", 30, "g"), i("MAYO", 40, "g"),
      i("BLK-PEP", 2, "g"), i("SALT", 3, "g"), i(LEMON_JC, 10, "ml"),
    ],
  },
  {
    code: "TAY-M-112",
    name: "Vegetable salad",
    category: "Starters & Grills",
    lines: [
      i("LETTUCE", 100, "g"), i("CABBAGE", 60, "g"), i("CUCUMBER", 60, "g"), i("CARROT", 40, "g"),
      i("TOMATO", 60, "g"), i("SWEET-CORN", 30, "g"), i("GRN-PEP", 30, "g"), i("MAYO", 40, "g"),
      i(LEMON_JC, 10, "ml"), i("SALT", 3, "g"), i("BLK-PEP", 2, "g"),
    ],
  },
  {
    code: "TAY-M-113",
    name: "Kelewele (Tayiba)",
    category: "Starters & Grills",
    lines: [
      i("PLANTAIN", 300, "g"), i("GINGER", 15, "g"), i("PEPPER", 5, "g"), i("GARLIC", 5, "g"),
      i("ONION", 30, "g"), i("CLOVES", 2, "g"), i("ANISEED", 2, "g"), i("NUTMEG", 2, "g"),
      i("SALT", 4, "g"), i("OIL-VEG", 250, "ml"), i("GROUNDNUTS", 30, "g"),
    ],
  },

  // =========================================================================
  // 2. TAYIBA SPECIALS (17 dishes)
  // =========================================================================
  {
    code: "TAY-M-201",
    name: "Chicken fried rice",
    category: "Tayiba Specials",
    lines: [
      b("SR-RICE", 350, "g"), i("CHICK-BRST", 200, "g"), i("CARROT", 40, "g"), i("CABBAGE", 40, "g"),
      i("GRN-PEP", 30, "g"), i("SPR-ONION", 20, "g"), i("SWEET-CORN", 30, "g"), i("GARLIC", 5, "g"),
      i("GINGER", 5, "g"), i("SOY", 15, "ml"), i("OYSTER-SC", 10, "ml"), i("CURRY", 3, "g"),
      i("WHT-PEP", 2, "g"), i("SEASON", 4, "g"), i("OIL-VEG", 40, "ml"), i("EGGS", 1, "piece"),
    ],
  },
  {
    code: "TAY-M-202",
    name: "Chicken jollof rice",
    category: "Tayiba Specials",
    notes: "Liquid: 300 ml chicken stock",
    lines: [
      i("RICE-LG", 150, "g"), i("CHICKEN", 250, "g"), i("TOMATO", 100, "g"), i("TOM-PASTE", 40, "g"),
      i("ONION", 50, "g"), i("PEPPER", 10, "g"), i("GINGER", 5, "g"), i("GARLIC", 5, "g"),
      i("OIL-VEG", 40, "ml"), i("CURRY", 3, "g"), i("THYME", 2, "g"), i("BAYLEAF", 1, "g"),
      i("SEASON", 4, "g"), i("SALT", 5, "g"),
    ],
  },
  {
    code: "TAY-M-203",
    name: "Beef fried rice",
    category: "Tayiba Specials",
    lines: [
      b("SR-RICE", 350, "g"), i("BEEF", 200, "g"), i("CARROT", 40, "g"), i("CABBAGE", 40, "g"),
      i("GRN-PEP", 30, "g"), i("SPR-ONION", 20, "g"), i("GARLIC", 5, "g"), i("GINGER", 5, "g"),
      i("SOY", 15, "ml"), i("OYSTER-SC", 10, "ml"), i("CURRY", 3, "g"), i("WHT-PEP", 2, "g"),
      i("SEASON", 4, "g"), i("OIL-VEG", 40, "ml"), i("EGGS", 1, "piece"),
    ],
  },
  {
    code: "TAY-M-204",
    name: "Beef jollof rice",
    category: "Tayiba Specials",
    notes: "Liquid: 300 ml beef stock",
    lines: [
      i("RICE-LG", 150, "g"), i("BEEF", 200, "g"), i("TOMATO", 100, "g"), i("TOM-PASTE", 40, "g"),
      i("ONION", 50, "g"), i("PEPPER", 10, "g"), i("GINGER", 5, "g"), i("GARLIC", 5, "g"),
      i("OIL-VEG", 40, "ml"), i("CURRY", 3, "g"), i("THYME", 2, "g"), i("BAYLEAF", 1, "g"),
      i("SEASON", 4, "g"), i("SALT", 5, "g"),
    ],
  },
  {
    code: "TAY-M-205",
    name: "Shrimp fried rice",
    category: "Tayiba Specials",
    lines: [
      b("SR-RICE", 350, "g"), i("SHRIMP", 180, "g"), i("CARROT", 40, "g"), i("CABBAGE", 40, "g"),
      i("GRN-PEP", 30, "g"), i("SPR-ONION", 20, "g"), i("SWEET-CORN", 30, "g"), i("GARLIC", 5, "g"),
      i("GINGER", 5, "g"), i("SOY", 15, "ml"), i("OYSTER-SC", 10, "ml"), i("CURRY", 3, "g"),
      i("WHT-PEP", 2, "g"), i("SEASON", 4, "g"), i("OIL-VEG", 40, "ml"), i("EGGS", 1, "piece"),
    ],
  },
  {
    code: "TAY-M-206",
    name: "Shrimp jollof rice",
    category: "Tayiba Specials",
    notes: "Liquid: 300 ml stock",
    lines: [
      i("RICE-LG", 150, "g"), i("SHRIMP", 180, "g"), i("TOMATO", 100, "g"), i("TOM-PASTE", 40, "g"),
      i("ONION", 50, "g"), i("PEPPER", 10, "g"), i("GINGER", 5, "g"), i("GARLIC", 5, "g"),
      i("OIL-VEG", 40, "ml"), i("CURRY", 3, "g"), i("THYME", 2, "g"), i("BAYLEAF", 1, "g"),
      i("SEASON", 4, "g"), i("SALT", 5, "g"),
    ],
  },
  {
    code: "TAY-M-207",
    name: "Pork fried rice",
    category: "Tayiba Specials",
    lines: [
      b("SR-RICE", 350, "g"), i("PORK", 250, "g"), i("CARROT", 40, "g"), i("CABBAGE", 40, "g"),
      i("GRN-PEP", 30, "g"), i("SPR-ONION", 20, "g"), i("SWEET-CORN", 30, "g"), i("GARLIC", 5, "g"),
      i("GINGER", 5, "g"), i("SOY", 15, "ml"), i("OYSTER-SC", 10, "ml"), i("CURRY", 3, "g"),
      i("WHT-PEP", 2, "g"), i("SEASON", 4, "g"), i("OIL-VEG", 40, "ml"),
    ],
  },
  {
    code: "TAY-M-208",
    name: "Pork jollof rice",
    category: "Tayiba Specials",
    notes: "Liquid: 300 ml pork stock",
    lines: [
      i("RICE-LG", 150, "g"), i("PORK", 250, "g"), i("TOMATO", 100, "g"), i("TOM-PASTE", 40, "g"),
      i("ONION", 50, "g"), i("PEPPER", 10, "g"), i("GINGER", 5, "g"), i("GARLIC", 5, "g"),
      i("OIL-VEG", 40, "ml"), i("CURRY", 3, "g"), i("THYME", 2, "g"), i("BAYLEAF", 1, "g"),
      i("SEASON", 4, "g"), i("SALT", 5, "g"),
    ],
  },
  {
    code: "TAY-M-209",
    name: "Assorted fried rice",
    category: "Tayiba Specials",
    lines: [
      b("SR-RICE", 350, "g"), i("CHICKEN", 80, "g"), i("BEEF", 80, "g"), i("SAUSAGE-K", 50, "g"),
      i("SHRIMP", 50, "g"), i("EGGS", 1, "piece"), i("CARROT", 40, "g"), i("CABBAGE", 40, "g"),
      i("GRN-PEP", 30, "g"), i("SPR-ONION", 20, "g"), i("SWEET-CORN", 30, "g"), i("GARLIC", 5, "g"),
      i("GINGER", 5, "g"), i("SOY", 15, "ml"), i("CURRY", 3, "g"), i("SEASON", 4, "g"),
      i("OIL-VEG", 40, "ml"),
    ],
  },
  {
    code: "TAY-M-210",
    name: "Assorted jollof rice",
    category: "Tayiba Specials",
    notes: "Liquid: 300 ml stock",
    lines: [
      i("RICE-LG", 150, "g"), i("CHICKEN", 80, "g"), i("BEEF", 80, "g"), i("SAUSAGE-K", 50, "g"),
      i("SHRIMP", 50, "g"), i("TOMATO", 100, "g"), i("TOM-PASTE", 40, "g"), i("ONION", 50, "g"),
      i("PEPPER", 10, "g"), i("GINGER", 5, "g"), i("GARLIC", 5, "g"), i("OIL-VEG", 40, "ml"),
      i("CURRY", 3, "g"), i("THYME", 2, "g"), i("BAYLEAF", 1, "g"), i("SALT", 5, "g"),
    ],
  },
  {
    code: "TAY-M-211",
    name: "Tayiba special rice",
    category: "Tayiba Specials",
    notes: "Base: jollof or fried rice 1 portion (linked to SR-JOLLOF 350g)",
    lines: [
      b("SR-JOLLOF", 350, "g"), i("CHICKEN", 100, "g"), i("BEEF", 100, "g"), i("SAUSAGE-K", 80, "g"),
      i("EGGS", 1, "piece"), i("MIX-VEG", 50, "g"), i("SPR-ONION", 10, "g"),
    ],
  },
  {
    code: "TAY-M-212",
    name: "Gari fortor special",
    category: "Tayiba Specials",
    notes: "Protein options: fish 200g OR goat 250g OR chicken 250g OR pork 250g (linked to chicken 250g)",
    lines: [
      i("GARI", 200, "g"), b("SR-STEW", 200, "g"), i("OIL-PALM", 40, "ml"), i("ONION", 50, "g"),
      i("PEPPER", 10, "g"), i("CHICKEN", 250, "g"), i("EGGS", 1, "piece"), i("AVOCADO", 50, "g"),
      i("SALT", 4, "g"),
    ],
  },
  {
    code: "TAY-M-213",
    name: "Beef spaghetti",
    category: "Tayiba Specials",
    lines: [
      i("SPAG", 150, "g"), i("BEEF", 180, "g"), b("SR-STEW", 150, "g"), i("ONION", 50, "g"),
      i("CARROT", 40, "g"), i("GRN-PEP", 40, "g"), i("CABBAGE", 30, "g"), i("GARLIC", 5, "g"),
      i("GINGER", 5, "g"), i("CURRY", 3, "g"), i("SOY", 10, "ml"), i("OIL-VEG", 30, "ml"),
      i("SALT", 5, "g"),
    ],
  },
  {
    code: "TAY-M-214",
    name: "Chicken spaghetti",
    category: "Tayiba Specials",
    lines: [
      i("SPAG", 150, "g"), i("CHICK-BRST", 180, "g"), b("SR-STEW", 150, "g"), i("ONION", 50, "g"),
      i("CARROT", 40, "g"), i("GRN-PEP", 40, "g"), i("CABBAGE", 30, "g"), i("GARLIC", 5, "g"),
      i("CURRY", 3, "g"), i("SOY", 10, "ml"), i("OIL-VEG", 30, "ml"), i("SALT", 5, "g"),
    ],
  },
  {
    code: "TAY-M-215",
    name: "Shrimp spaghetti",
    category: "Tayiba Specials",
    lines: [
      i("SPAG", 150, "g"), i("SHRIMP", 180, "g"), b("SR-STEW", 150, "g"), i("ONION", 50, "g"),
      i("CARROT", 40, "g"), i("GRN-PEP", 40, "g"), i("GARLIC", 5, "g"), i("CURRY", 3, "g"),
      i("SOY", 10, "ml"), i("OIL-VEG", 30, "ml"), i("SALT", 5, "g"),
    ],
  },
  {
    code: "TAY-M-216",
    name: "Special akyeke (Abidjan style)",
    category: "Tayiba Specials",
    notes: "Protein: grilled fish or chicken 300g (linked to chicken 300g)",
    lines: [
      i("AKYEKE", 250, "g"), i("CHICKEN", 300, "g"), i("ONION", 60, "g"), i("TOMATO", 60, "g"),
      i("CUCUMBER", 40, "g"), i("PEPPER-SC", 40, "g"), i("OIL-VEG", 30, "ml"), i("SEASON", 4, "g"),
      i("EGGS", 1, "piece"), i("SALT", 4, "g"),
    ],
  },
  {
    code: "TAY-M-217",
    name: "Meat lover's platter",
    category: "Tayiba Specials",
    notes: "Side: fries or fried yam 250g (linked to potatoes/fries 250g)",
    lines: [
      i("CHICK-WINGS", 200, "g"), i("GOAT", 200, "g"), i("PORK", 200, "g"), i("BEEF", 150, "g"),
      i("SAUSAGE-K", 100, "g"), i("GARLIC", 15, "g"), i("GINGER", 15, "g"), i("ONION", 60, "g"),
      i("PEPPER", 15, "g"), i("PAPRIKA", 10, "g"), i("CURRY", 8, "g"), i("THYME", 4, "g"),
      i("OIL-VEG", 40, "ml"), i("SALT", 10, "g"), i("SEASON", 8, "g"), i("POTATO", 250, "g"),
    ],
  },

  // =========================================================================
  // 3. STEWS & SAUCES (6 dishes)
  // =========================================================================
  {
    code: "TAY-M-301",
    name: "Goat stew / sauce",
    category: "Stews & Sauces",
    notes: "Liquid: 200 ml goat stock",
    lines: [
      i("GOAT", 350, "g"), i("TOMATO", 200, "g"), i("TOM-PASTE", 30, "g"), i("ONION", 80, "g"),
      i("PEPPER", 10, "g"), i("GINGER", 10, "g"), i("GARLIC", 10, "g"), i("OIL-VEG", 60, "ml"),
      i("SALT", 5, "g"), i("SEASON", 4, "g"),
    ],
  },
  {
    code: "TAY-M-302",
    name: "Chicken stew / sauce",
    category: "Stews & Sauces",
    notes: "Liquid: 150 ml chicken stock",
    lines: [
      i("CHICKEN", 350, "g"), i("TOMATO", 200, "g"), i("TOM-PASTE", 30, "g"), i("ONION", 80, "g"),
      i("PEPPER", 10, "g"), i("GINGER", 10, "g"), i("GARLIC", 10, "g"), i("OIL-VEG", 60, "ml"),
      i("SALT", 5, "g"), i("SEASON", 4, "g"),
    ],
  },
  {
    code: "TAY-M-303",
    name: "Palava sauce",
    category: "Stews & Sauces",
    lines: [
      i("KONTOMIRE", 200, "g"), i("OIL-PALM", 60, "ml"), i("ONION", 70, "g"), i("PEPPER", 10, "g"),
      i("TOMATO", 100, "g"), i("EGUSI", 50, "g"), i("SMOKED-FISH", 100, "g"), i("SALT", 5, "g"),
      i("SEASON", 4, "g"),
    ],
  },
  {
    code: "TAY-M-304",
    name: "Beef sauce",
    category: "Stews & Sauces",
    lines: [
      i("BEEF", 250, "g"), i("TOMATO", 200, "g"), i("TOM-PASTE", 30, "g"), i("ONION", 80, "g"),
      i("PEPPER", 10, "g"), i("GINGER", 10, "g"), i("GARLIC", 10, "g"), i("GRN-PEP", 40, "g"),
      i("CARROT", 40, "g"), i("OIL-VEG", 60, "ml"), i("SALT", 5, "g"), i("SEASON", 4, "g"),
    ],
  },
  {
    code: "TAY-M-305",
    name: "Fish stew / sauce",
    category: "Stews & Sauces",
    notes: "Fish: fresh fish 350g (linked to mackerel 350g) | Liquid: 100 ml stock",
    lines: [
      i("MACKEREL", 350, "g"), i("TOMATO", 200, "g"), i("TOM-PASTE", 30, "g"), i("ONION", 80, "g"),
      i("PEPPER", 10, "g"), i("GINGER", 10, "g"), i("GARLIC", 10, "g"), i("OIL-VEG", 60, "ml"),
      i("SALT", 5, "g"), i("SEASON", 4, "g"),
    ],
  },
  {
    code: "TAY-M-306",
    name: "Okro with goat",
    category: "Stews & Sauces",
    lines: [
      i("OKRO", 250, "g"), i("GOAT", 300, "g"), i("OIL-PALM", 50, "ml"), i("ONION", 60, "g"),
      i("PEPPER", 10, "g"), i("TOMATO", 100, "g"), i("SMOKED-FISH", 80, "g"), i("SALT", 5, "g"),
      i("SEASON", 4, "g"),
    ],
  },

  // =========================================================================
  // 4. SOUPS & PLATTERS (11 dishes + 5 soup extras)
  // =========================================================================
  {
    code: "TAY-M-401",
    name: "Peanut soup",
    category: "Soups & Platters",
    notes: "Liquid: 200 ml extra water",
    lines: [b("SR-LIGHTSOUP", 1, "portion"), i("GNUT-PASTE", 80, "g")],
  },
  {
    code: "TAY-M-402",
    name: "Palm nut soup",
    category: "Soups & Platters",
    notes: "Liquid: 400 ml water",
    lines: [
      i("TOMATO", 150, "g"), i("ONION", 70, "g"), i("PEPPER", 10, "g"), i("GINGER", 15, "g"),
      i("GARLIC", 5, "g"), i("PALM-CREAM", 200, "g"), i("SALT", 6, "g"), i("SEASON", 4, "g"),
    ],
  },
  {
    code: "TAY-M-403",
    name: "Green soup",
    category: "Soups & Platters",
    lines: [b("SR-LIGHTSOUP", 1, "portion"), i("KONTOMIRE", 100, "g"), i("OIL-PALM", 20, "ml")],
  },
  {
    code: "TAY-M-404",
    name: "Charcoal grilled tilapia",
    category: "Soups & Platters",
    notes: "Whole tilapia 600–800g (1 piece)",
    lines: [
      i("TILAPIA", 1, "piece"), i("ONION", 50, "g"), i("GARLIC", 10, "g"), i("GINGER", 10, "g"),
      i("PEPPER", 15, "g"), i("PAPRIKA", 5, "g"), i("CURRY", 5, "g"), i("OIL-VEG", 20, "ml"),
      i("SALT", 6, "g"), i("SEASON", 4, "g"), i("PEPPER-SC", 50, "g"),
    ],
  },
  {
    code: "TAY-M-405",
    name: "Dry fish soup",
    category: "Soups & Platters",
    lines: [i("DRY-FISH", 250, "g"), b("SR-LIGHTSOUP", 1, "portion")],
  },
  {
    code: "TAY-M-406",
    name: "Goat soup",
    category: "Soups & Platters",
    lines: [i("GOAT", 400, "g"), b("SR-LIGHTSOUP", 1, "portion")],
  },
  {
    code: "TAY-M-407",
    name: "Fresh snapper soup",
    category: "Soups & Platters",
    lines: [i("SNAPPER", 450, "g"), b("SR-LIGHTSOUP", 1, "portion")],
  },
  {
    code: "TAY-M-408",
    name: "Dry fish & goat combo soup",
    category: "Soups & Platters",
    lines: [i("DRY-FISH", 150, "g"), i("GOAT", 250, "g"), b("SR-LIGHTSOUP", 1, "portion")],
  },
  {
    code: "TAY-M-409",
    name: "Fresh tilapia soup",
    category: "Soups & Platters",
    notes: "Tilapia 500g (1 piece)",
    lines: [i("TILAPIA", 1, "piece"), b("SR-LIGHTSOUP", 1, "portion")],
  },
  {
    code: "TAY-M-410",
    name: "Tilapia & goat combo soup",
    category: "Soups & Platters",
    notes: "Tilapia 300g (0.5 piece)",
    lines: [i("TILAPIA", 0.5, "piece"), i("GOAT", 250, "g"), b("SR-LIGHTSOUP", 1, "portion")],
  },
  {
    code: "TAY-M-411",
    name: "Tilapia & snapper combo soup",
    category: "Soups & Platters",
    notes: "Tilapia 300g (0.5 piece)",
    lines: [i("TILAPIA", 0.5, "piece"), i("SNAPPER", 300, "g"), b("SR-LIGHTSOUP", 1, "portion")],
  },
  // Soup extras
  {
    code: "TAY-M-412",
    name: "Soup extra: Goat intestine",
    category: "Soup Extra",
    lines: [i("GOAT-INT", 100, "g")],
  },
  {
    code: "TAY-M-413",
    name: "Soup extra: Snail",
    category: "Soup Extra",
    notes: "150g / 2 pieces",
    lines: [i("SNAIL", 150, "g")],
  },
  {
    code: "TAY-M-414",
    name: "Soup extra: Fish",
    category: "Soup Extra",
    notes: "150g fish (linked to mackerel)",
    lines: [i("MACKEREL", 150, "g")],
  },
  {
    code: "TAY-M-415",
    name: "Soup extra: Crab",
    category: "Soup Extra",
    notes: "200g / 1 piece",
    lines: [i("CRAB", 200, "g")],
  },
  {
    code: "TAY-M-416",
    name: "Soup extra: Meat",
    category: "Soup Extra",
    notes: "150g meat (linked to goat)",
    lines: [i("GOAT", 150, "g")],
  },

  // =========================================================================
  // 5. SIDES & EXTRAS (12 dishes)
  // =========================================================================
  {
    code: "TAY-M-501",
    name: "Plain rice",
    category: "Sides & Extras",
    notes: "Liquid: 300 ml water",
    lines: [i("RICE-LG", 150, "g"), i("SALT", 4, "g"), i("OIL-VEG", 10, "ml")],
  },
  {
    code: "TAY-M-502",
    name: "Jollof rice (side)",
    category: "Sides & Extras",
    notes: "Liquid: 300 ml stock",
    lines: [
      i("RICE-LG", 150, "g"), i("TOMATO", 100, "g"), i("TOM-PASTE", 40, "g"), i("ONION", 50, "g"),
      i("PEPPER", 10, "g"), i("GINGER", 5, "g"), i("GARLIC", 5, "g"), i("OIL-VEG", 40, "ml"),
      i("CURRY", 3, "g"), i("THYME", 2, "g"), i("BAYLEAF", 1, "g"), i("SALT", 5, "g"),
      i("MIX-VEG", 50, "g"),
    ],
  },
  {
    code: "TAY-M-503",
    name: "Fried rice (side)",
    category: "Sides & Extras",
    lines: [
      i("RICE-LG", 150, "g"), i("CARROT", 40, "g"), i("GRN-BEANS", 30, "g"), i("SWEET-CORN", 30, "g"),
      i("SPR-ONION", 20, "g"), i("ONION", 40, "g"), i("GARLIC", 5, "g"), i("GINGER", 5, "g"),
      i("SOY", 15, "ml"), i("CURRY", 3, "g"), i("OIL-VEG", 40, "ml"), i("EGGS", 1, "piece"),
      i("SALT", 4, "g"),
    ],
  },
  {
    code: "TAY-M-504",
    name: "Ripe plantain (korkor)",
    category: "Sides & Extras",
    lines: [i("PLANTAIN", 250, "g"), i("SALT", 3, "g"), i("OIL-VEG", 200, "ml")],
  },
  {
    code: "TAY-M-505",
    name: "Just gari fortor",
    category: "Sides & Extras",
    lines: [i("GARI", 200, "g"), b("SR-STEW", 150, "g"), i("OIL-PALM", 30, "ml"), i("ONION", 40, "g")],
  },
  {
    code: "TAY-M-506",
    name: "Boiled plantain / yam",
    category: "Sides & Extras",
    notes: "Plantain or yam 350g (linked to yam) | Liquid: 800 ml water",
    lines: [i("YAM", 350, "g"), i("SALT", 6, "g")],
  },
  {
    code: "TAY-M-507",
    name: "Fried yam",
    category: "Sides & Extras",
    lines: [i("YAM", 350, "g"), i("SALT", 5, "g"), i("OIL-VEG", 300, "ml")],
  },
  {
    code: "TAY-M-508",
    name: "French fries",
    category: "Sides & Extras",
    lines: [i("POTATO", 300, "g"), i("SALT", 4, "g"), i("OIL-VEG", 300, "ml")],
  },
  {
    code: "TAY-M-509",
    name: "Omo tuo",
    category: "Sides & Extras",
    notes: "Liquid: 500 ml water",
    lines: [i("RICE-LG", 150, "g"), i("SALT", 4, "g")],
  },
  {
    code: "TAY-M-510",
    name: "Fufu",
    category: "Sides & Extras",
    notes: "Cassava 250g + plantain 150g OR fufu powder 150g | Liquid: 400 ml water",
    lines: [i("CASSAVA", 250, "g"), i("PLANTAIN", 150, "g")],
  },
  {
    code: "TAY-M-511",
    name: "Banku",
    category: "Sides & Extras",
    notes: "Liquid: 500 ml water",
    lines: [i("CORN-DGH", 200, "g"), i("CASS-DGH", 100, "g"), i("SALT", 5, "g")],
  },
  {
    code: "TAY-M-512",
    name: "Akyeke (side)",
    category: "Sides & Extras",
    notes: "Liquid: 50 ml water",
    lines: [i("AKYEKE", 250, "g"), i("SALT", 4, "g"), i("OIL-VEG", 15, "ml")],
  },
];

async function main() {
  const prisma = new PrismaClient();
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Accra",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const effDate = new Date(`${today}T00:00:00.000Z`);

  const stats = {
    newItemsCreated: 0,
    existingItemsReused: 0,
    lightSoupBatchCreated: 0,
    productsCreated: 0,
    productsExisting: 0,
    recipesCreated: 0,
    recipesExisting: 0,
    recipeLinesCreated: 0,
  };

  try {
    const tayOutlet = await prisma.outlet.findUnique({ where: { code: "TAY" } });
    if (!tayOutlet) throw new Error("TAY outlet not found");

    const [existingItems, existingProducts, existingVariants, existingRecipes] = await Promise.all([
      prisma.item.findMany(),
      prisma.product.findMany(),
      prisma.productVariant.findMany(),
      prisma.recipe.findMany(),
    ]);

    const itemByCode = new Map(existingItems.map((it) => [it.code, it.id]));
    const productByCode = new Map(existingProducts.map((p) => [p.code, p.id]));
    const variantByCode = new Set(existingVariants.map((v) => v.code));
    const recipeByCode = new Map(existingRecipes.map((r) => [r.code, r.id]));

    const newItems: Prisma.ItemCreateManyInput[] = [];
    const newProducts: Prisma.ProductCreateManyInput[] = [];
    const newVariants: Prisma.ProductVariantCreateManyInput[] = [];
    const newRecipes: Prisma.RecipeCreateManyInput[] = [];
    const newVersions: Prisma.RecipeVersionCreateManyInput[] = [];
    const newLines: Prisma.RecipeLineCreateManyInput[] = [];

    // 1. Queue missing kitchen ingredients (NO fabricated CostVersions!)
    for (const def of MISSING_ITEMS) {
      if (itemByCode.has(def.code)) {
        stats.existingItemsReused += 1;
        continue;
      }
      const id = crypto.randomUUID();
      newItems.push({
        id,
        code: def.code,
        name: def.name,
        category: def.category,
        baseUnit: def.baseUnit,
        handlingMode: "PASS_THROUGH",
        storageType: def.storageType,
        isActive: true,
        isSample: false,
      });
      itemByCode.set(def.code, id);
      stats.newItemsCreated += 1;
    }

    // 2. Ensure SR-LIGHTSOUP batch sub-recipe exists
    if (!recipeByCode.has("SR-LIGHTSOUP")) {
      const rcpId = crypto.randomUUID();
      const rvId = crypto.randomUUID();
      newRecipes.push({
        id: rcpId,
        code: "SR-LIGHTSOUP",
        name: "Light soup base",
        recipeType: "BATCH",
        outletId: tayOutlet.id,
        isActive: true,
        isSample: false,
      });
      newVersions.push({
        id: rvId,
        recipeId: rcpId,
        versionNumber: 1,
        status: "DRAFT",
        effectiveFrom: effDate,
        batchYieldQty: "1",
        batchYieldUnit: "portion",
        portionSizeQty: "1",
        saleableUnits: "1",
        notes: "Liquid: 600 ml water/stock",
        isSample: false,
      });
      for (const l of LIGHT_SOUP_BATCH_LINES) {
        if ("item" in l) {
          const itemId = itemByCode.get(l.item);
          if (!itemId) throw new Error(`Missing item ${l.item} for SR-LIGHTSOUP`);
          newLines.push({
            id: crypto.randomUUID(),
            recipeVersionId: rvId,
            itemId,
            subRecipeId: null,
            quantity: new Prisma.Decimal(l.qty).toFixed(6),
            unit: l.unit,
            isEdibleQty: false,
            prepYieldFraction: "1",
            isPackaging: false,
            isOptionalGarnish: false,
          });
          stats.recipeLinesCreated += 1;
        }
      }
      recipeByCode.set("SR-LIGHTSOUP", rcpId);
      stats.lightSoupBatchCreated = 1;
    }

    // 3. Queue all 64 Tayiba dishes
    for (const d of DISHES) {
      let productId = productByCode.get(d.code);
      if (!productId) {
        productId = crypto.randomUUID();
        newProducts.push({
          id: productId,
          code: d.code,
          outletId: tayOutlet.id,
          name: d.name,
          category: d.category,
          saleUnit: "portion",
          stockMode: "RAW_CONSUMPTION",
          isSellable: true,
          isActive: true,
          isSample: false,
        });
        productByCode.set(d.code, productId);
        stats.productsCreated += 1;
      } else {
        stats.productsExisting += 1;
      }

      const varCode = `${d.code}-STD`;
      if (!variantByCode.has(varCode)) {
        newVariants.push({
          id: crypto.randomUUID(),
          productId,
          code: varCode,
          name: "Standard",
          channel: "ALL",
          isActive: true,
          isSample: false,
        });
        variantByCode.add(varCode);
      }

      const rcpCode = `RCP-${d.code}`;
      if (recipeByCode.has(rcpCode)) {
        stats.recipesExisting += 1;
        continue;
      }

      const rcpId = crypto.randomUUID();
      const rvId = crypto.randomUUID();
      newRecipes.push({
        id: rcpId,
        code: rcpCode,
        name: d.name,
        recipeType: "DISH",
        productId,
        outletId: tayOutlet.id,
        isActive: true,
        isSample: false,
      });
      newVersions.push({
        id: rvId,
        recipeId: rcpId,
        versionNumber: 1,
        status: "DRAFT",
        effectiveFrom: effDate,
        batchYieldQty: "1",
        batchYieldUnit: "portion",
        portionSizeQty: "1",
        saleableUnits: "1",
        notes: d.notes ?? null,
        isSample: false,
      });

      for (const l of d.lines) {
        if ("item" in l) {
          const itemId = itemByCode.get(l.item);
          if (!itemId) throw new Error(`Missing item "${l.item}" for dish ${d.code} (${d.name})`);
          newLines.push({
            id: crypto.randomUUID(),
            recipeVersionId: rvId,
            itemId,
            subRecipeId: null,
            quantity: new Prisma.Decimal(l.qty).toFixed(6),
            unit: l.unit,
            isEdibleQty: false,
            prepYieldFraction: "1",
            isPackaging: false,
            isOptionalGarnish: false,
          });
        } else {
          const subId = recipeByCode.get(l.batch);
          if (!subId) throw new Error(`Missing batch "${l.batch}" for dish ${d.code} (${d.name})`);
          newLines.push({
            id: crypto.randomUUID(),
            recipeVersionId: rvId,
            itemId: null,
            subRecipeId: subId,
            quantity: new Prisma.Decimal(l.qty).toFixed(6),
            unit: l.unit,
            isEdibleQty: false,
            prepYieldFraction: "1",
            isPackaging: false,
            isOptionalGarnish: false,
          });
        }
        stats.recipeLinesCreated += 1;
      }

      recipeByCode.set(rcpCode, rcpId);
      stats.recipesCreated += 1;
    }

    // 4. Commit atomically with batched createMany
    await prisma.$transaction(
      async (tx) => {
        if (newItems.length > 0) await tx.item.createMany({ data: newItems, skipDuplicates: true });
        if (newProducts.length > 0) await tx.product.createMany({ data: newProducts, skipDuplicates: true });
        if (newVariants.length > 0) await tx.productVariant.createMany({ data: newVariants, skipDuplicates: true });
        if (newRecipes.length > 0) await tx.recipe.createMany({ data: newRecipes, skipDuplicates: true });
        if (newVersions.length > 0) await tx.recipeVersion.createMany({ data: newVersions, skipDuplicates: true });
        if (newLines.length > 0) await tx.recipeLine.createMany({ data: newLines, skipDuplicates: true });
      },
      { timeout: 60_000, maxWait: 20_000 },
    );

    console.log("TAYIBA_MENU_IMPORT_OK");
    console.log(JSON.stringify(stats, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
