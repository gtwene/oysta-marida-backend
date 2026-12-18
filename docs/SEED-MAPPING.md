# OYSTA-Marida Platform — Workbook Seed & Import Mapping (`docs/SEED-MAPPING.md`)

> **Rules (AGENTS.md §6.11):**
> - All workbook-derived records in development/staging carry `isSample = true` and an `importRunId`. Production never runs `pnpm db:seed:sample`.
> - Every row enters `ImportStagingRow` first, is validated row-by-row, and never silently dropped or auto-corrected.
> - **Blank template rows:** Sheets like `GRN` (2,995 rows), `Issues` (4,995 rows), `Wastage` (995 rows), `Stockout Log` (995 rows), `Batch Lines` (496 rows), and `Recipe Lines` (796 rows) contain Excel formulas pre-filled down to row 1,000–5,000. A row is treated as **empty/skipped** if all non-formula input columns are blank.
> - **Opening stock:** Never imported from sample workbooks. Production cutover imports opening balances once from a signed physical count.

---

## 1. Workbook-by-Workbook Sheet Mapping

### 1.1 `OYSTA Costing Engine.xlsx` (18 sheets)

| Sheet | Header Row | Layout Notes | Target Entity / Role | Mode / Notes |
|---|---|---|---|---|
| `Guide` | N/A | Instructions & sample disclaimer | Not imported | Documentation only |
| `Settings` | Row 3 | Key-value + unit table (outlets, pricing method, target %, min margin, packaging) | `Outlet`, `PackagingRule` | Sample/reference defaults |
| `Ingredients` | Row 4 | Item master + purchase unit + pack size + base unit + price + yield % | `Item`, `PackConversion`, `CostVersion` (R1b), `YieldRecord` (R1b) | Costs enter as unverified `CostVersion` |
| `Yield Test` | Row 5 | As-purchased weight, trim loss, cooking loss, yield % | `YieldRecord` (R1b) | Dated yield measurements |
| `Batch Recipes` | Row 4 | Sub-recipe headers (code, name, yield, unit) | `Recipe` + `RecipeVersion` (R1b) | Status `DRAFT_SAMPLE` |
| `Batch Lines` | Row 4 | Sub-recipe ingredient lines (496 rows incl. formula-only templates) | `RecipeLine` (R1b) | Skip rows where `Batch code` & `Ingredient code` are blank |
| `Recipe Lines` | Row 4 | Dish recipe lines (796 rows incl. formula-only templates) | `RecipeLine` (R1b) | Skip rows where `Dish code` & `Ingredient` are blank |
| `Menu Costing` | Row 4 | 51 sample dishes with selling price & formula-computed cost/GP | `Product`, `ProductVariant`, `ProductPriceVersion` + **Oracle Fixture** | Cost/GP columns → `tests/fixtures/excel-oracle/` |
| `Magajia Packs` | Row 3 + table | Top block: min margin (GHS 12), pack cost (GHS 2.10); table below | `MagajiaComponent`, `MagajiaPack` (R2) + **Oracle Fixture** | Pack vs component rule explicit |
| `Pot Control` | Row 5 | Date, unit, batch, batches cooked, portion size, expected vs sold | `PotRecord` (R2) | Sample seed only |
| `Drinks - Bottled` | Row 5 | Case size, case cost, breakage allowance, selling price | `Item`, `PackConversion`, `Product` (R1b/R3) + **Oracle** | Breakage allowance configurable |
| `Drinks - Wine` | Row 5 | Bottle ml, glass pour ml, wastage %, bottle & glass prices | `Item`, `HoochPourRule`, `Product` (R1b/R3) + **Oracle** | ml-level control |
| `Drinks - Spirits` | Row 5 | Bottle ml, shot pour ml, spillage %, shot price | `Item`, `HoochPourRule`, `Product` (R1b/R3) + **Oracle** | ml-level control |
| `Catering Quote` | Row 6 + table | Top block: headcount (150), event costs; menu lines below | `CateringQuote` template (R3) + **Oracle Fixture** | Reference only |
| `Cabins Amenities` | Row 6 + table | Top block: avg guests/room (1.5); room amenity lines below | `CabinAmenityPolicy` (R3) + **Oracle Fixture** | Reference only |
| `Menu Engineering` | Row 5 | Units sold, mix %, classification (Star/Plowhorse/Puzzle/Dog) | **Not imported** → **Oracle Fixture** | Tests R2 menu engineering engine |
| `Planner` | Row 6 | Avg daily portions, extra portions, planned portions | **Not imported** → **Oracle Fixture** | Tests R2 demand planner |
| `Ingredient Needs` | Row 3 + table | Plan days (7), Cabins room-nights (33.6), exploded raw needs | **Not imported** → **Oracle Fixture** | Tests R2 BOM explosion |

### 1.2 `OYSTA Stock and Purchasing Control.xlsx` (13 sheets)

| Sheet | Header Row | Layout Notes | Target Entity / Role | Mode / Notes |
|---|---|---|---|---|
| `Guide` | N/A | Daily & weekly routine SOP | Not imported | Reference only |
| `Settings` | Row 6 | Safety days (2), cover days, variance thresholds | `ItemLocationPolicy` defaults / settings | Configurable defaults |
| `Stock Items` | Row 5 | 195 items: stock/purchase units, pack factor, critical flag, supplier | `Item`, `PackConversion`, `Supplier`, `ItemLocationPolicy` | R1a sample seed |
| `Order Sheet` | Row 5 | Formula-driven reorder recommendations (96 rows) | **Oracle Fixture** (R1b) + sample `ReorderProposal` | Tests R1b replenishment engine |
| `Planner Import` | Row 6 | Item code + planned qty (87 rows) | Sample `DemandLine` / **Oracle Fixture** | Input to `Order Sheet` |
| `GRN` | Row 5 | 2,995 rows (mostly blank formula templates) | Sample `GoodsReceipt` (R1a) | Posted through `receiving` service |
| `Issues` | Row 5 | 4,995 rows (mostly blank formula templates) | Sample `Transfer` (`STORE_ISSUE`, R1a) | Posted through `inventory` service |
| `Wastage` | Row 5 | 995 rows (mostly blank formula templates) | Sample `WasteEvent` (R1b) | Posted through `waste` service |
| `Stock Count` | Row 5 | 121 rows (blinded count vs expected, variance) | Sample `StockCount` (R1a) | Posted through `counts` service |
| `Daily Check` | Row 3 + table | Header date/officer + critical items availability table | Sample daily check (R1a) | R1a sample seed |
| `Stockout Log` | Row 5 | 995 rows (mostly blank formula templates) | Sample `StockoutIncident` (R1a) | Imported as incident log |
| `Stockout Analysis` | Row 3 + table | Derived summary by reason/unit | **Not imported** → **Oracle Fixture** | Tests R2 stockout analytics |
| `Unit GP Summary` | Row 3 + table | Derived GP by unit | **Not imported** → **Oracle Fixture** | Tests R2/R3 GP reporting |

### 1.3 `Cash Items Stock excel  (1).xlsx` (7 sheets)
- `Cash Items Register` (index sheet, not imported).
- `General Items` (75 rows), `Proteins` (21 rows), `Disposables` (23 rows), `Breakfast Items` (8 rows), `Detergents` (15 rows), `Drinks` (70 rows): Header at Row 4. Columns: `Item`, `Pack / Measure`, `Price (GH₵)`, and optional `Issued`.
- **Target:** `Item`, `PackConversion`, `SupplierItem` (under generic `MARKET-CASH` supplier), and unverified `CostVersion`.
- **Critical rule:** `Issued` column is **sample issue quantity only — NEVER opening stock**.

### 1.4 `Procurement list Comprehensives.xlsx` (1 sheet)
- `Sheet1` (Header Row 1, 27 columns, 63 rows): Contains **multiple horizontal side-by-side category blocks** (e.g. cols A–F: general items; cols G–J: `PROTIENS`; plus additional blocks to col AA).
- **Importer rule:** Split horizontally by detecting repeating header blocks (`Item`/`PROTIENS`/etc. + `Measure` + `Price`) before staging each row with its block category.

### 1.5 `Hooch_Bar_Recipe_Book_2027_Garnish_Edition.pdf`
- Contains 26 cocktail and mocktail recipes with garnish specifications.
- **Pipeline:** Extract to `apps/api/prisma/seed/hooch-recipes.fixture.json`, review unit/garnish mappings, and seed as `DRAFT_SAMPLE` `RecipeVersion` records in R1b/R3 (garnishes as optional `RecipeLine`s).

---

## 2. Pack-Description Parsing Rules

Free-text `Pack / Measure` strings are parsed deterministically into `{ baseUnit, baseUnitsPerPack, packName }`:

| Pattern / Regex | Example | Parsed `baseUnit` | `baseUnitsPerPack` |
|---|---|---|---|
| `^(\d+(?:\.\d+)?)\s*kg\b` | `25kg bag`, `5 kg` | `G` | `N * 1000` |
| `^(\d+(?:\.\d+)?)\s*g\b` | `500g pack`, `250 g` | `G` | `N` |
| `^(\d+(?:\.\d+)?)\s*(?:l|ltr|litre|liter)s?\b` | `1.5L bottle`, `5L gallon` | `ML` | `N * 1000` |
| `^(\d+(?:\.\d+)?)\s*ml\b` | `750ml bottle`, `330 ml` | `ML` | `N` |
| `(?:crate|pack|box|carton|case|tray|dozen)\s*(?:of\s*)?(\d+)` | `crate of 30`, `box 24` | `PIECE` | `N` (or `12` for `dozen`) |
| `^(?:piece|pc|pcs|unit|bottle|can|roll|loaf|bunch)$` | `piece`, `roll` | `PIECE` | `1` |
| **Unmatched / Ambiguous** | `bag`, `olonka`, `tin`, `bucket`, `rubber`, `bundle` | **`REVIEW_NEEDED`** | **Sent to Review Queue (never guessed)** |

---

## 3. De-Duplication Rules Across Item Registers

1. **Natural Key:** `code` (when present in `Costing Engine` / `Stock Items`).
2. **Normalized Name Key (for `Cash Items` & `Procurement list`):** `lowercase(trim(collapse_whitespace(name)))` + `category` + `baseUnit`.
3. **Exact Match:** Upserts into the existing `Item` and attaches a new `PackConversion` / `SupplierItem` if the pack differs.
4. **Near-Match (Levenshtein distance ≤ 2 or token overlap ≥ 80%):** Flagged `REVIEW_NEEDED` in `ImportStagingRow` with candidate `Item` IDs for human merge/keep decision.
5. **Cross-Outlet Rule:** Never merge items across outlets where brand or specification differs (e.g., `Chicken` for Tayiba vs `Chicken` for Suya if specs differ).

---

## 4. Expected Review Queue Items

Based on workbook inspection, the following will land in `ImportStagingRow` with `validationStatus = REVIEW_NEEDED`:
- **Ambiguous local measures:** `olonka`, `bucket`, `paint rubber`, `small bag`, `bunch`, `tin` without explicit gram/ml/piece weight.
- **Cross-sheet duplicates:** Items appearing in both `Cash Items Stock` and `Procurement list Comprehensives` with slightly different spelling or pack prices.
- **Unmapped suppliers / missing codes:** Cash items without a `Code` column or with blank `Supplier`.
- **Unit mismatches:** Recipes referencing an ingredient in `ml` when the `Ingredients` master is in `g` (requires explicit `densityGPerMl` or yield test).
