# Collection — Routes management (Addendum)

Status: backend built (PR A, `feat/routes-management`) · portal pages and agent profile built (PR B, `feat/routes-portal`) · 2026-12-22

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
| `GET /employees/:id/route-assignments` (current routes and history; 404 if the employee isn't an agent of the caller's factory) | `employees` view **and** `routes` view |
| `GET /routes/:id/move-preview?estateIds=1,2` (PR B) | `routes` view |
| `GET /routes/agents` (PR B) | `routes` view |
| `GET /routes/next-code` (PR B) | `routes` edit |
| `PUT /dispatch/routes/:id/schedule/weekdays`; `POST /dispatch/routes/:id/reassign` with `scope: "permanent"` (changed in PR B) | `routes` edit |

- **Move preview** (`RouteStopChangeService.previewMoves`). It is read-only: no writes and no audit rows.
  - **What it returns:**
    - for each estate that is now on another route of this factory: the old route; the uncollected collection records; the fertilizer requests and deliveries that will move, each delivery with its old and new date; and the "fertilizer with an agent" refusal text, or null;
    - for the whole move: the effective date and the owner's next collection day on the new route.
  - **Same filter code as the real move.** `route-management/estate-move.ts` (`whatMovesWith`, `withAgentRefusal`) decides what moves; `setStops` and the preview both call it. A spec runs the preview and then the move on the same data and checks that they list exactly the same rows.
  - Unknown or foreign estate ids get a 404, and bad input a 400.
- **Agent list** (`RoutesService.agents`). It returns the Active Tea Collecting Agents of the caller's factory only, each with `agentId`, `employeeId`, `name` and their current routes with weekdays (`startsLater` marks a route they take over later).
  - It returns no NIC, phone, address or bank fields.
  - It needs `routes` view only, so a role with `routes` edit and no dispatch access can still pick an agent (pinned in `routes.controller.spec.ts`).
- **One permission for a route's days and its permanent agent (PR B).** Changing either needs `routes` edit wherever it is done, the Dispatch board included:
  - the weekly pattern: `PUT /dispatch/routes/:id/schedule/weekdays`;
  - a "from now on" reassignment: `POST /dispatch/routes/:id/reassign` with `scope: "permanent"`.
  - Before PR B both needed `dispatch` approve.
  - Today-only reassignment, absence, cover requests and single-date changes stay on `dispatch` edit. `dispatch` approve no longer grants anything beyond edit.
  - Pinned by `dispatch/dispatch.controller.spec.ts`.
  - **With the default matrix no role gains or loses anything.** Administrator and Manager have both permissions; Officer and Receiving Officer have neither. A role edited to `dispatch` approve with `routes` below edit loses these two actions.
- **Route code suggestion (PR B).** A new route is offered the next free code: one more than the highest `R<n>` the factory has ever used, archived routes included (R1, R2, R5 → R6). Other code forms are ignored, and the name plays no part.
  - `GET /routes/next-code` returns it, and the New route form prefills the Code field. The code stays editable and stays unique per factory.
  - A route created with an empty code gets the same suggestion.
  - `defaultRouteCode` (the name's number) is still what migration 38000 and the seeds use.
- **Move reason (PR B).** `PUT /routes/:id/stops` takes one `reason`. Every estate the save moves gets its own "Moved estate to another route" audit entry, and each carries that same reason. A spec pins it.
- **A move is one transaction.** The estate's `route_id`/`route_name`/`route_stop_order`, its factory link, its uncollected records and its fertilizer requests and deliveries are all written in `applyLists`' single transaction. `route-stop-change.service.spec.ts` › "a move is one transaction…" fails the last write and checks that nothing changed.
- Single-date changes stay on `dispatch` edit.

## 8. Screens (portal, PR B)

Code: `source-code/admin/src/features/routes/`. The sidebar entry **Routes** sits after Agent Dispatch and is gated by the `routes` permission key ("Collection routes" in the permission matrix). Anything a user can't do is hidden, not greyed out.

- **Routes list** (`/routes`):
  - Filters for status, agent and weekday, kept in the URL.
  - A route with no estates shows a muted **"No estates yet"** badge.
  - "New route" shows only with `routes` edit.
  - **There is no "Unassigned estates" indicator.** It was dropped because the database CHECK already rules that state out. `GET /routes/unassigned-estates` stays in the API, but the portal doesn't call it.
- **Route editor** (`/routes/new`, `/routes/:id/edit?step=details|estates|agent|review`, `routes` edit):
  - **Details first.** For a new route, "Save and continue" on step 1 creates it, then opens its Estates step. From then on it is edited like any other route.
    - The Code field starts with the factory's next free code (`GET /routes/next-code`) and stays editable.
    - Opening Edit on a route with no estates goes straight to the Estates step.
    - An empty route can already be picked in the membership approval dropdown. That is intended.
  - **Estates step:**
    - **Map** with the factory pin, this route's stops numbered in visiting order, estates on other routes in a muted style, and estates on no route outlined. Click a pin to add that estate.
      - A dashed line joins the stops in order, with the note **"Lines show stop order, not roads"**.
    - **Stop list:**
      - Reorder by drag, by the up/down buttons, or from the keyboard (arrow keys, Home and End on the handle). Each move is announced to screen readers.
      - Estates added in this session can be taken off again. Saved stops can only be moved to another route.
    - **Finding estates:** a search box, plus a **"No location"** list of estates with no GPS.
  - **Moving an estate that is on another route** opens a confirmation fed by the move preview. It:
    - names the old route;
    - lists the uncollected collection records and fertilizer deliveries that will move (with old → new date), and the requests not yet sent out;
    - shows the owner's next collection day;
    - if a delivery is already with an agent, shows the backend's refusal and blocks the move.
    - It asks no reason: **Review asks once, "Why are these estates moving?"**, and only when the save moves estates. Save stays off until it is answered. That one reason is sent as typed and lands on each moved estate's audit entry; reasons are never joined.
  - **Agent step:**
    - A picker fed by `GET /routes/agents`. Each option shows the agent's other routes and weekdays.
    - A clash with this route's days is shown before saving, and Next stays disabled until it is resolved.
    - Replacing an existing primary agent requires a reason.
  - **Review** lists what will change. Saving runs details, then stops, then agent, and stops at the first error. It then says exactly what was saved and what wasn't. A server refusal, such as the 409 for fertilizer with an agent or an agent clash, is shown as the server wrote it.
  - The editor is locked while a stop change is waiting for tomorrow; the detail page lets an editor cancel it.
- **Route detail** (`/routes/:id?tab=overview|map|estates|agents|changes`):
  - **Tabs:** Overview, Map, Estates, Agent history and Changes. Changes shows the route's audit entries, with dates through `formatDateTime`.
  - **Archive:** a modal with a required reason. If the server refuses with `ROUTE_ARCHIVE_BLOCKED`, the modal lists the server's blockers and Archive stays disabled. The portal never works out blockers itself.
  - **Restore** is a light confirm.
- **Membership approval:** the route dropdown lists only Active routes of the caller's factory. The backend does this filtering; a portal test pins it.
- **Dispatch board:** without `routes` edit, the Reassign dialog offers "Today only" alone, with the line "Lasting changes to a route's agent are made in Routes.". The Route schedules dialog shows the weekly pattern as text ("Runs on Tue, Sat"), with no day buttons and no Save. Single-date changes are unchanged.
- **Employee profile** (`features/employees/AgentRoutesCard.tsx`, `AgentRoutesTab.tsx`). Shown for a Tea Collecting Agent only, and only to viewers with `employees` view **and** `routes` view (`showAgentRoutes`). Data comes from `GET /employees/:id/route-assignments`.
  - **Overview, "Current routes" card:** each route with its code, name, days, estate count, "Since" date (or "From" for one he takes over later) and a link to it.
    - The route he covers today is marked **"Cover today"**.
    - **"No route assigned"** shows when he has none.
    - Route editors get **"Assign route"**, which links to the Routes list. There is no second assignment flow.
  - **"Routes" tab (after Employment):** the same current routes, then the history: Route, Type (Primary/Cover), From, To (or "Current"), Assigned by, Reason. Newest first, 25 per page from the server, dates through `formatDate`.
    - An assignment replaced on the day it began is cancelled, not ended, so it shows "Cancelled", never "Current" (`assignmentEnd` in `features/routes/assignment-labels.ts`, shared with the route's Agent history tab).
    - The reason for a replacement is stored on the **new** agent's assignment. The ended row keeps its own reason and gains a "To" date (his last day).
    - **How it ended** shows under the ended row's "To" date. It is read from where the reason already lives and is never stored twice (`route-management/assignment-ends.ts`, `endedBy` on the agent's history):
      - **"Replaced by K. Perera: <reason>":** the reason comes from the replacement's own row. The replacement is the route's next primary: it starts the day after this one ended, or, for one cancelled before it ran, on or before the day it would have started.
      - **"Ended: <reason>":** the agent was removed with no replacement (Remove agent, or archive with "Route archived"). That reason lives only in the audit log, so the "Unassigned route agent" entry lists the assignments it ended in `before.assignmentIds`, and the history reads the reason from there. Matching by time would be unreliable: the audit's `created_at` is the database clock and `responded_at` is the app clock.
      - **Nothing:** the employee stopped being an agent (deactivated, or role changed). Neither action asks for a reason, and the Employee audit entry doesn't say which assignments it ended.
  - On a route's page, agent names link to their profile only for viewers with `employees` view.

## 9. Mobile follow-ups (not built)

- The collector app should list stops in `stopOrder` from `/dispatch/me/stops` once it calls that endpoint.
- Nothing else in the mobile API changes.
