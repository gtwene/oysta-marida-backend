# OYSTA-Marida Platform — Decision Log (`docs/DECISIONS.md`)

> **Note on source documents:** `OYSTA_Traceability_Estimate_and_Questions.xlsx` and the Technical Proposal were not included in `Dr. Albert Projects.zip`. This decision log has been populated from **Brief 1** (`OYSTA_App_Development_Brief_2027.docx`, §25 & inline policy notes), **Brief 2** (`OYSTA-Marida Back-of-House Platform Developer Concept and Briefing Notes.docx`, Open Questions #1–15), and `AGENTS.md`. Once `OYSTA_Traceability_Estimate_and_Questions.xlsx` is provided, its `Questions` sheet IDs will be cross-referenced here.

Status values: `Open` | `Confirmed` | `Deferred`

---

## Summary of R1a Blocking Questions

The following open decisions directly affect R1a schema, workflows, or pilot configuration. **Defaults are applied** so R1a development can proceed, and all are implemented as configurable data/settings rather than hard-coded rules:

| ID | Decision | Proposed Default Applied | Owner | Blocks R1a? |
|---|---|---|---|---|
| **DEC-001** | Hooch Bar business unit structure (own unit vs under Tayiba) | Model Hooch (`HOOCH`) as its own `Outlet` with optional parent/rollup to Tayiba (`TAY`) | CEO / GM Ops | **Yes (Pilot structure)** — safe default applied |
| **DEC-002** | Central Store vs unit-level stock holding & counts | Central Store (`CENTRAL`) + distinct unit/sub-locations (`Location`); stock held and counted per location | Operations / Stores | **Yes (R1a ledger grain)** — safe default applied |
| **DEC-003** | Stock valuation method (Moving Weighted Average vs Latest Price) | Moving Weighted Average Cost (MWAC) per location, configurable via `ValuationPolicy` | Finance | **Yes (R1a ledger valuation)** — safe default applied |
| **DEC-004** | Approval thresholds & approver roles | Configurable `ApprovalRule` table with Brief 2 defaults (e.g. count variance >2% or >GHS 200 → COO/Finance; wastage >GHS 300 → COO) | CEO / Finance | **Yes (R1a count/adjustment approvals)** — safe default applied |
| **DEC-005** | Offline vs online-first for stock-deducting operations | Append-only movements (GRN, counts, stockouts) queued offline with `requestId`; live-balance transfers/issues show `PENDING` offline and validate atomically on sync (conflict queue on failure) | Operations / Tech | **Yes (R1a tablet sync)** — safe default applied |
| **DEC-006** | Number of tablets, locations, and connectivity/power backup at pilot sites | Target 15–20 Android tablets (~10"), 1+ day offline capability, 5-min sync on reconnect | OYSTA-Marida IT / Ops | **Yes (R1a pilot rollout)** |
| **DEC-007** | Day-to-day master data owner (Costing Administrator) | Assign dedicated Costing Administrator role for item/unit/supplier/conversion governance | CEO / COO | **Yes (R1a cutover & seeding)** |

---

## Full Decision Register

### A. Architecture, Scope & Structure

| ID | Question / Topic | Source | Proposed Default Applied | Owner | Status | R1a Impact |
|---|---|---|---|---|---|---|
| **DEC-001** | Is Hooch Bar & Cocktails its own business unit or a sub-unit/bar under Tayiba? (Brief 1 lists 8 units; Brief 2 lists 7 units with bar under Tayiba.) | AGENTS.md §1, Brief 1 §3, Brief 2 | Model `HOOCH` as its own `Outlet` with an optional `parentOutletId` pointing to `TAY` so reports can view Hooch standalone or rolled up under Tayiba. | CEO / GM Ops | Open | R1a master data |
| **DEC-002** | One central store issuing to units, or stock also held and counted at each unit? | Brief 2 Q2, Brief 1 §3 | Support both: `CENTRAL` store + per-outlet `Location` records (unit store, bar, kitchen, cold room). Transfers move stock between locations; consolidated reports net transfers to zero. | Operations | Open | R1a ledger |
| **DEC-008** | Build custom vs configure an existing ERP (e.g., Odoo)? | Brief 2 Q1 | Custom TypeScript monorepo (Express + Prisma/Postgres + Next.js web + Next.js offline PWA) per `AGENTS.md` §4 to guarantee immutable ledger, exact Decimal math, and offline-first tablet UX. | OYSTA-Marida / Tech | Open (Defaulted by AGENTS.md) | None |
| **DEC-009** | Hosting preference (local vs international cloud), budget, and support SLA | Brief 2 Q14, Brief 1 §22 | Cloud PostgreSQL 16 + S3-compatible object storage + Node.js containers; Ghana Data Protection Act (Act 843) compliance; daily encrypted backups. | OYSTA-Marida / Tech | Open | R1a staging |
| **DEC-010** | Recovery Point Objective (RPO) and Recovery Time Objective (RTO) | Brief 1 §22 vs Brief 2 NFRs | Brief 1 wins: RPO ≤ 24 hours, RTO ≤ 4 hours (Brief 2 states restore within 24 hours). | OYSTA-Marida IT | Open | R4 runbook |
| **DEC-011** | Platform sizing baseline (7 vs 8 outlets; 500 items / 300 menu items vs 1,500+ codes) | Brief 1 §22 vs Brief 2 NFRs | Brief 1 wins: design and load-test for 8 outlets + Central Stores, 20+ concurrent sessions, 1,500+ item/product codes, 50,000+ annual sales rows, tested at 2–3× volume. | Tech | Open | R4 load test |

### B. Finance, Valuation, Tax & Payables

| ID | Question / Topic | Source | Proposed Default Applied | Owner | Status | R1a Impact |
|---|---|---|---|---|---|---|
| **DEC-003** | Stock valuation method: moving weighted average cost (MWAC) or latest price? | Brief 2 Q6, Brief 1 §9 | Moving Weighted Average Cost (MWAC) per item/location, implemented via configurable `ValuationPolicy` setting. Standard cost is never silently overwritten on receipt. | Finance | Open | R1a ledger |
| **DEC-012** | Are menu prices tax-inclusive or tax-exclusive, and which taxes/levies apply by unit? | Brief 2 Q5, Brief 1 §7 | Effective-dated `TaxRule` table per outlet/category with `isInclusive` flag; default 0% placeholder until Finance supplies 2027 Ghana VAT/NHIL/GETFund/COVID/Tourism levy rules. Never hard-coded. | Finance | Open | R1b/R2 |
| **DEC-013** | Recoverable purchase tax, freight, and discount allocation into inventory cost | Brief 1 §7, §25 | Recoverable purchase tax excluded from inventory cost; non-recoverable tax and allocable freight configurable per receipt/invoice line. | Finance | Open | R1b/R3 |
| **DEC-014** | Due-date basis for supplier credit invoices (invoice date, receipt date, or contract) and credit limits | Brief 1 §8.2, §25 | Configurable `dueDateBasis` (`INVOICE_DATE` \| `RECEIPT_DATE` \| `EXPLICIT`) on `Supplier` / `SupplierInvoice`; default `INVOICE_DATE` + `creditDays`. | Finance | Open | R3 |
| **DEC-015** | Ageing buckets for supplier payables | AGENTS.md §6.4, Brief 1 §8.2 | Configurable buckets; default: `Current`, `1–30`, `31–60`, `61–90`, `>90` days overdue. | Finance | Open | R3 |
| **DEC-016** | Which accounting software is used, and what journal/CSV/API exports are required? | Brief 2 Q8, Brief 1 §2 | Provide documented CSV/JSON journal export interface (purchases, COGS, sales, payables) in R3/R4. | Finance | Open | R3/R4 |
| **DEC-017** | Corporate catering: are clients invoiced on credit, and is debtor tracking needed here or in accounting? | Brief 2 Q13 | Track order-level net revenue, deposits/status, and exportable invoice reference; full AR debtor ledger out of scope unless Finance confirms. | Finance | Open | R3 |

### C. Approvals, Security & Offline Rules

| ID | Question / Topic | Source | Proposed Default Applied | Owner | Status | R1a Impact |
|---|---|---|---|---|---|---|
| **DEC-004** | Approval monetary limits and designated approver roles | Brief 2 Q11, Brief 1 §4 | Configurable `ApprovalRule` table. Placeholders: PO > GHS 5,000 (COO), > GHS 20,000 (CEO); Market cash buy > GHS 1,000 or no receipt (COO); Count variance > 2% or > GHS 200 (COO/Finance); Wastage > GHS 300 (COO). | CEO / Finance | Open | R1a approvals |
| **DEC-005** | Offline handling for stock transfers/issues and live-balance checks | AGENTS.md §7, Brief 1 §22 | Receiving, blinded counts, and stockout logs queue offline with `requestId`. Transfers/issues queued offline show `PENDING` until server validates live balance atomically; rejected items enter supervisor conflict queue. | Operations / Tech | Open | R1a sync |
| **DEC-006** | Tablet hardware count, placement, and site internet/power backup | Brief 2 Q9 | 15–20 Android tablets (~10") in kiosk PWA mode; encrypted local IndexedDB (WebCrypto AES-GCM); PIN switching per user. | OYSTA-Marida IT | Open | R1a pilot |
| **DEC-018** | Second-factor authentication (2FA) provider for Admin and Finance web roles | AGENTS.md §4 | Design pluggable 2FA hook in `auth` module (TOTP/authenticator app default, SMS/email optional); provider TBD. | OYSTA-Marida IT | Open | R1a/R4 |

### D. Operations, Recipes, Planning & Outlets

| ID | Question / Topic | Source | Proposed Default Applied | Owner | Status | R1a Impact |
|---|---|---|---|---|---|---|
| **DEC-007** | Who owns master data day-to-day (Costing Administrator)? | Brief 2 Q15 | Dedicated `COSTING_ADMIN` role with audit logging on all master changes. | OYSTA-Marida | Open | R1a onboarding |
| **DEC-019** | Is there a central kitchen producing batches for several units? | Brief 2 Q10 | Model `CENTRAL_KITCHEN` as a `Location` type; support stocked intermediate batches in R2 (`ProductionBatch`). | Operations / Head Chef | Open | R2 |
| **DEC-020** | Which units have a POS today, and which system? | Brief 2 Q3, Brief 1 §13 | Manual daily item-level POS report entry for all outlets at launch; documented API/CSV import contract for future POS integration. | OYSTA-Marida | Open | R2 |
| **DEC-021** | How will Magajia sales be captured (per pack with components, or packs + pot counts)? | Brief 2 Q4, Brief 1 §14 | Support both modes per sales report (`PACK_LEVEL` or `COMPONENT_LEVEL`, never both on the same report) + daily pot control. | Operations / Magajia | Open | R2 |
| **DEC-022** | Is the Hot Wok online ordering platform built by the same developer / can it share the menu master? | Brief 2 Q7 | Provide versioned API endpoints for menu sync and item-level sales ingestion (`HWK` channel). | OYSTA-Marida / Tech | Open | R2 |
| **DEC-023** | Premier Cabins: where do bookings live, and can occupancy be imported? | Brief 2 Q12, Brief 1 §17 | Manual daily entry of occupied room-nights and breakfast guest counts + CSV import endpoint; no PMS replacement. | Operations / Cabins | Open | R3 |
| **DEC-024** | Reservation priority order when stock is constrained | AGENTS.md §6.6, Brief 1 §11 | Configurable priority: `CONFIRMED_CATERING` (1) → `FORECAST_OUTLET` by outlet/date (2). | Operations | Open | R2 |
| **DEC-025** | Trailing days for average daily usage & variance thresholds | Brief 2 §3.6 & §4.4 | Configurable settings: 28 trailing operating days for daily usage; GRN price variance > 5%; Cost gap WATCH > 1.5 pts, INVESTIGATE > 3.0 pts; Pot yield flag < 95%. | Operations / Finance | Open | R1b/R2 |
