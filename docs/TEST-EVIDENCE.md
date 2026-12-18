# OYSTA-Marida Platform — Acceptance Test Evidence (`docs/TEST-EVIDENCE.md`)

| Test ID | Scenario | Input | Expected | Actual | Status | Verified Date |
|---|---|---|---|---|---|---|
| T01 | Unit conversion & recipe costing | 25 kg bag @ GHS 450; 10 kg goat @ GHS 900 -> 6.5 kg cooked | GHS 0.018/g (GHS 2.70/150g); GHS 20.77/150g; cycle rejected | Exact match (`money.test.ts`, `costing.test.ts`) | **PASS** | 2026-12-18 |
| T02 | PO & release gate | Approved PO without Finance clearance | Release blocked (`MISSING_APPROVAL`) | Blocked (`purchasing.test.ts`) | **PASS** | 2026-12-18 |
| T03 | Transfer & blinded count delta | 100 kg Central -> 15 Tayiba; count 75 vs 78 @ GHS 18 | 85 / 15 / 100 consolidated; -3 kg / -GHS 54 | Exact match (`inventory.test.ts`, `counts.test.ts`) | **PASS** | 2026-12-18 |
| T04 | Reservations & availability | 30 kg usable, 25 reserved, 20 demand | Free 5, shortage 15 | Exact match (`availability.test.ts`) | **PASS** | 2026-12-18 |
| T05 | Historical price & frozen cost | 10 sold @ GHS 75 net, frozen cost GHS 30 | Standard GP GHS 450; uncosted flagged | Exact match (`sales.test.ts`) | **PASS** | 2026-12-18 |
| T06 | Magajia pack & Hooch bar ml control | Pack 16.60/24; 750 ml @ 460 (30 ml, 0% & 4% loss) | GP 7.40 (30.83%); 25 shots @ 18.40; 24 shots @ 19.17 | Exact match (`sales.test.ts`, `r3.test.ts`) | **PASS** | 2026-12-18 |
| T07 | Actual COGS & locked period | Open 1000 + Rec 800 + In 100 - Out 200 - Close 700 | Actual COGS 1,000; GP 600 (37.50%); Var 100; locked rejected | Exact match (`r3.test.ts`) | **PASS** | 2026-12-18 |
| T08 | Offline retry & outlet RBAC isolation | UUIDv7 retry; Tayiba user -> Hooch | Unique `requestId`; 403 Forbidden | Exact match (`sync.test.ts`, `auth.test.ts`) | **PASS** | 2026-12-18 |
| T09 | Catering & Cabins | 250 heads @ 50, cost 30, direct 600; 10 nights / 12 guests | Catering contrib 4,400 (35.20%); Cabins 22.80/night | Exact match (`r3.test.ts`) | **PASS** | 2026-12-18 |
| CR1 | Credit invoice & partial payment | GHS 1,000 due 31 Jan, GHS 400 paid | GHS 600 outstanding; ageing updates after due date | Exact match (`r3.test.ts`) | **PASS** | 2026-12-18 |
| Excel Oracle | 51 Menu Costing items | `OYSTA Costing Engine.xlsx` (`Menu Costing`) | Match `totalCost` & `gpPerPortion` to GHS 0.01 | 51/51 matched (`oracle.test.ts`) | **PASS** | 2026-12-18 |
| A01–A14 | Lot hold, negative stock, unmapped POS, open bottles, load | Acceptance suite + 3,000-row load check | All pass (< 100ms for 3,000 evaluations) | Passed (`acceptance.test.ts`) | **PASS** | 2026-12-18 |
