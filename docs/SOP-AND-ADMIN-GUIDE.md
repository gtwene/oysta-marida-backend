# OYSTA-Marida Platform — Role-Based SOPs & Admin Guide (`docs/SOP-AND-ADMIN-GUIDE.md`)

## 1. Role-Based Standard Operating Procedures (SOPs)

| Role | Daily Routine | Tablet / Web Screen |
|---|---|---|
| **Storekeeper (Central Store)** | 1. Morning Critical Daily Check (`OUT`/`REORDER_NOW`). 2. Receive deliveries (GRN + invoice photo + lot/expiry). 3. Issue/transfer to outlets. 4. Evening blinded critical count. | `/tablet`, `/tablet/receive`, `/tablet/transfer`, `/tablet/count` |
| **Unit Supervisor** | 1. Confirm incoming transfers. 2. Log any unavailable dish immediately in Stockout Log. 3. Submit Daily Sales Close + Pot Control + Wastage at close. | `/tablet/stockouts`, `/tablet/sales`, `/tablet/waste` |
| **Head Chef / Kitchen Lead** | Propose recipe/yield changes; record production batches & actual yields. | `/recipes`, `/tablet` |
| **Procurement** | Review reorder proposals; consolidate draft POs by supplier; submit for COO approval & Finance funding clearance before releasing. | `/purchasing` |
| **Finance** | Clear PO funding; validate supplier invoices & credit notes; allocate payments; approve count adjustments; certify & lock monthly `PeriodClose`. | `/exceptions`, `/dashboard` |
| **CEO / GM Operations** | Review morning dashboard, cost-gap flags (`WATCH`/`INVESTIGATE`), stockout analysis, and approve exceptions. | `/dashboard`, `/exceptions` |

---

## 2. Training Mode
- Run staging with `NODE_ENV=staging` and `pnpm --filter @oysta/api db:seed:sample` so trainees practice on realistic sample items (`isSample = true`) without affecting production balances.
- Purge training data anytime with `pnpm --filter @oysta/api db:purge:sample`.

## 3. Admin Guide
- **User & PIN Management:** Create individual accounts only (no shared logins); assign `UserRole` and `UserOutlet` / `Location` scopes. Register shared tablets in `DeviceRegistration` (`isBlocked = true` remotely revokes a lost tablet).
- **Master Data Governance:** Soft-deactivate obsolete items (`isActive = false`) rather than deleting. Never hard-code tax rates or approval limits; manage via `TaxRule` and `ApprovalRule`.
