# Azure-copy test: migration 1794400029000 (estate-owner verification)

This runbook proves on a **copy** of the Azure dev database that the migration locks out no existing owner. The hosted database is only **read** (`pg_dump`); everything else runs on a local scratch database.

## 1. Dump (read-only) and restore locally
```bash
# the tunnel to the hosted DB listens on 127.0.0.1:15432 (never 5432/5433)
pg_dump "postgresql://<user>@127.0.0.1:15432/harboost_dev" -Fc -f ~/tea-backups/azure-before-29000.dump

createdb -h ::1 -p 5433 -U tea azure_copy_29000
pg_restore -h ::1 -p 5433 -U tea -d azure_copy_29000 --no-owner --no-acl ~/tea-backups/azure-before-29000.dump
```

## 2. Counts before
```bash
psql "postgresql://tea@[::1]:5433/azure_copy_29000" -X -f docs/runbooks/owner-verification-counts.sql > before.txt
```

## 3. Migrate the copy
```bash
cd source-code/backend
export DATABASE_URL='postgresql://tea@localhost:5433/azure_copy_29000?host=::1'
export DATABASE_URL_DIRECT="$DATABASE_URL"   # set both explicitly
npm run migration:run       # applies every pending migration, ending with EstateOwnerVerification1794400029000
```

## 4. Counts after
```bash
psql "postgresql://tea@[::1]:5433/azure_copy_29000" -X -f ../../docs/runbooks/owner-verification-counts.sql > after.txt
```

**Expected:**
- `owners_total` is the same as before, and `owners_without_login` is unchanged.
- Estate-owner logins by status are **the same as before**; `pending` and `rejected` don't appear.
- `users_status_check` now lists active, suspended, pending and rejected.
- `owners_verified` equals `owners_total`, `owners_not_verified` is **0**, `verified_by_migration` equals `owners_total`, and `self_registered` is 0.

## 5. Rollback and re-apply (idempotency)
```bash
npm run migration:revert    # pending / rejected → suspended (never active); columns dropped
npm run migration:run       # applied again
psql "postgresql://tea@[::1]:5433/azure_copy_29000" -X -f ../../docs/runbooks/owner-verification-counts.sql
```
The counts must match step 4.

## 6. Clean up
```bash
dropdb -h ::1 -p 5433 -U tea azure_copy_29000
```
Send `before.txt` and `after.txt` (counts only, no personal data) for the PR.
