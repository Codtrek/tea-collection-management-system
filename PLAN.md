# Implementation Plan — Tea Collection Management System

> **Note (2026-12-23):** `source-code/database/init.sql` has been removed. The TypeORM migrations in `source-code/backend/src/migrations/` are the only schema: a new database is `createdb` → `npm run migration:run` → `npm run seed`. Mentions of init.sql below are history.

Working roadmap for taking the project from "UI shell with fake data" to a working system.
Branch: `feature/UI-web-portal-extended`. Companion to `Claude.md` (which holds the *design
decisions*); this file holds the *execution order*.

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done

---

## Where we actually are

| Layer | State |
|---|---|
| **Web portal** | All 6 modules UI-complete (~40 screens). **All six now backend-wired (Phase 2 complete, 2026-07-28)** — no module on mock fixtures; a few individual config tabs stay static by design. |
| **Backend** | NestJS + TypeORM + JWT auth. Auth + all six module slices built (Collections, Estates, Employees, Fertilizer, Reports, Administration) + cross-cutting audit. |
| **Database** | `init.sql` reconciled to the `Claude.md` domain model across the slices; dev DB runs in the isolated `tea_authslice` schema (`synchronize:false`, migrated by hand per slice). |
| **Infra** | Done. `source-code/docker-compose.yml` = postgres 16 + redis + api + admin + nginx. |
| **Mobile** | Shared shell only (theme tokens, minimal layout). No flows. **This is the only phase left.** |

### Two things to know before starting

**1. There is no data seam in the portal yet.** TanStack Query is installed and
`QueryClientProvider` is wired in `src/main.tsx`, but there are **zero `useQuery` calls**.
Every page imports fixtures directly:

```ts
import { EMPLOYEES } from './data'   // static array, rendered synchronously
```

So "connecting the UI" is not a swap — the fetching layer has to be built. Phase 1 builds it
once; every later module reuses it.

**2. The schema blocks authentication.** `users.role` in `init.sql` has a CHECK constraint
listing only 6 roles and **omits `factory_officer` and `factory_manager`** — the exact two roles
the portal's permission model (`source-code/admin/src/context/permissions.ts`) is built around.
An Officer or Manager cannot be logged in until this is fixed. Hence Phase 0 comes first.

---

## Guiding principle: vertical slices, not layers

Do **not** build the whole backend and then connect the whole UI. Take one module at a time all
the way down and back up:

```
   database table  →  NestJS module  →  service in portal  →  screen renders real data
```

Each slice validates the API contract against a real screen, so mistakes are caught in one
module instead of being baked into all six.

---

## Phase 0 — Reconcile the database schema

**Blocking.** Nothing else starts until this lands. Target model is documented in `Claude.md`
(§ Core domain model). File: `source-code/database/init.sql`.

- [ ] Extend `users.role` CHECK to the full 8 roles: `estate_owner`, `estate_manager`,
      `collector`, `receiving_officer`, `factory_admin`, `factory_officer`, `factory_manager`,
      `employee`
- [ ] Add `trucks`, `route_stops`, `pickup_requests`, `advance_payments`, `payment_statements`
- [ ] Drop `tea_selling_requests`, `tea_collection_assignments`, `estate_route_mapping`
      (superseded by the Route/Pickup model)
- [ ] Rename `collection_agents` → `collectors`; add `factory_officers`, `factory_managers`
- [ ] Preserve the documented field-level rules:
      - `routes.status_reason` — required whenever status is `DELAYED` or `CANCELLED`
      - `pickup_requests.gps_pin` — captured offline-capable
      - `pickup_requests.estimated_weight` vs `tea_collection_records.actual_weight` — both stored;
        mismatch beyond threshold auto-generates a `complaint`
      - `tea_collection_records.self_delivered` — skips the transport deduction
      - `tea_collection_records.owner_confirmed` — separate from photo evidence
- [ ] Add tables the web portal needs that the schema has never had:
      - [x] `employee_attendance`, `payroll_runs`, `salary_advances` — done 2026-07-26 with the
        Employees + Payroll slice (2.3), plus a new `employees` table not listed here originally
      - [x] `fertilizer_batches`, `stock_movements` — done 2026-07-27 with the Fertilizer slice (2.4)
      - [x] `expense_entries` — done 2026-07-27 with the Reports slice (2.5), RPT-04's manual
        daily-expense table
      - [x] `grade_rates` — **effective-dated**; done 2026-07-28 with the Administration slice
        (2.6). Settlements snapshot their rate, so past settlements never recalculate.
      - [x] `system_settings`, `audit_logs` — done 2026-07-28 with the Administration slice (2.6);
        plus a new `role_permissions` table (server-driven ADM-02 matrix) and `users.status`/
        `users.last_login_at` columns.

**Done when:** `docker compose up postgres` applies `init.sql` cleanly on an empty volume, and
inserting a `factory_officer` user succeeds (it fails today).

---

## Phase 1 — Backend foundation + Auth slice

The most important phase: it establishes every pattern the other five modules copy.

### Backend (`source-code/backend`)

- [ ] Install: `@nestjs/config`, `@nestjs/jwt`, `@nestjs/passport`, `passport`, `passport-jwt`,
      `@nestjs/typeorm`, `typeorm`, `pg`, `bcrypt`, `class-validator`, `class-transformer`
- [ ] `src/users/user.entity.ts`
- [ ] `src/auth/` — `auth.module.ts`, `auth.service.ts`, `auth.controller.ts`, `jwt.strategy.ts`,
      `jwt-auth.guard.ts`, `roles.guard.ts`, `roles.decorator.ts`
- [ ] `POST /auth/login` — phone + password → JWT · `GET /auth/me` — current user
- [ ] Dev seed script: one user per factory role so the portal is testable

> Note: `users` is keyed by **phone**, not email (correct for rural mobile users on the shared
> table). The portal adapts to this — see below.

### Portal seam (`source-code/admin`) — built once, reused by everything

- [ ] **`src/lib/api.ts`** — typed fetch wrapper. Base URL from `import.meta.env.VITE_API_URL`,
      attaches the JWT, throws a typed `ApiError`, routes 401 → logout. Surface failures through
      the existing `useToast`.
- [ ] **`src/services/auth.ts`** — `login()` / `me()`
- [ ] Rewrite **`src/context/AuthContext.tsx`** — real token + user state replacing `MOCK_USERS`.
      **Keep the `can()` and `level()` signatures byte-identical** so no page or guard changes.
- [ ] **`src/features/auth/LoginPage.tsx`** — phone + password form; remove the demo role-switcher
- [ ] `User.email` → `User.phone` in `src/types`
- [ ] Leave `permissions.ts` as a client-side matrix for now — it becomes server-driven in 2.6

**Done when:** `curl -X POST /auth/login` returns a JWT · `/auth/me` returns 401 without it ·
logging into the portal with a real seeded **Officer** account hides Administration in the
sidebar (proving the permission matrix runs off the server-provided role).

---

## Phase 2 — Modules, in dependency order

**Repeat this recipe per module:**

1. Backend module — entity + DTO + service + controller, with **unit tests on the business rules**
   (state transitions, payment math) — these are where the real risk lives
2. `src/services/<module>.ts` in the portal
3. Replace the page's `import { X } from './data'` with `useQuery`
4. Delete the fixture file — **keep `types.ts`**, it already describes the contract

Order is by dependency, not by sidebar order:

- [x] **2.1 Collections (COL-01..04)** — the core domain; exercises the Route/Pickup/Collection
      state machines. Preserve: COL-02 is a *provisional exception entry*, never a weight
      override (only agents enter actual weight); Confirmed records stay locked behind the
      Flag-for-Correction audit path. Done 2026-07-26, `feature/collections-backend`.
- [x] **2.2 Estates + Payments (EST-01..09)** — settlement math needs collection data to exist
      first. Resolve the ~Rs. 3 bank-charge open item here (currently shown as a note, never
      deducted). Done 2026-07-26, `feature/estates-payments-backend` — resolved: never deducted
      from estate owners, factory billed a separate periodic fee instead. Settlement processing
      is done; auto-generation from live data is deferred to when 2.4/2.6 land (see Claude.md).
- [x] **2.3 Employees (EMP-01..14)** — largest surface, fully greenfield backend
      (attendance, payroll, advances). Done 2026-07-26, `feature/employees-payroll-backend` — new
      `employees` table (separate from `factory_employees`); payroll is live-computed
      (attendance × pay rates via a "Generate" step, snapshotted for immutability), not seeded;
      roster writes are Administrator-only (stricter than Estates' Officer-can-edit).
- [x] **2.4 Fertilizer (FERT-01..04)** — feeds the estate settlement deduction breakdown. Done
      2026-07-27, `feature/fertilizer-backend` — resolved: both ad-hoc and request-linked dispatch
      allowed (matches the portal's optional `linkedRequest`); extended the pre-existing
      `fertilizer_requests` table in place (added `fertilizer_batches`/`stock_movements`) rather
      than splitting a new table, since it's the same entity the portal manages; `requested_by`
      made nullable — neither the Estates module nor the portal ever populates a manager row.
      Settlement auto-generation from live fertilizer data is still deferred (unchanged from 2.2).
- [x] **2.5 Reports (RPT-01..04)** — pure aggregation; needs the others populated to be
      meaningful. Must aggregate **Confirmed records only**. Done 2026-07-27,
      `feature/reports-backend` — collection/revenue reports are computed server-side from
      Collections/Estates data (no new tables); RPT-04's manual daily-expense entries got a new
      `expense_entries` table + write path, resolving the last "no backing table" gap. Seeded
      Mar–Jul 2026 history (collection records, processed settlements, a few payroll rows) so
      the trend charts show a real multi-point line instead of a single July point.
- [x] **2.6 Administration (ADM-01..04)** — last, because it makes previously-static things
      server-driven. Done 2026-07-28, `feature/administration-backend` — versioned grade rates
      (`grade_rates`), the ADM-02 editable permission matrix now server-backed (`role_permissions`,
      attached to the login/`/auth/me` response; `permissions.ts` becomes a fallback default),
      system settings (`system_settings`), and a cross-cutting best-effort `AuditService` that
      writes a real `audit_logs` row on every mutation across all six modules (ADM-04). Suspend is
      real (blocks login); password-reset delivery and per-user overrides deferred (see Claude.md).
- [x] **2.2+ Estate Owner Lifetime History (EST-03 amended + EST-10, new)** — not a new numbered
      module; deepens 2.2 from a design-addendum doc (`estate-owner-lifetime-history-addendum.md`)
      once 2.6 unblocked it (needed `grade_rates` + `audit_logs`). Done 2026-08-05,
      `feature/estate-lifetime-history` — a server-side lifetime selector (`EstateLifetimeService`)
      backs a new Lifetime Summary strip on EST-03's Overview and the new EST-10 unified timeline
      tab (Tenure Ribbon signature); EST-09 Analytics is de-mocked and reused pre-scoped as a third
      new tab. Redefined the never-modeled `fertilizer_charges` table (1-row-per-dispatch, not
      1:1-on-request) to finally give Fertilizer a money figure, resolving the Outstanding-to-
      factory figure the addendum calls its most important number; dropped two long-orphaned
      tables (`monthly_payments`, `payment_deduction_items`). Deliveries/Payments/Advances tabs
      moved to server-side pagination (25/page, last-90-days default).
- [x] **2.2++ Estate Owner Directory (EST-01 amended)** — the roster page existed but was
      unreachable (no sidebar entry) and moneyless (YTD kg only, no sort). Done 2026-08-05,
      `feature/estate-owner-directory` — turned EST-01 into three role-driven views (Management/
      Payments/Oversight, picked by `level('estateOwners')`, never `user.role`) over one new
      grouped backend selector (`GET /estates/directory`); gave `DataTable` opt-in sorting +
      column-visibility (18 existing consumers unaffected); added a sidebar **Estate Owners**
      entry. See Claude.md for the two spec gaps this surfaced (no per-row settlement action;
      per-role screen-design docs not present in this repo).

---

## Phase 3 — Mobile

- [ ] Role-based login against the Phase 1 auth API + per-role dashboards
- [ ] Route flows (collector "Start Route"), Pickup request flows, weight entry with
      on-device owner confirmation + photo evidence
- [ ] Offline-first SQLite queue (`QUEUED_OFFLINE` → real status on sync) per `Claude.md`
- [ ] "No connection — call your collector directly" fallback screen with cached phone numbers

---

## Carried-forward items

Fold these into whichever phase touches the relevant code.

**Deferred a11y polish** (from the 2026-07-18 UI review):
- [ ] `Modal` has no real focus trap — Tab escapes to background; no focus restore on close
- [ ] `DataTable` rows with `onRowClick` are mouse-only (no `tabIndex` / Enter / Space)
- [ ] `Tabs` missing roving tabindex, arrow-key nav, and `aria-controls` → `role="tabpanel"` wiring
- [ ] `Toggle` hit area is 20×36px, under the 44px minimum

**Open business questions** — decide before the module that needs them ships:
- [x] Who absorbs the ~Rs. 3 per-transaction bank charge — resolved 2026-07-26: nobody, it's
      never deducted from estate owners/employees; the factory is billed a separate periodic fee.
- [x] Ad-hoc vs request-linked fertilizer dispatch — resolved 2026-07-27: both allowed.
- [ ] Beneficiary-items scope

---

## Standing rules

- `npm run build` and `npm run lint` stay clean in **both** apps at every phase
- Update the implementation-status section of `Claude.md` as each phase lands
- Domain rules listed in `Claude.md` and `source-code/admin/AGENTS.md` are non-negotiable —
  don't regress them while wiring the backend
