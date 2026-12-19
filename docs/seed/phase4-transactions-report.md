# Phase 4 — Demo Transactions & Stock On Hand Verification

- **Target DB:** `oysta_marida_database`
- **ImportRun ID:** `9bfd79d1-0d74-4ecb-9bfa-887fbbd73321`
- **Rejected Issues:** 2 (rows 995–996: incomplete / after as-at date 2026-12-08)

| Transaction Type | Posted | Skipped (Idempotent) |
|---|---|---|
| Opening Counts (2026-11-30) | 0 | 96 |
| GRN Receipts | 0 | 71 |
| Store Issues | 0 | 989 |
| Wastage | 0 | 6 |
| Stock Count Adjustments (2026-12-07) | 0 | 25 |
| Stockout Incidents | 0 | 22 |

## Stock On Hand Oracle Check (96 / 96 within 0.01)
All 96 items match `Stock Items` STOCK ON HAND within 0.01.
