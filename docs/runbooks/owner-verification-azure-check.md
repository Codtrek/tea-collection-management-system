# Azure check: migration 1794400029000 (estate-owner verification), run ON THE SERVER

**Goal:** prove on a **copy** of the live dev database that the migration locks out no existing estate owner. Report only counts.

**Rules:**
- Everything runs on the Azure VM.
- The live database (`harboost_dev`) is only **read**, by `pg_dump`.
- The copy is made through a pipe **inside the postgres container**, so no dump file is written anywhere and nothing leaves the server.
- The migration runs only against the copy, `harboost_dev_verify`.
- What you send back: the four count outputs. They contain numbers and status names only, no personal data.

**Time:** about 10 minutes. The copy step reads the whole database; run it when the server is quiet.

## 0. On the server
```bash
ssh harboostuser@<azure-vm>

# the postgres container from deploy/database/compose.yaml (compose project "harboost-db")
PG=$(docker ps --filter "label=com.docker.compose.project=harboost-db" --filter "label=com.docker.compose.service=postgres" --format '{{.Names}}')
echo "$PG"          # expect one name, e.g. harboost-db-postgres-1

LIVE=harboost_dev
COPY=harboost_dev_verify
```

## 1. Get this branch's code onto the server (code only)
Use either way:
```bash
# a) clone the branch
git clone --depth 1 -b feat/owner-verification https://github.com/Codtrek/tea-collection-management-system.git /tmp/ov-check
# b) or copy the repo from your laptop:  scp -r <repo> harboostuser@<azure-vm>:/tmp/ov-check
cd /tmp/ov-check
```

## 2. Make the copy (read-only on the live database; no file is written)
```bash
docker exec "$PG" psql -U postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $COPY OWNER harboost_dev_owner"

# pg_dump reads the live DB; its output goes straight into pg_restore inside the same container
docker exec "$PG" sh -c "pg_dump -U postgres -Fc $LIVE | pg_restore -U postgres -d $COPY --no-owner --no-acl --role=harboost_dev_owner --exit-on-error"
```
If `CREATE DATABASE` says it already exists (a previous run), drop it first with the clean-up command in step 6.

## 3. Counts BEFORE the migration (send this output: "before")
```bash
docker exec -i "$PG" psql -U postgres -d "$COPY" -X < docs/runbooks/owner-verification-counts.sql
```

## 4. Run the migration on the COPY only
Build a one-off image from this branch (its `builder` stage has the TypeScript sources TypeORM reads). Then run the migrator against the copy, with the same login and role as the Azure Dev Migrations workflow:
```bash
docker build --target builder -t harboost-ov-check source-code/backend

read -rs -p "harboost_dev_migrator password: " MIGRATOR_PW; echo
URL="postgresql://harboost_dev_migrator:$(printf %s "$MIGRATOR_PW" | jq -sRr @uri)@postgres:5432/$COPY?options=-c%20role%3Dharboost_dev_owner"

# guard: never anything but the copy
case "$URL" in *"/$COPY?"*) echo "target: $COPY" ;; *) echo "REFUSING: not the copy" ; exit 1 ;; esac

mig() { docker run --rm --network harboost-db-net -e DATABASE_URL_DIRECT="$URL" harboost-ov-check \
          npx --no-install typeorm-ts-node-commonjs "migration:$1" -d src/data-source.ts; }

mig show                 # expect [ ] for 1794400029000 (and any other new ones)
mig run                  # applies the pending migrations, ending with EstateOwnerVerification1794400029000
```
If `jq` isn't installed, put the URL together by hand. The password must be URL-encoded if it has special characters.

## 5. Counts AFTER, then rollback and re-apply (send these three outputs)
```bash
docker exec -i "$PG" psql -U postgres -d "$COPY" -X < docs/runbooks/owner-verification-counts.sql   # "after"

mig revert               # pending / rejected → suspended (never active); columns dropped; old CHECK back
docker exec -i "$PG" psql -U postgres -d "$COPY" -X < docs/runbooks/owner-verification-counts.sql   # "after revert"

mig run                  # applied again
docker exec -i "$PG" psql -U postgres -d "$COPY" -X < docs/runbooks/owner-verification-counts.sql   # "after re-apply"
```

**Expected:**

| Output | What it should show |
|---|---|
| after | `owners_total` and `owners_without_login` as before; estate-owner logins by status **unchanged** (no `pending`, no `rejected`); `owners_verified` = `owners_total`; `owners_not_verified` = **0**; `verified_by_migration` = `owners_total`; `self_registered` = 0; the CHECK lists active, suspended, pending, rejected |
| after revert | the old CHECK (active, suspended); "not migrated yet"; statuses unchanged |
| after re-apply | the same as "after" |

## 6. Clean up (always, even if a step failed)
```bash
docker exec "$PG" psql -U postgres -c "DROP DATABASE IF EXISTS $COPY WITH (FORCE)"
docker image rm harboost-ov-check
rm -rf /tmp/ov-check
unset MIGRATOR_PW URL
```

## What was tested where
- **Tested locally:** the copy pipe (`pg_dump -Fc | pg_restore --no-owner --no-acl --role=<owner>`, so all tables are owned by the owner role), the counts SQL, and `migration:show` / `run` / `revert` / `run` (the same TypeORM command as the Azure workflow) with the migrator login plus `options=-c role=<owner>`. The new objects are owned by the owner role. They ran against a stand-in "live" database restored from a tea_dev backup taken before this migration, on local PostgreSQL 17, with stand-in roles; 6 owners → 6 verified, 0 pending, then revert, then re-apply.
- **Not tested locally (no Docker here):**
  - the `docker exec` / `docker build` / `docker run` wrappers;
  - the `postgres` host name on `harboost-db-net`;
  - the container lookup by compose labels.

  If any of those differs on the server, the step that fails will say so before anything touches the live database.
