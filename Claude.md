# Tea Collection Management System — Project Context

This file gives an AI coding assistant the working context needed to write code consistent
with the finalized design decisions for this project. It reflects design sessions held after
the original project proposal was written — where this file conflicts with the proposal PDF,
**this file is authoritative** for implementation purposes.

**Maintenance note:** this file was rebuilt from scratch on this branch
(`feature/UI-web-portal-extended`) on 2026-07-17, keeping the durable design-decision content and
replacing the implementation-status section with what's actually true here. As of 2026-07-20 the
branch `hasindu/mobile/test01` is **abandoned as a failed branch** — nothing is taken from it, and
all backend/database/mobile work is built fresh on this branch. Earlier versions of this file
described reconciling with it; that is no longer the plan. Updated 2026-07-22 to record the
Authentication vertical slice (committed on `feature/auth-slice`) and the Fertilizer
stock-position rework + dev-CORS fix (committed on `feature/fertilizer-stock-position`). Updated
2026-07-26 to record the Tea Leaf Collection vertical slice (`feature/collections-slice`) — the
first full DB→backend→portal slice built after auth, per `PLAN.md` Phase 2.1. Updated again
2026-07-26 to record the Estates + Payments vertical slice (`feature/estates-payments-backend`,
`PLAN.md` Phase 2.2) and resolve the ~Rs. 3 bank-charge open item. Updated again 2026-07-26 to
record the Employees + Payroll vertical slice (`feature/employees-payroll-backend`, `PLAN.md`
Phase 2.3) — the first slice with a genuinely new table (`employees`, independent of the
auth-side `factory_employees`) and the first to implement live payroll computation rather than
a snapshot/seeded value. Updated 2026-07-27 to record the Fertilizer vertical slice
(`feature/fertilizer-backend`, `PLAN.md` Phase 2.4) — resolved the last open business question
(ad-hoc vs request-linked dispatch: both allowed) and the fourth module to prove the recipe,
this time extending a pre-existing table in place rather than building fresh or splitting a
new one. Updated again 2026-07-27 to record the Reports vertical slice
(`feature/reports-backend`, `PLAN.md` Phase 2.5) — the fifth module, and the first that's mostly
pure aggregation (no new tables for RPT-01/02) with one greenfield write path (RPT-04's
`expense_entries`). Updated 2026-07-28 to record the Administration vertical slice
(`feature/administration-backend`, `PLAN.md` Phase 2.6) — the **sixth and final web-portal
module**: the permission matrix is now server-driven (`role_permissions`), grade rates are a
real effective-dated table (`grade_rates`), system settings persist (`system_settings`), and a
cross-cutting `AuditService` writes a real `audit_logs` row on every mutation across all six
modules. With this, **zero web-portal modules remain on mock fixtures** — only Phase 3 (Mobile)
is left. Updated 2026-08-05 to record the Estate Owner Lifetime History slice
(`feature/estate-lifetime-history`) — amends EST-03 (a new Lifetime Summary strip on Overview) and
adds EST-10 (the unified timeline, with the Tenure Ribbon as its signature visual element). Not a
new Phase 2 module — it deepens the already-shipped Estates module — but it's the first slice
built directly from a screen-design addendum doc rather than from `PLAN.md`'s own module list, and
it redefined the pre-existing (but never-modeled) `fertilizer_charges` table to finally give
Fertilizer a money figure.

## What this system does

Digitizes Sri Lanka's manual, paper-based tea collection workflow: from leaf plucking at the
estate, through factory pickup and receiving, to monthly payment calculation. Replaces phone
calls and paper records with a coordinated mobile + web system.

## Stack

- **Mobile app**: React Native (Expo), offline-first via SQLite, syncs to backend when online
- **Web portal**: React 19 + Vite 8 + Tailwind CSS v4
- **Desktop app**: planned, not yet architected (added after original proposal — scope/role
  mapping still open)
- **Backend**: NestJS (Node.js), REST API
- **Database**: PostgreSQL (primary), SQLite (mobile offline), Redis (caching)
- **Auth**: JWT, role-based access control
- **Storage**: Cloudinary (photo evidence)
- **Maps**: Google Maps API (static route/proximity display, not live tracking)
- **i18n**: English, Sinhala, Tamil (react-i18next) — mobile only; the web portal ships
  English-only in v1 (see `source-code/admin/AGENTS.md`)

## Git rules

- New branch from up-to-date dev. Commit locally; ask before every push (a normal push for a branch whose push I already approved is fine; always ask before a force push or anything touching a migration).
- PRs open as draft → CI green → ready → review from Sandaru-Ruwaneka. Never approve or merge yourself.
- Merge only with an approving review, green CI, branch up to date with dev, and no changes requested.
- Stacked PRs: before merging the upper PR, change its base to dev (`gh pr edit <n> --base dev`) and wait for CI. Never merge a PR whose base isn't dev.
- Migrations: TypeORM, migration:generate --dryrun empty, up/down/up on a throwaway DB, and an Azure-copy test with a read-only check script (counts only) before merge.
  - Create migrations with the TypeORM command so they get the real timestamp: `npm run migration:generate -- src/migrations/<Name>` (or `npx typeorm-ts-node-commonjs migration:create src/migrations/<Name>` for a data-only one). Never hand-number them, and never renumber one that is already in an open PR.
  - Never edit a migration that has been applied on Azure; write a new one. (So old migrations may still mention `init.sql`.)
  - A PR that needs an Azure-copy test stays a **draft** until its results are posted on the PR (GitHub can't merge a draft). Mark it ready only after that, even if it is already approved.
- Migrations, seeds and e2e runs use local or throwaway databases only. Never Azure, never through a tunnel (a tunnel to Azure uses port 15432 only).
- Never print or log .env values or secrets.
- Break-glass (admin:recover) and platform scripts are run only by hand over SSH on the Azure VM. Never from CI, never in .env or pipeline variables.

## User roles (system logins)

Only roles that create, approve, or consume workflow data get accounts:

- Tea Estate Owner
- Tea Estate Manager
- Tea Collection Agent ("collector")
- Tea Receiving Officer
- Factory Administrator
- Factory Officer
- Factory Manager
- Employee (self-service portal only — salary history, advances, payslips)

All other org-chart roles (Machine Operators, Drivers, Quality Control staff, Store Keepers,
etc.) are **HR records only** — no login, no permissions, exist purely for payroll/attendance.
The web portal's permission model (`source-code/admin/src/context/permissions.ts`) only
implements the three factory-side roles (Administrator/Officer/Manager); estate-side and
collector-side roles are mobile-only.

---

## Core domain model: Route Management vs. Pickup Management

This is the central architectural decision of the system. **Do not conflate these two.**

### Route Management (factory-controlled)

A `Route` represents one truck's plan for one day: which truck, which collector, which driver,
which estates get visited, in what order.

**Route status** (factory sets these, not the collector):
`SCHEDULED → ACTIVE → COMPLETED`, with `DELAYED` and `CANCELLED` as factory-triggered branches
requiring a reason (e.g. "Heavy Rain", "Road Closed", "Vehicle Breakdown").

- Factory creates the route in the morning → `SCHEDULED`
- **Collector** presses "Start Route" → `ACTIVE` (this is the *only* route-status action a
  collector can take — everything else is factory-only)
- Factory can set `DELAYED` or `CANCELLED` at any time before completion; this is **manual only**,
  never system-inferred
- `CANCELLED` blocks all new pickup requests against that route for the day
- All estates on the route get notified on `ACTIVE`, `DELAYED`, and `CANCELLED` transitions

A `RouteStop` belongs to a route and an estate, and can have `has_tea_pickup` and/or
`has_fertilizer_delivery` — fertilizer delivery is **not** a separate workflow, it's a flag on
the same stop.

### Pickup Management (estate-controlled)

A `PickupRequest` is created by an estate owner and is independent of route status — a route
being `ACTIVE` does **not** mean every pickup on it is resolved.

**Pickup status**: `PENDING → ACCEPTED → ON_THE_WAY → PICKED_UP → COMPLETED`, with `EXPIRED` and
`CANCELLED` branching off `PENDING`.

- Owner selects a **factory** (not a specific collector) when creating a request
- **Auto-assignment**: system matches the request to whichever collector is `ACTIVE` on the
  estate's route — the owner never picks a person directly
- **One active pickup request per estate per day.** A new request to a different factory can
  only be submitted after the current one is `EXPIRED` or `CANCELLED` — no parallel requests
- Response deadline: if the collector doesn't accept/decline in time, system auto-expires it
  and notifies the owner, who may then try another factory
- Collector can accept or decline an *individual stop* (not the whole route) with a required
  reason on decline

### Why decoupled

Keeps factory-level logistics (trucks, routes, drivers) cleanly separate from estate-level
interactions (requests, weights, confirmations). Reduces contention and makes each side's state
machine independently reasoned-about.

---

## Weight verification (no OTP/SMS, anywhere)

The proposal originally mixed OTP-based and photo-based verification across different diagrams —
this was resolved: **photo evidence only, everywhere**, because SMS/OTP is unreliable in rural
areas with poor signal. Do not reintroduce OTP/SMS confirmation steps.

Sequence:
1. Collector measures weight, enters it in the app
2. **Estate owner confirms on the collector's device** (taps Confirm on the agent's phone screen)
   — not a text message, not a network round-trip, works fully offline
3. Photo evidence of the scale/weighing is captured (uploads to Cloudinary if online, queues
   locally if offline)
4. At factory receiving, the Receiving Officer re-weighs and the Receiving Officer assigns a
   tea grade (`Super` or `Normal`) at the same step
5. If collected weight vs. factory weight differs beyond a configured threshold → system
   **auto-generates a complaint** (do not just store both numbers silently)

**Grading is factory-side only (decided 2026-10-09).** Tea collection agents and estate owners
record only the collected (estate) weight — never a grade. Grades are assigned at the factory
during receiving/grading, as **grade lines**: one delivery can carry several lines
(`delivery_grade_lines`: Super and/or Normal, at most one line per grade per delivery), and the
delivery's graded total is the **sum of its lines** — never a separately stored total. Rules that
follow from this:
- The mobile app has **no grade input anywhere** (collector or owner side).
- Grade-line create/edit is restricted to factory roles; agents and owners can never write one.
- The estate weight stays its own field (`tea_collection_records.weight_kg`) — it's what the
  mismatch check compares the graded total against, so it is never overwritten by grading.
- Before any grade line exists, the delivery displays as **Ungraded** (showing the estate weight).
- Grade is a reference/enum value on the line, not a per-grade weight column, so a grade catalogue
  can replace the Super/Normal enum later by migration. Pricing a line uses the ADM-01 rate
  version effective on the collection date.

## Offline behavior

Two distinct problems, don't conflate them:

1. **User is offline and can wait** → standard offline-first pattern. Data (collection records,
   photos, pickup requests) is written to local SQLite with a `QUEUED_OFFLINE` status, synced
   automatically when connectivity returns, then promoted to real system status (e.g.
   `QUEUED_OFFLINE` → `PENDING` for a pickup request, which only then enters route-matching).
2. **User is offline and needs a collector *today*** → auto-assignment logic runs server-side
   and cannot function without connectivity. Fallback: cache the estate's usual/assigned
   collector's phone number and the factory dispatch line locally (refreshed opportunistically
   whenever online), and surface a "no connection — call your collector directly" screen. This
   maps to the pre-existing phone-call-based pickup method (see below), not a new mechanism.

GPS note: capturing a coordinate does **not** require internet (device GPS chip works offline).
Only rendering map tiles does. So the pickup location pin should always be captured, online or
not — just skip the visual map preview until connectivity returns.

## Manual / offline collection records (phone-arranged pickups)

Some estate owners have a personal relationship with a specific collector and just call them
directly, bypassing the app entirely. This is legitimate and expected, not an edge case to
eliminate. To keep these estates in the payment calculation pipeline, the collector can create a
**manual collection record** after the fact — same fields as a normal completed pickup (estate,
weight, photo), just created directly with `status = COMPLETED` and no preceding
`Pending/Accepted` history.

---

## Payment calculation

```
Gross Revenue = (Super Tea Weight × Super Rate) + (Normal Tea Weight × Normal Rate)
Net Payable   = Gross Revenue − Transport Cost − Fertilizer Deductions − Advance Payments
```

- Transport cost is **skipped entirely** for estates that self-deliver to the factory
  (`self_delivered` flag on the collection record)
- Fertilizer deductions come from approved fertilizer borrowings (fertilizer is requested/
  approved separately from the tea-pickup flow, but *delivered* via the same route stop)
- Advance payments are owner-requested before month-end, tracked with request date/amount/status
- Output: a payment statement per estate per month, exportable as Excel/CSV/PDF for bank
  submission

Employee payroll follows a parallel but separate calculation: shift-based pay (Day/Day OT/
Night/Night OT, different rates), with employee-requested salary advances deducted at month end,
also exportable as a bank payment file. **Implemented 2026-07-26** (Employees + Payroll vertical
slice) — each employee carries four hourly rates; a payroll "generate" step aggregates that
period's `employee_attendance` rows into hour buckets and multiplies by the employee's rates
*at generation time* (snapshotted onto the row, so a later rate change never alters a past run);
"process" then finalizes Pending rows the same way settlements do (missing-bank exclusion,
advance-deduction flip). This is more live computation than Estates' settlements, which stayed
snapshot-only because their inputs (`grade_rates`, fertilizer) don't exist yet — here the inputs
(rates, attendance) were built in the same slice.

The ~Rs. 3 per-transaction bank charge is **not deducted from any payee** (resolved 2026-07-26,
Estates + Payments slice): estate owners and employees are never charged a per-transaction fee.
Instead the **factory** is billed a separate periodic platform fee (6-monthly or annually) —
that's SaaS billing, unrelated to the tea settlement/payroll math above, and out of scope for the
payment calculation itself. Earlier drafts of this file described this charge as a per-transaction
deduction from net payable; that direction was superseded by this decision.

---

## Deferred / explicitly out of scope

- **Collector quota/constant-weight penalty system**: if a factory expects a set weight from a
  collector and they under-deliver, some factories dock the collector's own pay. This is a real
  business rule but is **deferred to a future phase** — don't build it into v1's payment schema,
  though the schema should be extensible enough to add it later as another deduction line item.
- **Live GPS/vehicle tracking**: only static route visibility and one-time pickup-location pins
  are in scope. Continuous location tracking is explicitly out of scope.
- **SMS-gateway-based request submission**: raised as a possible offline fallback but would
  require new infrastructure (SMS gateway) — treat as a stretch goal, not core scope.
- **Web portal dark mode**: tokens are structured to make it a single-file add later, but v1
  ships light-mode only (see `source-code/admin/AGENTS.md`).

## Key entities (for schema design)

```
Factory, Route, RouteStop, PickupRequest, Estate, Collector, Truck,
CollectionRecord, TeaGrade, Complaint,
Employee, SalaryAdvance, Attendance,
MonthlyPayment, PaymentDeduction, PaymentStatement
```

Notable fields worth preserving in any implementation:
- `Route.status_reason` — required whenever status is `DELAYED` or `CANCELLED`
- `PickupRequest.gps_pin` — captured offline-capable, distinct from live tracking
- `PickupRequest.estimated_weight` vs `CollectionRecord.actual_weight` — both stored, mismatch
  triggers `Complaint` when beyond threshold
- `CollectionRecord.self_delivered` — boolean, skips transport deduction
- `CollectionRecord.owner_confirmed` — on-device confirmation flag, separate from photo evidence

---

## Implementation status (this branch: `feature/UI-web-portal-extended`, as of 2026-07-18)

**Web portal (`source-code/admin/`) — ALL SIX MODULES UI-COMPLETE as of 2026-07-18.** React 19 +
Vite 8 + Tailwind v4. Design-token foundation (hybrid Harboost palette: brand green `#53cf81`
for accent/logo/charts, darkened `#1b8b4e` for AA-safe interactive primary — now `#1d6839`, see the Dashboard section) validated at
`/design-foundations` (FND-01). Built 2026-07-17: Global screens (Login, Dashboard, Notification
Center, Search, Profile) + Employee Management (EMP-01..14). Built 2026-07-18: Fertilizer
Inventory (FERT-01..04, new `AlertList` pattern), Tea Estate Owner (EST-01..09, two
HighStakesConfirmFlow uses: issue-advance and settlement processing with expandable
gross/transport/fertilizer/advance breakdown), Tea Leaf Collection (COL-01..04, new
`PhotoEvidenceGallery` pattern; COL-02 is a provisional "Pending Agent Confirmation" exception
entry, NOT a weight override — preserves the agent-entered-weight constraint §7.1; Confirmed
records are locked — since 2026-10-16 after a short OPEN window, with a Manager-approved correction path instead of Flag-for-Correction), Reports & Analytics (RPT-01..04,
shared `ReportViewer` + `ReportActionsBar`; RPT-04 Daily Expense Entry fills the §8.1.6 gap),
Administration (ADM-01..04 behind `AdminGuard`: Factory Setup with VERSIONED grade-rate history,
Users & Roles with the editable permission matrix that the data-driven `permissions.ts` model
was built for, System Settings, read-only Audit Logs). Design decisions honored in the build:
the ~Rs. 3 bank charge is never deducted from estate owners or employees (resolved 2026-07-26 —
see Payment calculation above); grade rates are versioned by effective date so past settlements
never recalculate; reports aggregate Confirmed collection records only. Permissions stay
data-driven (`src/context/permissions.ts`).
Most data is still mock (`features/*/data.ts`), shaped to match a future REST contract — wiring the
remaining modules to the real backend is the remaining web-portal work. `ComingSoon` stub was
removed. Build + lint clean. See `source-code/admin/AGENTS.md` for conventions.

**Auth is now wired to the real backend (2026-07-21, `feature/auth-slice`).** The data-fetching
seam the roadmap called for now exists: `src/lib/api.ts` (typed `ApiError`, attaches the JWT,
maps 401 → logout, and turns a network failure into a diagnostic "backend unreachable" message)
plus `src/services/auth.ts`. `AuthContext` performs real JWT login and hydrates the session via
`GET /auth/me` on load. Login is **phone + password** (not email), with per-field validation and a
password-reveal (eye) toggle in `LoginPage`.

**Fertilizer Inventory reworked (2026-07-22, `feature/fertilizer-stock-position`, committed).**
Per the fertilizer addendum, the module now distinguishes **On hand ≠ Available**
(`Available = On hand − Committed − Expired`) to prevent over-commitment. The
`onHand − committed` math lives in exactly one place — the single-source-of-truth
`features/fertilizer/position.ts`. Added the request workflow: FERT-05 request queue, FERT-06
request detail (approval with FEFO allocation + override), FERT-07 log-phoned-in request; plus
FERT-02 (stock movement now request-linked unless ad-hoc + reason) and FERT-04 (alerts show
demand coverage) amendments, with routing and a "Fertilizer Requests" nav item. Still mock data —
not yet backend-wired.

**Tea Leaf Collection wired to the real backend (2026-07-26, `feature/collections-slice`) — the
first complete DB→backend→portal vertical slice built after auth, per `PLAN.md` Phase 2.1.** All
four screens (COL-01 list, COL-02 exception entry, COL-03 detail, COL-04 edit) now read/write
through TanStack Query + `src/services/collections.ts` instead of `features/collections/data.ts`.
Server-side enforces exactly what the UI already implied: Confirmed records are locked (edit →
409; grading changes go through the OPEN window or a correction request, see the 2026-10-16 section); grade can only be set once status is Collected; Manager
role is read-only (403 on any write); exception entries always land as **Pending Agent
Confirmation** with no authoritative weight (§7.1). `features/collections/data.ts` is
**intentionally kept** — `features/estates/EstateDetailPage.tsx`'s `collectionsForEstate` still
depends on it until the Estates module (2.2) is wired.

**Estate Owner wired to the real backend (2026-07-26, `feature/estates-payments-backend`) —
`PLAN.md` Phase 2.2, second module after Collections.** All nine screens (EST-01 list, EST-02
registration, EST-03 detail, EST-04 edit, EST-05 advance list, EST-06 issue advance, EST-07
settlement list, EST-08 process settlement) read/write through `src/services/estates.ts` instead
of `features/estates/data.ts`. Route assignment is server-side (least-loaded of the seeded routes
— no geo data exists yet to route by estate location) and stays read-only after registration, per
the architecture decision. Server-side enforces what the UI already implied: register/deactivate
are Administrator-only (403 otherwise); Manager is read-only on every write; settlement
processing excludes missing-bank estates rather than blocking the run (UC-054) and flips the
processed estates' pending advances to Deducted; re-processing when nothing is eligible → 409.
**The ~Rs. 3 bank charge is resolved**: no per-transaction deduction anywhere in the settlement
math — see Payment calculation above. Settlements are **process-only this slice**: rows are
denormalized with snapshot rate/deduction values (seeded, mirroring the old fixture) rather than
auto-generated from live data, since that needs `grade_rates` (ADM-01, Phase 2.6) and Fertilizer
dispatch linkage (Phase 2.4), neither built yet. EST-09 Analytics stays on mock data (self-
contained charts, no backend dependency) *as of this slice — wired to a real endpoint by the
Estate Owner Lifetime History slice, 2026-08-05, see below*. `features/estates/data.ts` is
**intentionally kept** (trimmed to just the `ESTATES` array) — `EstateAnalyticsPage`,
`CollectionExceptionEntryPage`, and Fertilizer's `LogRequestPage` still resolve estate/route/agent
from it until those flows wire to the real API; `grossRevenue`/`netPayable` moved to the new
`features/estates/calc.ts`.

**Employees + Payroll wired to the real backend (2026-07-26, `feature/employees-payroll-backend`)
— `PLAN.md` Phase 2.3, third module, "largest surface, fully greenfield."** All thirteen
non-mock screens (EMP-01 list, EMP-02 registration, EMP-03 detail, EMP-04 edit, EMP-05/06/07/08
attendance overview + entry, EMP-09/10 advance list/request/decision, EMP-11/12/13 payroll
list/process/payslip) read/write through `src/services/employees.ts` instead of
`features/employees/data.ts`. Two things this slice does differently from Estates: **roster
writes are Administrator-only end to end** (`employees` permission key is Officer=`view`, not
`edit` — a real difference from Estates where Officer could edit), and **payroll is live-computed,
not seeded snapshot** — a "Generate from Attendance" action aggregates that period's
`employee_attendance` rows × the employee's rates into Pending payroll rows (rates snapshotted at
generation time), then "Process Payroll" finalizes them (missing-bank exclusion, approved-advance
deduction flip), same UC-054-style exception handling as settlements. The registration/edit forms
gained a "Pay rates (Rs./hour)" section (Day/Day-OT/Night/Night-OT) not in the original design doc
mockup — necessary for the live computation to have real inputs. `AttendanceOverviewPage`'s grid
now reads real `employee_attendance` rows instead of a pseudo-random fill function; unmarked days
render as a neutral dot rather than defaulting to Present. `PerformancePage` (EMP-14) stays mock
(self-contained charts, no backend dependency — the same call EST-09 Analytics made in this slice,
before it was wired for real by the Estate Owner Lifetime History slice, 2026-08-05).
`features/employees/data.ts` is **intentionally kept** (trimmed to just the `EMPLOYEES` array) —
`PerformancePage`'s employee picker still reads it; `netPay` moved to the new
`features/employees/calc.ts`.

**Fertilizer wired to the real backend (2026-07-27, `feature/fertilizer-backend`) — `PLAN.md`
Phase 2.4, fourth module.** All eight screens (FERT-01 stock position + expandable batch rows,
FERT-02 movement entry, FERT-03 batch detail, FERT-04 alerts, FERT-05 request queue, FERT-06
request detail/decision, FERT-07 log-phoned-in request) read/write through
`src/services/fertilizer.ts` instead of `features/fertilizer/data.ts`/`position.ts` — both fixture
files are **deleted this slice** (unlike Estates/Employees, which kept a trimmed fixture for a
still-mock sibling page; Fertilizer had no such holdout). Stock arithmetic (on-hand/committed/
available/coverage) is computed **server-side only**, at `GET /fertilizer/positions` — the client
never recomputes it; `features/fertilizer/lib.ts` keeps only pure *presentation* helpers (expiry
status, FEFO allocation as a display suggestion, request-availability lookups) that read whatever
was last fetched. The resolved business question shows up directly in the data model: an Outgoing
stock movement's `linkedRequest` stays optional — ad-hoc dispatch (no request behind it) and
request-linked dispatch both draw down the same batch ledger, and a linked dispatch advances the
request's `dispatchedQtyKg` and flips its status (Approved → Partially Dispatched → Dispatched).
Decide (approve/reject/cancel a request) is **Administrator-only** — Officer's `edit` level covers
logging requests and recording movements, but not the approval decision itself (a three-way split
that doesn't exist in any other module's permission column).

**Reports wired to the real backend (2026-07-27, `feature/reports-backend`) — `PLAN.md` Phase
2.5, fifth module.** All four screens (RPT-01 Collection, RPT-02 Revenue, RPT-03 Expense, RPT-04
Log Daily Expense) read/write through `src/services/reports.ts` instead of the deleted
`features/reports/data.ts` fixture (`types.ts` kept, per the recipe, plus a small
`REPORT_PERIODS` constant — the five seeded months, Mar–Jul 2026 — since there's no "list
available periods" endpoint). Unlike every prior slice, RPT-01/02 needed **no new tables** —
`ReportsService` aggregates read-only off `tea_collection_records`/`settlements`/`payroll_runs`
(the same second-repository-binding pattern Fertilizer used for `EstateEntity`), so Reports is
the first module that's pure aggregation over other modules' data rather than owning a workflow.
RPT-01 filters to **Confirmed collection records only** (§ reports doc); RPT-02 counts only
**processed** settlements as realized revenue — a period with nothing processed yet (e.g. July,
whose settlements seed as `Pending`) correctly shows zero, not an error. RPT-03's expense split
unions three sources: Payroll (`payroll_runs.gross`) and Fertilizer/Transport
(`settlements.fertilizer_deduction`/`transport_cost`) are **derived** at query time, never
duplicated as rows; only the manual Utilities/Maintenance/Miscellaneous/Other entries RPT-04
logs live in the new `expense_entries` table. Each report endpoint accepts an optional
`?period=YYYY-MM` and **defaults to the latest month with data** when omitted, so the page loads
something real on first render rather than an empty/error state. Fixed a pre-existing permission
gap while wiring RPT-04: `reports` was `'view'` for both Officer and Manager in
`permissions.ts`, which would have shown Manager a "Log Daily Expense" button the backend then
403s — bumped Officer to `'edit'` (matching every other module's Officer-edits/Manager-views
split), so the button now hides for Manager via the existing data-driven `can()` check rather
than a hardcoded role branch.

**Administration wired to the real backend (2026-07-28, `feature/administration-backend`) —
`PLAN.md` Phase 2.6, the sixth and final web-portal module.** All four screens (ADM-01 Factory
Setup, ADM-02 Users & Roles, ADM-03 System Settings, ADM-04 Audit Logs) read/write through
`src/services/admin.ts`; there was no `features/admin/data.ts` fixture to delete (its mock arrays
lived inline in the page files), and the Public* shapes were lifted into a new
`features/admin/types.ts` per the recipe. Two things became server-driven that previously weren't:
- **Permissions are now truly data-driven end to end.** The `role_permissions` table (one row per
  role×module, seeded from the portal's `DEFAULT_PERMISSIONS`) is the runtime source of truth.
  `AuthService.buildPublicUser()` attaches the user's own role map onto `PublicUser.permissions`
  (returned on both login and `/auth/me`); `AuthContext.level()` reads
  `user.permissions?.[module] ?? DEFAULT_PERMISSIONS[...]` — the client constant is now only a
  fallback. `can()`/`level()` signatures are byte-identical, so **no page or guard changed**.
  ADM-02's matrix editor writes back via `PUT /admin/permissions`; the **Administrator row is
  immutable server-side** (a real downgrade attempt 403s — the factory always keeps one
  unrestricted account). Changes take effect at a user's next login (the map is baked into the
  login response, not re-fetched per request).
- **Audit capture is real and cross-cutting.** A shared `AuditService.record(actor, {...})` (in
  the new `AuditModule`, imported by every write module) inserts one `audit_logs` row after each
  successful mutation across Collections, Estates, Employees, Fertilizer, Reports, and Admin. It
  is **best-effort** — wrapped in try/catch so an audit-insert failure can never roll back or
  break the business mutation. Exception since 2026-12-24: money decisions use the fail-closed
  `recordOrThrow` (see "Money decisions: locks and a fail-closed audit" below). `GET /audit` (Administrator-only, matching `AdminGuard`) feeds
  ADM-04. This closed the temporary "no audit_logs table yet" note in `CollectionsService.flag`.

ADM-01 grade rates are a real effective-dated `grade_rates` table (newest `effective_date` is
"current"); because settlements already snapshot their rate at settlement time, adding a new
version never retro-recalculates past settlements. ADM-02's System Users tab lists factory users
by joining `users`+`factory_employees`; **suspend is real** — it flips `users.status` and a
suspended account is then rejected at login (401), and `users.last_login_at` is stamped on each
successful login. Password reset stays a stub (records an audit entry; no email infra until Phase
3). ADM-03 persists to a key/value `system_settings` table. Left static (no backing table this
slice, noted in code): ADM-01's General Info / Transport / Beneficiary Items tabs, and the
audit-log CSV/PDF export button.

**Estate Owner Lifetime History (2026-08-05, `feature/estate-lifetime-history`) — amends EST-03,
adds EST-10.** Turns EST-03 from four disconnected tabs (Deliveries/Payments/Advances/Documents,
each with its own date column and no shared total) into a lifetime relationship view. Built
against the addendum doc `estate-owner-lifetime-history-addendum.md`; three real gaps the spec
assumed away had to be resolved before it could be built:
- **Fertilizer had no money on it anywhere** — no rate on a batch, and the pre-existing
  `fertilizer_charges` table (unused: no entity, no rows) was keyed 1:1 on
  `fertilizer_request_id`, which can't hold an ad-hoc dispatch or the repeated partial dispatches
  one approved request legitimately produces. **Redefined** `fertilizer_charges` to one row per
  *dispatch event* (`stock_movement_id` UNIQUE, nullable `estate_id`/`fertilizer_request_id`,
  `settlement_id` set once recovered) and gave `RecordMovementDto` an optional `ratePerKg` (+
  `estateId` for ad-hoc dispatches — `destination` stays free text, never fuzzy-matched against an
  estate name for billing). `recordOutgoing` now writes a charge alongside the dispatch when a
  rate is given; a linked request's estate always wins over an explicitly-passed one.
- **Dispatches had no structured estate link** — `stock_movements.destination` was free text.
  Added `stock_movements.estate_id`, set from the linked request's estate or the caller's explicit
  `estateId`.
- **Every estate's `created_at` was ~seed time**, so "Member since" would read ~0 months for
  everyone. Added `estates.registered_on` (a genuine tenure anchor, distinct from the row-insert
  timestamp) and backfilled it staggered 2019–2023 across the 5 seeded estates, plus sparse
  Sep-dated confirmed deliveries/processed settlements/priced dispatches per year so the feature
  demos with real multi-year depth (Green Valley Estate, registered 2019-03-01, is the flagship
  long-tenured example — matches the addendum's own worked example almost exactly).
- Two orphaned, unused tables (`monthly_payments`, `payment_deduction_items` — predating the
  Estates slice, 0 rows, no entity, superseded by `settlements`) were dropped outright rather than
  worked around, since `payment_deduction_items`' only reason to exist was pinning down
  `fertilizer_charges`' old shape.

New backend surface — all on `EstateLifetimeService` (`estates/estate-lifetime.service.ts`),
JWT-guarded, no caching (computed per request; the addendum's own §11 open item 31 recommends a
cache, deliberately deferred — the endpoint boundary means one can be added later without touching
a caller, and at dev scale a cache is premature): `GET /estates/:id/lifetime` (the §3 shared
selector — deliveries count Confirmed only, earnings count processed settlements' gross only, same
rules RPT-01/02 use; outstanding = Σ charges − Σ recovered; disputes roll up collection records'
`mismatch` field, `resolved` is honestly 0 since no resolution tracking exists anywhere in this
schema); `GET /estates/:id/timeline` (the merged Delivery/Fertilizer/Settlement/Advance/Account
feed — Account entries read the Administration slice's `audit_logs`, filtered to rows whose
`record` matches this estate's formatted id; always closes with a synthetic `Registered` entry from
`registered_on`, since route reassignment doesn't exist in this system — route is system-assigned
at registration and never edited, addendum §11 item 34); `GET /estates/:id/analytics` (EST-09's
real numbers, replacing the old hardcoded `REVENUE_TREND`/`GRADE_SPLIT`/`FACTORY_AVG_*` frontend
constants — factory averages computed over a trailing 6-month window); and paginated
`GET /estates/:id/{deliveries,payments,advances}` (page size 25, default last-90-days window,
`?from=`/`?to=` overrides it — "View all" on the frontend passes an early `from`).

Frontend: `LifetimeSummary`/`OutstandingPanel` (the strip on Overview — the Outstanding figure is
tinted primary/warning-amber when owed, success-green "Fully settled" at zero, **never
danger-red**, since owing for recently-issued fertilizer is normal); `EstateTimelineTab` +
`TenureRibbon` (EST-10 — the signature element, a single `--gradient-hero` vertical rail, dark
`#0D2E19` at the bottom/oldest flowing to bright Harboost `#53CF81` at the top/newest, second
application of the Provenance Trail thesis after COL-03's photo trail — leaf nodes for deliveries,
rings for settlements, dots for fertilizer/advance/account, a hollow marker for Registered); a new
**Analytics** tab on EST-03 renders the same `EstateAnalyticsBody` the standalone EST-09 route
uses, just pre-scoped, no duplicate component. Motion: entries fade+rise capped at the first 6 —
enforced structurally by the array index itself (`i < 6`), so "load more" pages, which always start
at index 25+, can never retrigger it; a filter change remounts the feed (React's own
reset-state-via-`key` idiom) so a fresh first-6 animation there is a legitimate new "first load",
not a replay. The ribbon draws once per mount only (`useRef` guard read/written inside a
`useEffect`, never during render — this codebase's ESLint config flags any render-phase `.current`
read as an error). Lifetime figures never count up (`useCountUp` is for live/today figures, not
settled history).

**Estate Owner Directory (2026-08-05, `feature/estate-owner-directory`) — amends EST-01.** Grew out
of a plain question: "where do I browse all the estate owners?" The roster page already existed
(`EstateListPage.tsx`) but was invisible (no sidebar entry — the one nav item pointing at `/estates`
was labelled "Estate Owner Payments" and filed under Finance) and moneyless (only column was YTD
kg; no last payment, no outstanding, no lifetime figure, and `DataTable` had no sorting at all, so
"in order" meant insertion order). Rather than add a second, parallel "directory" page — which
would drift from the roster page over time — **EST-01 was turned into a role-aware directory**:
same table, same backend shape, three views (Management/Payments/Oversight) that swap default
columns, sort, filters, primary action, row actions and empty-state copy.

Which view renders is driven by `level('estateOwners')` (`'approve'|'edit'|'view'|'none'` →
management/payments/oversight), **never `user.role`** — this repo's hardest non-negotiable
(`AGENTS.md`: "gate UI with `useAuth().can(module, level)`, never hardcode `if (role === ...)`").
That matters beyond style: if an Administrator regrades Officer down to `view` in ADM-02, that user
correctly drops to the read-only Oversight view on their very next login — a role-keyed version
would keep showing them payment actions they can no longer take. Two things the original per-role
design asked for don't exist in this system and weren't faked in: a per-row "Issue Settlement"
(EST-08 processes every Pending settlement in one bulk run — `estates.service.ts` says outright
"there's no per-settlement targeting" — so the Payments view's row action is **View payments**,
deep-linking to EST-03's Payments tab via a new `?tab=` query param `EstateDetailPage` now reads
into `DetailPageWithTabs`' `defaultTab`); and per-role column-visibility design docs that aren't in
this repo (`tea-estate-owner-screen-prompt.md` etc. don't exist here) — the amended contract lives
in this file instead.

New backend: `GET /estates/directory` (`EstateLifetimeService.directory()`) — deliberately a
separate endpoint from `GET /estates`, which four other screens (`IssueAdvancePage`,
`EstateAnalyticsPage`, `LogRequestPage`, dropdowns) use for lightweight id+name lookups that
shouldn't pay for roster-wide aggregation. One grouped pass over estates/owners/confirmed
collections/processed settlements/charges/documents (same shape as the existing
`factoryAverages()` helper), applying the *same* §3 rules `lifetime()` uses per-estate — Confirmed
deliveries only, processed-settlements-only earnings, outstanding = Σ unrecovered charges — so a
directory row always agrees with what EST-03 shows for that estate; nothing is summed twice with
different rules. Returns `EstateDirectoryRow[]` (`estate-lifetime-map.ts`), including a 6-month
`qualityTrend` for the Oversight view's sparkline and a `documentCount` (cheap addition to the same
query, not a new endpoint).

`DataTable` (18 existing consumers) gained two **additive, opt-in** capabilities so no other screen
changed: per-column `sortable`/`sortValue` (click-cycles asc → desc → none, `aria-sort`) and
`hideable` + `columnPrefsKey` (a "Columns" popover, persisted to `localStorage` the same way the
existing density toggle is) plus `initialHidden` for a view's pre-localStorage default. New
`components/charts/Sparkline.tsx` (a bare recharts `LineChart`, no axes/tooltip) is the first
consumer of `hideable`. `formatTenure()` (was a private helper duplicated nowhere — now promoted to
`lib/format.ts`) is shared by `LifetimeSummary` and the directory's Registered/Tenure columns.

Nav (`components/layout/nav.ts`): added **Estate Owners** → `/estates` under **People** (the actual
browse entry point this whole slice was about); repointed Finance's existing **Estate Owner
Payments** to `/estates/settlements` (the real payment-processing screen) instead of the roster, so
the two entries no longer point at the same route under different names.

**EST-03 gained a Fertilizer tab (2026-08-05, same branch) — fixing the Timeline's Fertilizer
"View" link, which went through two wrong destinations before this.** It started as a hardcoded
`/fertilizer` constant (the factory-wide inventory list). The first fix pointed it at the
request/batch detail pages instead — better, but still factory-side, and every one of an estate's
ad-hoc historical dispatches typically draws from the *same* batch (a `LOT-HIST-0001` placeholder
for pre-2026 records), so every one of that estate's View links landed on the identical page. The
actual gap: EST-03 had no list of the owner's *own* fertilizer records anywhere — Overview already
headlines "Fertilizer taken" and "Outstanding to factory" from this exact data, but there was
nowhere to see the line items behind those figures. Added `EstateLifetimeService.fertilizerFor()` +
`GET /estates/:id/fertilizer` (mirrors `advancesFor()`; page size 25, default last-90-days window)
and a new **Fertilizer** tab (Date · Item · Quantity · Rate/kg · Total · Status · Request · Lot) —
`Status` is Deducted (+ its settlement id) in success-fg or Outstanding in warning-fg, same
never-danger-red rule as `OutstandingPanel`; `Request`/`Lot` are still clickable through to the
factory-side pages, just no longer the *destination*. The timeline entry's `recordHref` is now
`/estates/:id?tab=fertilizer&record=FC-…` (a new `formatChargeId` id, since the charge — not the
batch or request — is the row actually being listed). A deep-linked charge can be years old, and
the tab defaults to last-90-days like every other paginated tab, so `EstateDetailPage` derives that
tab's `showAll` from whether `?record=` is present, forcing all-time so a historical row is actually
on screen. `DataTable` gained one more additive prop for this, `highlightRowKey`, tinting the
deep-linked row the same way the existing bulk-select tint does. Known, accepted limit: past 25
charges for one estate the highlighted row could be off the first page — not worth solving at
today's data volume (largest estate has 6).

**EST-03's tabs had to become URL-driven (2026-08-05, same day) — the View link set the right URL
but the page didn't move.** The first cut of the above seeded state at mount
(`useState(() => !!highlightRecord)` for `showAll`, and `DetailPageWithTabs`'s own
`useState(defaultTab ?? tabs[0]?.id)` for the active tab) — but a `useState` initializer only runs
on first mount, and clicking View while already on `/estates/:id` is a **same-route** navigation:
React Router updates the query string, `EstateDetailPage` stays mounted, neither initializer
re-runs, and the tab silently never switches. Fixed by making the URL the actual source of truth
instead of a one-time seed (**tab rows, 2026-12-24:** the shared `components/ui/Tabs` never widens the page — a row that doesn't fit scrolls sideways with a fade and an arrow on each side that has hidden tabs; every tab stays in the Tab order, ArrowLeft/Right/Home/End move focus, and the focused or selected tab is scrolled fully into view; a row that fits looks exactly as before; `e2e/tabs.spec.ts`): `DetailPageWithTabs` gained an opt-in **controlled mode**
(`activeTab`/`onTabChange` props, standard controlled/uncontrolled split — its other two consumers,
EMP-03 and the fertilizer batch page, pass neither and are untouched); `EstateDetailPage` now
*derives* `activeTab`, `highlightRecord`, and `fertilizerShowAll` from `searchParams` every render
instead of capturing them once. Tab clicks write `?tab=` back via `setSearchParams(..., {replace:
true})` and drop `record` (a highlight belongs to the arrival, not a tab clicked into afterward);
`replace` keeps ordinary tab-browsing out of the history stack while the Timeline's `navigate()`
push still gives Back a real "return to Timeline". The `useEffect`-based "sync a prop into state"
fix that comes to mind first isn't available here — this repo's ESLint bans `setState` inside
`useEffect` (`react-hooks/set-state-in-effect`) — which is exactly why derived-from-render, not
effect-synced, is the pattern to reach for the *next* time a same-route deep-link needs to move
something that used to be `useState`-seeded.

**Backend (`source-code/backend/`) — auth, collections, estates, employees, fertilizer, reports,
and administration slices built; all six web-portal modules now backend-wired.**
The default NestJS scaffold (`app.controller.ts`, `app.service.ts`, their spec, and the e2e test)
was **deleted**; `package.json` now depends on TypeORM, pg, @nestjs/jwt, passport-jwt, bcrypt, and
class-validator. Built:
- **Auth** (`src/auth/`): `POST /auth/login` (phone + password → JWT) and `GET /auth/me`; JWT
  payload is `{sub, role}`. Login errors are situational (phone-not-found vs. wrong-password).
  DB-role → app-role mapping in `src/auth/role-map.ts` (`factory_admin→Administrator`,
  `factory_officer→Officer`, `factory_manager→Manager`; non-factory roles are rejected).
- **Users** (`src/users/`): User / Factory / FactoryEmployee entities + service; users are keyed
  by **phone**, not email; the profile join reaches `factory_employees → factories`.
- **Collections** (`src/collections/`): `GET/PUT /collections(/:id)`, `POST /collections`
  (exception entry), `POST /collections/:id/flag`, all JWT-guarded. Business rules (lock, grade
  gate, Manager-read-only, provisional-record creation) live in `collections.service.ts` with unit
  tests in `collections.service.spec.ts`. DB↔portal status/grade mapping in `collection-map.ts`
  (mirrors `auth/role-map.ts`'s pattern) — the DB stores snake_case, the API returns the portal's
  exact `CollectionRecord` shape (Title Case statuses, `photos`/`timeline` as JSONB passed through
  near-verbatim).
- **Estates** (`src/estates/`): `GET/POST/PUT /estates(/:id)`, `PATCH /estates/:id/deactivate`,
  `GET/POST /estates/advances`, `GET /estates/settlements`, `POST /estates/settlements/process`,
  all JWT-guarded. Business rules (Administrator-only register/deactivate, Manager-read-only,
  missing-bank exclusion, advance-flip-to-Deducted, least-loaded route auto-assignment) live in
  `estates.service.ts` with unit tests in `estates.service.spec.ts`. DB↔portal mapping in
  `estate-map.ts` (same pattern as `collection-map.ts`), including `formatEstateId`/
  `parseEstateId` for the `EST-0001`-style business id (formatted from the `estates.id` serial,
  not stored). New estate owners get a `users` row provisioned via `UsersService.createUser`
  (phone-keyed, random password — no distribution flow yet, deferred to mobile login, Phase 3).
- **Employees** (`src/employees/`): `GET/POST/PUT /employees(/:id)`, `PATCH
  /employees/:id/deactivate`, `GET/POST /employees/attendance`, `GET/POST /employees/advances`,
  `PATCH /employees/advances/:id/decide`, `GET /employees/payroll`, `POST
  /employees/payroll/generate`, `POST /employees/payroll/process`, all JWT-guarded. Business rules
  live in `employees.service.ts` with unit tests in `employees.service.spec.ts`:
  Administrator-only roster writes (a stricter gate than Estates — Officer is view-only on the
  roster there too); attendance-mark/advance-decide/payroll-generate/process all reject Manager;
  advance decisions accept both Officer and Administrator; `generatePayroll` aggregates
  `employee_attendance` hours × the employee's *current* rates, snapshotting both onto the
  `payroll_runs` row (a later rate change never alters a past run); `processPayroll` excludes
  missing-bank rows and flips contributing Approved advances to `deducted`. DB↔portal mapping in
  `employee-map.ts` — unlike `estate-map.ts`/`collection-map.ts`, every enum here uses the *same*
  string on both sides (the DB CHECK constraints were written to match the portal's types
  directly), so it's just id-formatting (`formatEmployeeId`/`parseEmployeeId`, `EMP-0001`-style)
  plus the `PublicEmployee`/`PublicAdvance`/`PublicAttendance`/`PublicPayrollRow` shapes — no
  DB→App conversion tables needed. `employees` is a **new, separate table** from the pre-existing
  `factory_employees` (the auth/permission subtype table for the 3 factory login roles) —
  intentionally unrelated; `hasLogin` on an `employees` row is a stored flag only, since Employee
  self-service login is out of scope for this admin-portal slice (this module never provisions a
  `users` row, unlike Estates' owner-registration flow).
- **Fertilizer** (`src/fertilizer/`): `GET/POST /fertilizer/batches`, `GET /fertilizer/batches/:id`,
  `PATCH /fertilizer/batches/:id/discard`, `GET /fertilizer/positions`, `GET/POST
  /fertilizer/requests`, `GET /fertilizer/requests/:id`, `PATCH /fertilizer/requests/:id/decide`,
  `GET/POST /fertilizer/movements`, all JWT-guarded. Business rules live in
  `fertilizer.service.ts` with unit tests in `fertilizer.service.spec.ts`: the position/coverage
  arithmetic (on-hand/committed/available, Healthy/Tight/Short) is computed here and only here;
  decide is Administrator-only while logging/recording is Officer+ (Manager read-only, same
  three-tier split as the other modules but with an extra approve-vs-edit distinction unique to
  this one); an Outgoing movement's `linkedRequest` is optional (ad-hoc allowed) but when present
  must reference a request with `Approved`/`Partially Dispatched` status and enough remainder, and
  advances `dispatched_qty_kg` + flips status (→ `Partially Dispatched` or `Dispatched`). DB↔portal
  mapping in `fertilizer-map.ts` — same shared-enum, id-formatting-only pattern as
  `employee-map.ts` (`formatBatchId`/`formatMovementId` → `FB-0001`/`MV-0001`;
  `formatRequestId` → `FR-2026-0001`, embedding the request's creation year cosmetically). Reads
  a second `EstateEntity` repository (registered in `fertilizer.module.ts` alongside its own
  entities) purely to resolve estate name + owner id — Estates doesn't model `estate_employees`
  managers at the app layer, so `fertilizer_requests.requested_by` is nullable and always null
  from this module (see Database status below).
- **Reports** (`src/reports/`): `GET /reports/collection`, `GET /reports/revenue`, `GET
  /reports/expenses`, `POST /reports/expenses`, all JWT-guarded, each GET accepting an optional
  `?period=YYYY-MM` (defaults to the latest month with data). Business rules live in
  `reports.service.ts` with unit tests in `reports.service.spec.ts`: collection totals filter to
  **Confirmed** records only; revenue counts only **processed** settlements (`super_kg×super_rate
  + normal_kg×normal_rate`) as realized income; expenses union three sources — Payroll
  (`payroll_runs.gross`) and Fertilizer/Transport (`settlements.fertilizer_deduction`/
  `transport_cost`) computed on the fly, plus manual entries from the new `expense_entries` table
  — and `createExpense` is Officer+ (Manager read-only, same tier as every other module).
  `ReportsModule` registers no entities of its own for aggregation — it binds read-only onto
  `CollectionRecordEntity`/`SettlementEntity`/`PayrollRunEntity` (same second-repository pattern
  Fertilizer used for `EstateEntity`) alongside owning `ExpenseEntryEntity`. `reports-map.ts`
  holds the period-key helpers (`'YYYY-MM'` ↔ `'Month YYYY'` label conversion, since
  `settlements`/`payroll_runs` store the latter) and the `Public*` report shapes; no DB↔portal
  enum mapping is needed since Reports doesn't own a status lifecycle.
- **Audit** (`src/audit/`): cross-cutting `AuditModule` exporting `AuditService`; imported by
  every write module. `record(actor, {action, module, record?, recordHref?, details?})` is
  **best-effort** (try/catch swallows failures — an audit write never breaks the mutation) and
  formats a running `AUD-NNNNN` id. Money decisions use `recordOrThrow(actor, input, manager)`
  instead: written in the decision's transaction, a failure cancels the decision. `GET /audit` (module/user/search filters) is
  **Administrator-only** (checked off `req.user.role`, matching the portal's `AdminGuard`). Unit
  tests in `audit.service.spec.ts` cover the shape, the id sequence, the swallow-on-failure
  contract, and filtering.
- **Administration** (`src/admin/`): `GET/POST /admin/grade-rates`, `GET/PUT /admin/permissions`,
  `GET/PUT /admin/settings`, `GET /admin/users`, `POST /admin/users/:id/{suspend,reset-password}`,
  all JWT-guarded and **Administrator-only** (`assertIsAdmin`; `administration: 'approve'`). Owns
  `grade_rates`/`role_permissions`/`system_settings` and binds read/write onto `User` +
  read-only `FactoryEmployee` for the Users tab. `admin-map.ts` holds the shared permission
  vocabulary (`ModuleKey`/`PermissionLevel`/`PortalRole`, mirrored from the portal) and the
  matrix (de)serialisation helpers. `updatePermissions` enforces the immutable-Administrator
  invariant server-side; `createGradeRate` never mutates past rows (newest effective date is
  current); `suspendUser` blocks self-suspend. Unit tests in `admin.service.spec.ts`.
  `AuthService` also binds `RolePermissionEntity` read-only to attach the caller's role map onto
  the login/`/auth/me` response (`PublicUser.permissions`), and rejects a `suspended` login.
- **Seed** (`src/seed.ts`, `npm run seed`, idempotent): three factory users, DEV creds
  `0771234567` / `Password123!` (admin / officer / manager on `…67/68/69`), plus reference
  routes/collection agents, 5 estates (1 inactive, 1 missing-bank) with owners/documents, 3 estate
  advances, 12 settlements (July pending + processed history back to March), 16 collection
  records (July fixture-detail rows plus lightweight Mar–Jun confirmed history for RPT-01's trend
  chart), 6 employees (1 suspended, 1 missing-bank) with pay rates, ~52 July-2026 attendance
  records (covering all four shift-hour buckets), 3 salary advances, a payroll run for July 2026
  computed inline in the script (same aggregation formula `generatePayroll` uses, since the seed
  script has no NestJS DI context to call the real service from) plus 4 static historical payroll
  rows (Mar–Jun) for RPT-03's trend, and 8 fertilizer batches (one intentionally past-expiry,
  reproducing the addendum's TSP-available-−200 showcase), 11 fertilizer requests (5 Approved, 4
  Submitted, 1 Dispatched, 1 Rejected — natural-keyed by `(estate, item, quantity)` for idempotent
  re-seeding, since `fertilizer_requests` has no business-key column), 6 stock movements, and 5
  expense entries (3 July + 2 earlier months, mirroring the old fixture's manual rows) — spanning
  every status each module needs. For Administration: the 33-cell `role_permissions` matrix
  (seeded from the portal's `DEFAULT_PERMISSIONS`, kept in sync via the script's
  `PERMISSION_MATRIX`), 3 `grade_rates` versions (Jan/Apr/Jul 2026), a `system_settings` baseline,
  and 5 `audit_logs` baseline rows so ADM-04 isn't empty on first load (real capture appends from
  there).
- **Config**: `app.module.ts` wires ConfigModule + TypeORM (`synchronize: false`,
  `autoLoadEntities`); `main.ts` has a global ValidationPipe and dev-tolerant CORS (see below).

The pickup-requests / reports / administration modules are still to be written — see `PLAN.md`
Phase 2.5 onward. (Route/Estate/Employee/Fertilizer now have minimal real backing; the full
Route/Pickup request state machine is still mobile-driven, Phase 3.)

> **2026-12-23:** `source-code/database/init.sql` has been removed; the TypeORM migrations are the only schema (`createdb` → `npm run migration:run` → `npm run seed`). This section is history.

**Database (`source-code/database/init.sql`, since removed) — auth unblocked, collections reconciled to the
photo-evidence design, estates extended to the full EST-01..09 contract, employees/payroll tables
added from scratch, fertilizer stock tables added and the pre-existing request table extended in
place, broader Route/Pickup reconciliation still pending.** The `users.role`
**and** `factory_employees.role` CHECK constraints were extended (2026-07-21) to include
`factory_officer` and `factory_manager`, so the web portal's two non-admin roles now authenticate
(this was `PLAN.md` Phase 0). On 2026-07-26 the old OTP-based collection lineage —
`tea_selling_requests` → `tea_collection_assignments` → `tea_collection_records` (with
`collection_otp`/`otp_verified`) → `tea_receiving_records` — was **dropped and superseded** by a
single reconciled `tea_collection_records` table matching the finalized **photo evidence only,
never OTP** design (§ Weight verification) and the web portal's status chain 1:1: business-key id
(e.g. `GV-2026-0714`), nullable FKs to `estates`/`routes`/`collection_agents` plus denormalized
display columns, `photos`/`timeline` as JSONB. `complaints.collection_record_id` and
`fertilizer_dispatches.collection_record_id` were retyped to match. This collapsed table
intentionally covers only what the web portal needs; the full Route/Pickup request state machine
(estate-initiated requests, auto-assignment) is mobile-driven and still deferred to `PLAN.md`
Phase 3 — `estate_route_mapping` and the broader `routes`/`route_stops`/`pickup_requests` model
from the domain section above are not yet built. On 2026-07-26 (same day, Estates + Payments
slice) `tea_estate_owners` gained `nic`/`contact`/`email`, and `estates` gained the full EST-01..09
contract (`address`, `route_id`/`route_name`, `self_delivery`, `status`, `ytd_deliveries_kg`,
`bank_name`/`bank_branch`/`bank_account`, audit columns) — `route_id` forward-references `routes`
(defined later in `init.sql`), so its FK constraint is added via a separate `ALTER TABLE` right
after `routes` is created rather than inline. Three new tables: `estate_documents` (metadata only,
same deferred-storage pattern as Collections' photos), `estate_advances`, and `settlements`
(denormalized with snapshot rate/deduction values — no join to `grade_rates` or
`fertilizer_dispatches`, neither exists yet). The pre-existing `monthly_payments` /
`payment_deduction_items` skeleton predates this slice and doesn't match the portal's per-estate
settlement contract — left in place, unused, rather than dropped (see the Payments section
comment in `init.sql`). On 2026-07-26 (same day, Employees + Payroll slice) four tables were added
from scratch, since none of `employee_attendance`/`payroll_runs`/`salary_advances` existed even as
stubs (unlike Estates, which extended an already-decent base): `employees` (the HR roster,
independent of `factory_employees`), `employee_attendance` (one row per employee per day, `UNIQUE
(employee_id, date)`), `salary_advances` (adds a `deducted` boolean alongside the
Pending/Approved/Rejected approval-workflow `status`, so payroll can track which Approved advances
a processed run has already applied), and `payroll_runs` (`UNIQUE (employee_id, period)`, with
`day_rate`/`day_ot_rate`/`night_rate`/`night_ot_rate` and matching hour columns snapshotted at
generation time — same effective-dated-rate principle as `grade_rates`). On 2026-07-27 (Fertilizer
slice) the pre-existing `fertilizer_requests` table — created for a dual owner/factory approval
flow the portal never built — was **extended in place** rather than replaced: added `item`,
`origin`, a portal-matching `status` lifecycle (`Submitted → Approved → Partially Dispatched →
Dispatched → Deducted`, `Rejected`/`Cancelled` terminal), `approved_qty_kg`/`dispatched_qty_kg`,
and `decided_by`/`decided_on`; the legacy `owner_status`/`factory_status` columns stay, defaulted,
for a possible future mobile dual-approval flow. `requested_by` (FK to `estate_employees`, a
manager) was changed **NOT NULL → nullable**, same "nullable because this slice doesn't populate
it" reasoning as `estates`' bank fields — the Estates module never modeled `estate_employees` at
the app layer, and the portal's FERT-07 log-phoned-in-request flow records against an estate, not
a specific manager. Two new tables: `fertilizer_batches` (FEFO-tracked via `expiry_date`, folds
beneficiary items like Rice into the same `category` column rather than a parallel table) and
`stock_movements` (`linked_request_id` nullable by design — ad-hoc dispatch resolved 2026-07-27).
On 2026-07-27 (same day, Reports slice) exactly **one** new table was added — `expense_entries`,
for RPT-04's manual daily-expense entries — the smallest schema footprint of any slice so far,
since RPT-01/02 read existing `tea_collection_records`/`settlements` columns as-is with no
schema change at all. On 2026-07-28 the Administration slice added **four** tables —
`grade_rates` (effective-dated), `role_permissions` (PK `(role, module)`), `system_settings`
(key/`jsonb` value), and `audit_logs` (append-only) — plus two columns on `users` (`status`
`active`/`suspended`, `last_login_at`). Because the dev DB runs `synchronize: false`, the same
changes were applied as a scoped non-destructive migration (`ALTER … ADD COLUMN IF NOT EXISTS`,
`CREATE TABLE IF NOT EXISTS`) against the running instance in addition to landing in `init.sql`.
On 2026-08-05 the Estate Owner Lifetime History slice added `estates.registered_on` (the tenure
anchor) and `stock_movements.estate_id` (the structured billing link `destination`'s free text
never provided), **redefined** `fertilizer_charges` from a 1:1-on-request table to one row per
dispatch event, and **dropped** the long-orphaned `monthly_payments`/`payment_deduction_items`
tables outright (0 rows, no entity, superseded by `settlements` since the Estates slice — the
latter's only reason to exist was pinning down `fertilizer_charges`' old shape).
The local dev DB runs everything in an isolated `tea_authslice` schema; the older, more-advanced
`tea` schema left over from the abandoned test01 branch is untouched.

**Native local DB setup (2026-10-12, hp laptop).** PostgreSQL 17 is installed natively (no Docker): DB
`tea_db`, user `tea_user`, plain `public` schema (not `tea_authslice`), DBeaver as the GUI. The backend does
**not** create tables (`synchronize: false` in `app.module.ts`). Today they come from `npm run migration:run`
on an empty database (init.sql and the hand-applied `database/migrations/*.sql` are history; init.sql was
removed on 2026-12-23). Then `source-code/backend/.env` needs `DATABASE_URL` (a `!` in the password must
be `%21`) and `JWT_SECRET` (`REDIS_URL` is optional), and `npm run seed` fills it. The `.env` is gitignored.

Infra is already in place and needs no work: `source-code/docker-compose.yml` defines postgres 16,
redis, api, admin, and nginx.

**Mobile (`source-code/mobile/`) — shared shell only on this branch.** Expo project with theme
tokens (`src/theme/`: colors, spacing, typography — note `colors.primary` is the same
`#53cf81` the web portal's hybrid palette is built from) and a minimal `_layout.tsx` +
`index.tsx`. No role-based login, route/pickup/weight/payment flows exist here yet.

## Agent Dispatch, absence cover & multi-grade deliveries (2026-10-09)

Branch `feature/agent-dispatch` (from `feature/estate-owner-directory`; `origin/dev` NOT merged yet).
Spec: `docs/specs/Collection-Agent-Dispatch-Addendum.md`. Backend + web done; **mobile deferred** (only the
agent API exists, exercised by unit tests and curl — merge `origin/dev` for the teammate's collector app first).

- **Requests go to a ROUTE, not an agent.** `RouteResolverService.getAgentForRoute(routeId, date)`
  (`backend/src/dispatch/`): ACTIVE cover > ACTIVE permanent > null. Every routing path uses it; uncollected
  records show the route's *current* agent at read time (`agent_id` is stamped only when collected), so covers
  hand over and back with no rewrites. Table: `route_assignments` (`PERMANENT`|`COVER`; statuses PENDING/ACTIVE/
  DECLINED/EXPIRED/CANCELLED; `stop_scope` is the unused hook for splitting a route later).
- **Cover flow:** officer marks absent → system ranks candidates (neighbour routes first, then fewest remaining
  stops; soft 30-day-best-day ceiling is a warning only; one cover per agent per day) → request → agent
  accepts/declines or it expires (`system_settings.dispatch.coverRequestTimeoutMin`, default 15). Reassign
  "today only" is an instruction (instantly ACTIVE); "from now on" ends the permanent (valid_to = yesterday).
  Both blocked once the route has collected today. Shared load maths live ONLY in `RouteLoadService`.
- **Agent auth is a separate token audience:** `POST /auth/agent/login` → role `CollectionAgent`; the portal
  `JwtStrategy` rejects it and `AgentJwtStrategy` ('jwt-agent') rejects portal tokens. Agent API: `/dispatch/me/*`.
- **Live location (overrides the old "no live tracking" rule — the GPS "Deferred" bullet above is stale; user
  owns that edit):** shift-only pings, batch upload keeps device `recorded_at`; a fix is accepted only if recorded
  inside a shift. Latest position in Redis (`agent:pos:{id}`, 12h TTL; in-process fallback when Redis is down),
  history in `agent_location_pings`, **30-day retention** (nightly job). UI shows *age* (green <5 min, amber
  5–30, grey "Last seen HH:MM"), never "live". Foreground-only this round.
- **Grade lines:** `delivery_grade_lines` (UNIQUE delivery+grade); the old `tea_collection_records.grade` column
  is gone. `weight_kg` = **estate weight** (mismatch input). Total = Σ lines via `weightSummary()` in
  `collection-map.ts` (one place). `PUT /collections/:id/grade-lines` is factory-only; it confirms the record and
  raises a `complaints` row when the graded total strays >5% (`MISMATCH_THRESHOLD`). Settlement math:
  `estates/settlement-calc.ts` (`computeGross` per line × that grade's effective-dated rate) — not yet wired into
  a settlement generator (settlements are still seeded snapshots).
- **COL-02 is estate-first:** client sends only `estateId`; server derives route + today's agent (cover-aware).
  `GET /dispatch/estates/:id/route-agent` feeds the form.
- **Web:** `/collections/dispatch` (`features/dispatch/`), Leaflet map lazy-loaded; `dispatch` is a data-driven
  permission module (view / edit = absent+cover+today-only / approve = permanent). `ReceivingOfficer` row exists
  in `role_permissions` with level `none` (the "agent hasn't arrived" flag is deferred).
- **Agents are employees (2026-10-10).** `Tea Collecting Agent` is an HR job title (`employees/employee-roles.ts`, served by
  `GET /employees/roles`; the portal has no hardcoded copy). An agent = **Active** employee with that title linked via
  `collection_agents.hr_employee_id`; `AgentDirectoryService` is driven by employees, so deactivating/re-roling removes
  them from the board and kills their mobile login. Registering one provisions the login in a single transaction
  (`AgentProvisioningService`; one-time temp password returned once, `users.must_change_password`, 409 on a taken
  contact number). Dispatch board: new agents show "Not started"/"Unassigned"; "View history" →
  `/employees/:id?tab=collections` (`GET /employees/:id/collections`, 90-day default, paginated, "Covering Route X").
  Migration `2026-10-10-agent-employees.sql`. Portal now has vitest (`npm test`).
- **Gotchas:** seed re-runs burn serial values, so seeded agent ids are 1, 2, 45–47 (don't hardcode). `expo-server-sdk`
  is ESM-only, loaded lazily in `DispatchNotifier`. Redis isn't installed locally — the fallback is what runs.
  Migration: `source-code/database/migrations/2026-10-09-agent-dispatch.sql` (idempotent).

## Grading corrections & estate owner notification (2026-10-16, `feature/grading-corrections`)

Spec: `docs/specs/Collection-Grading-Corrections-Addendum.md`. Branched from `feature/agent-dispatch`; `origin/dev` NOT merged.
Migration `database/migrations/2026-10-16-grading-corrections.sql` (idempotent).

- **States are derived, never stored:** OPEN (graded, `now < locked_at`) → LOCKED → SETTLED (`settlement_id`). `status` stays
  `confirmed`. **`locked_at` is a snapshot** (`graded_at` + the window *at grading time*), so changing the setting never
  re-opens/re-locks old deliveries; a confirmed row with null `locked_at` is legacy = LOCKED. One helper decides it:
  `gradingState` / `isPayable` in `collections/collection-map.ts`.
- **No silent edits:** every change is a row in append-only `delivery_grade_revisions` (initial / open_edit / correction;
  who, when, why, approver). `delivery_grade_lines` is still the current projection. OPEN edits need a reason; after that
  a correction request (`grade_correction_requests`, one pending per delivery) → Manager approves → new revision.
  `POST /collections/:id/flag` is gone. Logic: `collections/grading.service.ts`.
- **Permissions (2 new data-driven keys):** `grading` (Officer edit; Manager/Administrator view) and `gradingApproval`
  (Manager approve). Approval is its own key because `approve` implies `edit`. The Administrator is still pinned to
  `approve` everywhere except these two (`ADMIN_EDITABLE_MODULES` in `admin/admin-map.ts`; ADM-02 enables those cells).
  So an Administrator can no longer grade by default. Gate with `useAuth().can('grading'|'gradingApproval', …)`.
- **Settlement:** `tea_collection_records.settlement_id` is set when a settlement is *processed* (same estate + month,
  via `labelToKey(period)`), and **only for payable (non-OPEN) deliveries** (`payableDeliveries` in `estates/settlement-calc.ts`).
  A correction on a SETTLED delivery → pending `settlement_adjustments` row (Δkg × the PAYING settlement's rates, signed),
  carried into the next processed settlement via `settlements.adjustment_amount`; the paid settlement is never rewritten.
  Net = gross − deductions **+ adjustment**: `settlementNet` (backend) / `netPayable` (portal). Settled approvals use
  `HighStakesConfirmFlow`. **Known gap:** no settlement generator and `period` is free text, so a delivery that was OPEN
  at run time is never auto-picked-up by a later run for the same month.
- **Owner notification:** outbox table `grading_notifications` (queued in the same transaction as the grading; held until
  `locked_at` or Finalize; a minute cron `GradingNotificationTasks` → `GradingNotificationService.sweep`; compare-and-swap claim;
  UNIQUE `dedupe_key` + `notifications.dedupe_key` ⇒ no duplicates; stale `sending` claims released after 5 min). A correction
  made after the original was sent queues a labelled "Correction" notice (old → new); the original is never edited. Statuses
  Queued/Sent/Correction sent/Failed/Cancelled + officer Resend. **Owners still have no login, push token or preferences**, so
  "Sent" = stored for their account (+ push if a token exists); `system_settings.notifications/defaultChannel` are still unread.
- **Settings:** `system_settings.collection` = `{correctionWindowMin: 30, mismatchTolerancePct: 5, usualRangeLow: 0.5, usualRangeHigh: 2}`
  via `CollectionSettingsService` (no admin UI to edit it yet — SQL/seed only). The mismatch complaint now uses that tolerance
  (was the hard-coded 5%) and follows the current grading (refreshed by edits; `resolved` when a fix brings it within tolerance).
- **Portal:** `GradeDeliveryModal` = enter → Review step (estate weight, lines, total, difference; blocks zero/negative/non-numeric;
  warns on tolerance and "unusual for this estate" from `GET /collections/:id/grading-context`). Detail page: state badge,
  Edit grading / Finalize / Request correction, pending-request banner with Approve/Reject, "Revised N times" history with
  diffs, owner-notification status + Resend. `features/collections/GradingPanels.tsx`.
- **Gotchas:** `@nestjs/schedule` is ESM-only and Jest can't load it, so crons live in `*.tasks.ts` files with no spec (test `sweep()`
  instead). Tests: `collections/testing/` (`FakeRepo` with `update()` + a fake `manager.transaction`, `grading-harness.ts` with
  `freezeClock`/`setClock` that fake only `Date`). A running `nest start --watch` hot-reloads backend changes — don't start a second
  one (port 3000).

## Route schedule (2026-10-22, `feature/fertilizer-delivery`)

Spec: `docs/specs/Route-Schedule-Addendum.md` (amends the dispatch addendum). Branched from `feature/grading-corrections`; `origin/dev`
NOT merged; uncommitted. Migration `database/migrations/2026-10-22-route-schedule.sql` (idempotent; backfills all
7 weekdays for existing routes) — **not yet applied to the shared Neon DB; the user applies it on a Neon branch.**

- **Routes don't collect daily.** `route_schedule_weekdays` (weekly pattern, 0 = Sunday) + `route_schedule_overrides` (ADD / CANCEL one
  date, reason required, UNIQUE route+date; a move = CANCEL + ADD sharing `move_group`). Overrides beat the pattern.
- **One place reads it:** `dispatch/route-schedule.service.ts` — pure `isScheduledOn` / `nextScheduledDate` (strictly AFTER `fromDate`,
  366-day horizon, null if none) + `isScheduled` / `nextCollectionDay` / `scheduledRoutesOn` / `agentClash`. Who runs a route is still
  `getAgentForRoute` (unchanged); callers ask both. Fertilizer dispatch/redelivery will use `nextCollectionDay`.
- **One agent, many permanent routes, one route per date.** The old "already owns another route" block on permanent reassignment is
  gone; pattern/override changes and permanent reassignment are refused when an agent would run two of his routes on one date. Un-scheduling
  today is refused once the route started collecting; covers on a dropped date are cancelled + the agent notified.
- **Dispatch:** board takes `?date=` (portal date picker; absence/cover/reassign stay today-only). Unscheduled routes: no agent, no stops,
  `nextCollectionDay`. Agent rows carry `ownRoutes` + `scheduledRoutes`; status `Not scheduled` = holds routes, none run that day (an agent
  with no routes stays `Not started`). Missed check-ins only for scheduled agents. Cover candidates: `free` agents (no own route that day)
  rank first, then neighbour/stops/load; candidates, cover requests and today-only reassignment refuse an unscheduled route. COL-02's
  route-agent lookup returns `scheduled` / `nextScheduledDate` / `nextAgent`. Agent `myStops` lists only scheduled routes.
- **Permissions:** weekly pattern = `dispatch: approve`; single-date changes = `dispatch: edit`. Portal: `RouteScheduleModal` ("Route
  schedules" on the board). Seed writes day-relative patterns (Route 4 never runs on the seed day; R. Senanayake holds Routes 3 + 4) and
  only seeds history/today stops on scheduled days; it never overwrites an existing pattern.

## Fertilizer delivery flow (2026-10-22, `feature/fertilizer-delivery`)

Spec: `docs/specs/Fertilizer-Delivery-Addendum.md` (reconciled against the shipped FERT code — the FERT-01..08 source docs
were not in the repo yet; diff against them when they land). Migration `database/migrations/2026-10-22-fertilizer-delivery.sql`
(idempotent; apply AFTER the route-schedule migration) — **not applied to Neon** (a teammate's
account; never write to it). This branch runs on a private local Postgres: `~/tea-pg-dev` (port 5433, db `tea_dev`, user `tea`,
no password; `~/tea-pg-dev/start.sh` after a reboot), loaded from `init.sql` (since removed) + `npm run seed`. Both migrations were verified on a throwaway local Postgres: old HEAD schema + seed → migrate → the mapping
below on real rows → re-run is a no-op → new seed → API booted and the whole flow walked over HTTP.

- **Statuses** (`fertilizer/fertilizer-flow.ts` `TRANSITIONS`, the only place moves are defined; every change goes through
  `moveTo()` in `fertilizer-journal.ts`, which also writes `fertilizer_request_events` = the FERT-06 timeline): Requested →
  (Awaiting manager approval →) Approved | Partially approved | Rejected → Ready for dispatch → Picked up → Out for delivery →
  Delivered | **Partially delivered** (the one extra status) | Failed → Returned to factory → Rescheduled … → Needs review →
  Rescheduled (retry) | Cancelled. `fertilizer_requests.status` widened to VARCHAR(30). Legacy mapping: Submitted→Requested,
  Dispatched/Deducted/Partially Dispatched→Delivered (dispatched qty), Approved→FEFO-allocated or Needs review ("No live stock
  at migration"). Legacy approvals have no price → priced at first dispatch (logged).
- **Stock** (`fertilizer-stock-ledger.service.ts`): Committed = Σ ACTIVE `fertilizer_allocations` (FEFO, batch rows locked
  `pessimistic_write`; approval capped at Available — the portal override is gone). Handover = picked (On Hand↓ Committed↓),
  check-in = active again (stays the owner's), cancel/reject/owner-refused = released. Handover/check-in write `stock_movements`.
  FERT-02 Outgoing is ad-hoc only and can't take committed stock. Positions: `FertilizerService.listPositions`.
- **Dispatch** (`fertilizer-delivery.service.ts`): Ready → attempt on `nextCollectionDay(route, today)`; agent resolved at read
  time via `getAgentForRoute` until the officer's handover pins `pickup_agent_id`. Handover only on the scheduled day, qty = committed.
  Dropped/missed dates move lazily (`reconcile`). Check-in qty must match exactly; Nth failure (`system_settings.fertilizer.
  maxDeliveryAttempts`, 3) → Needs review. `managerApprovalAboveKg` (500, on APPROVED kg) → Awaiting manager approval.
- **Agent API** (`fertilizer-agent.controller.ts`, `/dispatch/me/fertilizer`): tasks, pickup confirm (evidence; mismatch flag),
  delivered (photo metadata + owner name + confirm; device time; sync key idempotent), failed (reason list). Dispatch ↔ fertilizer
  without a module cycle via `dispatch/agent-task-hooks.service.ts` (stop contributor → fertilizer flags on `myStops`, incl.
  fertilizer-only stops; shift-start listener → Out for delivery).
- **Money:** price = effective-dated `fertilizer_item_prices` (Administrator, ADM-03 card), snapshotted at approval. Charge written
  AT DELIVERY (delivered qty × snapshot) on `fertilizer_charges` (`delivery_id`, `payment_method`; `stock_movement_id` now
  nullable). Deduct = the pending deduction (settlement_id null). Cash/bank → `fertilizer_payments`. ONE balance rule:
  `fertilizer/fertilizer-balance.ts` `fertilizerOutstanding` — used by EST-10 lifetime + EST-01 directory + FERT-06.
- **Notices:** `fertilizer_notifications` outbox (grading pattern) + minute cron; "Stored, not delivered" = no device token.
- **Permissions:** new keys `fertilizerApproval` (Officer approve) and `fertilizerManagerApproval` (Manager approve), Admin view on
  both, both in `ADMIN_EDITABLE_MODULES`. Officer flow actions = `fertilizer: edit`; prices = `administration: approve`.
- **Portal:** FERT-05 (stage tabs, attempt/date/agent, payment), FERT-06 (rewritten: decisions, delivery, timeline, payment,
  allocations, notices), FERT-07 (multi-item order), FERT-02 (ad-hoc only), ADM-03 `FertilizerPricesCard`.
- **Agent history (2026-10-27):** EMP-03 has a "Fertilizer deliveries" tab (`?tab=fertilizer`) beside Collections for Tea
  Collecting Agents. It is fed by `GET /employees/:id/fertilizer-deliveries` (`fertilizer/agent-fertilizer-history.service.ts`,
  exported from `FertilizerModule` and imported by `EmployeesModule`). It lists finished attempts the agent was handed
  (delivered / part delivered / failed), with the same paging and "Covering Route X" rule as `AgentHistoryService`. It needs
  `employees` view AND `fertilizer` view.
- **Tests:** `fertilizer/fertilizer-delivery.spec.ts` + rewritten `fertilizer.service.spec.ts` over
  `fertilizer/testing/fertilizer-harness.ts` (builds on the dispatch harness + collections `FakeRepo`/`FakeManager`).
  **Gotcha:** the fakes don't enforce column lengths — two VARCHAR overflows were only caught on a real DB; keep timeline `action`
  ≤ 80 chars. **Mobile UI for the agent flow is NOT built** (origin/dev not merged) — only the API.

## Portal fixes: dispatch layout, approval UX, payroll months (2026-10-29, `fix/dispatch-fert-payroll`)

Branched from `feature/fertilizer-delivery`. Uncommitted until the user says so; kept separable as three commits.
- **Dispatch board overlap:**
  - **Cause:** `StatusBadge` was a fixed-height pill (`h-[22px]`) whose text wrapped and spilled onto the row above. It is now `whitespace-nowrap`, so pills never wrap anywhere.
  - **`DataTable`:** gained three opt-in props, `Column.minWidth`, `valign="top"` and `stickyFirstColumn`.
  - **Route cell:** `otherRoutesNote` ("Also holds …" under a route, "Holds: …" when none runs; "Not scheduled" lives only in Status).
  - **Last seen:** `freshnessShort` keeps it on one line, with the full text as the tooltip.
  - **Map:** beside the table only at `2xl`.
- **Fertilizer approval** (Fertilizer-Delivery-Addendum §10):
  - **FERT-05:** filters in the URL (`readQueueFilters` / `queueParams` / `queueRows` in `fertilizer/lib.ts`); no bulk approve; Reject from a row through a reason modal.
  - **FERT-06:** review facts (next collection day, asked for *tomorrow*, because Mark ready books strictly after today; price; balance; previous requests), then Approve / Partial approve / Reject modals, then "Next request" (`nextInQueue`, following the `?from=` queue).
- **One stock-position service** (Fertilizer-Delivery-Addendum §5.1):
  - **Where:** `backend/src/fertilizer/fertilizer-position.service.ts` is the only place stock is computed.
  - **Figures:** On Hand (live only), expired kg, committed (+ value), available, pending, expiring soon (`system_settings.fertilizer.expiringSoonDays`, default 30), nearest expiry and status.
  - **Status, worst first:** Out of stock / Short X kg / Fully committed / Expiring soon / Healthy. "Tight" is gone.
  - **Batches:** they carry their server `status`, `daysToExpiry` and `freeKg`.
  - **Requested requests:** they carry `availability` (a verdict and the FEFO plan over **free** stock).
  - **Portal:** `fertilizer/lib.ts` only formats (`coverageDisplay` caps at ">999%", `availabilityLabel`, `fefoPrefix`). It must never compute stock again.
  - **Root cause it fixed:** a server status that ignored availability and expiry, plus portal-side request and FEFO math. On Hand never included expired stock.
- **Request review is visible:**
  - FERT-05 rows have a **Review** (or **View**) text button.
  - FERT-06 puts Approve / Partial approve / Reject at the top (`DecisionBar`).
  - With nothing free, it offers only Reject or "Keep pending until stock arrives" (no server call).
- **Payroll by month** (`docs/specs/Payroll-Month-History-Addendum.md`):
  - **Month:** `?month=YYYY-MM`, helpers in `employees/payroll-month.ts` ('2026-10' ↔ the backend period 'October 2026').
  - **Statuses:** In progress / Ready to process / Processed / No payroll. There is no "Paid".
  - **Processing:** the current month can't be processed until it ends.
  - **Audit and calculation:** Generate and Process were *already* audited; the calculation is unchanged.

## Settlements, salary advances, payroll filters (2026-11-01, `fix/dispatch-fert-payroll`)

### Settlement period view (Part A; `docs/specs/Settlement-Period-View-Addendum.md`)

- **Opening month:** EST-07 opens on **last month**.
  - `?month=YYYY-MM|all` plus every filter and the sort are in the URL.
  - Filtering, sorting and paging run server-side (`GET /estates/settlements` → `{rows, total, summary, months, routes}`).
  - The summary is always the whole period.
- **Sort order:** by the *real* month (`settlement-view.ts`), never the period label. The label sort was why only the "September 20xx" rows showed.
- **New screens:**
  - "Owners not yet settled": active owners with confirmed deliveries that month but no settlement row.
  - Settlement detail at `/estates/settlements/:id`.
  - CSV export.
- **New column:** `estates.payment_method` (bank/cash), from migration `2026-11-01-settlement-period-view.sql`.
  - It is caught by the `.gitignore` "database" rule, so commit it with `git add -f`.
- **Processing:** Process Settlement now takes the viewed period. There is still **no settlement generator**.
- **Bank file:** built later as its own feature (see "Bank payment files" at the end).
- **Shared portal pieces:**
  - `lib/month.ts` (month helpers);
  - `components/patterns/MonthPicker` (also used by Payroll);
  - `lib/csv.ts`;
  - DataTable's opt-in `serverPage` / `serverSort`.

### Salary advances (Part B; `docs/specs/Salary-Advances-Addendum.md`)

- **Tabs:** EMP-10 has Needs decision / Approved / Rejected / All, a request-date range (default this month), and filters in the URL, all server-side.
  - **Needs decision ignores the range,** so an old pending request is never hidden.
- **Detail page:** Approve / Reject at the top, and **a reason is required to reject** (stored in `decision_reason` and audited). It also shows previous advances and the outstanding balance.
- **One shared calculation:** `employees/advance-balance.ts` is the ONLY place recovery status and remaining balance are computed. It is used by:
  - the advances pages;
  - payroll Generate / Process;
  - the employee page.
- **Two payroll bugs fixed** (user-approved):
  - **Generate:** it now reserves the advances it deducts (`payroll_period`), so one advance is never counted in two months.
  - **Process:** it recovers only what the row reserved (`recovered_period`).
- **Migration:** `2026-11-01-salary-advances.sql`.
- **Dates:** **"10 Jul 2026" everywhere.** `lib/format.ts` `formatDate` is the one formatter (it was DD/MM/YYYY).
- **Advance rules:** no max-amount or one-open-advance rules exist. They are proposed in the addendum, NOT built.
- **Recoveries (2026-11-02):** each month's deduction is a row in `advance_recoveries` (reserved at Generate, recovered at Process).
  - A month deducts the smallest of: the installment, the free balance, and `system_settings.payroll.advanceDeductionCapPct`% of gross (default 50, **not a confirmed legal figure**).
  - **Net payable is never below Rs. 0**; the rest is carried forward.
  - Process refuses negative rows generated before this rule.
  - August–November 2026 have Rs. 0 gross because **no attendance is marked** after July.
- **Installments (2026-11-02, addendum §10):** each advance has a plan (`installment_amount` × months from `start_period`, default next month), and each month deducts at most one installment.
  - **Approval:** the approver may change the plan (a note is required).
  - **No self-approval, enforced on the server:** blocked for the requester (`requested_by_user_id`) and by NIC match, using `normalizeNic` (12-digit form).
  - **Reschedules** (`advance_reschedules`) need someone else's approval.
  - **Cash repayments** are `cash` recovery rows.
  - **Leavers:** deactivation stores `deactivated_on`; that month's payroll is `is_final` and owes the whole balance, up to the cap.
- **Searchable picker (addendum §11):** `components/ui/Combobox` is the one searchable picker for long lists of people or estates.
  - Logic is in `combobox-logic.ts` (tested).
  - Used by: Advance request (employee, with balance and open-advance warning), COL-02's `EstatePicker`, Log Fertilizer Request, Issue Estate Advance, Estate Analytics, and the report estate filters.
  - Reuse it; don't build another per page.

### Payroll filters (Part C; `docs/specs/Payroll-Month-History-Addendum.md` §6–11)

- **Endpoint:** `GET /employees/payroll/month`. Filters and sort live in the URL; the summary is always the whole month ("Showing X of Y" when filtered).
- **Status vs problems:** Status is only Pending/Processed. Problems are live chips that link to the fix:
  - **"No bank details"** (bank-paid only) **blocks** processing;
  - **"Rs. 0 gross"** is a warning.
- **New column:** `employees.payment_method`, from migration `2026-11-01-payroll-filters.sql`.
- **Readiness badge:** "Ready to process" only with no blocking issue; otherwise "N issues to fix", which applies `?issues=noBank`.
- **Processing:** bank-paid employees with no bank details must be **excluded with a reason**, or the run is refused (409, naming them).
  - Excluded rows stay Pending with `excluded_reason`, and the exclusion is audited.
  - A month whose remaining rows are all excluded counts as Processed.
- **Why July showed:** not a bug — it comes from `?month=` links.
- **Rs 0 agents:** expected. Gross is attendance hours × rates for every role, and the agents have rates of 0 and no attendance.
- **Period format (2026-12-31, `fix/payroll-period-format`):** Generate and Process take the period exactly as the portal sends it: `'November 2026'` (full English month, one space, a year 2000–2099; `PERIOD_LABEL_PATTERN` in `reports/reports-map.ts`).
  - Anything else (`'2026-11'`, `'Nov 2026'`, a trailing space) is a **400** with "period must be a month and year, like "November 2026"." from the DTO, and again in the service for callers that skip the HTTP pipe. Process may still leave the period out (every Pending row).
  - Before: `'2026-11'` ended in a 500 inside the date maths, and `'November 2026 '` made rows under a label no screen shows.
  - Tests: `employees/dto/payroll-period.dto.spec.ts`, the two 400 cases in `employees.service.spec.ts`, `test/payroll-period.e2e-spec.ts` (real HTTP pipe; nothing written).

### Estate Owner Advances (`docs/specs/Estate-Owner-Advances-Addendum.md`)

- **Sidebar:** Finance → Estate Owner Advances (`/estates/advances`), gated by its own data-driven module **`estateAdvances`**. It was seeded at each role's Estate Owner level (migration `2026-11-03-estate-advances.sql`).
- **Active link:** the sidebar lights only the **most specific** match (`components/layout/nav-match.ts`). Don't bring back `NavLink` `end` lists.
- **Recoveries:** `estate_advance_recoveries` records which settlement recovered how much (migration `2026-11-03-estate-advance-recoveries.sql`).
  - `backend/src/estates/estate-advance-balance.ts` is the ONLY remaining-balance rule for estate advances.
  - The list (`GET /estates/advances`, filtered and paged) and the detail page (`GET /estates/advances/:aid`) use it.
- **Repayment plans (addendum §4):** `backend/src/advances/installments.ts` is the ONE installment model, shared by salary and estate advances.
  - It covers schedule, validation, carry-forward, remaining balance, one period's deductions, reschedule and early repayment.
  - Salary's `advance-schedule.ts` / `advance-balance.ts` are thin wrappers over it. Don't fork the logic again.
- **Estate plans:**
  - **Plan:** an estate advance has a plan (`installment_amount` / `installment_months` / `start_period`).
  - **Recovery rows:** each settlement period it was due in is a recovery row (planned vs deducted; carry-forward extends the schedule). Cash and bank repayments are rows with no period.
  - **Status:** Deducted only at Rs 0.
- **Process (no settlement generator yet):** it splits each settlement's *stored* `advance_deduction` across open advances (`allocateStoredAdvanceDeduction`). It never changes settlement amounts.
  - The future generator should call `planSettlementDeductions`: transport → fertilizer → advances, cap % of gross, net ≥ 0; `system_settings.estateAdvances`.
- **Outstanding** on /estates and EST-10 = fertilizer + remaining advances.
- **Inactive estates:**
  - issuing to one is refused (409);
  - the picker lists them disabled (`Combobox` `getDisabledReason`);
  - a balance left on one is flagged, never written off.

### Attendance & holidays (`docs/specs/Attendance-Leave-Addendum.md`, Phase 1; branch `feat/attendance-leave`)

- **Attendance:** `employees/attendance-rules.ts` (pure) + `AttendanceService`. These hold every attendance rule:
  - no future dates;
  - the edit window (`system_settings.attendance.editWindowDays`): an Officer edits within it; `attendance: approve` with a reason edits older days;
  - the per-employee payroll lock;
  - holidays can't be Absent; working one is "Worked on holiday";
  - half-day AM/PM and short-leave times.
- **Portal pages:** the month grid and day view read `GET /employees/attendance/month` and `/day`. The entry page never defaults to Present.
- **The ONE working-day rule:** `holidays/working-days.ts` (`dayInfo`).
- **Holiday permissions** (addendum §4.1–4.2): two keys, `holidayCalendar` (Officer view · Manager edit · Administrator approve) and `holidayStatutory` (Poya / public, type settings, import: Administrator).
  - `holidays/holiday-permissions.ts` `decide()` is the matrix; `HolidayService` asks it before every write. Never check a role by name.
  - A Manager's weekly holiday and factory-wide closure are `holiday_requests` with **no effect** until approved, because `facts()` never reads requests.
  - Emergency closures apply at once and keep an attendance snapshot for revert.
- **Calendar page** (`admin/src/features/holidays/`, §4.4): month / year / list views; the state is in the URL (`calendar-model.ts`, tested); the day drawer reads `GET /holidays/day/:date`; `components/ui/Drawer.tsx`.
- **Google import** (§4.5): `holidays/ical.ts` + `import-rules.ts` (pure, tested against the real 2026 feed in `holidays/testing/`) + `HolidayImportService`.
  - The feed is fetched server-side; a .ics / CSV upload is the fallback.
  - Re-sync lists differences only and never touches manual rows.
- **Attendance ↔ dispatch:** one record. `dispatch/agent-attendance-link.service.ts` + `DispatchService.syncFromAttendance`: attendance is the record, `agent_day_status` the board's view. Don't write one without the other.

### Performance (`docs/specs/Performance-Addendum.md`; branch `feat/performance-overview`)

- **One service:** `backend/src/performance/` — `performance-rules.ts` (pure formulas, minimum data, trends, fact notes) + `PerformanceService` compute every measure from real records.
  - The team table, the employee tab and `GET /performance/definitions` read it. Never recalculate on a screen.
- **Never** add an overall score, rank or badge; a spec checks for it. Trends compare only with the person's own previous 3 months; averages stay within the same role.
- **Kg** is compared only with the same route's history (cover → the covered route). Weight accuracy uses `collection.mismatchTolerancePct`, shared with grading.
- **Portal:** `features/performance/` (team overview, `EmployeePerformanceTab`, `HowMeasuredPage`). `MEASURE_DEFINITIONS` is the one copy of each measure's wording.
- **Permission** `performance`: Manager edit, Administrator approve, Officer none.

### Demo data (local only)

- **Commands:** `npm run seed:demo` / `npm run seed:demo:reset` (backend) seed realistic data for 1 May – 5 Nov 2026 (collections from May for route history; attendance, covers and fertilizer from Aug) so Performance can be tested.
- **Holidays first, offline (2026-12-29):** seed:demo needs a Poya or public holiday in every month it covers and never invents dates. `npm run seed:holidays` imports them from the saved real 2026 feed (`src/holidays/testing/lk-holidays-2026.ics`; `-- --file <path>` for another year), exactly as the portal's file import would (`src/demo/seed-holidays.ts`, idempotent, no internet). Fresh database: `migration:run → seed → seed:holidays → seed:demo → seed:demo:today`.
- **`npm run demo:rebuild` (2026-12-29):** drops and re-creates the local `tea_demo` and runs those five steps plus `seed:demo:settle` (`src/demo/demo-rebuild.ts`). Only ever `tea_demo`, no options; refuses other names (tea_dev too), non-local hosts, port 15432 and a server behind a tunnel (`demo-rebuild.spec.ts`). Use it before every demo; `seed:demo:reset` stays strict and names it when it refuses. seed:demo also seeds fake bank details (`DEMO BANK`, zero-padded digits; `Wattegodde Estate (demo)` and base-seed `T. Rajapaksa` left without, for the "no bank details" block), a Rs. 1,500 monthly transport charge from Aug 2026 and the bank-file start month 2026-08. Base-seed staff are UPDATEd: `demo_seed_updates` keeps the old values and reset restores them.
- **`npm run seed:demo:settle` (2026-12-29, last rebuild step):** processes the demo's August, September and October 2026 settlements in order (carry-forward) and makes each month's owners' bank file (BF-00001…03), as the seeded Administrator, by calling the real `SettlementGeneratorService` and `BankFilesService` built from a DataSource (`src/demo/demo-settle.ts`; no Nest app, jobs or internet). November is never touched, so it is prepared and processed live. Refuses `tea_dev` and a database without the demo data; a processed month or a made file is skipped, so a rerun changes nothing. `Wattegodde Estate (demo)` has no bank number, so its Aug–Oct drafts stay pending: November lists it with both reasons.
- **Demo fertilizer prices (2026-12-29):** every demo fertilizer request (`seed-demo.ts` history and `demo-today.ts`) gets the price approval would fix (`rate_per_kg`, `price_id`) via `demoPriceSnapshot` (`src/demo/demo-price.ts`, the real `pickPrice` on the decision day). Without it the agent's "delivered" answered 409 "This request has no price snapshot".
- **Safety:** it refuses any non-local `DATABASE_URL`. Every row is recorded in `demo_seed_rows` (created by the script, outside migrations), and reset deletes exactly those rows.
  - Reset refuses if a non-demo row points at demo data (made by using the app on demo data).
  - Exception: the app writes rows for the demo spare agent by itself (payroll generation makes a Pending row for every Active employee). Reset clears his own rows first (`demo/spare-cleanup.ts`: Pending payroll, attendance, rest days, notes, notifications, push tokens, day status, pings) — never audit_logs, pay rates/adjustments/advances or route work. A **Processed** payroll row for him makes reset refuse, naming the month. Opt-in check: `DEMO_RESET_CHECK_URL=… npx jest seed-demo.int` (throwaway DB after `seed`, no demo; runs in a rolled-back transaction).
- **How it inserts:** no services are called, so no notifications, payroll, settlements, stock movements or audit rows. The plan (`src/demo/demo-plan.ts`) is checked with `dayInfo`, `isScheduledOn` and `pickResponsible`.
- **Checking:** `docs/demo-seed-expected.md` holds the independent expected figures (`demo-expected.ts`). Since 2026-12-22 plain `seed:demo` only PRINTS them; `npm run seed:demo -- --write-expected` rewrites the doc (commit it alone). Drift check: `DEMO_EXPECTED_CHECK_URL=… npx jest demo-expected.check` on a fresh throwaway seed (steps in the doc's header).
- **While seeded:** don't run payroll "Recalculate from Attendance" or a settlement run for Aug–Nov — they would pick up demo data.

## Expiry alerts, clickable fertilizer cards, page layout (2026-11-08, `feat/fertilizer-alerts-cards-layout`)

### Expiry Alerts and write-off (`Fertilizer-Delivery-Addendum.md` §5, §5.2)

- **Endpoint:** `GET /fertilizer/alerts` (`FertilizerService.expiryAlerts` over the position service).
  - Three non-overlapping buckets (expired / ≤7 days / 8–N days), `quantity > 0` only, on the Colombo calendar.
  - "Can fully cover N requests" walks open demand oldest first and counts only those that fit whole (`batchCover`).
  - The page computes nothing and has **no dispatch action**.
- **Write-off replaces discard.** `POST /fertilizer/batches/:id/write-off` writes a `Write-off` movement with a required `write_off_reason`.
  - Migration `2026-11-08-fertilizer-write-off.sql`; force-add it past the `.gitignore` "database" rule.
  - `PATCH …/discard` is gone. `fertilizer_batches.discarded` is legacy only.
  - It is refused (409, naming the requests) while an expired batch is still allocated.
- **Expired allocations:** `staleCommittedKg` on every request, plus the chip "Allocated stock expired: move to live stock".
  - `POST requests/:id/move-to-live` uses `ensureCommitted`.
  - Handover re-takes stale stock from live batches or refuses.
  - Ad-hoc Outgoing refuses expired or discarded batches.
- **RPT-03** lists write-offs as "Stock lost" (kg), information only, never in totals.

### FERT-01 cards

- Each card opens exactly what it counts. The number and the list share a `lib.ts` predicate (`itemsBelowDemand` / `requestsToDecide` / `holdsStock`), and a test parses each card's link.
- `SummaryCard.tsx`: a stretched button, an (i) rule popover and a hover/focus/tap preview, with no nested buttons.
- The stock-table filters and FERT-05's new `item=` / `scope=holding|open` filters live in the URL.

### Page layout (`docs/specs/Page-Layout-Addendum.md`)

- **The Dispatch header bug was `PageHeader`.** Its actions were `shrink-0`. It now wraps: the title is `flex-[1_1_22rem]` and the actions wrap under it. This fixes every page.
- **Dispatch:** a `wide:` breakpoint (1,440 px) for table + map side by side; below that the map stacks with Show/Hide; under 768 px the agents show as cards (`AgentCardList`).
- **`DataTable`'s scroll box is now `relative`.** Absolutely positioned `sr-only` text was escaping it and widening the page.
- **Sidebar:** collapsed to icons below 1,280 px by default. The choice is remembered per user and per narrow/wide mode (`sidebar-pref.ts`).
- **Playwright** (`admin/e2e/`, Chromium only) checks 7 pages × 6 widths plus zoom against a running backend: `E2E_API_URL`, `E2E_USER`, `E2E_PASS`.
  - Screenshots are git-ignored, except the Dispatch before/after pair in `docs/screenshots/`.

## Collection Report RPT-01 (2026-11-08, `feat/collection-report`)

- **One service** (`docs/specs/Reports-Collection-Addendum.md`): `backend/src/reports/collection-report-rules.ts` (pure) + `CollectionReportService`, behind `GET /reports/collection`. It computes every figure: cards, charts, the table and totals, and the CSV.
  - Graded deliveries (collected or confirmed, with grade lines) count by factory weight (Σ lines = the latest approved revision).
  - Ungraded deliveries and provisional entries are counted apart; not-delivered rows are excluded.
  - Dates are Colombo calendar days.
- **Default period:** the last complete month. The month in progress is labelled "… so far (1–8 Nov)" and compared like for like. Year on year is null, shown as "No data last year", when last year had nothing.
- **October 2026 page vs SQL:** identical. The opt-in check is `REPORT_SQL_CHECK_URL=… npx jest collection-report.sql`.
- **Page:**
  - The whole view is in the URL (`collection-report-view.ts`).
  - Five cards using the shared `components/data/SummaryCard`; `TrendChartCard` (straight lines, partial period hollow); horizontal bars for routes and the top 10 estates.
  - A grouped table with a `DataTable` `footer` totals row.
  - Agent rows only link to Performance.
- **`ReportActionsBar`** shows only working actions (Export Excel and Print); an action that isn't built is not shown at all; Preview is removed. RPT-01 has CSV export and print. The `print:hidden` chrome and `@media print` are shared.
- **`AppShell`** scrolls to the top on a new page. The cached report opened at the old scroll position, with its title under the top bar.

## Leaf Purchase Report RPT-02 + grade-rate versioning (2026-11-15, `feat/collection-report`)

- **"Revenue Reports" became the Leaf Purchase Report** (`/reports/leaf-purchases`). `/reports/revenue` redirects with its query string. The page shows a **cost**, and "Revenue" is kept for a future made-tea sales module (`docs/specs/Reports-Collection-Addendum.md` §9–§11).
- **Leaf value:** each graded delivery is valued at the grade-rate version **in force on its date** (`rateVersionFor`, `estates/settlement-calc.ts`, the one lookup).
  - It runs through the Collection report's delivery rules and loaders (`leaf-purchase-rules.ts` + `LeafPurchaseService`).
  - **October 2026:** page = SQL = Rs 798,201.50. The check is opt-in: `REPORT_SQL_CHECK_URL=… npx jest leaf-purchase.sql`.
  - Deliveries before the first rate version show as "No rate"; they are never given a guessed value.
- **Settled vs not yet settled:**
  - Settled = deliveries linked (`settlement_id`) to a processed settlement, so Settled + Not yet settled = Accrued.
  - **No settlement generator exists**, so today everything is "not yet settled".
  - The seeded processed settlements show only on the "Paid in settlements" card, flagged as not linked.
- **Expenses:**
  - Added "Green leaf purchases": the same number as the report, linked to it.
  - Removed the settlement fertilizer and transport lines. Those are recoveries from owners, shown as deductions on the Leaf Purchase Report.
  - Expenses no longer reads settlements.
- **ADM-01** (`docs/specs/Grade-Rates-Addendum.md`):
  - "Current" means in force today; a later version is "Scheduled".
  - No back-dated versions (400) and no duplicate dates (409, plus `UNIQUE (effective_date)` in migration `2026-11-15-grade-rates-unique.sql`).
  - Factory Setup's date defaults to today, with `min` set to today.
- **Charts:** a new `ComboChartCard` (bars + Rs/kg line on two axes). `axisWidth` now sizes to the rounded-up top tick, so no report axis clips.

## Expense report RPT-03 + daily expense entries RPT-04 (2026-11-15, `feat/collection-report`)

- **Expense vs recovery vs loan is defined once** in `docs/specs/Finance-Reports-Addendum.md`.
  - Expenses: green leaf (at the rate in force), **processed** wages, fertilizer stock bought (qty × `unit_cost`), daily entries.
  - Not expenses: transport / fertilizer / advance deductions (recovered from estate owners), advances issued (loans), wages estimated from attendance, write-offs.
- **One finance service:** `backend/src/reports/finance-rules.ts` (pure) + `FinanceService` (`finance.service.ts`) load and decide every money figure. `LeafPurchaseService` reads rates and settlements through it.
  - The gross formula is shared: `employees/payroll-gross.ts` (`grossFromHours`), used by `generatePayroll` and the wage estimate.
- **Expense page** (`ExpenseReportPage.tsx`, `expense-report-view.ts`):
  - It defaults to the **last complete month**; "latest with data" is gone.
  - Four cards, stacked monthly bars, category bars, a "Not expenses" panel (recovered with Net leaf cost, loans, estimated wages), a Category/Month/Entry table, an empty state that says why, and CSV + Print.
  - `GET /reports/expenses?month|from&to|thisMonth&groupBy&category`.
- **Stock cost:** `stock_movements.unit_cost`, required on every new Incoming movement (migration `2026-11-15-stock-unit-cost.sql`). Older stock has no cost and is flagged, never guessed.
- **Daily entries** (migration `2026-11-15-finance-expenses.sql`):
  - Categories are data (`expense_categories`, ADM-01 → Expense Categories).
  - Each entry has paid via cash / bank. **No receipts** (removed 2026-11-16): the DB upload is gone and `expense_receipts` is kept empty for the shared Cloudinary task. Don't add database file storage.
  - Ids come from `expense_entry_seq`.
  - New `expenses` permission module: Officer edit (own entry within `system_settings.expenses.editWindowDays` = 7, editable in ADM-03), Manager approve (any entry, with a reason after the window), Administrator view.
  - Every change is audited before → after. There is no month close yet.
  - The entry page `/reports/expenses/:id` is create / edit / view in one.
- **Checks:** `REPORT_SQL_CHECK_URL=… npx jest finance.sql`. On Oct 2026, page = SQL: leaf 798,201.50, processed wages 0, estimated 536,400 (not in total), stock 0, entries 0.
- **Shared components (opt-in props):**
  - `StackedBarChartCard` `partial` (dashed month in progress)
  - `HorizontalBarChartCard` per-bar `color`
  - `EmptyState` accepts a node description
  - `lib/api` `apiBlob` + FormData uploads
  - `axisWidth` now measures the in-between ticks too

## Factory Setup, Item Prices, Pay Rates and pay changes (2026-11-15, `feat/factory-setup-pay-rates`)

- **One rule for every money rate** (`docs/specs/Administration-Addendum.md`, `backend/src/admin/versioning.ts`):
  - Rates are effective-dated, never edited, and start today or later; there is one live version per date, and a version identical to the one it follows is refused.
  - A reason is required, and the change is audited old → new.
  - A scheduled version can be cancelled before it starts; it is kept, and ignored from then on.
  - This covers grade rates, transport rates, item prices and pay rates.
- **Factory Setup:**
  - Each tab saves or publishes on its own, and unsaved changes prompt when switching tabs or leaving the page (`useBlocker`).
  - General Info is real (`system_settings.factoryProfile`), with the factory bank account. Only the last 4 digits ever leave the server, via `/admin/factory-profile`, Administrator only.
  - There is no logo upload until file storage is built.
  - Spec references are removed from the UI.
- **Grade rates:**
  - Value applies by **delivery date**, so a version starting today re-values today's recorded deliveries (warned).
  - The date defaults to tomorrow.
  - Reason and cancel columns, with a partial unique index on live dates.
- **Transport (decided 2026-11-15: a FIXED MONTHLY charge per estate, the same for all):**
  - One versioned "Monthly transport charge per estate". It charges from a month (stored as the 1st). Only the **first** version may be back-dated, and only to the earliest month with unprocessed settlements.
  - Preview: "Last month this would have charged N estates, total Rs Y".
  - Charged **once** per settlement month when the estate has ≥1 confirmed delivery. No deliveries = no charge; self-delivery = exempt.
  - Transport gives way to the stored fertilizer and advance deductions: net is never below 0, and the rest is carried forward.
  - Frozen on the settlement at processing (`transport_status/charge/version_id/carried_in/carried_out`). Processing is blocked ("Transport: not configured") until a version covers the month.
  - Pure rules: `admin/transport-rules.ts` + `estates/settlement-transport.ts`.
  - The seeded 42/km row is kept as **Never applied**.
  - Gotcha: `transport_rates.basis` was VARCHAR(6), so `fixed_month` needed it widened. Jest fakes didn't catch it; the live check did.
- **Item Prices:**
  - `fertilizer_item_prices` is the one selling-price source, per kg or per bag of N kg. `rate_per_kg` is still what a request snapshots at approval.
  - Average purchase cost from costed stock-ins, with a "Selling below cost" warning.
  - New `itemPrices` key: Admin sets; Officer and Manager view.
  - Tab in Factory Setup, read-only page at `/fertilizer/prices`. Removed from System Settings.
- **Pay history:**
  - `pay_rates` holds the 4 **hourly** rates, effective-dated per role with a per-employee override.
  - `payOn`: the override in force that day, else the role rate (`employees/pay-resolution.ts`).
  - Payroll and the Expense wage estimate price each attendance day at that day's rates (`grossByDay`); processed runs keep their snapshot.
  - Migrated from the rates on record, effective 2019. Local result: 5 role rates, 0 overrides; 48/48 employee-months unchanged (opt-in `pay-history.sql.spec`).
  - The edit form no longer edits pay (the API refuses it); registration starts the history.
  - Pay Rates appears in Factory Setup and People → Pay Rates; the employee page has a Pay tab.
  - New `payRates` key: Admin approve, Manager edit, Officer none.
  - System Settings → Payroll rules: standard hours/day (8), and minimum daily pay per category, blank until entered.
- **Pay changes** (`/employees/pay-rates/change`, `pay-adjustment-rules.ts` + `PayAdjustmentService`):
  - Who: all, a role, or selected employees. The change is ±% or ±Rs per hour on all 4 rates, with rounding to 10/50; Rs 0 rates are untouched.
  - Starts today or later, never in or before a processed payroll month.
  - The preview shows old → new per person and the monthly cost from last month's hours.
  - Blocks: below the minimum blocks; an unset minimum shows "No minimum set — not checked"; a decrease needs the written-agreement checkbox.
  - Approval: Administrator only, via HighStakesConfirmFlow. Nobody approves their own change or one that includes them (NIC).
  - Re-checked at approval; written to pay_rates only then; audited.
  - **2026-12-23 (`fix/pay-change-transaction`):** `decide()` is one transaction that locks the pay_adjustments row first. The re-check, pay_rates, status and audit commit together. `AuditService.record(actor, input, manager?)` writes inside the caller's transaction in savepoints, so it's still best-effort. Since 2026-12-24 `decide()` uses `recordOrThrow` instead (fail-closed; see "Money decisions" below). The rate cache is refreshed after the commit. Leftover check: `database/checks/pay-change-orphans.sql`. The spec's fakes store copies and roll back, so a failed save really leaves nothing.
- **Migrations** (local `tea_dev` only): `2026-11-15-factory-setup.sql`, `-item-prices.sql`, `-pay-rates.sql`, `-pay-adjustments.sql`.

## Schema changes are TypeORM migrations now (2026-11-16, stack merge into dev)

dev runs `backend/src/migrations/*.ts` (`npm run migration:run`; config `src/data-source.ts`). The stack's hand-applied `database/migrations/*.sql` files are being converted PR by PR (`docs/specs/Stack-Merge-Addendum.md`).

- **New schema work:** create the migration with the TypeORM command (real timestamp, never hand-numbered; see Git rules). The migrations are the only schema (init.sql was removed on 2026-12-23), so a new database is `createdb` → `migration:run` → `seed`. Keep the entity exact: lengths, timestamptz, defaults, and CHECK / FK / UNIQUE / index **names**, which TypeORM matches by name. `migration:generate --dryrun` against a freshly migrated database must report no changes; the team's PR pipeline checks schema drift.
- **Never run migrations or seeds against the hosted DB (Azure VM).** The team's pipeline does that.
- **Local databases: port 5433 is shared.** 127.0.0.1:5433 can be an ssh tunnel to the hosted DB. Use `DATABASE_URL=postgresql://tea@localhost:5433/<db>?host=::1`. `npm run seed` refuses non-local URLs and non-local servers (`src/local-db-guard.ts`).
- **A fresh local database:** `createdb` → `npm run migration:run` → `npm run seed`.
- **Connection pool: `DB_POOL_SIZE`** (default 5, 1–50; `src/db-pool.ts`) caps the connections the backend and the migration CLI each hold. It used to be pg-pool's default of 10 per process, and the Azure dev server allows only 30 in all (53300 "too many connections"). Scripts use one `pg` Client each, so the setting doesn't apply to them.
- **Branch previews** (`preview.yml`, `preview-cleanup.yml`, `deploy/preview/`; chore/preview-safety, 2026-12-24):
  - dev's preview (`https://harboost.duckdns.org:9000`) deploys only after "Azure Dev Migrations" succeeds for that commit. A failed migration leaves the old code running. A manual deploy of dev is refused until its migration run has succeeded.
  - dev always keeps its place. A second preview starts only by hand (Actions → Branch preview → Run workflow, with the branch's name), because two at once make the server slow. No push starts or updates one. It replaces the previous other branch, never dev.
  - A branch's preview is removed when its PR is merged or closed, the branch is deleted, or by hand (Actions → Preview cleanup); `preview-gone.sh`, never dev.
  - Pools: dev 5, other branch 3, migration job 5, demo backend 3 (`docker-compose.demo.yml`), but up to 10 until the demo is rebuilt from code with #176. Worst case 5 + 3 + 5 + 10 = 23 of the 27 connections normal users get. A branch older than `DB_POOL_SIZE` (#176) is refused a preview until dev is merged into it.
- **Login needs Redis** (dev's rate limiting, `REDIS_URL`). Run a local redis-server; there is no stand-in.
- **The report e2e specs** (Collection, Expense and Leaf Purchase) need the demo seed's Aug–Nov 2026 data.

## Settlement generator (2026-11-16, `feat/settlement-generator`; `docs/specs/Settlement-Addendum.md`)

Settlements are calculated from the deliveries now, not typed into the seed.

- **The rules live in one pure function:** `estates/settlement-generator.ts` `generateSettlement`. It covers:
  - each delivery at the rate on its own date, grouped by rate period
  - adjustments, then transport → fertilizer → advances (settings order), each up to what's left
  - whole fertilizer charges, oldest first
  - advances capped at the cap % of gross
  - net ≥ 0, with every remainder carried and listed
  - ungraded deliveries block, OPEN ones roll on, and a bank payout with no account is excluded
- **`SettlementGeneratorService`** runs it: `run` (read-only), `prepare` (drafts recalculate until processed), `exclude` (a Manager rolls an ungraded delivery to the next month) and `process`.
- **What process does:** one transaction that freezes `settlements.calculation`, links the deliveries, marks the charges, writes `estate_advance_recoveries` and refuses if the re-typed net moved.
- **Never re-derive a processed settlement:** read its `calculation` (and `gross_amount` for gross, via `settlementGross`). A later rate never changes it.
- **`'legacy'` status:** the seeded July 2026 snapshots. They are read-only, never processed, and never counted in a period's figures.
- **Portal:**
  - `SettlementCalculationView` is the one breakdown (Process rows, detail, owner statement).
  - The Process page's totals row and the confirm popup both render `RunTotalsList` from the run's totals.
  - `HighStakesConfirmFlow`'s re-type input starts empty, placeholder "Type the amount" (`components/patterns/confirm-amount.ts`).
- **Transport amount:** not decided. Use test values in specs and scratch DBs; never publish a real version.

## Dashboard on real data, by role (2026-11-17, `feat/dashboard`)

`docs/specs/Dashboard-Addendum.md`. The old `/dashboard` was all mock: revenue, net profit, invented estates and activity, and a hardcoded date. It is now fed by `GET /dashboard/summary` (`backend/src/dashboard/`).

- **No new calculations.** The summary only reads services the linked pages already use: the Collection / Leaf Purchase / Expense reports, the dispatch board, the fertilizer queue and expiry alerts, payroll month, advances, pay changes, holidays, settlements and audit. It calls them with the same inputs, so every count equals the list its link opens. `e2e/dashboard.spec.ts` checks this per role. Those modules now export these services.
- **Role-aware, data-driven.**
  - The role comes from the JWT (`?role=` is ignored).
  - Section audiences: Today for Officer and Manager, This month for Manager and Administrator.
  - Every figure needs `view` on its module, and every "Needs your action" item needs the permission its page checks (`role_permissions` via `DispatchAccessService.levelFor`).
  - Items at 0 are hidden. The portal never checks a role itself.
- **Links that pre-filter.**
  - Collections filters are in the URL (`grade`, `status`, `date`, `olderThan`, `corrections=pending`; `collection-filters.ts`).
  - Fertilizer queue scopes `stale` and `today`; Expiry Alerts anchors such as `#expired`.
  - Settlements `bank=missing` (backend `noBank`).
  - Pay changes `changes=decide`.
- **The page** (`DashboardPage.tsx`):
  - `DashboardContent` renders from the query state (tested with `renderToStaticMarkup`: before the API answers, the only digits are today's date).
  - Values are never coloured for a fall, only for real problems.
  - The Notifications box is gone; the bell and the Notifications page are still mock (follow-up).
- **`--color-primary` is `#1D6839`.** `#1B8B4E` measured 4.33:1 white-on-primary and failed AA.
- **Gaps** (addendum §2.2): no leave requests yet; estate advances have no approval step; settlement items move to the generator's `run()` after PR5.
- **v2, 2026-11-18 (addendum §8).**
  - **Checkpoint decisions:** the queues are OK, and Expenses is option (c). Don't ask either again.
  - **Header:** one primary button (the top queue row's action) and "Review approvals (N)". The quick actions are gone.
  - **The queue** is grouped Urgent / Due soon / To decide. Each row is one link with its own action button, and a Blocked badge where it applies.
  - **Today and This month** are panels of labelled rows, with the change shown as a drawn arrow plus a word. **Expenses** (Manager and Administrator only) always says what it includes.
  - **No doubling:** settlements and payroll appear as panel rows only for roles that don't have them in the queue.
  - **Charts:** intake by day uses `ComboChartCard`'s opt-in `compareLine` / `yTicks` / `ariaLabel` / `caption` / `variant="panel"`, with `niceTicks` in `components/charts/ticks.ts`. By route is a ranked list.
  - **Activity** is grouped by Colombo date.
  - The e2e finds the panels by `#today-title` / `#month-title`, because activity has its own "Today" heading.
  - `source-code/admin/PRODUCT.md` + `DESIGN.md` ("The Factory Ledger") are the design record. Read them before UI work in the portal.

## Users & Roles rebuild (2026-11-18, `feat/users-roles`; `docs/specs/Users-Roles-Addendum.md`)

**PR #100 merged 2026-11-25** (`0d8ac99`; Azure dev at 33 migrations). After-merge list: issue #101. **Break-glass** `npm run admin:recover -- --phone … [--promote]` (`src/scripts/admin-recover.ts`, addendum §10) on `feat/admin-recover`: server-only, compiled (`dist/`), `BREAK_GLASS=1` + TTY + re-typed phone, one transaction incl. the audit row (not the best-effort `AuditService.record`). Next: read-endpoint permission checks + the 5 row-less keys + rate limits (short 60/10s per user, medium/long per user when signed in, auth 5/min).

**Dispatch Table / Map (2026-12-02, `feat/dispatch-map`; Collection-Agent-Dispatch-Addendum §12).**
- Board stops = the date's records + fertilizer deliveries per route (`day-stops.ts`, `DayStopsService`), one per estate, ordered done-by-time then "suggested" nearest-neighbour. Progress counts fertilizer-only visits.
- Positions are only fixes from the board's date (`positionOn`), never older.
- Portal state (date, view, filters, layers) lives in the URL (`dispatch-view.ts`).
- **Script-only CSS tokens go in `:root`, not `@theme`**: Tailwind v4 drops unused @theme vars, which made the Leaflet markers colourless.
- The mobile app sends no GPS yet; `npm run seed:today-pings` fakes today's fixes locally. Better: **`npm run seed:demo:today`** (after `seed:demo`) builds a whole day: one route on route, one covered, one not started, with stops, deliveries and 2-minute GPS trails; rerunnable (registry `batch = 'today'`); demo estates sit on real roads (`demo/demo-estate-points.ts`). Addendum §12.3.
- **Seed days are fixed (issue #149, 2026-12-22).** `seed.ts` writes the same route days whatever day it runs: Route 2 and 3 on Mon/Thu, Route 4 on Tue/Fri, Route 5 on Mon/Wed/Sat. They used to be relative to the seed day, and `seed:demo`'s dated stories then fitted only a Monday seed. A plain seed no longer promises a route today (Sunday has none); only agents whose route runs today go on shift. `seed:demo` adds its own cover agent, `DEMO_SPARE_AGENT` "N. Jayasinghe (demo)" (no route, an unknown password, left out of the expected figures), so `seed:demo:today` never depends on who `seed.ts` put on shift. Re-runs on the same day work. `seed:demo:reset` removes him with the rest.
- **`docs/demo-seed-expected.md` depends on the seed DATE**, not just the weekday: `seed.ts`'s "last 10 days" collections land in October for a seed made in early November. Any seed on or after 11 Nov 2026 gives one stable doc. The doc was regenerated on 2026-12-22: the old one came from a database seeded Monday 26 Oct plus two rows a fresh seed doesn't make (6 rows differed).
- **Overlays:** one z-scale in `:root` (`--z-sticky 10 … --z-header 30 · dropdown 40 · overlay 45 · drawer 50 · modal 60 · modal-dropdown 65 · toast 70 · tooltip 80`); use `z-[var(--z-…)]`, never a raw z number. A Leaflet map must sit in an `isolate` box. Popover/Combobox render through a portal into their dialog (else the body; `components/ui/anchored.ts`) — never leave a transform on a dialog (fixed children would break). Modals cap at `100dvh − 2rem` with a scrolling body. `e2e/overlays.spec.ts` checks it. §12.1.
- **Factory location** (Factory Setup → General Info lat/lng, Sri Lanka bounds, audited) → board `mapCentre`; the map centres there at zoom 11 when it has nothing to show, else on the estates' middle. §12.2.
- `seed:demo` used to crash when the DB had an agent outside its five stories (e.g. one made in the app); those agents now get no demo attendance.

**Honesty and security (2026-12-03, `feat/honesty-security`; Users-Roles-Addendum §11).**
- **Sign-in:** one neutral failure, "Incorrect phone number or password.", for an unknown phone and a wrong password (portal, mobile, agent; `SIGN_IN_FAILED` in `auth.service.ts`).
  - The unknown-phone path runs a dummy bcrypt compare, so the timing matches. **Never add an early return before the compare.**
  - The lockout message stays.
- **Global search** = `GET /search` (`backend/src/search/`): per-group permission filter; names / ids / references only, **never NIC, phone or bank**.
  - Portal: `components/layout/GlobalSearch.tsx` (debounced type-ahead) and `features/search/`.
  - Employees and Estates keep their search box in `?q=` (`hooks/useUrlSearch.ts`).
- **Estate Analytics** Export downloads a real CSV (`features/estates/analytics-csv.ts`).
  - The revenue trend is now in date order with years (`estates/estate-revenue-trend.ts`); it used to sort "Month YYYY" labels as text.
- **Register:** `/auth/mobile/register` is limited to 5 per hour per client IP (`auth/register-throttle.ts`), and a registered phone or NIC gets one neutral 409.
  - New owners are still **active immediately**; the next PR adds "pending + Officer verifies".
  - `/auth/mobile/me` is unused by the app.
- **Client IP:** `http/trust-proxy.ts` trusts `X-Forwarded-For` from loopback and private proxies only. Before, `req.ip` was nginx for everyone, so per-IP limits were shared.

**Read permissions, rate limits, agent sessions (2026-11-25, `feat/read-permissions`; addendum §4a).**
- Every portal GET carries `@RequirePermission(...keys)` (any of) or `@PortalOnly()` (`src/auth/permissions.ts`). `JwtAuthGuard` checks `role_permissions` live after authentication. `permissions.coverage.spec.ts` fails on an unlabelled GET, so **label every new portal GET**.
- The portal's `AccessGuard` wraps every route with the same keys.
- **Writes (2026-11-25, `feat/write-permissions`):** every portal write carries `@RequirePermissionLevel(level, key)`, `@PortalOnly()` or `@ServiceChecked(reason)`, and the coverage test enforces it. **Label every new portal write.** Processing payroll and settlement runs needs Approve; excluding a delivery needs gradingApproval Approve.
- **Throttle:** short 60/10 s per user; medium and long per user once signed in.
- **Agent tokens:** `tv` + 30 days, sliding via `X-Session-Token` once over a day old (`auth/agent-session.ts`). Password change, `POST /auth/agent/logout` and deactivation revoke them.
- The bell and Notification Center show an empty state; there is no mock data.

Migration `1794400026000-UsersRoles`: `users.token_version / email / failed_login_count / locked_until`, `audit_logs.before / after / reason`, and a backfill of 14 permission keys a migrations-only DB never had (`ON CONFLICT DO NOTHING`). The seed no longer overwrites the matrix.

- **Every portal request re-reads the user.**
  - `JwtStrategy.validate` → `auth/session-check.ts` `checkPortalSession`: a suspended account → 401; a JWT `tv` ≠ `users.token_version` → 401.
  - **`req.user.role` now comes from the DB, not the token claim.**
  - `must_change_password` → 403 `PASSWORD_CHANGE_REQUIRED` everywhere except `/auth/me` and `/auth/change-password`.
  - Deactivate, role change, reset password and change password all bump `token_version`.
  - Matrix checks (`DispatchAccessService`) were already live DB reads; keep them uncached.
- **Matrix rules** live in `backend/src/admin/admin-map.ts` (`cellLock`, `SEPARATED_KEYS`, `FINANCE_KEYS`, `needsReason`) and are mirrored in `admin/src/features/admin/permission-catalog.ts`.
  - The Administrator is pinned to Approve, except on the separated keys (grading, gradingApproval, both fertilizer approvals, expenses), where it is **capped at None/View**.
  - Locked cells get a 403 even when unchanged.
  - A reason is required for approve or finance changes.
  - One audit row per save, with before/after.
  - **`ADMIN_EDITABLE_MODULES` is gone; use `SEPARATED_KEYS`.**
- **System users:** `admin/system-users.service.ts`, with the pure rules in `admin/user-rules.ts`.
  - Add user always picks an HR employee (one person = one NIC = one login).
  - Edit, deactivate, reactivate, unlock and confirmed NIC links are all available.
  - **Reset password is real now:** a temporary password is shown once, with a forced change.
  - These replace the "reset stub / one-way suspend" seams noted under the Administration slice below.
  - The list row carries per-action refusal reasons; the portal disables the control and shows the reason in a tooltip.
- **Lockout:** 5 wrong passwords → 15 minutes (`AuthService.verifyPassword`, shared by portal, mobile and agent sign-in), audited as "System". Agent login is now in the 5/min sign-in throttle, and the throttler no longer logs phone numbers.
- **Portal:**
  - New `components/ui/Tooltip.tsx`: accessible, opens on hover and focus, rendered in a portal.
  - `Modal` is now named by its title (`aria-labelledby`).
  - `/change-password` sits outside the shell.
  - `AuthContext` re-reads `/auth/me` on window focus and after any 403. Session hydration retries transient errors (429/0/5xx) and **signs out only on a 401**.
  - `api.ts` `ApiError.code`.
- **Tests:** jest (`system-users`, `user-rules`, `session-check`, auth lockout, audit retry); vitest (`permission-catalog.test.ts`); Playwright `e2e/users-roles.spec.ts`, 10 tests.
  - The Playwright tests cover: no clipped level names at 1280/1366/1440 px, locked cells in the UI and the API, dirty state with review and reason, a reduced permission blocking the next request, own-row and API refusals, add user with a one-time hashed password and forced change, and deactivation ending the session.
  - The e2e helpers wait out the API's per-user throttle. That throttle is shared by every worker using the admin token, and it is the likely cause of the old "~8 flaky 30 s timeouts".
- **Open (addendum §9):**
  - Most read endpoints still have no permission check (C2), and several keys are UI-only on the server.
  - The 5 row-less keys (dashboard, payroll, advances, attendance, performance).
  - The "Mobile (agents)" tab proposal.
  - `e2e/factory-setup.spec.ts` "transport" fails on dev since #97: the "Transport: not configured" note now appears once per estate, so the test needs `.first()`.

## Newcomer's guide (2026-10-18)

`docs/guide/index.html` (+ `docs/guide/img/`) is a self-contained, styled field guide for new teammates: architecture, TypeScript/React
basics, and two traced clicks (collections list = read, Grade Delivery = write) from portal to database, plus permissions, JWT, DB,
outbox/cron, errors, tests, run steps and a first-change recipe. Open the file in a browser. Keep file names/line refs in it in sync when
the grading, auth or `apiFetch` code moves.

## Remaining work (as of 2026-08-05)

**See `PLAN.md` at the repo root for the phased execution roadmap** (schema → auth slice →
module-by-module vertical slices → mobile), with per-phase done-criteria and checkboxes.

**Branch reconciliation is resolved:** `hasindu/mobile/test01` is a **failed branch and is
abandoned** — take nothing from it. All backend, database, and mobile work is built fresh on
this branch. Do not propose merging or cherry-picking from it.

Two facts that shaped the sequencing — **both resolved by the auth slice, and the seam is now
proven end-to-end by the Collections, Estates, Employees, and Fertilizer slices**:

1. **The portal has a data-fetching seam, and all six modules besides auth now prove it holds.**
   It was previously fixture-only (no `services/` layer, zero `useQuery` calls). The auth slice
   built the seam (`src/lib/api.ts` + `src/services/`); Collections (2026-07-26) was the first
   module to actually use it, Estates (2026-07-26, same day) the second — including a money-moving
   write path (advances, settlement processing) — Employees (2026-07-26, same day) the third,
   adding live server-side computation (payroll generation) on top of that pattern for the first
   time — and Fertilizer (2026-07-27) the fourth, the first to extend a pre-existing table in
   place instead of building fresh. Reports (2026-07-27, same day) is the fifth — the first that's
   mostly pure aggregation over other modules' tables. Administration (2026-07-28) is the sixth and
   last, making permissions and audit server-driven. **No web-portal module remains on mock
   fixtures** — only Phase 3 (Mobile) is left; see "Modules, in dependency order" in `PLAN.md`.
   (A few individual pages still keep static config UI where there's no backing table, e.g.
   ADM-01's General Info / Transport / Beneficiary Items tabs — noted in code.)
2. **The schema no longer blocks auth**, and the Collections table is now reconciled to the
   photo-evidence design too. The `users.role` (and `factory_employees.role`) CHECK constraints
   were extended to include `factory_officer` and `factory_manager`, so all three factory roles
   authenticate. `tea_collection_records` was rebuilt 2026-07-26 to drop the old OTP-based lineage
   and match the portal's contract 1:1 (see Database status above). The broader Route/Pickup
   state-machine schema (mobile-driven) is still pending.

Dev-environment note: `main.ts` CORS tolerates Vite's port drift — in dev it accepts any
`localhost`/`127.0.0.1` port (Vite bumps 5173 → 5174 → … whenever a port is taken), while
production stays pinned to `CORS_ORIGIN`. Safe because the JWT rides the `Authorization` header,
not cookies.

Open business items still unresolved: beneficiary-items scope (Rice already flows through the same
`category` column as fertilizer proper, but no policy exists yet for e.g. a different approval
threshold or reporting split). (The ~Rs. 3 bank-charge owner was resolved 2026-07-26, and ad-hoc
vs request-linked fertilizer dispatch was resolved 2026-07-27 — both allowed — see Payment
calculation above and the Fertilizer slice note below.) Deferred a11y polish from the 2026-07-18
review: modal focus trap, DataTable keyboard rows, tab ARIA wiring, Toggle hit area.

Deferred from the Collections slice (2026-07-26), noted as seams rather than gaps: auto-generating
a `complaint` on weight mismatch (currently display-only on the record); Cloudinary photo upload
(the mobile capture path — `photos` is JSONB metadata for now). *(The `audit_logs` seam for Flag
for Correction is now **resolved** — the Administration slice, 2026-07-28, added the real table
and `CollectionsService.flag` writes a row via `AuditService`; the timeline entry is kept too.)*

Deferred from the Estates slice (2026-07-26), noted as seams rather than gaps: settlement
**generation** (currently seeded/process-only — auto-generating a run from live collections needs
`grade_rates` and fertilizer-dispatch linkage; *both* now exist as of the Administration and
Estate Owner Lifetime History slices, but the auto-generation logic itself still isn't built);
document **upload** (`estate_documents` is metadata only, same deferred-storage pattern as
Collections' photos — no Cloudinary yet); estate-owner **login credentials** (a `users` row is
provisioned with a random password on registration, but there's no distribution/reset flow —
lands with the mobile app, Phase 3); and the `ESTATES` fixture in `features/estates/data.ts` is
still the estate/route/agent source for Collections' exception-entry flow and Fertilizer's
request-logging flow, both out of scope for this slice. *(EST-09 Analytics is no longer on mock
data — wired to a real endpoint by the Estate Owner Lifetime History slice, 2026-08-05.)*

Deferred from the Employees + Payroll slice (2026-07-26), noted as seams rather than gaps:
**employee self-service login** — `Employee.hasLogin` is stored as a flag only; no `users` row is
provisioned and no self-service portal/role exists yet (Claude.md's User roles section scopes this
out of the admin portal; lands whenever mobile/self-service is built, Phase 3 or later); document
**upload** — `Employee` has no `documents` field at all (unlike `EstateOwner`), so
`employee_documents` wasn't built and the registration wizard's Documents step stays decorative;
**"other" payroll deductions** — `deductions.other` is always `0`, there's no source feeding it yet
(no equivalent of Estates' fertilizer-deduction linkage for employees); **bank payment file
export** — built 2026-12-26 (`docs/specs/Bank-File-Addendum.md`); and EMP-14 Performance stays on mock data (the same call EST-09
made until the Estate Owner Lifetime History slice, 2026-08-05, wired it for real — EMP-14 hasn't
had that pass yet).

Deferred from the Fertilizer slice (2026-07-27), noted as seams rather than gaps: **settlement
linkage** — "feeds the estate settlement deduction breakdown" means a `Deducted` request should
flow into `fertilizer_charges` → `settlements.fertilizer_deduction`, but settlement generation
itself is still seeded/process-only (deferred from the Estates slice, needs `grade_rates` from
ADM-01 too) — this slice only produces the `Deducted` status, the charge-row/settlement wiring
lands whenever settlement auto-generation does; **new-batch category** — `StockMovementEntryPage`'s
quick "+ New batch" path (Incoming, no existing batch selected) has no category selector and
always creates a `Fertilizer` batch — registering a new `Beneficiary` (e.g. Rice) batch needs
`POST /fertilizer/batches` directly, not this form; **request logging date** — `LogRequestPage`'s
"Requested date" field is validated client-side but not sent; the backend always stamps a logged
request with "now" (there's no backdating field yet); and **dual owner/factory approval** — the
DB's `owner_status`/`factory_status` columns on `fertilizer_requests` stay unused by this slice
(portal approval runs off the single `status` lifecycle instead), reserved for a possible future
mobile owner-approval step.

Deferred from the Reports slice (2026-07-27), noted as seams rather than gaps: **live grade-rate
revenue** — RPT-02 reads settlements' *snapshot* rates, same as Estates. *(The `grade_rates` table
itself now exists as of the Administration slice, 2026-07-28, but a RPT-02 variant that recomputes
off it is still deferred — and by design settlements keep their snapshot rate so past revenue
never moves.)* **available-periods
endpoint** — the portal's period filter is a hardcoded `REPORT_PERIODS` list (the five seeded
months) rather than a "what periods have data" call, since each report already defaults sensibly
to its own latest month when no period is given; **PDF/schedule/share** — `ReportActionsBar`
shows only Export Excel and Print until they are built; **receipt upload** — RPT-04 shows no receipt control, same deferred-storage
pattern as Collections' photos / Estates' documents; and **quarter-range periods** — the old
fixture's "Q2 2026" period option was dropped rather than wired, since aggregating a quarter needs
a range parameter the backend doesn't accept yet (single `YYYY-MM` only).

Deferred from the Administration slice (2026-07-28), noted as seams rather than gaps: **password
reset delivery** — `POST /admin/users/:id/reset-password` records an audit entry but sends no email
(no email/SMS infra until Phase 3; the UI frames it as "a reset link is emailed"); **user
reactivation** — suspend is one-way in the UI (a suspended account is un-suspended only by a direct
DB update this slice); **ADM-01 non-rate config** — the Factory Setup General Info / Transport
Rates / Beneficiary Item tabs have no backing table yet and stay demo saves (only grade rates
persist); **audit-log export** — ADM-04 shows no export button until it is built; **audit
`user_id`** — `AuditService` stamps the human-facing `user_name`/`role` always but leaves
`user_id` null for the existing modules' `Actor` (which carries no `sub`); only the Admin module
passes it; and **per-user permission overrides** — permissions are per-*role*, not per-user (the
matrix edits a role's row; there's no per-account exception), matching the original three-role
model.

Deferred from the Estate Owner Lifetime History slice (2026-08-05), noted as seams rather than
gaps: **no caching on `/estates/:id/lifetime`** — computed fresh per request (the addendum's §11
item 31 recommends a cache; deliberately deferred, since at dev scale it's premature and the
endpoint boundary means one can be added later without touching a caller); **dispute resolution
tracking** — `disputes.resolved` is honestly always 0, since nothing anywhere in this schema
tracks whether a `mismatch`-flagged collection record was ever resolved (the unused `complaints`
table was never modeled, same as the other orphaned tables); **route history is always exactly one
entry** — route reassignment doesn't exist in this system at all (routes are system-assigned at
registration, never edited), so there's nothing for EST-10's Account entries to show beyond the
estate-level audit rows (register/update/deactivate); **full-history export** — the Timeline tab
shows no export or print actions until they are built;
**factory-average window is a fixed trailing 6 months**, not user-configurable; and **ADM-01's
General Info / Transport / Beneficiary Items tabs still have no backing table** (unchanged from
the Administration slice — this slice didn't touch that gap).

## Multi-factory decision + account hardening (2026-12-05, `fix/account-hardening`, #127; `docs/specs/Multi-Factory-Addendum.md`)

**Product decision:** the platform serves many factories.
- Estate owners are **active as soon as they sign up**.
- Approval is **per estate–factory link**: Pending / Approved / Rejected / Left / Suspended. On approval the factory assigns its own route, a supplier number and a payout method.
- **Either** the Officer **or** the Manager decides: new key `estateMemberships` (Officer approve, Manager approve, Administrator view, separated).
- After a rejection: a 14-day platform waiting period, which the approver can waive.
- The factory directory is for signed-in owners only and lists active factories, each with "accepting new suppliers" on/off.
- Phone / NIC release and adding factories are platform jobs (a server-only script first).
- The owner-level verification drafted in #121 is superseded.

**Readiness today:**
- Only `routes`, `collection_agents` and `factory_employees` carry `factory_id`.
- No query filters by factory.
- `EstatesService.assignRoute()` picks the least-loaded route across all factories.
- Agents and portal users fall back to the first factory.

**Order of work** is in the addendum §6. New tables should carry `factory_id` from now on.

**Step 1 (#127, no migration):**
- status checks are allow-lists (`status !== 'active'`) on the portal session, agent session, agent directory and every sign-in;
- collection-request endpoints re-read the user and require active (a suspended owner's token used to keep working there);
- `getEstateOwnerProfile` no longer requires an estate (a new owner who left before adding one could never sign in again);
- mobile `register.tsx` now stores the session it gets back (`persistSession` was never called).

**Step 2 (`feat/factory-context`, migration 1794400030000):**
- `factories` gains `status`, `contact_phone`, `contact_email`, `accepting_new_suppliers`; the area is `location`. The entity mirrors it (`@Check factories_status_check`).
- **The actor's factory comes from the database:** `JwtStrategy` / `AgentJwtStrategy` read it with `factoryOf()` (`auth/factory-of.ts`); `checkPortalSession` / `checkAgentSession` refuse no factory or an inactive one (`assertFactoryOpen`) and the portal principal carries `factoryId` (`PortalPrincipal`). Sign-in (portal and agent) refuses the same before signing a token.
- **No "first factory" fallbacks:** `SystemUsersService.create` and `AgentProvisioningService.provision(employee, factoryId)` use the actor's factory (`actorFactoryId(actor)`, fails closed). Only the admin and employees controllers pass `factoryId` on the actor so far; the rest get it when their queries are scoped (step 5).
- **Platform script** (`src/platform/`): `add-factory` (inactive + first Administrator), `set-factory-status` (refuses a second active factory until isolation is built), `release-identity` (owners only; dry run unless `--apply`).
  - Same pattern as `scripts/admin-recover.ts`: compiled (`node dist/platform/platform-cli.js`), run by hand as `docker exec -it -e BREAK_GLASS=1 <backend-container> npm run platform -- …`.
  - `runCli` guards before connecting: `BREAK_GLASS=1`, not in CI (`CI` / `GITHUB_ACTIONS`), TTY. Every write is re-typed.
  - Jobs (`platform-jobs.ts`) are raw SQL over `Queryable`, one transaction each, with the audit row inside it (`insertPlatformAudit`: user "Platform script", role `Platform`, module Administration). admin-recover's own `insertAudit` was left alone (its spec reads positional params).
  - Tests use `platform/testing/fake-platform-db.ts` (BEGIN snapshot / ROLLBACK restore).

**Step 3 (`feat/estate-memberships`, migration 1794400031000; backend only — portal queue and app screens are separate PRs):**
- **`estate_factory_memberships`** (`estates/estate-membership.entity.ts`): one row per request and decision. `uq_membership_live` = one pending / approved / suspended row per estate and factory; `uq_membership_supplier_no` = a supplier number is never reused in a factory; the route FK is composite `(route_id, factory_id) → routes(id, factory_id)` (hence `routes_id_factory_id_key`, added only if missing so a re-run doesn't trip over the FK).
- **Backfill:** every routed estate = a link of its route's factory (active → `approved`, inactive → `suspended`, `decided_by_name` 'Migration (inactive estate)'), supplier number = estate number (`0007`), payout = `estates.payment_method`. Route-less estates get no link (locally only the seed's "Sandaru Tea Estate"). `EstatesService.deactivate()` suspends the factory's approved link (`suspendForInactiveEstate`); there is no reactivate path. Check script: `source-code/database/checks/estate-memberships-backfill.sql` (read-only; run on the Azure copy before / after / after revert / after re-run).
- **Rules** are pure functions in `estates/membership-rules.ts` (`requestRefusal`, `waitingUntil`, `nextSupplierNo`, `normaliseSupplierNo`, `readReapplyWaitDays`); the waiting period is `system_settings.estateMemberships.reapplyWaitDays` (14, platform-wide, no factory UI).
- **`EstateMembershipService`** works through `repo.manager` only (`getRepository` + `transaction`), so the spec fakes one manager. Approve / reject / allow-early lock the row (`pessimistic_write`), require `pending` (409 otherwise), write the owner's `membership_decision` notification in the same transaction, then audit with before / after (module Estate Owner). Unique-index races map to the same 409s.
- **Until steps 4–5, approval mirrors route, route name and payout onto `estates`** (dispatch, collections and settlements still read them) and refuses an estate another factory already routes.
- **Endpoints:** owner app `GET /mobile/factories` (active factories + today's grade rate; rates have no `factory_id` yet), `GET /mobile/memberships`, `POST /mobile/estates/:id/memberships`, `GET /mobile/notifications`, `PATCH /mobile/notifications/:id/read`. Portal `GET /estate-memberships[?status]`, `GET /estate-memberships/:id`, `GET …/approval-options`, `POST …/:id/approve|reject|allow-early-request` (`estateMemberships`; another factory's id → 404). Factory Setup switch: `GET|PUT /admin/factory-profile/accepting` (`FactoryIntakeService`, Administrator only, audited).
- **Behaviour changes:** the owner app's "add estate" no longer routes (`registerForOwner`); a collection request needs an approved link (409 otherwise; `GET /collection-request/estates` adds `linked`); the portal's `create` routes on the Administrator's own factory (`assignRoute(factoryId)`) and links at once (`linkOnRegistration`); `GET /estates`, `/estates/directory`, `/estates/:id` show only estates linked to the user's factory, and `PUT /estates/:id` / `PATCH /estates/:id/deactivate` answer any other estate with the same 404 before writing anything (`EstatesController.assertLinked`, 2026-12-23; `estates.controller.spec.ts`) (the other estate routes are scoped in step 5).
- **Seeds:** `seed.ts` creates factory 1 accepting, gives the demo owner's estate the first route and links every routed estate; `seed-demo.ts` inserts a registered link per demo estate, and `--reset` first removes links the migration backfilled for demo estates (otherwise they'd block the reset).

**Step 3 PR 2 (`feat/membership-queue`, no migration): the portal's approval queue.**
- **Page `/estates/memberships` "Estate Requests"** (`features/estates/memberships/`; nav People → after Estate Owners; `AccessGuard module="estateMemberships"`; the route sits before `estates/:id`). Tabs Pending (default) / Approved / Rejected / Suspended / All with counts, search (estate, number, owner, phone digits), "Still waiting only" on Rejected; all in the URL (`membership-filters.ts`), and `?request=<id>` opens the side panel — the audit rows' `recordHref` and the dashboard item land here. The panel follows `AgentDetailsPanel`'s layout (bottom sheet on phones, overlay at md, column at 2xl): estate details, a map pin (`FactoryLocationPreview`, now with `label` / `ariaLabel` props) or "No location on file", the decision, and this factory's history.
- **Decisions** (`MembershipDecisionModals.tsx`, `LightConfirmModal`): Approve = route (this factory's, from `approval-options`), supplier number prefilled with `nextSupplierNo`, payout (cash by default when no bank details on file, with a warning if bank is picked); Reject = required reason + "They can ask again on …" from `approval-options.reapplyWaitDays`; Allow early re-request = required reason. Server 400/409 messages show as toasts. Viewers (the Administrator) get no buttons.
- **Backend additions:** rows carry `address`, `lat`, `lng`, `registeredOn`; `queue()` sorts with `queueOrder` (every pending first, oldest first; then newest decision); `ApprovalOptions.reapplyWaitDays`. Dashboard item `estateRequests` ("N estate requests waiting", toDecide, `estateMemberships` approve, href `/estates/memberships?status=pending`); `DashboardActor.factoryId` comes from the token, and no factory = not computed. Audit rows stay module `Estate Owner`.
- **Factory Setup → General Info → "New suppliers"** (`NewSuppliersCard.tsx`): its own Toggle, saved at once (not part of the tab's Save); turning it off asks first.
- **Permissions (portal):** `estateMemberships` in `ModuleKey`, `DEFAULT_PERMISSIONS` (Admin view, Officer/Manager approve), the catalog (People, "Estate membership requests") and `SEPARATED_KEYS`.
- **Seeds:** `seed-demo.ts` adds three app-registered demo estates with no route: two pending requests (one with a map pin) and one rejected inside its wait.
- **e2e:** `admin/e2e/estate-requests.spec.ts` creates estates and decisions it can't undo, so run it against a **throwaway copy** of tea_dev (`tea_e2e`), not tea_dev. `dashboard.spec.ts` checks the new item's count against the queue; its "missing section" test now pins the level-2 "Today" heading (Recent activity adds its own "Today" group whenever anything happened today).

**Step 3 PR 3 (`feat/owner-app-memberships`, migration 1794400037000, renamed from 32000 after dev took that timestamp for AdminPortalAuth): the owner app joins factories.**
- **Backend:** migration `1794400037000-CollectionRequestFactory` adds `tea_collection_requests.factory_id` (nullable FK, index `(factory_id, created_at)`), backfilled from the estate's approved link, else its suspended link, else its route's factory; check SQL `source-code/database/checks/collection-request-factory.sql`. `POST /collection-request/create` takes optional `factoryId` + `teaWeightKg`: no approved link = 409; a `factoryId` the estate doesn't supply = 409; none given with one approved factory = that one; with several = 400 "Choose which factory should collect." Moving a pending request to another estate takes that estate's factory. Owner list/get return `factory {id, name}`; `GET /collection-request/estates` adds `areaAcres`. `suspendForInactiveEstate` now runs in a transaction and notifies the owner ("{factory} paused {estate}"). Until per-factory records exist an estate still has at most one approved factory (`approve()`), so the app's factory picker shows "Collected by X".
- **Mobile (owner):** new `(estate-owner)/factories.tsx` (directory: area, phone/email, current platform-wide Super/Normal rates, "Request to join" → estate picker sheet that says why an estate can't ask; disabled "Not taking new suppliers") and `notifications.tsx` ("Factory updates"; tap marks read and opens the estate). The estate page's mock "Assigned factories" became **Factories** (real links, pills Pending/Approved/Rejected/Left/Suspended with reason and "You can ask again on …"), "Request collection" shows only with an approved link, and the fake URL-param request row became the real request list. Estate cards show "Supplies X / Waiting for N factories / Not linked yet"; Home's counts and bell (unread, `accessibilityLabel` "Notifications, N unread") are real. `(shared)/collectionRequest.tsx` POSTs for real (estate + approved factory + total kg) and shows server errors inline (`Alert` is a no-op on web). Mocks removed: `factories` on `EstateProfile`/store/data, `data/collectionRequest.ts`.
- **No signal:** reads go through `hooks/useOwnerData.ts` (cached copy in AsyncStorage per user via `utils/ownerCache.ts`, then the server; a `TypeError` from fetch = offline, HTTP errors = errors; retries after 5 s, 15 s, then every 30 s while focused, and on returning to the foreground) and `components/ui/OfflineBanner.tsx`. Writes are never queued: request/join buttons are disabled offline. `hooks/useOwnerOverview.ts` = one shared copy of estates + memberships + requests. Fetchers passed to `useOwnerData` must be module-level (stable). New dependency `@react-native-async-storage/async-storage` 2.2.0 (native module: rebuild the dev client); the lockfile was edited to add only its entries, because pnpm 11 re-resolves unrelated peers when adding it.
- **Session:** a saved, unexpired owner sign-in now opens the owner app at cold start without the network (`auth/roles/estateRole.ts`, `app/index.tsx`); Profile has **Sign out** (clears the token, user, active role and the offline copy). `ProfileFeatureCard` now calls `featurePressed`.
- **e2e:** `admin/e2e/owner-journey.spec.ts` drives the exported owner app on a phone viewport (project `mobile-web`, only with `E2E_MOBILE_WEB=1`; `e2e/serve-mobile.mjs` serves the export and maps dynamic routes, which `expo serve` doesn't) plus the portal for the Officer's approval. Throwaway DB copy only. On web, expo-router keeps earlier screens mounted, so app locators use `.filter({ visible: true })`. The sign-up limit (5/hour per IP) is stored in Redis, so restarting the backend doesn't reset it.

## Routes management, backend (2026-12-21, `feat/routes-management`, PR A; `docs/specs/Routes-Addendum.md`)

Factories manage their own routes: details, days, ordered stops, one primary agent, archive. PR B (portal and the agent profile's routes card and tab) follows after #148 merges and the branch is rebased.

- **Migration `1794400038000-RoutesManagement`:**
  - `routes` gets `code` (unique per factory), `area`, `status`, `created_by_user_id`, `created_at`, `archived_at`.
  - `estates.route_stop_order`: unique per route; the CHECK says no route ⇒ no order.
  - `route_assignments` gets `factory_id` (composite FK) and `created_by_user_id`.
  - New `route_pending_stop_changes` table.
  - `settlements` gets `route_id` and `route_name`, backfilled from the estate's route. Amounts are untouched.
  - New `routes` permission rows.
  - Check SQL: `source-code/database/checks/routes-backfill.sql` (counts only).
  - Every insert that puts an estate on a route must set `route_stop_order` (seed, demo seeds, `EstatesService.create`/`assignRoute` and membership `approve` use `nextStopOrder()` from `route-management/route-stops.ts`).
- **No new stops or agent tables.** An estate's route is still `estates.route_id`. Primary = the open `PERMANENT` row in `route_assignments`, cover = `COVER`. **`dispatch/route-assignment.service.ts` is the only writer** of `route_assignments` (`assignPrimary`, `endPrimary`, `coverToday`, `requestCover`); Dispatch's reassign and cover requests delegate to it.
- **Routes code lives in `route-management/`:**
  - `route-rules.ts` (pure functions);
  - `RoutesService`;
  - `RouteStopChangeService` (moves and reorders: two-phase renumber with PARK = 100000; changes that wait until tomorrow; the minute cron in `route-stop-changes.tasks.ts`);
  - `RouteMapService`;
  - `routes.controller.ts`: `/routes/*` and `GET /employees/:id/route-assignments`.
  - Specs use `route-management/testing/routes-harness.ts` (it extends the dispatch harness and adds route 9 of factory 2).
- **Behaviour changes:**
  - A "from now on" reassignment on a route that is collecting today now starts tomorrow instead of being refused.
  - Day stops (board and `/dispatch/me/stops`) follow the saved stop order; the response keys are unchanged.
  - Settlements keep the route they were settled on (frozen at processing; pending rows follow the estate).
  - Approval options, approval and `assignRoute` skip archived routes.
  - `dispatch/dispatch-regression.spec.ts` pins the rest of Dispatch: change it only for an intended behaviour change, in its own commit.
- **Permission `routes`:** GETs need view, writes need edit. Defaults: Administrator approve, Manager approve, Officer view. PR B adds the key to the portal's catalog, and moves the Dispatch weekly pattern and "from now on" reassignment to `routes` edit (see the PR B section).
- **Known, not caused by this work:** `npm run seed:demo:today` fails with "Could not build today's scenario…" on dev too.

## Routes management, portal (2026-12-21/22, `feat/routes-portal`, PR B; `docs/specs/Routes-Addendum.md` §7–8)

Based on dev: PR A (#150) and #148 are merged, and the #148 cherry-pick is gone. No migration.

- **Two read-only backend endpoints, approved by the user for PR B:**
  - `GET /routes/:id/move-preview`:
    - `route-management/estate-move.ts` (`whatMovesWith`, `withAgentRefusal`) is the **one** place that decides what moves with an estate. `followEstate` and `previewMoves` both call it; don't copy its filters.
    - A spec checks that preview = move row for row, and that the preview writes nothing (no audit).
  - `GET /routes/agents`:
    - Active Tea Collecting Agents of the caller's factory only: id, employee number, name and their current routes. No NIC, phone, address or bank fields.
    - Needs `routes` view only. It's declared before `:id` in the controller.
- **Portal code lives in `admin/src/features/routes/`.** Pure logic sits in `.ts` files (`route-logic`, `route-list`, `draft`, `stop-list-logic`, `move-confirm`, `agent-step`, `editor-logic`, `archive`) so vitest can test it without a DOM; components are tested through `test-render.tsx` (`renderToStaticMarkup` plus a localStorage stub).
- **The wizard saves details first:** a new route is created on step 1, then edited like any other route, and Edit on an empty route opens at Estates. The editor's step is in `?step=`, the detail page's tab in `?tab=`, both derived on every render.
- **Moves and archiving:**
  - Move confirmations come from the preview endpoint and ask no reason. Review asks once, "Why are these estates moving?"; the server writes that same reason on each moved estate's audit entry. Never join reasons.
  - A move is one transaction. The routes harness's `FakeManager` has `rollbackOnThrow` for tests that prove a set of writes is all-or-nothing.
  - Archive blockers come only from the server's `ROUTE_ARCHIVE_BLOCKED` 409. `ApiError` now carries the parsed `body` for this.
- **Permissions:** a route's weekly days and its permanent agent need `routes` edit everywhere, the Dispatch board included (`dispatch.controller.ts`; pinned by `dispatch.controller.spec.ts`). Dispatch keeps today-only reassignment, absence, cover and single dates on `dispatch` edit. Its board hides "From now on" and the weekly-pattern controls without `routes` edit. `dispatch` approve now grants nothing beyond edit.
- **Route codes:** `nextRouteCode` (route-code.ts) = one more than the highest `R<n>` of the factory, archived routes included. `GET /routes/next-code` (`routes` edit) prefills the New route form. `defaultRouteCode` stays for the migration and seeds.
- **Agent profile** (`features/employees/AgentRoutesCard.tsx`, `AgentRoutesTab.tsx`, `agent-routes.ts`):
  - A "Current routes" card on Overview and a "Routes" tab after Employment, for Tea Collecting Agents only, and only with `employees` view + `routes` view.
  - Data: `GET /employees/:id/route-assignments`, which now 404s for another factory's agent.
  - `assignmentEnd` (features/routes/assignment-labels.ts) is the one rule for the "To" column: a date, "Current", or the status for a row cancelled before it began.
  - A replacement's reason sits on the new agent's row.
  - How an ended row ended (`route-management/assignment-ends.ts`, `endedBy`): "Replaced by X: <reason>" is read from the replacement's row; "Ended: <reason>" is read from the "Unassigned route agent" audit entry, which lists the ended assignments in `before.assignmentIds`. Never store the reason a second time. Deactivation gives no reason, so nothing is shown.
- **Dropped:** no "Unassigned estates" indicator (the DB CHECK covers it).
- **E2E:** `admin/e2e/routes.spec.ts` (journey, agent profile, view-only), on a throwaway DB with the backend on 3099. The agent-profile test replaces Route 4's agent, so it needs a fresh copy every run.
- **Known failures, not from this branch** (issue drafts in `~/tea-merge-drafts/`; CI runs neither):
  - `/admin/...` e2e pages 502 because `vite.config.ts` proxies `/admin` to :3001 (commit e2d3418).
  - `npm run lint` flags `PlatformAdminsPage.tsx:73` (set-state-in-effect, same commit).
  - The shared `Tabs` strip doesn't scroll, so an agent's profile (11 tabs) is wider than the page at 1280px.

## System Settings Part 2, PR 1: sessions and temporary passwords (2026-12-22, `feat/system-settings-2`, migration 1794400039000)

Specs: `docs/specs/Users-Roles-Addendum.md` §4b, `Administration-Addendum.md` §2 "Validated write". Advance limits (PR 2) and the portal inbox (PR 3, migration 40000) are separate PRs.
- **`system_settings.security`** = `portalIdleMinutes` 60 (5–240), `agentSessionDays` 30 (7–90), `tempPasswordHours` 72 (1–168). Read only through `auth/security-settings.ts` `SecuritySettingsService` (10 s module-level cache, `static invalidate()` on save, per-field fallback). Agent provisioning reads it via `manager.getRepository(SystemSettingEntity)` so `dispatch.module.ts` needn't change.
- **Portal sessions:** `portal_sessions` table + `sid` in the portal JWT. **Only sign-in and `POST /auth/activity` move `last_active_at`**; every other request is checked, never extends. Don't add a "touch on request" anywhere (a background refetch would then keep sessions alive forever). Idle → 401 `SESSION_IDLE`, audited once (`end()` returns true only for the call that ended it). No `sid` / ended → 401 `SESSION_ENDED`. `POST /auth/logout` ends it; password change keeps this `sid` and ends the others; Administrator reset ends all.
- **Portal client:** `lib/idle-session.ts` (pure, vitest) + `components/session/IdleWatcher.tsx` (heartbeat on pointerdown/keydown/popstate, ≤ 1/min, shared via localStorage `harboost.lastActivity`; warning modal 2 min before; at limit + 3 s it calls `onExpire`, which asks `GET /auth/session` first and stays signed in if the server still holds the session; re-asks at most every 10 s). `api.ts` passes the 401's `code` to `AuthContext`. `endLocal(reason)` writes `harboost.signoutNotice` **before** removing the token, so every other tab (storage event) signs out too and shows the same reason; `forget()` is this-tab-only. `logout()` also calls the server.
- **e2e:** anything that clicks Logout must use its own session (`actAs`), never the suite's shared token — logout ends the server session. `e2e/idle-session.spec.ts` = two tabs in one context + `context.clock`; the fake clock moves only the browser, so `/auth/session` answers 200 (that's the re-check test); server-side idle is simulated with `route.fulfill` 401.
- **Temporary passwords** get `temp_password_expires_at` on all three issue paths; portal + agent sign-in refuse an expired one (401 `TEMP_PASSWORD_EXPIRED`, audited, checked *after* the password). Changing the hours affects only passwords issued afterwards. Migration 39000 backfills `now()+72h` for existing ones (factory roles + agents only; i.e. 72 h after the deploy); `down` clears all expiries on those roles, including ones set after the deploy. Azure-copy check: `database/checks/portal-sessions.sql`.
- **Agent sessions:** `checkAgentSession` also refuses `now − iat > agentSessionDays` (`sessionTooOld`), so shortening is immediate for existing tokens (counted from issue/last renewal); lengthening applies at each token's next daily renewal. The strategy puts `sessionDays` on the principal for the renewal interceptor.
- **`PUT /admin/settings` is validated** (`admin/settings-schema.ts`): writable keys only, patch-merge, range checks, all-or-nothing, one audit row per changed key with before/after. `sessionTimeout` and `passwordPolicy` are retired (rows kept, hidden, refused). Adding a setting to the page = add it to `WRITABLE_SETTING_KEYS` + `FIELD_CHECKS` first, or the save 400s.
- **Migration order:** 39000 is independent of #150's 38000. TypeORM **1.1.0**'s out-of-order check is commented out (`MigrationExecutor.js:158`), so both orders were run on throwaway DBs (37→38→39 and 37→39→38; revert undoes the last *executed*), plus 39000 up/down/up with the drift check.

## System Settings Part 2, PR 2: advance issuing limits (2026-12-22, `feat/advance-limits`, stacked on #153, no migration)

Specs: `Salary-Advances-Addendum.md` §6, `Estate-Owner-Advances-Addendum.md` §4.8, `Administration-Addendum.md` §2.
- **One pure module:** `backend/src/advances/advance-limits.ts`.
  - `salaryAdvanceLimit` checks: Active only → one open advance → cap = min(`payroll.advanceMaxAmount`, floor(`advanceMaxPctOfGross`% × last processed gross)).
  - `estateAdvanceLimit` checks: active → one open advance per estate → `estateAdvances.maxAmount`.
  - `estateSelfIssueCheck` matches the same login or the same NIC (`normalizeNic`).
  - The figures are **placeholders** (50,000 / 50% / 100,000). The one-open and Active rules are fixed, not settings.
- **Where they run:**
  - Salary rules: `requestAdvance` **and** `decideAdvance` approve (excluding the advance itself); `GET /employees/:id/advance-limit?amount=` (edit, like the request); `AdvanceDetail.limitCheck` (Pending only, and only for a viewer with approve on `advances` — `AdvanceViewService` reads `role_permissions`).
  - Estate rules: `issueAdvance` (self-issue 403 first, then limits 409); `GET /estates/:id/advance-limit?amount=` (edit, like issuing) returns `{limit, selfIssue}`; `advance-context` stays view-level and unchanged (the detail page uses it). `resolveActor` there now carries `nic`.
  - **A limit read needs the same permission as its write** — pinned in `auth/permissions.coverage.spec.ts` (view-only → 403).
  - **The portal never works out a limit.** It shows `limitText` or `refusal.message` and disables the button.
- **Errors:** 409 `{code:'ADVANCE_LIMIT', rule, limitRs, message}`; 403 `{code:'SELF_ISSUE'}`. Money is written "Rs. 32,500" (`rs()`).
- **Existing advances:** Approved or recovering advances are never re-checked; they only count as "the open advance" for a new request. Pending salary requests (pre-release ones too) are checked again at approval. Before-merge read-only count: `database/checks/advance-limits-pending.sql`.
- **Settings:** `estateAdvances` is now in `WRITABLE_SETTING_KEYS`, but only `maxAmount` may change (other fields only unchanged). `getSettings` fills in the effective advance figures (`readPayrollSettings`, `readEstateAdvanceSettings`), so the page never invents defaults.
- **Test fakes:** the employees spec `FakeRepository.find` now honours plain-equality `where`. Old tests that seeded two open advances, or approved without seeding the employee, had to change.

## System Settings Part 2, PR 3: portal inbox (2026-12-23, `feat/portal-inbox`, migration 1794400040000; `docs/specs/Administration-Addendum.md` §11)

- **Queue vs inbox:** the dashboard queue is open work (approvals waiting, payroll due); the inbox is what happened to you (a decision on your request, a finished payroll/settlement run, a holiday declared/cancelled). Never add an inbox item for something the queue already shows.
- **Writing an item:** `inbox/portal-inbox.ts` → `toRequester(m, actor, requesterUserId, item)` or `toHolders(m, actor, {module, level}, item)`, always with the **same `EntityManager` as the decision** (inside its transaction). Both skip the actor, inactive users, non-portal roles and other factories; a null requester id means no item (never look a user up by name). New event = add the type to `inbox/inbox-types.ts` `PORTAL_INBOX_TYPES` **and** a migration that extends `notifications_type_check`, plus a ref → page entry in the portal's `features/notifications/inbox-links.ts`.
- **Same table as agents and owners:** `notifications`. Portal inbox rows are the nine types with `factory_id` set; every inbox read and the 90-day purge (`InboxTasks`, 03:30 daily) filter on both, so agent/owner rows are never read or deleted by them. `DispatchNotifier.notifyUser` is still the agent/owner path.
- **Reads** are scoped to `user_id = me AND factory_id = my factory`; anyone else's id is a 404.
- **Portal:** `components/layout/NotificationBell.tsx` + `features/notifications/` (`inbox-queries.ts` `INBOX_REFRESH`: 60 s, paused while hidden). Inbox GETs never extend the idle session; don't add anything to them that calls `/auth/activity`.
- **Tests:** `inbox/testing/inbox-fakes.ts` (`inboxWorld`, `attachTx` with real rollback) for unit specs; `admin/e2e/inbox.spec.ts` signs in once per user (the `auth` throttle is 5 sign-ins a minute per IP; `actAs` signs in again each call).
- **Removed (after #155 merged):** the System Settings "Notifications" switches and "Default delivery channel" (keys `notifications` / `defaultChannel` retired like `sessionTimeout`: rows kept, hidden from `GET /admin/settings`, refused on `PUT`), and the Profile page's "Notification Preferences" toggles plus the now-unused `admin/src/data/notifications.ts`.
- **Pay changes:** after #160 the decision, pay history and the preparer's inbox item are written in `decide()`'s one locked transaction (`saveDecision(m, …)`), together or not at all; the spec "an approval whose inbox write fails leaves no decision, no pay history and no inbox item" proves it. Since 2026-12-24 (`fix/money-approval-locks`) its audit row is fail-closed (`recordOrThrow`): a failed audit write rolls the decision back.

## Profile made real (2026-12-24, `feat/profile-real`, no migration; `docs/specs/Users-Roles-Addendum.md` §6)

- **One password rule** for portal users choosing a password (Profile and the first-sign-in change): `auth/password-rule.ts` (`PASSWORD_RULE_TEXT`, `passwordRuleError`): 8–72 characters (bytes), a letter and a number, and not the current password. The portal copy `admin/src/lib/password-rule.ts` is only for the hint and an early check. Agent and platform passwords keep their own rules.
- **`AuthService.changePortalPassword(userId, { currentPassword, newPassword, confirmPassword }, sid)`** is the only portal change path. It checks the current password with `verifyPassword` (the sign-in lockout gate; optional `wrongMessage`) and rethrows its 401 as 400: the portal's `apiFetch` signs out on any 401.
- **`GET /auth/me`** adds `email` (users) and `nic` (factory_employees) for staff, built in `me()` only. **`PATCH /auth/me`** saves the own email only (`updateOwnEmail`; user from the token; 403 without a staff record or during a temporary password). Email helpers are shared: `users/user-email.ts` (`cleanEmail`, `assertEmailFree`, `EMAIL_TAKEN`), also used by `SystemUsersService`.
- **Removed:** `AvatarUploader`, `user.avatarUrl` and `updateAvatar` (the photo lived only in localStorage; old `harboost.avatar.*` keys are deleted on load), the hard-coded contact number, and the `DEFAULT_PERMISSIONS` fallback on Profile.
- **#181:** the new `PATCH /auth/me` is covered by `AuthController`'s class-level `@Scope('self')` there; re-run `factory-scope.coverage.spec` when dev is next merged in.
- **E2E:** `admin/e2e/profile.spec.ts` changes the seeded Officer's password (and puts it back) and locks the Manager (an Administrator unlocks them): throwaway, migrated DB only. Filter by path (`e2e/profile.spec.ts`): a bare `profile` also matches a checkout folder named like it.

## Estate map location (2026-12-23, `feat/estate-location`, no migration)

- **One store:** `estates.lat` / `estates.lng` (numeric(9,6), nullable, in the baseline). Routes, Dispatch and the membership panel read them. `estates.location` is the town and `estates.address` the address: text only, never turned into a pin.
- **Writes:** `POST /estates` and `PUT /estates/:id` take optional `lat` / `lng`.
  - Both left out on an edit keeps the saved pin, so callers that don't know about pins are unaffected. Both null clears it.
  - `estates/estate-location.ts` `requestedPin()` checks before anything is written. The 400 comes from `common/sri-lanka-location.ts` `locationRefusal()`: both or neither, inside `SRI_LANKA_BOUNDS`, and "It looks like latitude and longitude are swapped." when the swapped pair would be inside.
  - The factory profile uses the same check (`admin-map.ts` re-exports it as `factoryLocationRefusal`).
  - The audit entry gets `Map location: — → 6.876361, 79.902000` (or `→ cleared`), only when the pin changed.
  - Permissions are unchanged: edit = `estateOwners` edit, register = approve.
- **`GET /estates/map-centre`** (`estateOwners` view) returns the factory point (`DispatchSettingsService.factoryLocation()`), where the form's map opens. `EstatesModule` imports `DispatchModule` for it.
- **Portal:**
  - `lib/coordinates.ts` `parseCoordinates()` reads decimal ("6.8764, 79.9020") and DMS (6°52'34.9"N 79°54'07.2"E, ′″º, letters before or after) and mirrors the bounds; `factory-setup-model.ts` uses the same constant.
  - `features/estates/EstateLocationField.tsx` (paste box, Clear, messages) lazy-loads `EstateLocationMap.tsx` (click to drop, drag to move; a refused drag snaps back).
  - Used on the add and edit forms. The edit page's route line links to `/routes/<routeId>` (`PublicEstate.routeId`).
- **Routes:** "No location" (`features/routes/NoLocation.tsx`) links to `/estates/<no>/edit` in a new tab for `estateOwners` edit, and is plain text otherwise.
  - The route map queries use `staleTime: 0`, so returning to the tab refetches.
  - The editor overlays fresh coordinates on its draft stops (`shownStops`) without touching their order.
- **"Route 2" on `/routes/1` is not a bug:** the seed names routes "Route 2"…"Route 5", so route id 1 is "Route 2".
- **E2E:** `admin/e2e/estate-location.spec.ts` (throwaway DB; it gives the factory a point if the seed has none and puts EST-0003's pin back after).
  - On a low-memory machine the dev server stalls on module requests. Run against a build instead: a local `vite preview` config, not committed.

## Multi-factory separation, F0 (2026-12-24, `feat/factory-scope-f0`, no migration)

Step 0 of keeping each factory's data separate. It logs; it refuses nothing and changes no answer.
- **Every endpoint declares `@Scope(kind, area?)`** (`auth/factory-scope.ts`), on the class or the method (the method wins). This includes new ones: `factory-scope.coverage.spec.ts` fails without it.
  - Kinds:
    - `factory`: portal staff, the caller's factory only;
    - `agent`: the agent's factory;
    - `owner`: estates the caller owns or manages;
    - `platform`: the factory registry and platform admins, never factory records;
    - `public`: before sign-in;
    - `self`: the caller's own session.
  - `factory` and `agent` routes name an area: routes, memberships, estates-core, collections, files, dispatch, money, people, fertilizer, holidays, insight or settings.
  - The scope must match the guard: JwtAuthGuard is factory/self, AgentJwtGuard is agent/self, and the admin/platform guards are platform/self.
- **`SCOPE_ENFORCED`** lists the areas whose routes refuse other factories' records. An area joins it in the PR that separates it; the sweep then covers it.
  - On: routes, memberships, estates-core, and **collections** (F2, `feat/factory-scope-f2`). In collections, every read and write goes through the caller's factory: the list and pending corrections are filtered, a record or correction request of another factory is a 404 before anything is written (`findEntity`/`findRequest` take the factory), `POST /collections` needs an approved link between the estate and the caller's factory and uses that link's route, and new correction requests and mismatch complaints carry their delivery's factory. The owner-notification sweep sends each factory's due notices as its own batch (`SWEEP_BATCH_PER_FACTORY`). The dashboard's collection figures and grading queue use the caller's factory too; the rest of the dashboard follows in F6.
  - And **dispatch** (F3, `feat/factory-scope-f3`, on top of F2):
    - **Portal** (`/dispatch/*`): the controller passes `actorFactoryId(req.user)`, and `DispatchActor.factoryId` carries it into writes; a portal write without it is a 403.
      - Board, missed check-ins and the board's map centre use only the caller's routes, agents and assignments.
      - Another factory's route is a 404 everywhere (`DispatchService.requireRoute` = `loadOwned`). The controller checks it before calling `RouteScheduleService`, whose signatures didn't change (holidays and routes call it too). An override must also belong to its route.
      - An agent of another factory is a 404 (`requireAgent`), and so is an estate without an approved or suspended link (`estate_factory_memberships`).
      - Cover candidates come only from the route's own factory.
    - **Agent app** (`/dispatch/me/*`): another factory's cover, fertilizer delivery or collection request is a 404 **before** any state check, so its status isn't revealed. `respondToCover` finds by id and factory; `ownAttempt` takes the agent; `lockRequest` takes the agent's factory. For the agent's own factory, #234's answers are unchanged.
      - `myStops` lists only the agent's factory's routes.
      - New fertilizer delivery rows carry their factory (the request's, else the route's).
    - **Jobs:** the cover sweep (`expireStalePerFactory`) and the stop-change job (`applyDue` with no factory) run one factory or change group at a time and log a failure with its factory. A request expires or applies only its own factory's rows (`expireStale(now, factoryId)`, `applyDue(now, factoryId)`). The ping purge stays global (age only).
    - Dispatch settings and the factory location stay platform-wide until F8a.
  - And **money** (F4, `feat/factory-scope-f4`, on top of F3): salary and estate advances, reschedules and repayments, payroll, pay changes, settlements, and the fertilizer sign-off, payment method and payments.
    - Every check of a money decision is **inside its #183 transaction**: the row is read with `where: { id, factoryId }` and `FOR UPDATE` in one statement (`loadOwnedForUpdate`, or the services' own locked reads). Another factory's advance, reschedule, pay change, payroll row, settlement or fertilizer request is a 404 there, before any write, inbox item or audit row. The unlocked read that finds whose row it is (to lock the person first) also carries the factory, so another factory's employee or estate is never locked.
    - Lists, payroll month, settlement run, unsettled and detail read only the caller's factory's rows; their route filter lists only its routes.
    - Payroll Generate and Process take only the factory's employees and its payroll rows; new rows carry the factory.
    - Settlement Prepare, Process and the run use only the factory's deliveries, drafts, fertilizer charges and estate advances, and the corrections on its own deliveries. `SET-` numbers are shared by every factory: Prepare takes `lockSettlementIds` (a transaction advisory lock) first and numbers over every factory's ids.
    - A new estate advance needs an approved or suspended link between the estate and the caller's factory (404 otherwise). A salary advance needs the caller's factory's employee. A pay change only ever includes the factory's own employees (another factory's id is left out, like an unknown one).
    - A fertilizer payment locks the request with the factory and works out what is owed from the charges and payments read under that lock, so two payments at once can't pay more than is owed.
  - And **people, fertilizer and holidays** (F5, `feat/factory-scope-f5`, on top of F4, no migration): areas `people`, `fertilizer`, `holidays`. Another factory's record is a 404 before anything is written; lists show only the caller's factory.
    - **Employees and attendance:** list, detail, pay, advances, advance limit, edit and deactivate take the caller's factory (`findEntity(id, factoryId)`). `/employees/:id/collections` and `/fertilizer-deliveries` check the employee first. Attendance month/day/list read only the factory's employees, attendance, payroll locks and routes; marking another factory's employee gets the same answer as a missing one.
    - **One NIC, one factory (plan §20, until M3):** a new or edited HR record, or a new portal login, whose NIC is already at another factory is refused with its own message ("…at another factory. For now one person can have … at only one factory."), naming no factory.
    - **Performance:** team, employee tab, drill-downs and notes use only the factory's employees, agents, routes and records (`person(id, factoryId)`).
    - **Staff logins** (`/admin/users*`, `SystemUsersService`): only logins with a `factory_employees` row of the caller's factory (`factoryUsers`). Another factory's login is a 404 for every action; "last active Administrator" counts per factory; Add user and link take only the factory's employees.
    - **Fertilizer stock and requests:** batches, positions, Expiry Alerts, movements and the request list are per factory (`FertilizerPositionService.snapshot(factoryId)`; allocations follow their batch). A request is covered only from its own factory's batches (`allocate` filters by `request.factoryId`). Every request step (decide, cancel, ready, move to live, date, handover, check-in, retry, release) uses `findOwned`. A new request needs an approved link between the estate and the caller's factory and carries the factory; ad-hoc stock billed to an estate needs an approved or suspended link (checked before any write). `reconcile(now, requestId?, factoryId?)`: the list, the dashboard queue and holiday changes reconcile only their factory. The owner-notice sweep is unchanged (each notice goes to its own owner).
    - **Holidays:** a factory sees the shared public holidays (`factory_id` NULL) and its own closures (`visibleTo`); `facts(from, to, factoryId)` needs the factory. Closures, rest days, requests, declare/preview/undeclare, the day drawer and the year view touch only the factory's employees, attendance, routes and payroll locks. Another factory's closure, declared group or request is a 404.
    - Shared by every factory until F8a/F8b: public holidays and holiday types, the weekly rule, item prices, payroll settings.
  - And **estate pages, reports, search, audit, dashboard and inbox** (F6, `feat/factory-scope-f6`, on top of F5, no migration): area `insight`.
    - **Estate detail tabs** (lifetime, timeline, analytics, deliveries, payments, advances, fertilizer, advance context and limit) answer 404 for an estate without an approved or suspended link to the caller's factory (`assertLinked`), and show only that factory's deliveries, settlements, advances, charges, requests, documents and audit rows. The factory average divides by the factory's own suppliers. The directory's figures are per factory too. Estate list and detail show only the factory's own documents and the owner's papers with no factory (`visibleDocuments`).
    - **Estate advance issue:** one transaction, `lockPeople({ estateIds })` first; the limit counts only the caller's factory's advances, read under the lock; `recordOrThrow` is the last write. Two issues at once: the second waits and sees the first.
    - **Reports:** collection, leaf purchase and expense reports read only the factory's deliveries, settlements, payroll, attendance, employees, stock, expenses and advances. Their estate pickers and "N of M active estates" use the factory's linked estates (`CollectionReportService.linkedEstates`). Another factory's expense entry is a 404 (view and change); new entries carry the factory. Expense categories and grade rates are per factory since F8a (below).
    - **Search** (`$2` = the factory in every group's SQL; estates through their links), **Audit Logs** (`list({ factoryId })`) and the **dashboard** (every report, figure and activity row; a login without a factory is a 403).
    - **Portal inbox:** every write goes through `inboxActor(actor)` (the session's factory, 403 without one). `toHolders` writes only to the actor's factory; `toRequester` writes only when the requester works at that same factory.
- **Logging only:**
  - `FactoryScopeInterceptor` (global) keeps `{ route, kind, area, actorFactoryId }` in an AsyncLocalStorage context. It logs a route without `@Scope` and a factory/agent caller without a factory.
  - `FactoryLeakSubscriber` (TypeORM `afterLoad`) counts loaded rows whose `factoryId`/`factory_id` isn't the caller's. The interceptor logs the counts, at most once a minute per route.
  - Wrap reads that may legitimately see another factory (e.g. "is this estate approved elsewhere?") in `allowCrossFactory()`.
  - Log lines hold only the method, the route template (never the URL), the scope, entity class names and counts. "No @Scope" is logged once per route; the other two warnings at most once a minute per route.
  - `FACTORY_SCOPE_LOG=off` switches the logging off. The request context stays, because new records get their factory from it (F1 below). Separation is enforced in the services, never by this switch.
- **The factory always comes from the server** (`factoryOf()` → `actorFactoryId()`). The agent principal carries `factoryId` from the database; it never goes into a token.
  - `factory-input.spec.ts` fails if a DTO, `@Query`, `@Param`, header or path takes a factory.
  - The only exceptions are the two owner-app targets: `create-collection-request.dto.ts` and `membership.dto.ts`.
- **Helpers for the next PRs** (`common/factory-scope.helpers.ts`):
  - `scopedWhere`;
  - `loadOwned`: another factory's row is a 404, like a missing one;
  - `loadOwnedForUpdate`: the factory check and `FOR UPDATE` in one query;
  - `runPerFactory`: a scheduled job runs once per factory, each in its own transaction, and one factory's failure doesn't stop the others;
  - `factoryCacheKey` → `f:<id>:…`.
- **Redis:** a value that differs per factory is keyed with `factoryCacheKey()`. `cache-keys.spec.ts` lists the files that use Redis and the allowed key prefixes.
- **Second factory, locally:** `npm run seed:second-factory` (after `seed`) adds factory "XFB Second Factory".
  - It has an Administrator, Manager, Officer, an agent, a route and an approved estate, on phones 0779000001–05 with the seeds' dev password.
  - It runs on local databases only. It writes the factory row as active directly, so it is for testing only.
- **Cross-factory sweep:** `test/cross-factory.e2e-spec.ts`, run with `npm run test:e2e -- cross-factory` and an explicit local `DATABASE_URL`.
  - It signs in as B and calls every `SCOPE_ENFORCED` route with A's ids, which come from `test/cross-factory.fixtures.ts` (one lookup per kind of id).
  - It expects 400/403/404 or an empty answer, no A names or ids in lists, and A's rows unchanged.
  - From F2 on, an area listed in `STRICT_404` must answer exactly **404** (#235). Each of its id routes names a B user who has the permission (B's Officer or Manager) and a valid body, so only the factory check can refuse it. `STRICT_404` has collections, dispatch and money; each later area PR adds its own. The test also adds one pending grade correction for A, because the seeds have none.
  - Dispatch (F3) has its own block for what the id sweep can't reach:
    - ids in a body (`POST /dispatch/cover-requests`, reassign of B's route to A's agent);
    - A's override through B's route;
    - the board's and the agent's lists.
    - The test adds a declined cover and a schedule override for A (tagged), because the seeds have neither.
  - Money (F4) has its own block too: ids in a body (an estate advance to A's estate, a salary advance for A's employee, a pay change naming A's employees) and B's payroll Generate/Process and settlement Prepare/Process. The test adds a pending salary and estate reschedule and a pending pay change for A (tagged). Money tables B may write to are hashed without B's rows.
  - F5 adds `STRICT_404` for people, fertilizer and holidays, and a block for ids in a body (attendance, Add user and link, a fertilizer request for A's estate, restocking A's batch), the declare preview, and the employee, login, batch, request and holiday lists checked by id. The test adds a declared closure and a pending holiday request for A (tagged, dated 2099). `NOT_SWEPT` names routes the sweep doesn't call, with the reason (the shared calendar's import routes); `PARAM_NOT_A_RECORD` names routes whose param is a date or a holiday type's name, checked like a list.
  - F6 adds `STRICT_404` for insight (the nine estate tabs, an expense entry to view and change, an inbox item), and a block for search (A's estate name, number and delivery id), Audit Logs, and the collection, expense and leaf-purchase reports. The test adds one audit row for A (tagged); expense entries and audit rows B may write are hashed without B's rows.
  - F8a adds `STRICT_404` for settings (cancelling A's grade rate, transport rate or item price, renaming A's expense category) and a block: B's lists of rates, prices and categories hold none of A's ids, and B's Administrator changes B's permissions, a holiday type, a weekly rule and settings. Every setting table is hashed without B's rows, and `system_settings` whole. The test adds a cancelled transport version for A, and a leaf price and a role pay rate for B (tagged), because a fresh seed has none.
  - Routes added after F0 whose area isn't switched on yet get explicit cases in the last block, so they are checked from day one. Today that's the portal inbox (#159) and Profile's `PATCH`/`GET /auth/me` (#185: a body naming A's user changes only the caller's own email). The agent collection-request routes (#182) moved into the sweep with dispatch. The test adds one open collection request and one inbox item for A, tagged so a rerun reuses them, because the seeds have neither.
  - CI: `.github/workflows/cross-factory.yml`, job "Cross-factory isolation". PostgreSQL 18 runs on the runner itself, because `local-db-guard` refuses a container's address.
  - `test/jest-e2e.json` lets ts-jest load `@nestjs/schedule`, which is ESM only.

## Money decisions: locks and a fail-closed audit (2026-12-24, `fix/money-approval-locks`, no migration)

- **Covered:** salary advance decide; salary and estate reschedule decide; salary cash and estate repayments; payroll Generate and Process; settlement Process; fertilizer Officer decision and manager step; pay-change decide.
- **One fixed lock order** (`src/common/money-locks.ts`): 1. the person (employee or estate row), 2. the action's own row (advance, reschedule, payroll rows, settlement rows, fertilizer request), 3. stock (batches, in `fertilizer-stock-ledger.service.ts`). `lockPeople(m, { employeeIds?, estateIds? })` takes step 1 in ascending id order. Each row is locked with its own `findOne/find({ lock: { mode: 'pessimistic_write' } })` (FOR UPDATE can't cover a join). Read the person's id unlocked first (it never changes), then open the transaction, lock, and re-read and re-check everything inside it. A new money action must follow the same order, or two actions can deadlock.
- **Fail-closed audit:** `AuditService.recordOrThrow(actor, input, m)` is the last write inside the transaction; a failure rolls back the status, money rows and inbox items, and the caller gets the error. `record()` stays best-effort for everything else. Don't use `recordOrThrow` outside a money decision.
- **Settlement Process:** a 23505 from a duplicate recovery or exclusion becomes a 409, as a backstop. A second run gets "…that were ready have already been processed".
- **Unit tests:** `src/testing/tx-fakes.ts`: `attachSerialTx(entries)` runs transactions one at a time and rolls back registered fakes (`rows` array or Map, or `store` Map); `atTheSameMoment(...calls)` splits results into won/refused. Fakes must hand out copies (like a table) or a race is hidden: the estate-advance spec fake and the fertilizer harness's request repo (`CopyingFakeRepo`) do. Audit stubs: `record` swallows failures like the real one, `recordOrThrow` throws, so a failed-audit test is red on the old code. Limit: the serial fake can't show a race where the reads happen inside an unlocked transaction (settlement Process, payroll Generate vs Process); those were proven on a real DB.
- **Real-DB proof:** two requests at the same moment against a backend on a throwaway DB. Before the fix, 5 of 5 runs double-succeeded for advance/reschedule decisions, repayments and fertilizer approval; payroll Process recorded two runs; settlement Process gave a 500. After: one wins and the other gets 409/400 every time; advance approval + payroll Generate 20 times gave no deadlock and no 500.
- **Leftover check:** `database/checks/money-approval-leftovers.sql` (read-only, counts only): over-recovered advances, over-reserved fertilizer, decisions recorded twice, months with 2+ runs (for review).

## Multi-factory separation, F1: every record has its factory (2026-12-26, `feat/factory-scope-f1`, migration `FactoryOnEveryRecord1798276200570`)

Every factory-side record now stores its `factory_id`. Nothing reads it yet, so no screen changes.
- **23 tables** (`fertilizer_requests` already had the column). It is nullable until a later migration makes it required, so the entities declare `factoryId?: number | null`.
  - Empty on purpose: Poya and public holidays, role pay rates, and audit entries for platform or system actions.
- **New records** are stamped by `FactoryStampSubscriber` (`common/factory-stamp.subscriber.ts`), whichever service creates them. Services don't set it themselves.
  - It takes the factory from the parent row (route, agent, employee, request, delivery, estate…), else from the signed-in portal user or agent. Never from the request.
  - It never refuses a record. One it can't place is saved empty and logged with the table name, at most once a minute.
  - **A new factory-side table** needs the column and a rule in `FACTORY_STAMP_RULES`. (The bank payment file tables are the exception: their column is NOT NULL and their service sets it.)
  - **Raw SQL inserts bypass it:** name `factory_id` in the statement. The seeds call `stampSeededRows()` (`demo/stamp-factory.ts`) at the end.
- **The migration** fills old rows from their own links. Rows with no link go to the only factory that has data, with one log line and one audit entry per table (counts only).
  - It stops before changing anything if any row's links disagree, or if rows can't be traced and the number of factories with data isn't exactly 1. The message has counts only.
  - Locally it stops on a database where `seed:second-factory` ran before it. Recreate that database: `migration:run`, `seed`, then `seed:second-factory`.
  - It locks the 23 tables while it runs, and gives up after waiting 20 seconds for a lock.
- **`factories.status` defaults to `inactive`.** Any SQL that creates a factory for use must say `'active'`.
- **Checks for pgAdmin** (read-only, counts only): `database/checks/factory-trace-pgadmin.sql` before the migration, `factory-ids-pgadmin.sql` after it.
- **Tests:** `factory-stamp.subscriber.spec.ts` (its table list must match the migration's) and `test/cross-factory-stamp.e2e-spec.ts` (runs in the "Cross-factory isolation" CI job, rolled back).

## Multi-factory separation, F8a: each factory its own rates, settings and permissions (2026-12-28, `feat/factory-scope-f8a`, migration `FactorySettings1798523973230`)

- **Per factory now** (`factory_id`, NOT NULL): grade rates, transport rates, fertilizer item prices, role pay rates, expense categories, holiday types (key: factory + type), weekly holiday rules and the permission matrix (key: factory + role + module). Their unique keys are per factory. `pay_rates.factory_id` is NOT NULL since M3 (F8b-1).
- **Settings:** the new table `factory_settings` (factory + key) holds every factory-level setting, `factoryProfile` included. `system_settings` holds only the platform keys (`PLATFORM_SETTING_KEYS` in `admin/factory-settings.ts`: security, passwordPolicy, sessionTimeout, notifications, defaultChannel).
  - Read and write a factory setting only with `readFactorySetting` / `writeFactorySetting` (`admin/factory-settings.ts`). The `*-settings.service.ts` `get(factoryId)` use them; a missing key gives the code default.
  - M3 (F8b-1) deleted the old factory keys from `system_settings`. `admin/factory-settings.guard.spec.ts` fails if a file outside its short list uses `SystemSettingEntity` or `system_settings`.
  - `/admin/settings` reads the platform keys from `system_settings` (read-only since F8b-1) and reads and writes the rest in the caller's factory's rows.
- **Permissions** are read by (factory, role) everywhere: `JwtAuthGuard`, sign-in, the matrix screen, search, inbox, advance approval and `DispatchAccessService`. `DispatchAccessService.levelFor/require` take the person (`{ role, factoryId }`), not a role string. Someone without a factory gets no module permission.
- **The starting matrix** is `auth/default-permissions.ts`, the only default list since #190 (the portal's copy and seed.ts's `PERMISSION_MATRIX` are gone; see "Restore default permissions" below).
- **A new factory** gets its defaults from `provisionFactory()` (`platform/factory-defaults.ts`), inside the add-factory transaction: the permission matrix, 9 expense categories, 4 holiday types, Sunday weekly rules and the non-money settings, plus its own profile from its `factories` row. `seed` and `seed:second-factory` use it too.
  - **Money rates are never defaulted.** A new factory has no leaf price, transport rate, item prices or role pay rates ("not set"); never 0 and never another factory's. `add-factory --rates '<json>'` (see `--help`) saves real ones, dated the day the factory is added; a 0 or bad value is refused before anything is written.
  - Without them: settlement run and prepare answer "Set the leaf price first (Factory Setup → Grade rates).", payroll Generate "Set the role pay rates first (Employees → Pay rates).", and fertilizer approval its existing "No price is set" message. A month without a transport rate keeps its per-estate blocker ("Transport: not configured"), as before.
  - An inactive factory's staff can't sign in, so `--rates` is how its first rates are set before it opens.
- **Raw SQL that needs a rate, price, category or permission** must filter by `factory_id`. `GR-` ids still use one numbering for every factory, drawn under `GRADE_RATE_ID_LOCK` (`lockGradeRateIds`).
- **Estate app prices (#222 code):** `GET /mobile/fertilizer/prices` lists only the prices of the factory that gets the estate's requests (its route's factory, approved supplier), never another factory's. One check, `askingFactory()` in `fertilizer-owner.service.ts`, serves the price list and asking: after ownership (someone else's estate stays 404 with no reason) it refuses with 400 `{ code, message }`, codes `ESTATE_INACTIVE`, `NO_ROUTE`, `NOT_APPROVED`. Items the factory stocks or has price rows for but no price in force today show `priceSet: false` with null prices and can't be asked for. A request's `priceNowPerKg` uses its own factory.
- **Weight complaints (#208 code):** the complaint page's tolerance is the complaint's own factory's `collection` setting (`CollectionSettingsService.get(factoryId)`), the same one grading uses to raise it; permission levels and "who can resolve" are read from that factory's own matrix.
- **The migration (M2):**
  - It runs after the bank payment file's migration (`BankPaymentFiles1798460898224`), so it finds the 8 `bankFiles`/`bankFilesCancel` rows like any other home-factory permission and copies them to every factory. A new factory needs no `bank_file_settings` row: with no start month, no file can be made until its Administrator sets one.
  - The home factory (the lowest factory id that has data) keeps every original row and id. It logs `M2: home factory #<id>`, and why when several factories have data.
  - Every other registered factory, inactive ones too, gets a copy of the full history, cancelled rows included, listed in `m2_setting_copies`. Its settlements, fertilizer requests and expense entries are moved to its own copies. Each factory gets its own `factory_settings` rows.
  - It stops before writing if a check fails (counts only). It compares md5 fingerprints of the home factory's rows, its records' links, and every stored settlement and payroll amount before and after, and undoes everything if one differs.
  - On a database with no factory yet, the default rows earlier migrations inserted belong to nobody and are removed (kept in `m2_removed_defaults`, which `down()` puts back); the seed then provisions factory 1.
  - `down()` restores the shared lists; it stops (counts only) if a record uses a rate another factory created after M2.
- **Checks for pgAdmin** (read-only, one SELECT, counts and md5 only): `database/checks/factory-settings-pgadmin-before.sql` and `-after.sql`. Every md5 row must be equal in the two.
- **Tests:** `platform-jobs.spec` (defaults, no money row, rates dated the add day, rollback), `platform-rules.spec` (`--rates`), the settlement and payroll refusals, per-factory grade rates, permission matrix, guard and `DispatchAccessService`, and the cross-factory sweep (settings).

## Multi-factory separation, F8b-1: nothing factory-side without a factory (2027-01-01, `feat/factory-scope-f8b1`, migration `FactoryRequired1798821056743`, M3)

- **`factory_id` is NOT NULL** on 21 tables (`M3_REQUIRED_TABLES` in the migration): collections and requests, complaints and grade corrections, agent day status, employees, attendance, advances, payroll, pay rates and pay changes, holiday requests, expenses, settlements and estate advances, and every fertilizer table. Still nullable on purpose: `audit_logs` (empty = platform/system), `notifications` (the apps' rows), `estate_documents` (an estate being registered; files are F2b). `holidays` has `holidays_factory_check`: a closure needs a factory; Poya/public (and imported) rows are shared.
  - **Non-HTTP writers must set the factory themselves:** `FactoryStampSubscriber` fills it only from a parent row or the signed-in caller. Raw SQL inserts name `factory_id` (seed.ts does); the demo seeds' insert helpers call `withSeededFactory` (`demo/stamp-factory.ts`).
  - **M3 checks first** and stops with counts only, changing nothing, if a row has no factory; it never guesses one. Only `SET NOT NULL`: the foreign keys and indexes stay.
- **Keys:** the live settlement key is per estate, factory and month (`settlements_estate_period_live_key (estate_id, factory_id, period)`). The NIC keys (`employees_nic_key`, `factory_employees_nic_key`) stay system-wide: sign-in, password reset, the platform script and the HR and login checks still find a person by NIC without a factory. Change them only with those lookups.
  - Owner weight complaints check "month settled" against the delivery's own factory's settlements.
- **Settings:** `system_settings` keeps only `security`. The factory-level keys and the four retired keys were moved to `m3_retired_settings` (exact rows, for `down()`); the seed no longer writes the retired keys. `m2_*` tables are kept.
  - `security` is the platform's (`PLATFORM_MANAGED_KEYS`, `isManagedByPlatform` in `admin/factory-settings.ts`). `PUT /admin/settings` with it answers 403 "This setting is managed by the platform." and the whole request is refused (nothing written or audited). `GET` adds `readOnlyKeys: ['security']`; System Settings shows the values read-only with "These settings are managed by the platform team."
  - The platform team changes it with `npm run platform -- settings` (show) and `set-setting security <field>=<number> … --reason "<why>"`: same guards as the other platform jobs (BREAK_GLASS=1, never in CI, an interactive terminal), same validation as System Settings, old → new shown, the key re-typed, one transaction with its audit row.
- **Routes:** `FactoryScopeInterceptor` now refuses (403) a route with no `@Scope` ("This page isn't available.") and a factory or agent route in a `SCOPE_ENFORCED` area whose caller has no factory ("Your login isn't linked to a factory. Please contact your administrator."). Owner, platform, public and self routes are never refused; `files` (uploads, F2b) isn't enforced yet. `FACTORY_SCOPE_LOG=off` stops only the logging.
  - Proof in `factory-scope.coverage.spec.ts`: every refusable route is behind `JwtAuthGuard` or `AgentJwtGuard` (both read the factory from the database on every request and refuse a login without one at sign-in), and no other route is refusable.
- **Checks for pgAdmin:** `database/checks/f8b-m3-pgadmin-before.sql` and `-after.sql` (one SELECT each, counts and md5 only). The before-check counts active portal and agent accounts with no factory; it must be 0 before merging.

## Bank payment files (2026-12-26, `feat/bank-payment-file`, on top of F1 and plucking, migration `BankPaymentFiles1798460898224`; `docs/specs/Bank-File-Addendum.md`)

An Excel or CSV file of final bank payments, for owners or staff and one month, from "Generate Bank Payment File" (Payment Settlements) and "Bank File" (Payroll).
- **Creating a file marks nothing as paid.** Keep that sentence on every screen that makes or downloads one.
- **Permissions:** `bankFiles` (Administrator Approve, Manager View) and `bankFilesCancel` (Manager Approve; a SEPARATED key, so the Administrator can't confirm). The person who asked for a cancel can never confirm it: checked in the service and by a CHECK.
- **One payment, one file that isn't cancelled:** partial unique indexes on `bank_payment_file_lines`, with the status carried onto the lines by a composite foreign key. Never update `file_status` yourself.
- **Lock order** as in `common/money-locks.ts`: people, then settlement or payroll rows.
- **`payroll_runs.payout_method`** is written once, in `processPayroll`, from the locked employee. Never update it when an employee changes, and never fill in old rows: empty means nobody recorded it. Settlements work the same way.
- **No recorded method = left out.** The Administrator can add one by hand with a reason (`bank_payment_choices`, `choice` 'added'; 'left_out' rows are in the same table). A payment recorded as cash can never be added.
- **Account numbers:** full only inside a download. Never in an answer, audit entry, inbox item or log. Database errors go through `guarded()`, because PostgreSQL puts the whole row in them.
- **Columns** are in `bank-file-layout.ts` only. `xlsx-writer.ts` is our own small writer, not a library.
- **Factory:** the four tables' `factory_id` is NOT NULL and the service sets it. Scope area `bank-files`, enforced; the sweep covers it.
- **`down()` refuses** while any file isn't cancelled.
- **Tests:** the real-database spec `test/bank-files.e2e-spec.ts` and the browser spec `admin/e2e/bank-files.spec.ts` (with `bank-files.setup.sql`) run only on local throwaway databases, not in CI.
- **Checks for pgAdmin** (read-only, counts only): `database/checks/bank-files-before-pgadmin.sql` and `bank-files-after-pgadmin.sql`.

## Plucking records and completion reports (#219/#220, 2026-12-27, `feat/plucking-records`, migration `PluckingRecords1798311463673`)

- **Backend only** (`src/plucking/`, `@Scope('owner')`, `/mobile/...`). The mobile screens still use their in-memory store; r-migara wires them to these routes. Don't change the app without asking.
- **Who:** `PluckingAccessService.forEstate`: an owner reaches every estate they own; a manager only the estate in `tea_estate_managers.estate_id` (and `estates.manager_id`, when set, must be the same manager) while their profile is active. Anyone else's estate, record or report → 404; a manager with no estate → 403; factory staff → 403 (`requireEstateSession`). Only the manager submits and resubmits; only the owner returns and reviews.
- **Workers:** a plucker is an `estate_employees` row (role `plucking_employee`) + a `plucking_employees` row; its id in the API is `plucking_employees.id`. A plucker may have no login, NIC or birth date; `estate_employees_identity_check` still requires all three for a manager. `contact_number` added.
- **Records:** several weighings per worker per day; 0 < kg ≤ 200, 2 decimals; no future days. A day is open when it has no report and is within 7 days up to today (Asia/Colombo, `plucking-dates.ts`), or when its report is **returned** (any age); a submitted or reviewed report locks it. Edits and deletes need a reason. A delete keeps the row (`deleted_at`). Every create/edit/delete writes `plucking_record_revisions`.
- **Reports:** one per estate per day (unique index). Total and count are the server's sum of the day's live records; submit and resubmit attach those records (`completion_report_id`). `submitted → reviewed`, or `submitted → returned (reason) → submitted`. Each step writes `plucking_report_events` and a notification to the other side (`plucking_report_submitted|returned|resubmitted|reviewed`, `reference_type 'estate'`). `GET /mobile/notifications` and `PATCH …/:id/read` now accept estate managers too.
- **Races:** record changes and report steps take `pg_advisory_xact_lock(estate, hashtext('plucking:<date>'))` (`lockDay`), then re-read.
- **Migration:** TypeORM doesn't see a changed CHECK body, so the status and notification type CHECKs are written by hand in the generated file. It backfills old records (estate from the worker, author from the manager) and stops, before changing anything, on an untraceable record, a weight out of range or two reports for one day. Down stops if data only the new schema allows exists, and deletes the four new notification types' rows.
- **Tests:** unit tests with `src/plucking/testing/fake-db.ts` (copies rows like a table; `In`, `Between`, `IsNull`, `order`). Real-DB e2e: `test/cross-factory-plucking.e2e-spec.ts` (runs in the cross-factory CI job; tagged rows, rerunnable). `test/jest-e2e.json` now has `maxWorkers: 1`: the e2e files share one database, and the sweep hashes rows another file writes.

## Estate app fertilizer API (#222, 2026-12-29, `feat/fertilizer-owner-api` on F5, no migration)

- **Backend only** (`src/fertilizer/fertilizer-owner.*`, `@Scope('owner')`, `/mobile/...`). The screens are the mobile team's: r-migara the owner app (#225), santh723 the estate manager screens. Don't change mobile code.
- **Routes:** `GET /mobile/fertilizer/prices?estateId=` (today's Rs/kg per item), `GET /mobile/fertilizer/requests[?estateId=&waiting=true]`, `GET /mobile/fertilizer/requests/:id`, `POST /mobile/estates/:estateId/fertilizer/requests` (`{items, reason?, paymentMethod?}`), `POST /mobile/fertilizer/requests/:id/owner-approve` (`{paymentMethod?}`), `POST …/:id/owner-reject` (`{reason}`), `GET /mobile/fertilizer/charges[?estateId=]` (owners only). Who: `PluckingAccessService` (owner: own estates; manager: own estate; anyone else 404; staff 403).
- **The owner's step, on existing columns:** a manager's request has `requested_by` = the manager's `estate_employees.id` and `owner_status 'pending'`; the owner approves (`'approved'`, status stays `Requested`) or rejects (`'rejected'`, status `Rejected`, `decision_reason`). An owner's own request: `requested_by` null, `owner_status 'approved'`. Portal rows: `requested_by` null.
- **The factory sees a request only when `requested_by IS NULL OR owner_status = 'approved'`** — `factorySees` / `factorySeesSql` in `fertilizer-owner-step.ts`. Applied in `FertilizerViewService.list` (dashboard too) and `findOwned` (every factory action → 404), the stock position, route archive counts, the estate page and search. Any new factory-side read of `fertilizer_requests` must use it.
- **Repeated tap:** `pg_advisory_xact_lock(222001, estateId)`, then an identical order by the same asker, still undecided, within 10 minutes is returned (`repeated: true`).
- **Audit and inbox:** create/approve/reject write timeline events and a fail-closed audit row (role Estate Owner/Manager; `AuditRecordInput.factoryId` set only once the factory may see it). Notifications use existing types: `fertilizer_approval` to the owner, `fertilizer_update` to the manager (dedupe keys `fert-owner-*`).
- **Payment method (decision 4):** the owner chooses it when asking, or when approving a manager's request; a manager sending one gets 403 "Only the estate owner chooses the payment method."; none chosen = `deduct`. The repeated-tap check compares the method too.
- **The factory may change it until pickup:** one rule, `paymentMethodLockReason(request, chargeCount)` in `fertilizer-flow.ts` (replaces `PAYMENT_METHOD_LOCKED`). Locked from `Picked up` on (also `Out for delivery`, `Failed`, `Partially delivered`, `Delivered`), when `Rejected`/`Cancelled`, and for good once anything was delivered or charged (partly delivered, rest returned → still locked: one request, one method). A failed delivery checked back into the store opens again. `setPaymentMethod` checks it on the row locked `FOR UPDATE`, and `handover` locks the same row and saves that locked copy, so a change and a pickup at the same moment run one after the other. The detail (portal and app) carries `paymentMethodLock` (the reason or null); the portal's PaymentCard shows the method read-only with it. A change writes a fail-closed audit row (before → after) and a `fertilizer_update` notice to the estate owner with old → new (dedupe `fert-paymethod:<id>:<ms>`), in the same transaction. Requests already past pickup were left as they are.
- **Not built (decided for later):** owner-side delivery confirmation (the agent's phone is the record), owner pickup at the store.
- **Tests:** `fertilizer-owner.service.spec.ts` (harness), the "decision 4" block in `fertilizer-delivery.spec.ts` (the lock rule, failed/returned, partly delivered, both at the same moment), `admin/src/features/fertilizer/PaymentCard.test.tsx`, and `test/cross-factory-fertilizer-owner.e2e-spec.ts` (real DB; the whole story manager → owner (cash) → factory changes it → pickup → 409 → delivered → charge `deduct`, plus a real parallel pickup + change; adds a one-day route override and removes it).

## Complaints (#208: weight `feat/complaints` + fertilizer and estate-app `feat/complaints-owner`, 2026-12-30, no migration)

Portal → **Complaints** (`/collections/complaints`, `/collections/complaints/C-<id>`): weight and fertilizer complaints on one page, with a Type filter and column. The sidebar item and the route guards take either module (`NavItem.module` may be a list); the list and detail show **only the kinds the user may see** (view on `collection` for weight, `fertilizer` for fertilizer; another kind's complaint is a 404). The API answers a union on `kind` (`PublicComplaintRow` / `PublicComplaint` in `complaint-map.ts`; the portal's `types.ts` mirrors it).
- **Weight:** raised by grading (over the tolerance), by staff from the delivery page ("Raise a weight complaint", Collections edit), or by the estate owner from the app. **One open complaint per delivery:** open or acknowledged counts; a second raise returns the open one (`created: false`); the delivery row is locked while it runs.
- **Fertilizer** (`type 'fertilizer_quality'`, `fertilizer_request_id`): raised only by the estate owner from the app. The detail shows the request (item, requested / approved / delivered kg, rate, charged Rs, payment method), each delivery part, the agent, who handed it over and when, and the owner's confirmation. One open complaint per request (row locked `FOR UPDATE`).
- **Steps:** open → acknowledged → resolved (note required). The kind's module decides: **edit acknowledges, only approve resolves** (Collections for weight, Fertilizer for fertilizer; checked on the server; defaults unchanged: only the Administrator has approve, the Officer edit). The routes take either key (`RequirePermission('collection','fertilizer')` and the edit/approve levels), the service checks the complaint's own module. **Never resolved by** — weight: the grader (`GRADER_ACTIONS`) or the raiser; fertilizer: whoever approved the request (`FERTILIZER_APPROVER_ACTIONS`), recorded the handover (`FERTILIZER_HANDOVER_ACTIONS`), or is the delivering agent's login (`collection_agents` → `factory_employees.user_id`). `canResolve` says why and who can.
- **History is the audit log**, `recordHref /collections/complaints/C-<id>`; weight actions in `COMPLAINT_ACTIONS` (module Collection), fertilizer in `FERTILIZER_COMPLAINT_ACTIONS` (module Fertilizer); `STEP_ACTIONS[kind]` picks them. Steps by an estate owner are audited with the owner as actor and the complaint's `factoryId` set. Don't add columns for history without a migration plan.
- **Grading** (`syncMismatch`) refreshes or closes only an **open** complaint that grading raised.
- **Never changes a weight, stock, a charge or a payment.** The page links to the delivery (grading correction) or the request.
- **Estate app (`complaints-owner.controller.ts`, `@Scope('owner')`, `/mobile`):** `GET estates/:estateId/deliveries?page=` (owner only; graded deliveries, kg and grades only, 20 a page), `POST collections/:deliveryId/complaints`, `POST fertilizer/requests/:id/complaints`, `GET complaints`, `GET complaints/:id`. Access through `PluckingAccessService.forEstate`: owners their own estates, the estate's manager reads it; anything else 404; a manager raising (or opening the deliveries list) gets 403 `OWNER_ONLY`. Refusals are 400 `{code, message}` (`complaint-windows.ts`): `DESCRIPTION_REQUIRED` (≥ 3 letters), `NOT_GRADED`, `SETTLED`, `NOT_DELIVERED`, `WINDOW_CLOSED`. Staff appear as **"Factory"**, the owner as "You" ("Estate owner" when the manager reads); the estate side is told by the audit role.
- **Windows (server decides):** weight until the estate's settlement for the delivery's month is `processed` or `legacy` (`settlements.period` is a label like "August 2026": compared with `labelToKey`). Fertilizer: **48 hours after the last delivered part reached the server** (`synced_at`, else `recorded_at`). The table keeps no part per complaint, so a complaint is about the request, counted from the last delivered part (the answer names that part). The owner's fertilizer request list/detail carry `complaint`, `complaintDeadline`, `canComplain`.
- **Notices, type `complaint`:** a new complaint → the active Managers of the factory (`tellManagersAbout` → `toFactoryManagers`, never the raiser), ref `complaint` / `C-<id>`. The estate owner gets one notice when acknowledged and one when resolved (`tellOwner`), rows with **no factory**, `reference_type 'complaint'`, `reference_key 'C-<id>'`, dedupe `complaint-acknowledged:<id>` / `complaint-resolved:<id>`. If the same person resolves within a minute of acknowledging and the owner hasn't read it, the acknowledged notice is removed (`ACK_MERGE_MS`). Staff and owner rows are told apart by `factory_id`.
- **Dashboard:** "Open weight complaints" on Today (Collections view) and the To decide item `openComplaints` (Collections approve) stay weight only; their links open `?type=weight`.
- **Seeds:** `seed.ts` makes the two seeded mismatch banners real complaints (`demo/seed-complaints.ts`); `seed:demo` adds four weight complaints and three fertilizer complaints (raised by the estate owners on the three latest delivered demo requests: open, acknowledged by an Officer, resolved by the Administrator), all in the demo registry.
- **Not built (decided for later):** photos on complaints (uploads aren't kept apart per factory yet); a complaint tied to one earlier part of a request.
- **Tests:** `complaints.service.spec.ts`, `complaints-fertilizer.spec.ts` and `complaints-owner.service.spec.ts` (harness `collections/testing/complaints-harness.ts`), portal `features/collections/complaints/*.test.ts(x)`, and `test/cross-factory-complaints-owner.e2e-spec.ts` (real DB: owner A / owner B / the manager / factory B, two taps at once, the windows, the whole fertilizer story; its own rows `E2E-CO-*`, removed before and after).
- **Factory:** area `collections`; every portal complaint route is in the cross-factory sweep's `STRICT_404` (fixture `complaint`, `C-<id>`); the estate-app routes are in `cross-factory-complaints-owner`.

## Batch expiry notices (#175, 2026-12-30, `feat/expiry-notices`, no migration)

- **What:** each active Manager of a factory gets one portal inbox item for every fertilizer or beneficiary batch of that factory that comes close to expiry.
  - "Close to expiry" is exactly Fertilizer → Alerts' rule (`expiryBucketOf`): "use first" (≤ 7 days) or "expiring soon" (≤ the factory's `expiringSoonDays`).
  - Expired, empty and discarded batches get none.
- **Never repeated:** `dedupe_key = batch-expiry:<batchId>:<expiryDate>:<userId>`, written with `ON CONFLICT DO NOTHING` (`writeOnce` in `inbox/portal-inbox.ts`).
  - A second sweep, or a second server, adds nothing.
  - A corrected expiry date gets one new notice.
  - A Manager who joins later gets the notices still due.
- **Code:**
  - `fertilizer/expiry-notice-rules.ts` (pure), `expiry-notice.service.ts` (`sweep()`: active factories → Managers → `FertilizerPositionService.snapshot`);
  - `expiry-notice.tasks.ts` (hourly at :15; kept apart from the service, like the other `*.tasks.ts`);
  - `factoryStaffIds(m, factoryId, role)` is now the one definition of "the factory's Managers / Officers" (`factoryManagerIds`, `toFactoryManagers` and the Officers' notice use it).
- **Inbox:** type `fertilizer_update` (already allowed by the DB CHECK), ref `fertilizer_batch` / `FB-0010`. The portal links to `/fertilizer/FB-0010` (needs Fertilizer view) and shows a sprout icon.
  - The owner app also writes `fertilizer_update`, always with no factory, so the portal inbox never shows or purges those rows.
- **Limit:** the inbox keeps 90 days. If a factory ever sets its window above 90 days, a still-unused batch could get one more notice after the clean-up.
- **Tests:** `expiry-notice-rules.spec.ts`, `test/cross-factory-expiry-notices.e2e-spec.ts` (per Manager, once, other factory, inbox link, corrected date, emptied batch).

### "Delivery finalized" to the Officers (#175, same PR, no migration)

- **What:** when a delivery's grading becomes final (Finalize, or the correction window ends), each active Officer of the delivery's factory gets one portal inbox item: "Delivery finalized: <estate> (<id>)", with the kg and grades, linking to `/collections/<id>`.
- **Where:** `GradingNotificationService.sendOne` (`tellOfficers`), for `kind = 'graded'` only, before the owner lookup, so Officers are told even if the owner can't be reached. Corrections, cancelled notices and deliveries graded to nothing tell nobody.
- **Once:** `dedupe_key = delivery-finalized:<deliveryId>:<userId>` via `writeOnce`; a resend or a second sweep adds nothing.
- **Inbox:** type `delivery_graded` (already allowed by the DB CHECK; the owner's notice of that type has no factory, so the inbox never shows or purges it), ref `delivery`.
- **Tests:** `grading-notification.service.spec.ts` ("Delivery finalized" block; the in-memory `FakeManager.query` plays `writeOnce`'s insert), `test/cross-factory-delivery-finalized.e2e-spec.ts`.

## Fertilizer and beneficiary item reports RPT-05 (#174, 2026-12-30, `feat/supply-reports`, no migration)

- **One report, two kinds:** `GET /reports/supply?kind=fertilizer|beneficiary` with the usual period params (`month` / `from&to` / `thisMonth`, default the last full month) plus `item`, `routeId`, `estateId`. `@RequirePermission('fertilizer', 'reports')`: view on either opens it. Own factory only (`actorFactoryId`).
  - `backend/src/reports/supply-report-rules.ts` (pure) decides every figure; `supply-report.service.ts` loads the factory's batches, movements, requests (`factorySeesSql`, as on the request pages) and delivery attempts.
  - "Today" columns are `FertilizerService.listPositions` — exactly Fertilizer → Stock's figures.
- **"Register batch" now writes one Incoming movement** with the starting kg (note `REGISTERED_BATCH_NOTE`, no unit cost, `movement_date = received_date`), in the same transaction as the batch. Before this, it wrote none.
  - Nothing adds movements up into stock (stock = `batch.quantity_kg`). The Expense report already counts a batch through its Incoming movement when it has one, otherwise the batch itself, so a batch is never counted twice there; item prices ignore uncosted movements.
  - Old batches were not changed and get no movement.
- **Received kg per batch, never twice:** its own receipt movements (Incoming with no request: Register batch, Record incoming) when it has any; otherwise "worked out" = today's kg + Outgoing + Write-off − returns, on its received date; if that isn't a positive number, "unknown" (counted, adds no kg). A return (Incoming with a request) is never a receipt. The page and CSV mark each row Recorded / Worked out / Unknown.
- **Delivered** = agents' delivered/partial attempts, as on the request pages. A request that shows delivered kg with no attempt (older data) counts on the day of its last handover to the agent; with no handover it is "undated" (in no period). Over all time, delivered + undated = Σ the request list's delivered kg (unit and e2e tested).
- **Supply and write-offs are factory-wide**; route and estate filters narrow requests, deliveries, ad-hoc issues and handovers only (the page says so).
- **Beneficiary items:** batches with category `Beneficiary` (Rice). The page says "No beneficiary items have been distributed yet — only stock received and requests are shown." while nothing of that kind has ever gone out. Nothing is invented.
- **Portal:** `SupplyReportPage` (`kind` prop) at `/reports/fertilizer` and `/reports/beneficiary-items` (guard and nav item `['fertilizer','reports']`: view on either shows them), `supply-report-view.ts` (URL state, CSV per tab with a Source column). Tabs: By item, By estate, Stock received, Deliveries.
- **Tests:** `supply-report-rules.spec.ts`, `fertilizer.service.spec.ts` (Register batch movement + rollback), `test/cross-factory-supply-report.e2e-spec.ts` (today = `/fertilizer/positions`, requests = `/fertilizer/requests`, one Register batch counted once here and in the Expense report, factory B sees none of A), `supply-report-view.test.ts`.

## Restore default permissions (#190, 2026-12-31, `feat/restore-permission-defaults`, no migration)

- **One default list:** `backend/src/auth/default-permissions.ts` (`DEFAULT_PERMISSIONS`, `defaultMatrix()` = every portal role × every `MODULE_KEYS` key, missing → none). A new factory gets it (`provisionFactory`), `seed.ts` writes it (same 157 rows as before), and Restore defaults puts it back. `default-permissions.spec.ts` checks every key, the Administrator locks, and scans backend and portal source so a second list fails the test.
- **The portal keeps no copy.** `AuthContext.level()` is `user.permissions?.[module] ?? 'none'`, like the server's guard. While the session loads: the spinner. If `/auth/me` can't be reached (not a 401): "Couldn't load your account" with Try again / Sign out. If the user's permission map is missing or empty: "Your permissions couldn't be loaded" with Try again / Sign out. Never an empty menu or a wrong "no access" (`AppShell.tsx`, `AppShell.test.tsx`). Checked on a fresh seeded DB: every role's menu and 56 portal pages unchanged.
- **`GET /admin/permissions/defaults`:** the default list. `@RequirePermission('administration')` plus `assertIsAdmin` in `AdminService.getPermissionDefaults`, so a Manager or Officer given view on Administration still gets 403. In the cross-factory sweep (admin controller `@Scope('factory','settings')`, plus an explicit F8a test).
- **Restore = `PUT /admin/permissions` with `restoredDefaults: true`.** `admin/permission-restore.ts` (pure) works out the plan from the factory's stored rows: `changes` = every cell whose level (missing = none) differs from the default, including never-had keys and dropped Administrator cells (repaired to Approve); `fill` = missing rows whose default is None (written, not listed). The sent entries must equal `changes` exactly, or 409 "The permissions changed since you pressed Restore defaults…" and nothing is written. Locked cells only at their default level (403 otherwise). Reason rule as usual. One transaction, this factory only; one audit row "Restored default role permissions" (before → after, the reason, "N missing cells written as none").
- **No lockout:** `assertNoLockout` refuses a plan that leaves a pinned Administrator cell below Approve or a capped one above View (tested with a broken list); a factory whose Administrator lost every cell gets them back.
- **Portal:** `PermissionMatrixTab` "Restore defaults" (Administrators only): loads the defaults, `restoreDraft()` (`permission-catalog.ts`) → "Already the defaults" or the draft + review listing every change (`diffMatrix(…, { includePinned: true })`), reason pre-filled "Restored the default permissions" (editable). A hand edit afterwards makes it a normal save; Discard resets; a 409 → toast and the matrix is reloaded.
- **Tests:** `permission-restore.spec.ts`, `admin.service.spec.ts` (Restore defaults block: one factory only, partial/stale → 409, reason, locked cells, lockout, non-Administrator), `test/restore-permission-defaults.e2e-spec.ts` (factory B restores, A unchanged, dropped Administrator `dashboard` row repaired → `/dashboard/summary` 200, Manager with Administration view → 403), `permission-catalog.test.ts`, `PermissionMatrixTab.test.tsx`, `services/admin-permissions.test.ts`.
- **Also in this PR:** the supply report says "No fertilizer was delivered…" (beneficiary items keep "were").

## Supply items: Fertilizer → Items (#192 PR 1, 2026-12-31, `feat/supply-items`, migration `SupplyItems1798730154117`)

- **What:** `supply_items` is each factory's list of fertilizer and beneficiary items (name, kind `Fertilizer`/`Beneficiary`, category for beneficiary items only, description, unit `kg`/`bags`, active). Batches, prices and requests still store the item's name as text; nothing that reads them changed.
- **Rules (`fertilizer/supply-item-rules.ts`, `supply-item.service.ts`):**
  - names are unique per factory, ignoring capitals and spaces (expression index `supply_items_factory_name_key`, made by the migration; the entity marks it `synchronize: false`). A clash, also two adds at the same moment, is a 409;
  - beneficiary categories are a fixed list in code (`BENEFICIARY_CATEGORIES`: Food, Rice, Other); a fertilizer item has none;
  - once a batch, price or request uses an item, its name and kind are fixed (409). Items are never deleted; inactive ones can't be picked;
  - reading needs `fertilizer` or `itemPrices` view; changing needs `fertilizer: edit`; every change is audited before → after.
- **Where items are required:** a new batch (`POST /fertilizer/batches`, Record incoming → new batch) and a new price (`POST /fertilizer/prices`) must name an active item of the actor's factory (`findActiveItem`); the row gets the item's exact name, and a new batch gets the item's kind as its category (a sent `category` is ignored). Otherwise 400 "Add X on the Items page first". Requests, the owner app, reports and expiry notices are unchanged (#192 PR 2).
- **Migration:** creates the table and backfills one item per (factory, name) from batches, prices and requests (Beneficiary if any batch of that name is; category Rice for "Rice", else Other; the batches' most common unit). It stops and changes nothing on names that are both kinds, spelled more than one way, empty or with outer spaces, or batches/requests with no factory. Azure-copy checks: `database/checks/supply-items-pgadmin-{before,after}.sql`.
- **Add-factory job:** each `itemPrices` entry also creates the item. `kind` defaults to Fertilizer (old input works); a Beneficiary item may leave out the price ("No charge", no price row); the same name twice or as both kinds stops the job before anything is written.
- **Seeds:** `seedSupplyItemsFromNames` (`fertilizer/supply-item-seed.ts`) runs at the end of `seed` and gives every seeded name its item; local seeds only.
- **Portal:** `features/fertilizer/ItemsPage.tsx` at `/fertilizer/items` (nav "Items", fertilizer view); the stock entry form and Factory Setup → Item Prices pick from the active items (`items-logic.ts`).
- **Tests:** `supply-item.service.spec.ts`, `platform-rules.spec.ts` / `platform-jobs.spec.ts` (kinds, no charge, duplicates), `test/cross-factory-supply-items.e2e-spec.ts`, the sweep fixture `supplyItem`, portal `items-logic.test.ts`.
