# OYSTA-Marida Platform — Production Runbook (`docs/RUNBOOK.md`)

> **Targets (DEC-010):** RPO ≤ 24 hours, RTO ≤ 4 hours. Timezone: `Africa/Accra`.

---

## 1. Deployment & Environment Setup
1. Provision PostgreSQL 16 (with SSL required) and S3-compatible object storage.
2. Configure environment variables from `.env.example` (`NODE_ENV=production`, strong `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET`, `DATABASE_URL`).
3. Build & migrate:
   ```bash
   pnpm install --frozen-lockfile
   pnpm --filter @oysta/api prisma:generate
   pnpm --filter @oysta/api prisma:migrate
   pnpm build
   ```
4. Verify health: `GET /health` returns `200 OK` (`timezone: "Africa/Accra"`).

---

## 2. Daily Encrypted Backup & Tested Restore
- **Automated Daily Backup (02:00 Africa/Accra):**
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --no-owner | \
    openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_ENCRYPTION_KEY \
    -out "oysta_backup_$(date +%Y%m%d).dump.enc"
  ```
  Upload encrypted archive to off-site S3 bucket with 30-day retention minimum.
- **Restore Procedure (Target RTO ≤ 4 hours):**
  ```bash
  openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_ENCRYPTION_KEY \
    -in oysta_backup_YYYYMMDD.dump.enc -out restore.dump
  pg_restore --clean --if-exists --no-owner -d "$TARGET_DATABASE_URL" restore.dump
  ```
  After restore, verify `LedgerEvent` row count, `trg_ledger_event_immutable` trigger presence, and `/health`.

---

## 3. Cutover & Rollback
1. **Purge any staging/sample data:** `pnpm --filter @oysta/api db:purge:sample` (refuses to run in `production`).
2. **Dry-run master import:** `pnpm --filter @oysta/api import:workbook -- --dry-run`. Resolve all `REVIEW_NEEDED` and `REJECTED` rows before committing.
3. **Opening stock:** Freeze physical locations, complete signed physical count, and import once via `importSignedOpeningBalances` (reconciles total GHS value to signed sheet before committing).
4. **Rollback:** Restore pre-cutover `pg_dump` snapshot or revert application container image and run `prisma migrate status`.
