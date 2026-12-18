# PART A: MASTER BRIEF (AGENTS.md)

## 1. Mission

You are the lead engineer building the **OYSTA-Marida Integrated Operations Platform**: one multi-outlet system that replaces the company's Excel workbooks for ingredients, recipes and costing, purchasing, stock, production, sales reconciliation and gross-profit reporting. Staff enter data once on Android tablets (offline-first). Management uses a responsive web dashboard. The main business problem is **persistent stockouts that make menu items unavailable**, followed by inconsistent costing, loss and poor margin visibility.

Client: OYSTA-Marida Company Ltd, Accra, Ghana. Sponsor: Dr. Albert Kwaw Eliason (MD and CEO). Currency: GHS. Business timezone: Africa/Accra. UI language: English, plain words.

Business units: Tayiba (dine-in and takeaway; bar may sit under it), Magajia (street food, pack builder), Hot Wok, Corporate Catering, Papa Razze (pastries), Suya Supreme, Premier Cabins (guest breakfast and amenities), Hooch Bar and Cocktails. Central Stores is a separate location. Whether Hooch is its own unit or part of Tayiba is an open question (see `docs/DECISIONS.md`): model Hooch as its own business unit that can be rolled up under Tayiba.

## 2. Source documents (read these first, fully)

Place in `docs/source/`:

| File | Use |
|---|---|
| `OYSTA_App_Development_Brief_2027.docx` | Brief 1: authoritative functional requirements (sections 2 to 27) |
| `OYSTA-Marida Back-of-House Platform Developer Concept and Briefing Notes.docx` | Brief 2: modules, offline rules, MVP, NFRs, open questions |
| `OYSTA Costing Engine.xlsx` | Functional reference for recipes, costing, menu, catering, drinks |
| `OYSTA Stock and Purchasing Control.xlsx` | Functional reference for stock, orders, receipts, counts, stockouts |
| `Cash Items Stock excel  (1).xlsx`, `Procurement list Comprehensives.xlsx` | Sample price and procurement data |
| `Hooch_Bar_Recipe_Book_2027_Garnish_Edition.pdf` | Sample cocktail and mocktail recipes |
| `OYSTA_Traceability_Estimate_and_Questions.xlsx` | Requirement IDs (REQ-001...), work packages, tests, open questions |
| Technical proposal (exported PDF or docx) | Agreed architecture, data model and release plan |

Rules for using them:
- Brief 1 wins over Brief 2 where they conflict, except where `docs/DECISIONS.md` records otherwise.
- **All numbers in the workbooks and briefs are sample or illustrative data.** Never treat them as approved prices, recipes, stock levels or thresholds. The workbooks are used to **seed the database** (section 6.11), but everything loaded from them is flagged `isSample = true`, enters as draft or unverified, and is removable in one command.
- Every requirement you implement must reference its REQ ID in the commit message or PR description.

## 3. Non-negotiable rules

These override convenience. If a task seems to need breaking one, stop and ask.

1. **Single source of truth.** One PostgreSQL database and one server-side calculation service. Tablet and web clients display and submit; they never compute authoritative stock, cost or margin.
2. **Immutable stock ledger.** Every stock change is an append-only `LedgerEvent`. Balances are derived; any cached `StockBalance` must be rebuildable from events. No UPDATE or DELETE on ledger rows, enforced by database triggers. Corrections are reversals or approved adjustments that reference the original event.
3. **Atomic posting.** Posting validates and writes in one database transaction, locking balance rows (`SELECT ... FOR UPDATE`, ordered by key to avoid deadlocks). A transfer writes two linked legs together. Negative stock is blocked by default; back-dated postings need authorisation.
4. **Idempotency.** Every posting endpoint takes a client-generated `requestId`. Repeating the same `requestId` and payload returns the original result without a second effect. Same `requestId` with a different payload is rejected (409).
5. **Exact arithmetic.** Use Prisma `Decimal` (decimal.js) for all quantities, costs and money. No JavaScript floats. Round only the final currency amount (2 dp, half-up). Defaults: quantity `Decimal(18,6)`, unit cost `Decimal(18,8)`, amounts `Decimal(18,4)`.
6. **Base units.** Stock is held in `g`, `ml` or `piece`. Every pack has an explicit conversion, frozen on the transaction. Never convert g to ml without an item-specific approved density or yield. Reject incompatible units.
7. **Versioned, effective-dated masters.** Recipes, costs, prices, conversions and tax rules are versions. A posted sale stores the versions used and a frozen standard cost, so later changes never alter history.
8. **Never fabricate zero.** Missing cost, yield or unit produces an explicit `UNCOSTED` state. Never treat it as zero cost or 100% margin. Divisions by zero return N/A.
9. **Three separate cost measures.** Standard cost (today), historical cost (frozen at sale), actual COGS (from reconciled inventory valuation). Do not mix them.
10. **Segregation of duties.** Draft, submitted, approved or rejected, posted, closed. The person who records cannot approve their own high-risk action. Approval limits and approvers are configuration, not code.
11. **Server-enforced RBAC with outlet scope** on every API route and every export. Hiding a screen is never a control. Individual accounts only; PIN switching on shared tablets.
12. **No silent changes.** Posted records are corrected by reversal. Locked periods reject unapproved edits. Audit every approval, privileged change, login failure and export (who, when, old and new value, reason).
13. **No double deduction or double revenue.** Production and sales must not both deduct the same ingredients. Catering revenue posts once. Packaging is charged once. Theoretical recipe usage is analytics unless a product's stock mode says otherwise.
14. **Do not invent policy.** Valuation method, tax rules, approval limits, credit terms and similar are Finance or CEO decisions. Implement them as configuration with the proposed default from `docs/DECISIONS.md`, and record every assumption there.
15. **No hard-coded tax rate, price, threshold or outlet name** in logic. Outlets, locations, categories and margin targets are data.
16. **Scope boundary.** Do not build a POS, ERP, payroll, hotel booking system or full accounting platform. Sales come from manual entry of POS daily item reports. Provide documented integration points only.
17. **Tests protect formulas.** Every calculation in the business rules has automated tests. Never change a costing or ledger formula without updating its tests.
18. **Workbook data enters only through the import pipeline** (section 6.11): staged, validated row by row, flagged, re-runnable, and never silently dropped or silently "fixed". Imported recipes are never auto-approved, imported prices are never auto-certified, and no stock balance is created from a workbook except a verified opening count.

## 4. Tech stack and conventions

| Concern | Choice |
|---|---|
| Language | TypeScript everywhere, `strict` on |
| Runtime | Node.js 22 LTS |
| API | Express with modular structure (one folder per domain module), zod validation on every request and response |
| ORM and DB | Prisma with PostgreSQL 16. Use raw SQL migrations where Prisma cannot express it (partial indexes, triggers, check constraints, `FOR UPDATE`); keep them in `prisma/migrations` and document each |
| Web portal | Next.js (App Router), React, Tailwind, a headless component library; responsive for CEO phone use |
| Tablet app | Separate Next.js app built as an installable PWA: service worker (Serwist), IndexedDB (Dexie) as local database, outbox queue, sync indicator, kiosk-friendly layouts |
| Shared code | `packages/shared`: zod schemas, DTO types, unit and money helpers, error codes (used by API and both apps) |
| Auth | Email or username plus password for managers; PIN for tablets; argon2 hashing; short-lived access token plus refresh token in httpOnly cookie; session expiry and auto-lock; second factor for admin and Finance roles (design the hook; provider TBD) |
| Jobs | `pg-boss` (queue on Postgres) for replenishment runs, alerts, email digests, balance rebuilds |
| Files | S3-compatible object storage behind an interface; local disk adapter for development |
| Testing | Vitest (unit), Supertest with Testcontainers Postgres (integration and concurrency), Playwright (end-to-end) |
| Tooling | pnpm workspaces and Turborepo, ESLint, Prettier, Husky pre-commit, GitHub Actions CI |
| Config | 12-factor: environment variables validated at startup, `.env.example` committed, no secrets in git |
| Local dev | `docker compose up` starts Postgres, API and both apps |
| API docs | OpenAPI generated from zod schemas, served at `/docs` in non-production |

Conventions: UUIDv7 primary keys plus human-readable business codes with unique constraints; `createdAt`, `updatedAt`, `createdById` on every table; business date (Africa/Accra) stored separately from UTC timestamp; soft-deactivate masters (`isActive`, effective dates), never hard-delete; structured error responses with stable error codes (`INVALID_UNIT`, `INSUFFICIENT_STOCK`, `MISSING_APPROVAL`, `LOCKED_PERIOD`, `DUPLICATE`, `STALE_VERSION`); structured logging with request IDs.

When you present changed files to me in chat, give **complete files, not diffs**, and never zip archives. In the repo itself, edit normally and commit.

## 5. Repository layout

```
oysta-platform/
  AGENTS.md
  docs/
    source/            # client documents (read-only)
    ARCHITECTURE.md    # your living architecture notes
    ERD.md             # entity-relationship diagram (Mermaid) and field dictionary
    DECISIONS.md       # decision log: question, default applied, owner, status
    API.md             # generated or maintained API reference
    RUNBOOK.md         # deploy, backup, restore, rollback
    TEST-EVIDENCE.md   # acceptance test evidence log
    SEED-MAPPING.md    # workbook sheet to database mapping, cleaning rules, review queue
  backend/             # Node.js + Express + Prisma + PostgreSQL API
    modules/           # auth, masters, recipes, costing, ledger, inventory, purchasing,
                       # counts, stockouts, planning, sales, reconciliation, catering,
                       # bar, cabins, finance, periods, reporting, alerts, imports
    prisma/            # schema.prisma, migrations, seed (seed/sample, seed/reference)
    scripts/           # import:workbook, db:seed:sample, db:purge:sample
    tests/
      fixtures/excel-oracle/   # expected values extracted from the workbooks
  frontend/            # Next.js (App Router) — management portal & /tablet PWA routes
  packages/
    shared/            # zod schemas, types, money and unit helpers
    ui/                # shared components and OYSTA theme tokens
  docker-compose.yml
```

Branding tokens for the UI: navy, gold and orange (OYSTA palette). Keep them in `packages/ui` theme tokens so they can change.

## 6. Domain specification (condensed; Brief 1 has the full text)

### 6.1 Master data
Outlet, Location (parent site, type: central store, unit store, bar, kitchen, cold room), Item (base unit, category, perishable and lot flags, active), PackConversion, CostVersion, Supplier, SupplierItem (pack, lead time, price history, minimum order), ItemLocationPolicy (reorder level, max, lead time, safety stock, count frequency, critical flag), Product and Variant (outlet, channel, sale unit, stock mode), ProductPriceVersion, TaxRule (effective-dated, inclusive or exclusive).

### 6.2 Recipes and costing
- A recipe is a versioned bill of materials: raw items, approved sub-recipes, packaging, optional garnish, saleable batch yield, standard portion. Chef drafts, designated approver publishes.
- Validate: positive quantities, valid conversions, no duplicate lines, no cycles, no unresolved costs.
- Prep yield: raw equivalent = edible quantity / prep yield fraction. Batch yield covers cooking loss. Never apply loss twice. Sub-recipes expand to raw equivalents for planning; if a stocked intermediate exists, consume that intermediate once.
- Batch cost = sum of (raw-equivalent base quantity x cost per base unit) plus packaging. Cost per saleable unit = batch cost / saleable units. Direct non-inventory costs (delivery, direct labour) are reported separately as contribution, not inventory COGS.
- Standard GP = net revenue - standard inventory cost. GP% = GP / net revenue. Target net price = unit cost / (1 - target GP%).
- Menu engineering: classify star, plowhorse, puzzle, dog with configurable thresholds; stockout-constrained items are flagged, never retired on low sales alone.

### 6.3 Ledger and stock
Event types: opening, receipt, supplier return, transfer out/in (linked legs), issue, consumption/production, waste/spoilage/comp, count adjustment, reversal. Book quantity = opening + received + transfers in - transfers out - consumption - waste +/- approved adjustments - returns, filtered by location and as-of date. Consolidated reports eliminate internal transfers. Valuation: moving weighted average by default (configurable policy, Finance to confirm), transaction cost snapshot preserved, standard cost never silently overwritten on receipt (propose a change for Finance approval instead).

### 6.4 Purchasing and finance
Reorder proposal, requisition, purchase order, funding request, goods receipt, supplier invoice, credit note, payment, payment allocation. Separate status dimensions for proposal, PO, funding and invoice. A PO approval is not a receipt and not a payment. Release a PO to the supplier only after approval and Finance funding clearance. Partial receipts reduce the outstanding quantity by accepted quantity only. Payables: approved outstanding = validated invoice gross - allocated payments - applied credits. Ageing buckets are configurable (default current, 1-30, 31-60, 61-90, over 90). Emergency purchases need a reason and retrospective matching.

### 6.5 Counts, waste, expiry
Count sessions by location and scope, blinded entry (operator never sees expected quantity), full packs plus loose, cut-off timestamp, recount, cause logging, Finance or GM approval before an adjustment event is posted. Omitted items are "not counted", not zero. Waste events carry reason, type and batch. Lots track expiry; suggest earliest expiry first; quarantined or expired stock is excluded from availability.

### 6.6 Stockout prevention (core feature)
- Usable = book - unusable/quarantined. Reserved = approved unfulfilled commitments. Free = usable - reserved. Projected free = free + confirmed inbound - forecast demand not already reserved.
- Reorder point = average daily usage x lead time + safety stock. Recommended order = max(0, target - projected free), rounded up to pack and minimum order. Days cover = free / daily use (N/A without demand data).
- Product availability = floor(min over ingredients of available / quantity per serving). Show the limiting input and every affected product. Missing recipe, unit or cost inputs are flagged, never shown as available.
- Reservations commit atomically so two requests cannot allocate the same stock. Priority: confirmed catering first, then forecast by outlet and date (configurable).
- Stockout incident log: outlet, product, missing input, start and end, estimated lost units, reason, action, owner.

### 6.7 Planning and production
Demand lines (date, shift, product, quantity, source, status), BOM explosion with batch rounding, reservations, production batch records (planned vs actual input and output, rejects, leftovers), stock mode per product: stocked finished item, stocked sub-recipe, or raw consumption.

### 6.8 Sales and reconciliation
Daily sales close from the POS item report: date, outlet, shift, channel, report ID, product and variant rows, quantity, discounts, returns, voids, comps, tax, net revenue, report total check. Unique key outlet + date + shift + channel + report ID. Posting freezes recipe version, cost version, price and standard cost. Theoretical usage = sold quantity x frozen recipe raw equivalents. Actual usage = opening + receipts + transfers in - transfers out - returns - closing. Flag favourable and adverse variance; never infer usage from transfers alone.

### 6.9 Outlet-specific modules
- **Magajia:** up to about 20 selectable components, each with its own scoop, yield, cost and price; pack builder with one packaging charge; pack-level or component-level accounting per report (never both); pot control.
- **Papa Razze:** batch input cost, saleable pieces, rejects, unsold, expiry.
- **Suya Supreme:** raw, trimmed and cooked yields, grams per skewer, platter with one container, no double deduction of platter and skewers.
- **Tayiba and Hot Wok:** variants and modifiers; packaging by channel.
- **Hooch Bar:** ml-level control; bottle, wine glass, shot, cocktail, juice; pour sizes; configurable expected-loss allowance; open-bottle counts by measured ml or calibrated weighing (never "half"); multiple open bottles; daily bar reconciliation.
- **Corporate Catering:** quote versions, client, headcount, per-head price, direct service cost, reservation, fulfilment, order contribution, sales posted once via order reference.
- **Premier Cabins:** room types, amenity policies by driver (per arrival, guest, occupied night), breakfast as internal transfer from Tayiba, cost per occupied room-night and per guest, standard vs actual variance.

### 6.10 Reporting and period close
Dashboard with date range and outlet filters, freshness and completeness indicators, drill-down from KPI tile to source record, export to XLSX, CSV and PDF with definitions and timestamps. Always show uncosted and not-yet-closed data prominently. Period status: open, closing, certified and locked. Actual COGS = opening inventory + accepted net receipts + transfers in - transfers out - returns - closing inventory. Actual GP = net sales - actual COGS. Cost variance = actual - standard COGS (positive is adverse).

### 6.11 Seed data and workbook import

The supplied workbooks are the starting dataset. Use them in three distinct ways. Do not mix them.

**A. Sample seed (development, staging, demos, tests).** `pnpm db:seed:sample` loads the workbook data so the system has realistic content from day one. Every row carries `isSample = true` and an `ImportRun` batch ID. `pnpm db:purge:sample` removes it all. Production never runs the sample seed; guard it with an environment check.

**B. Excel oracle (tests).** The workbooks contain computed values (costs, GP, reorder quantities, ingredient needs). Extract them into `apps/api/tests/fixtures/excel-oracle/` and assert that our engines reproduce them to GHS 0.01 on the same inputs. This is how the "matches the Excel reference" requirement is proven.

**C. Production import (`pnpm import:workbook`).** A reusable tool for OYSTA's *verified* masters and opening stock at cutover. Same pipeline as A, different data, no sample flag.

Pipeline rules for all three:
- Parse with `exceljs` reading cached values, but also read formulas where useful to understand logic. Many sheets begin with legend rows (blue-on-cream = typed input, black = formula, green = linked); detect the real header row programmatically and document it per sheet. Skip formula-only output columns and blank template rows (several sheets are sized for 1,000 to 5,000 rows but mostly empty).
- Load into **staging tables** first. Validate every row (required fields, units, conversions, duplicates, unmapped references). Produce a downloadable error and review report (CSV) listing every rejected or ambiguous row and why. **Never silently drop or auto-correct a row.**
- Support `--dry-run`, then commit. Imports are idempotent: re-running with the same file upserts by natural key (`code`, or normalised name plus category) and creates no duplicates. Record each run in `ImportRun` (file hash, counts, user, time).
- Free-text pack descriptions such as "25kg bag" or "crate of 30" are parsed into base-unit conversions by a documented rule set. Anything the parser cannot resolve with certainty goes to the review queue for a human decision; do not guess a conversion.
- The same product appears in several workbooks (item registers, procurement list, stock items). De-duplicate by normalised name, category and pack, keep a mapping table, and flag near-matches for review. Never merge across outlets where the specification differs.

Mapping (confirm each against the real files and record the result in `docs/SEED-MAPPING.md`):

| Source sheet(s) | Becomes | Notes |
|---|---|---|
| Costing Engine: Settings | Outlet / business unit, pricing method, target food cost %, minimum cash margin, packaging rule | Targets are editable defaults, not approved policy |
| Costing Engine: Ingredients, Yield Test | Item, base unit, PackConversion, CostVersion, yield records | Yield tests become dated measurements; costs enter as unverified `CostVersion` |
| Costing Engine: Batch Recipes, Batch Lines, Recipe Lines | Recipe (sub-recipes) and RecipeVersion with RecipeLine | Status `DRAFT_SAMPLE`; chef and approver must publish; detect cycles and unresolved costs |
| Costing Engine: Menu Costing, Magajia Packs, Pot Control | Product, Variant, ProductPriceVersion, MagajiaComponent and pack definitions, pot targets | Pack vs component accounting rule per report must be explicit |
| Costing Engine: Drinks - Bottled, Wine, Spirits | Beverage items (ml sizes), pour products, bottle and glass products | Pour sizes and loss allowances are configuration |
| Costing Engine: Catering Quote, Cabins Amenities | Catering price and cost templates, room amenity policies | Reference data only |
| Stock and Purchasing: Stock Items | Item-location policy: reorder level, max, lead time, safety stock, critical flag, preferred supplier | Sample thresholds; flagged for review |
| Cash Items Stock and Procurement list (all category sheets) | Item, SupplierItem, price history, pack and measure | Source of the item register; "Issued" columns are sample issue quantities, **not** opening stock |
| Stock and Purchasing: GRN, Issues, Wastage, Stock Count, Stockout Log | Demo transactions (receipts, issues, waste events, count sessions, incidents) | Sample seed only. Post through the real posting service so the ledger stays valid; never insert ledger rows directly. Production imports history only if reconciled to the cutover |
| Stock and Purchasing: Order Sheet, Planner Import, Daily Check | Demo reorder proposals, demand lines, a daily check | Sample seed only |
| Costing Engine: Menu Engineering, Planner, Ingredient Needs; Stock and Purchasing: Stockout Analysis, Unit GP Summary | **Not imported.** Derived outputs | Use as oracle fixtures to test our reports and engines |
| Hooch recipe book PDF | Beverage recipes (26 cocktails and mocktails, draft) | Extract to a JSON fixture, review it, then seed; garnish items become optional recipe lines |

Opening stock: never take it from the sample workbooks. Opening balances come only from a signed, verified count imported at cutover, as one `opening` ledger event per item and location, once.

## 7. Offline and sync contract

- Tablet writes every entry locally first (Dexie outbox), with `requestId` (UUIDv7), business date and local timestamp, and shows a clear state: draft, queued offline, syncing, submitted, posted, rejected.
- Must work for a full trading day offline; sync within 5 minutes of reconnect; no data loss on power failure mid-entry (persist on every field commit).
- Master data arrives by delta sync with `updatedAt` cursors; offline stock levels display "as of" the last sync time.
- Stock movements are append-only so they do not conflict. Master data conflicts resolve by server time and are logged. Actions needing a live balance show pending until the server accepts or rejects them; rejected items go to a supervisor conflict queue with an audited resolution.
- Local storage of sensitive data is encrypted (WebCrypto AES-GCM, key derived at login); document the threat model.
- If a workflow cannot be made safely offline, make it online-first and record that in `docs/DECISIONS.md`.

## 8. Security and non-functional targets

Server-enforced permissions and outlet scope on every route and export; encrypted transport; no secrets in logs; audit log protected from normal users; separate test and production data; dependency scanning in CI. Targets: tablet screens under 2 s, dashboard under 5 s, quick sale under 10 s, goods-received line under 30 s, 20+ concurrent sessions, 1,500+ item and product codes, 50,000+ annual sales rows, tested at 2 to 3 times that volume. Daily encrypted backup with a restore procedure in `RUNBOOK.md` and a tested restore.

## 9. Acceptance tests to automate (illustrative numbers from Brief 1)

| ID | Scenario and expected result |
|---|---|
| T01 | 25 kg bag at GHS 450 gives GHS 0.018/g; 150 g costs GHS 2.70. Missing unit or cost blocks certified cost. Cyclic sub-recipe rejected. Check: 10 kg raw goat at GHS 900 yielding 6.5 kg cooked gives GHS 20.77 per 150 g. |
| T02 | Reorder creates one draft PO; cannot release before approval and Finance clearance. PO 50 kg, receive 30 kg: stock +30, outstanding 20. Retrying the request does not duplicate. |
| T03 | Central 100 kg, transfer 15 to Tayiba: 85, 15, consolidated 100. A count delta of -3 kg changes only the selected location and stays audited. Book 78 kg vs counted 75 kg at GHS 18/kg gives -3 kg and -GHS 54 until an approved adjustment posts. |
| T04 | 30 kg usable, 25 reserved, free 5. Other demand 20 gives shortage 15. Cancellation restores free. Two simultaneous reservation requests cannot allocate the same stock. |
| T05 | 10 sold at GHS 75 net with frozen cost GHS 30: standard GP GHS 450. A later cost of GHS 38 leaves history unchanged. Uncosted records are visibly flagged. |
| T06 | Magajia pack: ingredients GHS 5.60 + 2.50 + 7.00 plus pack GHS 1.50 = GHS 16.60; net price GHS 24; GP GHS 7.40 (30.83%). Bar: 750 ml bottle at GHS 460, 30 ml pour gives 25 shots at GHS 18.40; with 4% expected loss, 24 shots at GHS 19.17. Bottle sale and shots reconcile once. |
| T07 | Opening 1,000 + receipts 800 + transfers in 100 - transfers out 200 - closing 700 = actual COGS 1,000. Net sales 1,600, standard COGS 900: actual GP 600 (37.5%) vs standard 700 (43.75%), adverse variance 100. Locked period rejects unapproved edits. |
| T08 | A queued entry retried twice creates one record. Conflict shown and resolution audited. A Tayiba user cannot enter, retrieve or export Hooch records. |
| T09 | Catering order drives demand, reservation, purchase, receipt, issue, batch, service, sales and close with no duplicate stock or revenue. Bar and Cabins daily usage reconciled. |
| CR1 | GHS 1,000 invoice due 31 January, GHS 400 paid: GHS 600 outstanding; ageing updates after the due date. Payment approval alone changes neither payable nor stock. |
| A01-A14 | Lot hold, negative stock, obsolete item, unmatched POS code, returns and comps, simultaneous transfers, multiple open bottles, missing report, duplicate day and shift, count cut-off, backup restore, export, 2-3x load, device usability. |

Calculations must match the Excel reference to GHS 0.01. Record evidence for each test in `docs/TEST-EVIDENCE.md` (input, expected, actual, pass or fail).

## 10. Release plan (build in this order; stop at each gate)

| Release | Scope | Gate (I approve before you continue) |
|---|---|---|
| R0 Discovery | Repo bootstrap, ERD, API spec v1, decision log, prototypes of key tablet screens | Docs reviewed and approved |
| R1a Stores pilot | Auth and RBAC, approval engine, audit, masters and conversions, ledger, receiving, transfers and issues, blinded counts, daily availability check and stockout log, offline tablet shell and sync, workbook import | T03 and T08 pass; offline retry works; Central Store reconciles to a count |
| R1b MVP | Cost and price versions, recipes and costing, purchasing and PO approvals, reorder and availability engine, waste and expiry, back-office portal and exceptions queue | T01, T02, T04 pass; costs match Excel to GHS 0.01 |
| R2 Sales and operations | Sales daily close, reconciliation, reservations, production batches, Magajia pack builder, outlet variants, dashboard v1 and exports, alerts | T05 passes; a week of pilot sales reconciles |
| R3 Specialised and finance | Hooch, Catering, Premier Cabins, funding, invoices, payables and ageing, actual COGS, period close | T06, T07, T09, CR1 pass |
| R4 Launch and hardening | Cutover tooling, full acceptance suite, load, security and recovery tests, training mode, SOPs, admin guide, runbook | All tests pass; restore demonstrated |

## 11. Working method

1. **Plan before code.** At the start of each release, restate scope, list the REQ IDs you will implement, list assumptions and blocking questions, then wait for my go-ahead.
2. **Small vertical slices.** One work package at a time: schema migration, service, API, UI, tests, docs. Commit per slice with the REQ ID.
3. **Tests first for calculations and posting.** Write the failing test from the acceptance numbers, then the code.
4. **Definition of done** for a slice: type-checks, lint clean, unit and integration tests pass, concurrency tests for anything that posts stock, RBAC test for every new route, migration applies from scratch and on top of the previous release, docs and `DECISIONS.md` updated.
5. **Ask only when blocked.** If a policy is undecided, apply the default from `docs/DECISIONS.md`, make it configurable, record it, and continue. Ask me only when no safe default exists or when a rule in section 3 would be violated.
6. **Report after each slice** in this form: what was built (REQ IDs), files changed, tests added and results, assumptions made, open questions, next slice. Keep it short.
7. **Never claim a test passed without running it.** Include the command and the actual result.

## 12. Never

- Never use floating-point arithmetic for money or quantities.
- Never update or delete ledger events.
- Never compute authoritative figures on the client.
- Never hard-code tax rates, approval limits, prices or outlet names.
- Never treat sample data as real. Workbook-derived sample seed never runs in production.
- Never insert ledger rows by SQL during import or seeding; always post through the posting service.
- Never skip RBAC or outlet-scope checks, including on exports.
- Never add scope beyond section 3 rule 16 without asking.
- Never commit secrets.
