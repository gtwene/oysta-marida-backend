# Phase 5 — Registers & Hooch PDF Staging Report

- **Target DB:** `oysta_marida_database`
- **ImportRun ID:** `72cd8bbd-116e-4984-8928-6db6d76beb2b` (status: `STAGED` — review only, zero master writes)

## Cash Items Register Counts
- General Items: 75 rows
- Proteins: 21 rows
- Disposables: 23 rows
- Breakfast Items: 8 rows
- Detergents: 15 rows
- Drinks: 70 rows
- Summary discrepancies noted: Detergents (13 listed in summary vs 15 found), Drinks (71 listed in summary vs 70 found)

## Staging Summary
- Total Register + Procurement Rows: **336** (Cash: 212, Procurement: 124)
- Clean (`VALID`): **149**
- Flagged (`REVIEW_NEEDED`): **187** (cross-register PACK_CONFLICT pairs: 43)
- Newly staged in DB this run: **0**

## Hooch Bar Recipe Book (PDF Fixture)
- Extracted **26 / 26** recipes (M001–M005 Mocktails, C001–C021 Cocktails)
- Status: `PENDING_APPROVAL` (saved to `docs/seed/hooch-recipes-fixture.json`, not auto-approved)
