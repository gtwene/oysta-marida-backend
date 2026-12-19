# PART B: THE SEEDING SPECIFICATION

## 1. Mission and success criteria

Load the sample data from the supplied workbooks into the OYSTA database so the system has realistic content for development, demos and tests, **without ever corrupting the ledger, inventing values, or letting sample data be mistaken for real data**.

The seed is a success only if all of these hold:
1. Every source row is accounted for: loaded, rejected with a reason, or intentionally ignored with a reason. Zero silent drops, zero silent fixes.
2. Re-running the seed makes **zero** changes (idempotent).
3. `pnpm db:purge:sample` removes every sample row and leaves the database clean.
4. Our costing engine reproduces the workbooks' calculated costs to the tolerances in section 9.
5. Replaying the sample transactions through our posting service reproduces the workbook's stock on hand per item (section 9).
6. Production and any non-allowlisted database refuse to run the sample seed.

## 2. Absolute rules (read twice)

1. **Source files are read-only.** Never modify, re-save, recalculate or open-and-save the workbooks. Record the SHA-256 of each file in `ImportRun` and refuse to proceed if a file's hash changed since Phase 0.
2. **Read cached values** (what the workbook last calculated) with `exceljs`, and read formula text separately for audit and logic. Do not recalculate with LibreOffice or any engine and treat that as truth. The cached values are the **oracle**.
3. **Never insert ledger rows with SQL.** All stock events go through the real posting service. Never write `StockBalance` directly.
4. **Never invent a value.** Missing price, yield, unit or conversion stays missing and the record is flagged `UNCOSTED` or `NEEDS_REVIEW`. Never default a number to zero. Never guess a unit conversion.
5. **Never silently coerce.** Text like `GH 50.00` or `30 Cedis` in a price column is parsed by an explicit, documented rule or rejected into the review queue. Every transformation is logged in the row's provenance.
6. **Flag everything.** Every inserted row carries `isSample = true`, `importRunId`, `sourceFile`, `sourceSheet`, `sourceRow` and `legacyCode` where one exists.
7. **Idempotent by natural key.** Upsert on the natural keys in section 5. A second run must report 0 inserts, 0 updates, 0 deletes.
8. **Atomic per phase.** Each phase commits in one transaction (or one transaction per entity group) and rolls back entirely on any failure. Take and verify a database backup or snapshot before any committing phase.
9. **Database guard.** The sample seed runs only when `NODE_ENV` is not `production` **and** `SEED_ALLOW_SAMPLE=true` **and** the command includes `--confirm-db <database-name>` matching the connection. Otherwise exit non-zero.
10. **Dates are business dates.** The workbooks hold dates without times. Store them as `DATE` in Africa/Accra. Never convert them through UTC timestamps that could shift the day. For ledger `occurredAt`, use the business date at 12:00 Africa/Accra and mark it synthetic.
11. **Decimals.** Convert every numeric cell with `new Decimal(String(value))` and store at least 8 decimal places for unit costs. Do not "clean" floating-point noise such as `-0.010000000000000009`; compare with tolerance instead.
12. **Percentages are fractions** in the workbooks (0.33 = 33%, yield 0.65 = 65%). Store fractions.
13. **Stop and ask** when: any verified fact in section 3 does not hold, any count differs from section 3, any reference fails to resolve other than the cases listed in section 4, any oracle comparison exceeds tolerance, or a decision is needed that this document does not make.
14. **Do not touch real-world policy.** Imported targets, thresholds, prices and recipes are samples; imported recipes are never approved and imported costs are never certified.
15. When showing me changed files, give complete files, not diffs and not zip archives.

## 3. What the files contain (verified by inspection; re-verify in Phase 0)

### 3.1 Files

| File | Sheets | Role |
|---|---|---|
| `OYSTA Costing Engine.xlsx` | 18: Guide, Settings, Ingredients, Yield Test, Batch Recipes, Batch Lines, Recipe Lines, Menu Costing, Magajia Packs, Pot Control, Drinks - Bottled, Drinks - Wine, Drinks - Spirits, Catering Quote, Cabins Amenities, Menu Engineering, Planner, Ingredient Needs | Recipes, costing, units' pricing rules. Stated in its own Guide to hold **sample** prices, recipes and sales figures |
| `OYSTA Stock and Purchasing Control.xlsx` | 13: Guide, Settings, Stock Items, Order Sheet, Planner Import, GRN, Issues, Wastage, Stock Count, Daily Check, Stockout Log, Stockout Analysis, Unit GP Summary | Stock control and sample transactions (1 to 10 Dec 2026) |
| `Cash Items Stock excel  (1).xlsx` | 7: Cash Items Register, General Items, Proteins, Disposables, Breakfast Items, Detergents, Drinks | Flat price registers. No formulas, no codes |
| `Procurement list Comprehensives.xlsx` | 1: Sheet1 | Same registers as above in a side-by-side block layout, plus suppliers and comments. No formulas, no codes |
| `Hooch_Bar_Recipe_Book_2027_Garnish_Edition.pdf` | 40 pages | 26 cocktail and mocktail recipes. Marked "Training edition / Pending approval" |

### 3.2 Expected counts (rows with typed input)

- Ingredients: 88 (all codes unique)
- Yield Test: 6
- Batch Recipes: 14 (codes start `SR-`)
- Batch Lines: 109
- Recipe Lines: 208 (173 reference ingredients, 35 reference batches)
- Menu Costing: 51 dishes: MAG 16, TAY 13, SUY 6, HWK 5, PRZ 5, CAT 5, PCB 1
- Settings, unit table: 7 units: TAY, MAG, HWK, CAT, PRZ, SUY, PCB
- Settings, packaging table: 13 lines (rows 33 to 45)
- Magajia Packs, component lines: 18 lines across 4 packs
- Pot Control: 9
- Drinks: Bottled 8 / Wine 4 / Spirits 7
- Catering Quote: 4 dish lines (CAT-01, CAT-02, CAT-04, CAT-05) plus quote header and 3 event-cost lines
- Cabins Amenities: 10 amenity lines plus 4 parameters
- Planner: 51
- Menu Engineering (units sold typed): 45
- Stock Items: 96 (88 shared with Ingredients plus 8 `DR-` drinks)
- GRN: 71 (1 to 8 Dec 2026), all distinct reference numbers
- Issues: 991 typed rows, of which 989 valid and 2 invalid
- Wastage: 6
- Stock Count: 121: 96 on 30 Nov 2026 and 25 on 7 Dec 2026
- Stockout Log: 22
- Cash register data rows: General 75, Proteins 21, Disposables 23, Breakfast 8, Detergents 15, Drinks 70
- Procurement list: about 63 item rows in the main block plus 5 side blocks
- Hooch PDF: 26 recipes: M001 to M005 (mocktails), C001 to C021 (cocktails)

## 6. Phases (stop at the end of every phase)

- Phase 0: Inspect, read only. No database writes.
- Phase 1: Staging and dry run. Writes only to staging tables.
- Phase 2: Commit masters (sample).
- Phase 3: Commit recipes, products and pricing (sample).
- Phase 4: Demo transactions through the posting service.
- Phase 5: Registers and Hooch fixture. Staging and review only.
- Phase 6: Proof of safety.
