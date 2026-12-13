# Collection — Agent Dispatch, Absence Cover, Estate-First Exception Entry, Multi-Grade Deliveries (Addendum)

Status: draft for implementation · 2026-10-09 · Branch `feature/agent-dispatch`

> **Amended 2026-10-22 by `Route-Schedule-Addendum.md`:** routes run on scheduled dates, not daily, and one agent may hold several permanent routes (§3–§6 changes are listed there).

This is an **addendum**. It adds requirements without rewriting the existing Collection specs
(COL-01..04). Token names, component names and existing screen codes stay unchanged. Where this file
amends an existing screen, only the delta is described.

Reused components (do not reinvent): `DataTable`, `StatusBadge`, `LightConfirmModal`, `AlertList`,
`DetailPageWithTabs`. `HighStakesConfirmFlow` is **not** used — nothing here is an irreversible
financial action. Colors come only from the central token config; no raw hex.

---

## 1. Principles

1. **Requests are addressed to a route, not an agent.** A resolver finds who covers the route today.
2. **Grading is factory-side only.** Agents and owners record only the estate (collected) weight.
3. **One source for every shared metric.** Expected route load, an agent's ceiling, kg collected, and
   graded totals are each computed in exactly one service/selector and reused.
4. **COL-02 precedent holds.** A web-entered exception is provisional until the agent confirms on mobile.
5. **Everything an officer changes is audited** (module `Dispatch`).

## 2. Data model

| Table | Purpose |
|---|---|
| `route_assignments` | Who is responsible for a route, and when. `type` `PERMANENT` \| `COVER`; `status` `PENDING` \| `ACTIVE` \| `DECLINED` \| `EXPIRED` \| `CANCELLED`; `valid_from`, `valid_to` (null = open-ended); `created_by`, `accepted_at`, `responded_at`, `expires_at`, `reason`, `covers_assignment_id`; `stop_scope` (JSONB, null) is the hook for splitting a route later (stop-level overrides). One `ACTIVE` `PERMANENT` per route (partial unique index). |
| `route_neighbours` | Factory-defined "close" route pairs (stored symmetric). Primary proximity signal. |
| `agent_day_status` | Per agent per day: `AVAILABLE` \| `ABSENT`, `source` (`self` \| `officer`), shift start/end, who marked it. |
| `agent_location_pings` | Location history. `recorded_at` = device time, `received_at` = server time, `source` `ping` \| `checkin`. |
| `delivery_grade_lines` | `delivery_id`, `grade` (`super` \| `normal`), `weight_kg > 0`, `graded_by`, `graded_at`. **UNIQUE(delivery_id, grade).** |
| `device_push_tokens` | Expo push tokens per user. |

Notification types added: `cover_request`, `cover_response`, `missed_checkin`, `route_reassigned`, `exception_request`.

Changes to existing tables:
- `estates` gains nullable `lat`, `lng` (map pins and route lines).
- `tea_collection_records.weight_kg` is documented as the **estate weight** (unchanged column). The
  old single `grade` column is migrated into one grade line per graded record, then dropped.
  Ungraded = no lines. **No total is stored**; the graded total is always the sum of lines.
- `notifications.type` gains `cover_request`, `cover_response`, `missed_checkin`, `route_reassigned`.
- `role_permissions` gains a `dispatch` module and a `ReceivingOfficer` role row (see §8).

Migration is targeted SQL applied to the existing schema — never a database reset.

## 3. Route resolver

`getAgentForRoute(routeId, date)`:
1. An `ACTIVE` `COVER` assignment whose range includes `date` wins.
2. Otherwise the `ACTIVE` `PERMANENT` assignment.
3. Otherwise `null`.

`PENDING` rows never resolve. Stale `PENDING` covers (past `expires_at`) are expired lazily whenever covers are listed or acted on, and by a per-minute sweep.

Every request-routing path uses this service. For records not yet collected, the shown agent is
resolved **at read time**; `agent_id` is stamped only when a record is actually collected. Result:
reassigning a route only changes assignment rows; during a cover the route's pending and new requests
go to the cover agent; when the cover ends they return to the original agent automatically.

## 4. COL-05 — Agent Dispatch Board

Own page at `/collections/dispatch` (separate from the Tea Leaf Collection list). Visible to roles with
`dispatch` ≥ view.

**Left panel** — `DataTable` of agents:

| Column | Content |
|---|---|
| Agent | name |
| Route | assigned route; "Covering Route X" when a cover is active |
| Status | `StatusBadge`: Not started / On route / Completed / Absent / Covering |
| Progress | **kg collected so far** (estate weighing exists — see §9) |
| Last seen | freshness indicator |

**Right panel** — map with agent pins and route lines (estate pins joined in route order). Selecting an
agent highlights their route. Map library: Leaflet via `react-leaflet` (small, no API key, OSM tiles).

**Row actions:** Reassign route · Mark absent / Find cover · View today's stops.

**Missed check-in alert:** agents with no shift start by the configured shift-start time appear in an
`AlertList` banner for the Factory Officer. This is an alert, **not** automatic absence.

### 4.1 Freshness (never "real-time")
| Age | Display |
|---|---|
| < 5 min | green indicator |
| 5–30 min | amber indicator |
| older | grey "Last seen HH:MM" |

### 4.2 Location capture rules
- Pings are sent roughly every 1–2 minutes **only while a shift is active**. No tracking off-shift.
- Pings queue on the device (SQLite) while offline and upload in a batch; each keeps its device time.
- The server accepts a fix only if it was recorded **inside one of the agent's shifts** (so a late upload
  of in-shift fixes is fine; off-shift fixes are rejected). Fixes stamped in the future are rejected.
- Completed stop check-ins also count as location signals (`source = checkin`).
- Foreground only this round: the screen is kept awake during an active shift. Background tracking is a
  later round.
- Latest position: Redis (`agent:pos:{agentId}`, 12 h TTL). History: PostgreSQL.
- **Retention:** ping history is deleted after **30 days** (nightly job). Check-ins are retained with
  their stop records.

### 4.3 Route reassignment
Modal asks **Today only** or **From now on**:
- Today only → creates an immediately-`ACTIVE` `COVER` for that day. Unlike an absence cover, an officer's
  reassignment is an instruction, not a request: it takes effect at once and the agent is notified
  (`route_reassigned`).
- From now on → ends the current `PERMANENT` (its `valid_to` is set to yesterday, so history stays
  date-resolvable) and starts a new one (requires `approve`). The new owner must not already own another
  route permanently.
- If the current agent has already collected on that route today, the server refuses (409) and the UI
  shows a strong warning. Every change is written to the dispatch audit history.

## 5. Absence and cover

**Detecting absence:** (a) the agent marks himself unavailable on mobile; (b) a Factory Officer marks
him absent; (c) the missed check-in alert (§4) prompts an officer — it never marks absence by itself.

**Ranking candidates** (the system ranks; it does not auto-assign):
- *Proximity:* neighbouring routes (`route_neighbours`) first. A `proximityProvider` hook is left so
  route-geometry distance can be added later.
- *Workload:* today's remaining stops on the candidate's own route plus the route's **expected load**
  (average daily kg over the last 30 days), from one shared `RouteLoadService`.
- *Practical limit:* the agent's highest daily delivered kg in the last 30 days is a **soft ceiling**.
  Own load + cover load above it shows a warning but does not block.
- *Excluded:* agents who are absent, already holding an active or pending cover today (one-cover rule),
  or who have finished their shift.

**Flow:** officer picks a candidate → `PENDING` `COVER` + push + in-app request ("Route 7, 14 stops,
~380 kg expected") → **Accept** → `ACTIVE`; **Decline** or no answer within the timeout
(`cover_request_timeout_min`, default 15) → `DECLINED` / `EXPIRED` and the board suggests the next candidate.

**Ending a cover:** a cover's window is a single day, so it ends with the day by itself (no sweep needed); it ends early (`CANCELLED`) when the original agent is marked available again. A cover agent who is marked absent hands the route back.

**Out of scope:** splitting one route's stops between two agents (data model leaves `stop_scope`).

## 6. COL-02 amendment — estate-first exception entry
- Searchable estate picker (estate name, owner name, registration number); an optional route selector
  pre-filters the list.
- After picking an estate, read-only: its **route** and **"Today's agent: <name>"** — with "(covering)"
  when a cover is active (from `getAgentForRoute`).
- Submit goes to the route resolver, which notifies today's agent. The record stays **Pending Agent
  Confirmation** (provisional) until the agent confirms on mobile. The client no longer sends route or
  agent; the server derives both from the estate.

## 7. COL-01 / COL-03 amendment — multi-grade deliveries
- **Grading is factory-side only.** Agents and owners record only the estate weight; the mobile app has
  no grade input. Grade-line create/edit is gated by the `grading` module (default: Officer edits, Manager
  and Administrator view) — superseded from 2026-10-16 by `Collection-Grading-Corrections-Addendum.md`,
  which also defines the OPEN → LOCKED → SETTLED states and the correction flow.
- A delivery can have several grade lines (Super and/or Normal, one per grade).
- **Total weight = sum of lines** (single server mapper + single frontend selector). Before grading, a
  delivery shows **Ungraded** and its estate weight.
- List columns stay: Estate → Route → Weight (total) → Grade → Status → Date → Actions. The Grade cell
  shows chips such as `Super · 32.0 kg`; more than two grades shows "+N more" and the row expands.
- Grade filter matches deliveries that **contain** the grade and shows that grade's weight.
- The estate weight is kept as its own field; the mismatch complaint compares it with the graded total.
- **Settlement:** payment = Σ (line weight × that grade's rate), priced with the ADM-01 rate version
  effective on the collection date (one pure `computeGross` function). Grade rates are already
  effective-dated and settlements snapshot their rate, so past settlements cannot silently change; grade
  lines do not weaken this.

## 8. Permissions (data-driven, ADM-02)

New module key `dispatch`. Defaults, configurable per factory:

| Action | Level | Default |
|---|---|---|
| View dispatch board | view | Administrator, Officer, Manager |
| Mark agent absent; find & send cover request | edit | Officer (and Administrator) |
| Permanent route reassignment | approve | Manager (and Administrator) |
| Report own absence | — | Collection Agent (mobile, own record only) |
| Flag "agent hasn't arrived" | — | Receiving Officer — **row kept in data, disabled (`none`)** this round |
| Create/edit grade lines | `grading` edit (was `collection` edit) | Officer — see Grading Corrections Addendum §4 |

## 8a. Agent authentication
Collection agents sign in on mobile via `POST /auth/agent/login` (phone + password) and receive an
**agent-audience** token. The portal API rejects it (401) and the agent API (`/dispatch/me/*`) rejects portal
tokens, so neither audience can call the other's endpoints.

## 9. Estate weighing finding
Estate-level weighing **exists by design**: the collector weighs at the estate and the owner confirms on
the collector's device (Claude.md, Weight verification). The board therefore shows **kg collected so
far**. No mobile flow writes these weights yet, so values come from seed data until the mobile
collection flow is built.

## 10. Out of scope this round
Background GPS tracking · splitting a route between agents · Receiving Officer portal role · geometry-
based proximity · mobile screens (API endpoints only) · push delivery on a real device.

---

## 11. Tea Collecting Agent as an Employee role (2026-10-10)

Three changes that join HR to dispatch. Before this, registration (`employees`) and dispatch
(`collection_agents → factory_employees → users`) were unrelated tables, so a registered agent never
reached the board.

### 11.1 One source of truth
- **The role.** `Tea Collecting Agent` is a job title in `backend/src/employees/employee-roles.ts`
  (`AGENT_JOB_ROLE`, `EMPLOYEE_ROLES`). The registration/edit forms fetch it from `GET /employees/roles`; the DTO
  validates against it; dispatch decides "who is an agent" from it. The literal is never repeated in code (the
  migration SQL carries one commented copy).
- **The link.** `collection_agents.hr_employee_id` (nullable, UNIQUE) points at the HR record.
  `collection_agents` stays dispatch's identity — route assignments, pings and day status key on it.
- **Who is an agent** = an **Active** employee with the agent job title, linked to dispatch and holding a login.
  Suspended/Inactive employees, or anyone whose role changed, are not agents: they leave the board, can't be
  cover candidates, and their mobile token stops working. There is no separate agent list to maintain.

### 11.2 Registration provisions the agent
Registering (or changing someone *to*) the agent role creates, in one transaction: a `users` login (phone = the
contact number, a random one-time password stored only as a bcrypt hash, `must_change_password = true`), the
`factory_employees` and `collection_agents` rows, and sets `employees.user_id` / `has_login`. The plain password is
returned **once** on the create/update response (`initialPassword`) and shown to the administrator in a modal.
- A contact number that already has a login → **409**, and nothing is saved.
- A failed provision rolls the registration back — never a half-registered agent.
- First sign-in: `POST /auth/agent/login` returns `mustChangePassword`; every agent call is refused (403) until
  `POST /auth/agent/change-password` succeeds. A suspended login is refused immediately, even with a valid token.
- Leaving the role, or deactivating: the open permanent route ends (`valid_to` = yesterday, or CANCELLED if it started
  today) — the route shows **Unassigned** until an officer reassigns it — covers are cancelled, the login is
  suspended. History is kept; re-enabling restores the same identity (no new password).

### 11.3 Dispatch board
- A newly registered agent appears with status **Not started** and route **Unassigned**; they are given a route
  through the existing Reassign flow (permanent → needs Approve).
- Row action **View history** → `/employees/:id?tab=collections`.

### 11.4 Employee detail → Collections tab
`GET /employees/:id/collections` (needs `employees` ≥ view **and** `collection` ≥ view) — deliveries collected by the
agent: date, route, estate, estate weight, graded total + grade lines once graded, status. Server-side paged
(0-based `page`, 25 per page, default window **last 90 days**, "View all" widens it) — the Estate Owner tab contract.
A delivery made under an **accepted** cover of another route is marked **Covering Route X** (a declined cover is not;
one cancelled after acceptance still is). The tab shows only for agents and only to viewers with both permissions;
`?tab=collections` opens it directly, and an unavailable tab falls back to Overview. A deactivated agent's history
stays readable.

### 11.5 Notes
- Existing agents were migrated to Employee records (`2026-10-10-agent-employees.sql`); every employee is now also in
  payroll/attendance lists (rates 0 until set).
- Mobile: the temporary-password screen is not built in this repo (the teammate's app on `origin/dev` has a
  change-password page to wire to `/auth/agent/change-password`).


## 12. Table / Map: the day's stops, positions and progress (2026-12-02, `feat/dispatch-map`)

**Stops of a date** (`backend/src/dispatch/day-stops.ts` + `DayStopsService`):
- A route's stops on a date are that date's **collection records** on the route, plus its **fertilizer deliveries** scheduled that day, with cancelled ones left out. They form **one stop per estate**, with tea and fertilizer merged, which is the same rule the agent app uses (`AgentSelfService.myStops`).
- Covers are included: an agent's stops are those of every route they run that day.
- **Done** means the tea is collected (`collected` / `confirmed`) **and** every delivery has an outcome (delivered, partial or failed).
- **Visit time** comes from the record timeline's "Collected" entry, or the delivery's recorded time. It is never invented; with no recorded time, a done stop shows no time.
- **Order:**
  - done stops by visit time;
  - pending stops by nearest-neighbour from the last done stop, or from the westernmost pending stop when none is done. This is labelled the **suggested order**, because no stop order is saved; the estates table has only a route;
  - stops with no coordinates come last and are never placed on the map.
  - **Next** is the first pending stop.
- **Progress** (`stopsDone` / `stopsTotal`, for agents and routes) counts these stops, so **a fertilizer-only visit counts** toward progress and toward "Completed".

**Positions:**
- A position is only ever the latest fix **recorded on the board's date**: the latest-position cache when its fix is from that date, otherwise the ping history.
- No fix that date means no marker; the agent is listed as "No location today". Nothing is interpolated.
- Accuracy (metres) is shown when the phone sent it.
- Freshness thresholds are unchanged: < 5 min solid, 5–30 min faded, older grey with "Last seen HH:MM".
- **The mobile app does not send GPS yet** (no `shift/start`, no pings); see the PR's "Mobile changes needed". `npm run seed:today-pings` (local DB only) gives two seeded agents a shift and fixes for today.

**Portal** (`/collections/dispatch`):
- **Summary cards** (agents scheduled · on route · not started · completed · absent / covered · routes with no agent) are counted from the board and each one filters the view.
- **A Table / Map toggle.** The date, view, card, route, agent, status and switched-off layers all live in the URL.
- **The table:** agent and employee id, today's route (+ "Covering Route X"), status, progress (done / total with a bar), kg collected so far, and last GPS.
- **The map** (Leaflet + OpenStreetMap, no API key):
  - numbered stops (done ✓ filled / pending outlined / next thick ring);
  - straight dashed lines labelled **"Approximate path"**, never a road route;
  - Okabe–Ito route colours (`--color-route-1..8`), always with a legend label;
  - agent markers by freshness;
  - clustering (`leaflet.markercluster` 1.5.3).
  - It refits only when its contents change, not on the 30 s poll.
- **Details panel** (opened from a row, a card, a marker or "View stops"):
  - route(s) and cover, status, last GPS (time, ±accuracy, freshness), progress, and kg;
  - the stops in order, with time, kg and fertilizer;
  - "Last seen near: <estate>, ~N m (for information only)".
  - It is a bottom sheet on a phone, an overlay at 768–1535 px, and a column from 1536 px.
- Reassign, absence/cover, statuses, permissions (`dispatch`) and the audit of reassignments are unchanged. `GET /dispatch/board` (already labelled `dispatch`) now carries the stops and dated positions, so there is no new endpoint.

**Not in this release:**
- No "Off Route" status, detection or alert: GPS is foreground-only and agents choose their own paths, so a false alert would be an unfair accusation. This is tracked in issue #101.
- No road-following routing.
- No change to how the mobile app collects GPS.

### 12.1 Overlays over the map (2026-12-02)

Leaflet's panes carry z-index 400–1000. The map's container made no stacking context, so the map drew over the modals (z 50); Route schedule also had no height limit and ran off the top of the screen.
- **The map section is `isolate`**: Leaflet's numbers only order things inside the map.
- **One z-scale** for the whole portal, as CSS variables in `:root` (`admin/src/index.css`): sticky 10 · header 30 · dropdown 40 · overlay 45 (the details panel) · drawer 50 · modal 60 · dropdown inside a modal 65 · toast 70 · tooltip 80. Components use `z-[var(--z-…)]`. Sticky table parts keep small local values (1–30) that only order them within their table.
- **Portals:** Modal, Drawer, Toast and Tooltip already used one. Popover and the Combobox list now do too: into the trigger's dialog when it has one (an `aria-modal` dialog limits screen readers to its own tree), else the body. `components/ui/anchored.ts` positions them `fixed` from the trigger, flips them above when there's no room, and follows scroll and resize. For that, the fade-up entrance animation must not leave a transform behind (`backwards`, not `both`). `Select` is a native `<select>`, which the browser draws above everything.
- **Modals fit the screen:** at most `100dvh − 2rem` tall; the title row and the buttons stay put and the body scrolls.
- **The details panel on a phone** is a bottom sheet of at most half the screen, and the page is padded by the same amount while it's open, so the page controls stay reachable above it.
- `e2e/overlays.spec.ts`: over the map view at 1280, 1366, 1440 px and on a phone, each modal (Route schedules, Reassign Route, Mark absent / find cover) and the details panel is the top element at its centre (`elementFromPoint`) and fully inside the viewport; the same for Role Permissions' review modal over its sticky header and save bar.

### 12.2 Where the map centres (2026-12-02)

- Factory Setup → General Info has optional **latitude / longitude** (`factoryProfile.lat` / `lng`), both or neither, inside Sri Lanka (lat 5.85–9.9, lng 79.5–81.95), checked on the server and part of the audited before/after. A small map with a pin next to the fields shows the spot.
- `GET /dispatch/board` returns `mapCentre`: the factory's location, else the middle of the active estates with coordinates, else null (Nuwara Eliya).
- The map fits today's stops and positions. **With nothing to show** it centres on `mapCentre` at district zoom (11), never the whole country.

### 12.3 Demo data for today: `npm run seed:demo:today` (2026-12-02)

Local database only (local-db-guard), after `npm run seed:demo`. It rebuilds **today**:
- **Route A, on route:** 6 stops (5 tea requests + 1 fertilizer-only), 3 done; GPS fixes every 2 minutes, the latest 2 minutes old.
- **Route B, covered:** its owner is absent (attendance + the board's status), and an agent with no route today covers it; 1 of 5 stops done; the latest fix 15 minutes old (a faded marker).
- **Route C, not started:** 4 stops, no shift and no fix, so after the shift start time the board shows "hasn't started a shift".
- 1–2 fertilizer deliveries per route; a one-day ADD override for a chosen route that doesn't run today.
- Every row is recorded in `demo_seed_rows` with `batch = 'today'`. A rerun deletes exactly those rows and builds a fresh today (one transaction), so it's safe to run every morning; `npm run seed:demo:reset` removes them with the rest. Agents who already have a status or fixes today from the app are left alone.
- **The demo estates sit along real roads** out of Nuwara Eliya, six per route with one stretch of road each (`backend/src/demo/demo-estate-points.ts`; sampled once from OpenStreetMap data with OSRM and hard-coded). `seed:demo` places them there and `seed:demo:today` moves existing ones. Other estates are only reported (no coordinates / far away), never changed.
