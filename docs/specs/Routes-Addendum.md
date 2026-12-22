# Collection — Routes management (Addendum)

Status: backend built · 2026-12-21 · Branch `feat/routes-management` (PR A: backend + migration; PR B: portal + agent profile)

This addendum builds on `Collection-Agent-Dispatch-Addendum.md`, `Route-Schedule-Addendum.md` and
`Multi-Factory-Addendum.md`. It describes only what changes; anything not mentioned here stays as those specs say.

---

## 1. Why

Factories can't manage their routes today:
- A route is only an id, a factory and a name, and it comes from the seed.
- A new estate gets a route by the "least-loaded" pick.
- The only way to see which routes an agent runs is inside Agent Dispatch.

With this addendum, each factory manages its own routes: details, collection days, ordered stops, one primary agent, and archive. The server enforces the rules, and history never changes after the fact.

## 2. Rules

1. **One route per estate.** An estate is on at most one route, and that route belongs to its factory.
   - Adding an estate that is already on another route of this factory is a **move**. The server refuses it until it is confirmed (409 `ESTATE_ON_OTHER_ROUTE`, "Currently on Route X. Move it here?"), and a move needs a reason.
   - An approved or suspended estate can't be taken off a route without going onto another one. There is no plain "remove".
2. **What a move does.** It updates, in one transaction:
   - the estate's route, route name and stop order;
   - the old route's stop numbers, closed up so they run 1..n with no gaps;
   - the factory link's route (`estate_factory_memberships.route_id`);
   - the estate's **uncollected** collection records from the effective date on;
   - its fertilizer requests and deliveries that haven't been handed over (their date is recalculated with `nextCollectionDay`).
   - The move is refused if a delivery is already picked up or out for delivery.
3. **One primary agent per route.** The primary agent is the open `PERMANENT` assignment. An agent can't hold two routes that run on the same weekday; the message names the other route and the day.
   - Replacing the agent needs a reason.
   - Covers (`COVER`) are unchanged: one cover per agent per day.
4. **From tomorrow.** If a route has started collecting today, changes wait until tomorrow:
   - a new primary agent starts tomorrow;
   - a stop change is stored and applied tomorrow (§4).
   - Today-only reassignment and cover requests are still refused once collecting has started.
5. **Archive.** A route can be archived only when:
   - no estate is on it;
   - no fertilizer request or delivery on it is still open;
   - it has not collected today.
   - Otherwise the server returns 409 `ROUTE_ARCHIVE_BLOCKED` with a list of blockers.
   - Archiving ends the primary assignment, with the reason "Route archived".
   - An archived route can't be edited, approved onto, or picked for a new estate until it is restored.
6. **History stays.**
   - Collection records keep the route they were made on.
   - Settlements store the route they were settled on (§5).
   - Assignments are never edited, only ended.
   - Every change is audited: module `Routes`, `record_href /routes/:id`, before/after, and the reason.
7. **Factory isolation.** Every lookup is scoped to the actor's factory. Another factory's route returns 404.

## 3. Data model (migration `1794400038000-RoutesManagement`)

| Change | Why |
|---|---|
| `routes`: `code` (unique per factory, `^[A-Z0-9-]{1,20}$`), `area`, `status` (active / archived), `created_by_user_id`, `created_at`, `archived_at` | Route details and archive. The code backfill is `R` + the first number in the name (else `R` + id); a duplicate gets `-<id>`. |
| `estates.route_stop_order` (CHECK: no route ⇒ no order, a route ⇒ ≥ 1; unique per route) | The stop order lives on the estate. Every reader already uses `estates.route_id`, so there is no separate stops table. |
| `route_assignments`: `factory_id` (composite FK to `routes(id, factory_id)`), `created_by_user_id`; index `(agent_id, type, valid_from)` | The existing table stays the only store for primary and cover assignments, and their history. |
| New `route_pending_stop_changes` | Stop changes that apply tomorrow. A move ties its two routes with `change_group`; at most one pending change per route. |
| `settlements`: `route_id`, `route_name` | A route snapshot (§5). |
| `role_permissions`: `routes` | Administrator approve, Manager approve, Officer view, ReceivingOfficer none. |

Reorders write in two steps inside one transaction, first parking the numbers above 100000 and then setting the final ones, so the unique index never trips.

The read-only check is `source-code/database/checks/routes-backfill.sql`. It returns counts only, and every "must be 0" column must be 0.

## 4. Stop changes that wait

- `PUT /routes/:id/stops` takes the complete ordered list.
- If either affected route has collected today, the change is stored in `route_pending_stop_changes` with tomorrow's date. It is applied:
  - by a cron job that runs every minute (`route-stop-changes.tasks.ts`);
  - before the route list, a route's detail and an archive are worked out.
- While a change is pending, the route refuses further stop edits ("cancel it first"). `DELETE /routes/:id/pending-change` cancels it.
- Applying the change checks everything again. If an estate changed in between, the whole group is cancelled and the audit entry says why.

## 5. Settlements keep their route

- **Before:** the settlement list showed and filtered by the estate's *current* route, so moving an estate would have rewritten old settlements.
- **Now:**
  - `settlements.route_id` and `route_name` are written while a settlement is `pending` and frozen when it is processed.
  - Processed and legacy rows show and filter by the snapshot; pending rows follow the estate.
- **Backfill:** every existing settlement got its estate's route at migration time. That is **the best data available**: no estate had ever been moved between routes, and the one processed settlement with linked deliveries matched.
- **No amount is read for writing, recalculated or changed.** The migration only sets the two route columns. The amounts checksum was identical before, after, after the revert and after the re-run.

## 6. Dispatch behaviour change

- **Before:** a "from now on" reassignment on a route that had started collecting today was refused.
- **Now:** it is accepted and **starts tomorrow**.
- Everything else in Dispatch is unchanged and pinned by `dispatch/dispatch-regression.spec.ts`. Reassign and cover requests now go through `RouteAssignmentService`, the single write path for `route_assignments`.
- **Day stops:** the board and the agent's `/dispatch/me/stops` list pending stops in the route's saved order. Stops without a saved order keep the old suggested nearest-neighbour order after them. Done stops stay first, by time. The response keys are unchanged.

## 7. API (backend, PR A)

| Endpoint | Permission |
|---|---|
| `GET /routes` (filters: status, agent, weekday), `/routes/unassigned-estates`, `/routes/:id`, `/routes/:id/map`, `/routes/:id/changes`, `/routes/:id/pending-change` | `routes` view |
| `POST /routes`, `PATCH /routes/:id`, `PUT /routes/:id/stops`, `DELETE /routes/:id/pending-change`, `PUT /routes/:id/agent`, `POST /routes/:id/agent/remove`, `POST /routes/:id/archive`, `POST /routes/:id/restore` | `routes` edit |
| `GET /employees/:id/route-assignments` (current routes and history; 404 if the employee isn't an agent) | `employees` view **and** `routes` view |

- The Dispatch weekly-pattern endpoint (`PUT /dispatch/routes/:id/schedule/weekdays`) stays on `dispatch` approve in PR A. It moves to `routes` edit in PR B, together with the portal's Schedule modal.
- Single-date changes stay on `dispatch` edit.

## 8. Screens (portal, PR B)

- **Routes list:** status, agent and day filters, plus an "Unassigned estates" count.
- **Route editor:** details and days; estates chosen on a map with an ordered stop list (drag or up/down); agent; review.
- **Route detail:** Overview, Map, Estates, Agent history and Changes tabs; archive and restore.
- **Employee profile (Tea Collecting Agent only):** a "Current routes" card and a "Routes" tab with the history.

## 9. Mobile follow-ups (not built)

- The collector app should list stops in `stopOrder` from `/dispatch/me/stops` once it calls that endpoint.
- Nothing else in the mobile API changes.
