# Fertilizer — Request, Approval and Delivery on the Route Stop (Addendum)

Status: implemented on `feature/fertilizer-delivery` · 2026-10-22 · origin/dev NOT merged

This is an **addendum**. It extends the Fertilizer screens FERT-01 (stock position), FERT-02
(stock movement), FERT-05 (request queue), FERT-06 (request detail) and FERT-07 (log a
phoned-in request) with an end-to-end delivery flow. It depends on
`Route-Schedule-Addendum.md` (`nextCollectionDay`) and `Collection-Agent-Dispatch-Addendum.md`
(`getAgentForRoute`). Where this file amends a screen, only the delta is described.

> **Reconcile note.** The FERT-01..08 source documents were not in `docs/specs/` when this was
> written, so it was reconciled against the shipped FERT code and `Claude.md`. When those files
> are added, diff them against §10 and record any differences here.

Reused components: `StatusBadge`, `DataTable`, `LightConfirmModal`, `AlertList`. Colours come
only from the token config; no new badge tones.

---

## 1. Principles (already decided — not reopened here)

1. **Fertilizer delivery is a flag on the agent's normal route stop.** It is not a separate
   trip or workflow.
2. **Requests go to the estate's route.** `getAgentForRoute(route, date)` picks the agent,
   active cover included. Each estate belongs to exactly one route.
3. **No OTP/SMS.** Proof of delivery is a photo plus the owner's name and confirm tap on the
   agent's phone.
4. **Owners have no login or app yet.** Owner notices go through an outbox. Without a
   registered device, a notice is stored for the owner and shown as "Stored, not delivered".
5. **Permissions are data-driven, and every mutation is audited** (module `Fertilizer`).
6. **One source per figure:**

   | Figure | Only source |
   |---|---|
   | Stock (On Hand / Committed / Available) | `FertilizerService.listPositions` |
   | Status changes | `fertilizer-flow.ts` + `moveTo()` |
   | Fertilizer balance | `fertilizer-balance.ts` (`fertilizerOutstanding`) |

## 2. Data model

| Table | Purpose |
|---|---|
| `fertilizer_requests` (extended) | New columns: `order_ref`, `route_id`, `payment_method` (`deduct` \| `cash` \| `bank`), `decision_reason`, `rate_per_kg` + `price_id` (approval-time snapshot), `delivered_qty_kg`, `cycle_failures`, `manager_decided_by`/`_on`, `updated_at`. `status` widened to `VARCHAR(30)` with the §3 values. |
| `fertilizer_item_prices` | Effective-dated Rs./kg per item, set by the Administrator. `UNIQUE(item, effective_date)`. Past versions are never edited. |
| `fertilizer_allocations` | FEFO commitment: `request_id`, `batch_id`, `qty_kg`, `state` (`active` \| `picked` \| `released`). **Committed = Σ active.** |
| `fertilizer_deliveries` | One row per delivery attempt, i.e. the stop flag: `attempt_no`, `estate_id`, `route_id`, `scheduled_date`. Pickup fields: handover qty/by/at, agent-confirm qty/at, `pickup_mismatch`. Then out-for-delivery time and outcome (`delivered` \| `partial` \| `failed`). Delivery fields: delivered qty, shortfall reason, owner name + device confirm time, `photos` JSONB, fail reason + note, device `recorded_at`. Finally check-in qty/by/at and `cancelled_at`. `outcome_sync_key` and `pickup_sync_key` are UNIQUE. |
| `fertilizer_request_events` | The timeline: who, role, what, from → to, why, server time and device time. Append-only. |
| `fertilizer_charges` (extended) | `stock_movement_id` is now nullable. New `delivery_id` (UNIQUE) and `payment_method`. One charge per delivery = delivered qty × snapshot rate. |
| `fertilizer_payments` | Cash and bank payments: amount, date, method, reference (required for bank), recorded_by. |
| `fertilizer_notifications` | Owner-notice outbox, same claim/sweep/dedupe design as `grading_notifications`, plus `device_delivered`. |

Other changes:
- `notifications.type` gains `fertilizer_update`.
- `system_settings.fertilizer = {managerApprovalAboveKg: 500, maxDeliveryAttempts: 3}`.

Migration: `database/migrations/2026-10-22-fertilizer-delivery.sql`. It is idempotent, runs in
one transaction, and must be applied **after** the route-schedule
migration.

### 2.1 Legacy rows (migration)

Row counts at the time of writing: Submitted 4, Approved 5, Dispatched 1, Rejected 1.

| Old status | New |
|---|---|
| Submitted | Requested |
| Dispatched, Deducted | Delivered (`delivered_qty_kg` = `dispatched_qty_kg`) |
| Partially Dispatched | Delivered for the dispatched qty; the remaining commitment is released (never Picked up, which would mean phantom stock in transit) |
| Approved | FEFO-allocated from live stock. Whatever can't be allocated → **Needs review** with "No live stock at migration". Committed counts only what was allocated. No owner notice. |
| Rejected / Cancelled | unchanged |

Legacy approvals have no price snapshot because prices didn't exist yet. They are priced the
first time they are dispatched (Mark ready / Retry), and that is logged in the timeline.

## 3. Statuses

```
Requested ─▶ Approved | Partially approved | Rejected                       (Factory Officer)
          └▶ Awaiting manager approval ─▶ Approved | Partially approved | Rejected  (Factory Manager)
Approved / Partially approved ─▶ Ready for dispatch ─▶ Picked up ─▶ Out for delivery
   ─▶ Delivered | Partially delivered | Failed
Failed / Partially delivered ─▶ Returned to factory ─▶ Rescheduled (─▶ Picked up …)
                                                   └▶ Needs review ─▶ Rescheduled (retry) | Cancelled
Rescheduled / Needs review ─▶ Delivered   (officer releases an undelivered remainder the owner refused)
Requested … Rescheduled / Needs review ─▶ Cancelled   (anything not with an agent)
```

- **Partially delivered** is the one status beyond the original list. The owner took part of
  the load and the agent still holds the rest until it is checked in. It is not a failed
  attempt.
- Every change goes through `moveTo()`. It validates against `TRANSITIONS`, saves the request
  and writes the timeline row, so no status changes without a trail.
- **Attempt label:** "Attempt n of N". n = failures in the current cycle + 1; N is
  `maxDeliveryAttempts`. A retry from Needs review starts a new cycle.

## 4. Request and review (FERT-07, FERT-06)

- **Request.**
  - FERT-07 posts one order. The server creates **one request per item**, all sharing an
    `order_ref` (`FO-0001`).
  - The route is filled in from the estate; the client never sends it.
  - Each request carries the owner's payment method.
  - The same service method (`createRequests(input, origin)`) is the future owner app's
    entry point. **There is no owner endpoint until owner sign-in exists.**
- **Officer decision** needs `fertilizerApproval: approve`:
  - Approve in full; partial approval needs a reason (shown to the owner); rejection needs a
    reason.
  - Approval is capped at **Available**. The old over-commitment toggle is removed.
  - Approval snapshots the price in force that day and refuses if the item has no price.
- **Manager step** needs `fertilizerManagerApproval: approve`:
  - If the *approved* quantity is above `managerApprovalAboveKg`, the request goes to
    **Awaiting manager approval**. The stock is already committed at the Officer's approval.
  - Manager approval leads to Approved / Partially approved.
  - Manager rejection needs a reason and releases the stock.
- **Two people at the same moment (2026-12-24, `fix/money-approval-locks`):** the Officer
  decision and the manager step lock the request row first (then the batches, as below) and
  check its status again, so a second decision gets 409 "already decided" and stock is
  committed once. Their audit row is written last inside the transaction and is fail-closed:
  if it fails, the decision and its stock commitment are cancelled.
- **Stock commitment:**
  - FEFO: earliest expiry first, then lowest id, live batches only, never more than a batch's
    uncommitted stock.
  - It runs inside a transaction that locks the item's batch rows (`pessimistic_write`), so
    two approvals can't promise the same stock.

## 5. Stock rules (FERT-01, FERT-02)

| Event | On Hand | Committed | Available |
|---|---|---|---|
| Approval (FEFO allocation) | — | ↑ | ↓ |
| Officer's handover to the agent | ↓ | ↓ | — |
| Check-in of what came back (stays this owner's) | ↑ | ↑ | — |
| Cancel / reject / owner refused remainder | — | ↓ | ↑ |

- Handover and check-in write `stock_movements` rows (Outgoing / Incoming, linked to the
  request), so FERT-03's batch ledger stays complete.
- **Expired stock never leaves the factory (amended 2026-11-08).** FEFO allocates live
  batches only, but a batch can expire *after* approval. Such a commitment:
  - shows as `staleCommittedKg` on the request and as the chip **"Allocated stock expired:
    move to live stock"** on FERT-05, FERT-06 and Expiry Alerts;
  - still counts in Committed (it can make Available negative, a shortfall);
  - is moved by **Move to live stock** on FERT-06 (`fertilizer: edit`): the expired
    allocation is released and the same kg re-taken from live stock, FEFO, or the move is
    refused and nothing changes. Mark ready and Retry do the same;
  - is re-taken automatically at **handover**, which is refused if live stock can't cover it.
- **FERT-02 amended:** Outgoing movements are **ad-hoc only**. A request's fertilizer leaves
  through its handover. An ad-hoc movement can't take a batch's committed stock, and can't
  come from an expired or discarded batch (refused server-side; the batch picker hides them).

### 5.1 One stock-position service (decided 2026-10-29)

`FertilizerPositionService` (backend) is the **only** place stock figures, status and expiry are computed. FERT-01, its summary cards, the batch list and detail, Expiry Alerts, FERT-05 and FERT-06 all read it; the portal computes none of them.

**Per item:**

| Figure | Meaning |
|---|---|
| On Hand | **Live** batches only (not expired, not discarded) |
| Expired | Expired and not yet written off. **Never part of On Hand.** Shown on FERT-01 as "N kg expired", which links to Expiry Alerts to be written off with a Write-off movement (§5.2). |
| Committed | Σ ACTIVE allocations (value = each request's snapshot rate) |
| Available | On Hand − Committed |
| Pending | Σ Requested quantities, and how many requests |
| Expiring soon | Live stock expiring within the window |
| Nearest expiry | The earliest expiry among live batches |

- **The window:** `system_settings.fertilizer.expiringSoonDays`, default **30**. The same window marks batches "Expiring soon" (on the factory calendar).
- **Status, worst condition first:**
  1. **Out of stock:** Available ≤ 0 and Pending > 0.
  2. **Short X kg:** Pending > Available (or Available < 0), with X = Pending − Available.
  3. **Fully committed:** Available = 0 and nothing pending.
  4. **Expiring soon:** some live stock expires within the window.
  5. **Healthy:** otherwise.

  "Tight" is gone. Available 0 is never "Healthy".
- **Coverage column:** Available ÷ Pending. It prints `N%`, or `>999%` for very large values, and the bar is drawn from the value capped at 100%. With nothing pending it shows "No demand" and no bar.
- **A request's availability** (Requested only) comes from the same service. Available is the item's figure, and the batches are FEFO over **free** stock. A batch that is already promised to other requests doesn't count for this one.

  | Label | When |
  |---|---|
  | Covered | — |
  | **Covered · uses batch expiring 12 Nov (14 days)** | The plan takes a batch inside the window |
  | Partial: X of Y free | — |
  | Not available | — |
  | **Not available (stock expired)** | Available ≤ 0 and the item has expired stock |

  FERT-06 shows that plan, and a partial approval previews its first N kg.

**FERT-01 summary cards (clickable, 2026-11-08).** Each card opens exactly the records it counts.
The number and the list come from the same `features/fertilizer/lib.ts` function, and a test
parses each card's link to prove it. Every card has an (i) with its rule; cards 2 and 3 preview on
hover, focus, or tap of the chevron (up to 5 rows, then "View all").

| Card | Counts | Click opens |
|---|---|---|
| Items that can't meet pending requests | items with status Out of stock or Short | the stock table filtered to `coverage=cant-meet`, scrolled into view |
| Requests pending approval | Requested + Awaiting manager approval (Σ requested kg) | FERT-05 "To decide" |
| Committed, awaiting dispatch | Σ position Committed; requests holding active allocations, **any status** | FERT-05 `?tab=all&scope=holding`; preview = kg per item (adds up to the total) and any kg on an expired batch |
| Shortfall to fulfil approved | items with Available < 0 | when short: a preview of missing kg per item and the requests whose commitment sits on expired stock. When covered: not clickable; the (i) reads "All approved requests can be met from live stock." |

The position service's Pending (Requested only) is unchanged. It drives Short / Out of stock;
card 2 counts the "To decide" queue instead. The stock table's search, category and coverage
filters now live in the URL (`?q=&category=&coverage=`).

### 5.2 Expiry Alerts and Write off (decided 2026-11-08)

`GET /fertilizer/alerts` (the stock-position service; the page computes nothing). "Today" is
the Asia/Colombo date. Only batches with stock left (`quantity > 0`, not discarded) appear,
each in exactly **one** section:

| Section | Rule | Actions |
|---|---|---|
| **Expired: write off** | days to expiry < 0 | View batch · Write off |
| **Expires within 7 days: use first** | 0 ≤ days ≤ 7 | View requests that can use this batch · View batch |
| **Expires in 8–N days** | 8 ≤ days ≤ `expiringSoonDays` (N, default 30) | same |

The three summary cards show count and kg for the same three buckets, so they never overlap.

- **No dispatch action anywhere on the page.** Expired stock is written off. Usable stock
  reaches owners only through request → approval (FEFO, which already takes the
  earliest-expiring batch first) → handover. "View requests that can use this batch" opens
  FERT-05 at `?tab=all&item=<item>&scope=open`.
- **"Can fully cover N requests (X kg of Y kg requested)"**, usable batches only. Open
  requests for the item are those to decide (Requested, Awaiting manager approval; they need
  the requested kg) and those holding stock (they need their committed kg). Walk them oldest
  first. A request counts only if it fits **whole** in what is left of the batch; one that
  doesn't fit is skipped, never split. X therefore never exceeds the batch quantity. Expired
  batches show nothing.
- **Write off** replaces "Mark Discarded" (`POST /fertilizer/batches/:id/write-off`,
  `fertilizer: edit`, audited, `LightConfirmModal`):
  - Reason is required: expired / damaged / other (other needs a note). Quantity defaults to
    what's left in the batch.
  - It writes a `stock_movements` row of type **Write-off** (with `write_off_reason`) and
    lowers the batch. The batch leaves Expired, and FERT-01's "N kg expired" falls by the
    same kg, because both read the batch quantity.
  - **Blocked while allocated:** an expired batch with active allocations is refused (409,
    listing the requests and kg). Move those requests to live stock first. On a live batch
    (e.g. damaged stock), only the free kg can be written off.
  - `fertilizer_batches.discarded` stays for legacy rows only; nothing sets it any more.
- **Expense reports (RPT-03):** write-offs appear as **"Stock lost"** per item and reason, in kg,
  for information only. They are never part of the total, split or trend: the stock's cost
  was counted when it was bought.

## 6. Dispatch, pickup and delivery

- **Mark ready** (`fertilizer: edit`):
  - Creates attempt 1 on the estate's stop on `nextCollectionDay(route, today)`, strictly
    after today.
  - Self-delivering estates are refused (no agent visits them; see §11).
  - The owner gets a "dispatched" notice with the date.
- **Agent:** nobody is stored as the agent before pickup. Whoever `getAgentForRoute` returns
  for that date sees the task, so a cover or reassignment that day moves it with the route.
- **Change date:** an officer may move the delivery to any **scheduled** date ≥ today
  (including today). If the route schedule drops the date, the attempt moves to the first
  scheduled date on or after it. A day that passes without a handover carries over the same
  way. Both moves are logged, and the owner gets the new date.
- **Handover** (officer, `fertilizer: edit`):
  - Recorded first, on the scheduled day, to the agent running the route that day.
  - The quantity must equal what's committed.
  - It moves the stock and **pins the task to that agent**. A later cover change doesn't move it.
  - If his shift has already started, the request goes straight to Out for delivery.
- **Agent pickup confirmation** (app) is evidence only. A different quantity sets
  `pickup_mismatch`, which is flagged on FERT-05/06 and audited.
- **Out for delivery** is set when the agent starts his route (`POST /dispatch/me/shift/start`).
- **Delivered:**
  - Needs a photo, the owner's name, and the owner's confirm tap on the agent's phone.
  - Device time is kept. A re-sent sync key is applied once, so an offline phone can sync
    later.
  - Delivering less than he carries → **Partially delivered** (reason required).
  - A charge is written at that moment for the delivered quantity.
- **Failed:** the reason comes from a list (owner not available, road not passable, owner
  refused, wrong address/estate, other + note), with an optional photo.

## 7. Returns and redelivery

- **Check-in** (`fertilizer: edit`; Factory Officer, since the Receiving Officer has no portal
  login):
  - The quantity must **exactly** equal what the agent holds.
  - The stock returns to its batches and stays committed to this owner.
  - The request then becomes **Rescheduled** on the route's next collection day. On the Nth
    failure in the cycle it becomes **Needs review** instead.
- **Failed notice:** sent at check-in, so the new date in it is real. On the Nth failure it
  gives the reason and says the factory will follow up.
- **Needs review:** the officer either **retries** (a new attempt on the next or a chosen
  scheduled date, cycle reset) or **cancels** (stock released, owner notified).
- **Release remainder:** after a partial delivery the officer may release the rest (owner
  refused). The request ends **Delivered** for what was delivered.

## 8. Payment

- **Payment method** (deduct from tea payment / cash / bank transfer) is recorded on the request
  and can change until it is Delivered.
- **Amount owed** = Σ charges = delivered qty × the approval-time rate. Partial approval and
  partial delivery follow automatically.
- **Deduct from tea payment:** the charge (`settlement_id` null) *is* the pending deduction
  record a future settlement generator consumes (owner via estate, amount, `delivery_id`).
  No settlement logic is built.
- **Cash / bank:** an officer records payments (bank needs a reference), never more than is
  outstanding.
- **One balance rule**, `fertilizerOutstanding`: outstanding = Σ charges − Σ charges recovered
  by a processed settlement − Σ cash/bank payments. EST-10's Outstanding, the EST-01
  directory and FERT-06 all use it.
- **Payment status** (FERT-05/06): Not due · Pending deduction · Deducted · Unpaid · Part paid · Paid.

## 9. Owner notices

Sent on:
- approved
- partially approved (with reason)
- rejected (with reason)
- dispatched (with expected date, and again whenever the date changes)
- delivered (with quantity and amount owed)
- failed (with reason and new date)
- cancelled (with reason)

How they're sent:
- Queued in the same transaction as the change, deduplicated per event.
- Sent by a minute cron through `DispatchNotifier.deliverToUser`, which stores an in-app row
  and pushes if a token exists.
- FERT-06 shows Queued / Sent / **Stored, not delivered** / Failed / Cancelled.

## 10. Screens and API

**Screens:**

| Screen | What's new |
|---|---|
| FERT-05 (queue) | Order ref, attempt, delivery date + agent, payment method + status, mismatch flag, status filter |
| FERT-06 (detail) | Officer decision (no override), Manager decision, action bar by status (Mark ready · Record handover · Check in · Change date · Retry · Release remainder · Cancel), attempt label, allocations, attempts, full timeline, payment panel (method, charges, payments, outstanding, Record payment), notices |
| FERT-07 (log request) | Item lines + payment method; one order → one request per item |
| FERT-02 (movement) | Linked-request dispatch removed; expired/discarded batches can't go out |
| FERT-03 (batch) | "Write off" replaces "Mark as Expired / Discard"; the ledger shows Write-off rows |
| FERT-04 (Expiry Alerts) | Three non-overlapping sections, no dispatch action, "can fully cover", Write off (§5.2) |
| ADM-03 (system settings) | New Fertilizer prices section |

**Approval UX: review on the page, confirm in a modal (decided 2026-10-29)**

- **FERT-05 (queue):**
  - Opening a row goes to FERT-06.
  - The queue's tab, search, status and origin filters live in the URL (`?tab=&q=&status=&origin=`), so returning keeps them along with the sort.
  - Two deep-link filters have no control of their own; a "Showing …  Clear" line names them: `item=` (exact item) and `scope=holding` (requests holding stock) or `scope=open` (to decide or holding stock). They use the same predicates the FERT-01 cards and Expiry Alerts count with.
  - **No bulk approve.** Approval commits stock, so it never happens from the list.
  - The only quick action is **Reject from the row**. It uses a modal with a required reason, because rejecting commits nothing.
  - **The way in is visible:** on "To decide" each row has a text button **Review** (other tabs: **View**), and the whole row opens FERT-06. Reject stays an ✕ icon with a "Reject" tooltip.
- **FERT-06 (detail):** the Officer reviews before deciding:
  - the owner and estate;
  - the route and its **next scheduled date**;
  - the item and the requested quantity;
  - Available stock and the FEFO batches that would be used;
  - the payment method;
  - **today's price** (the one approval snapshots);
  - the owner's **previous requests** (the last 5);
  - the owner's **outstanding fertilizer balance**.
- **Approve / Partial approve / Reject sit at the top of FERT-06**, under the header, so they're the first thing seen. Each opens a `LightConfirmModal`:
  - **Approve:** a summary of the quantity, batches, price snapshot and earliest delivery, then Confirm. It is disabled when Available is less than the requested quantity, **with the reason shown next to it**.
  - **Partial approve:** a quantity input and a **required reason**. The maximum is min(Available, requested − 1 kg).
  - **Reject:** a **required reason**.
- **Nothing free** (Available ≤ 0, e.g. "Not available (stock expired)"): only **Reject** or **Keep pending until stock arrives**, with a short note. Keep pending changes nothing on the server; the request stays in "To decide" and the officer moves on to the next request.
- **Next request:** after a decision, FERT-06 offers **Next request** (the next row of the queue the officer came from, in that queue's order) and **Back to queue** (filters kept).
- **Above the limit:** approving above the limit still shows "Awaiting manager approval". The Manager reviews the same page and approves or rejects there.

**Portal API** (`/fertilizer`):
- `GET requests`, `POST requests`, `GET requests/:id`
- `PATCH requests/:id/decide`, `PATCH requests/:id/manager-decide`
- `POST requests/:id/{ready,handover,check-in,retry,release-shortfall,cancel,payments}`
- `PATCH requests/:id/{delivery-date,payment-method}`
- `GET prices`, `POST prices`
- `GET alerts`, `POST batches/:id/write-off` (§5.2), `POST requests/:id/move-to-live` (§5)
- Removed: `PATCH batches/:id/discard`

**Agent API** (`/dispatch/me/fertilizer`, agent token, own tasks only):
- `GET` (today's tasks + what he carries)
- `POST :deliveryId/pickup`
- `POST :deliveryId/delivered`
- `POST :deliveryId/failed`

**Agent history** (`GET /employees/:id/fertilizer-deliveries`, needs `employees` view and
`fertilizer` view): the agent's finished attempts, meaning delivered, part delivered or
failed. It is shown on the Employee page's "Fertilizer deliveries" tab next to Collections,
with the same paging (last 90 days, 25 per page) and the same "Covering Route X" rule.

`GET /dispatch/me/stops` merges fertilizer onto stops by estate + date. Each stop carries
`fertilizer[]` and `hasTeaPickup`, and a fertilizer-only stop appears when the estate has no
tea pickup that day.

**Permissions** (data-driven defaults):

| Key | Administrator | Officer | Manager |
|---|---|---|---|
| `fertilizer` | approve | edit | view |
| `fertilizerApproval` | view | approve | view |
| `fertilizerManagerApproval` | view | view | approve |

Both approval keys are editable for the Administrator in ADM-02. Prices need
`administration: approve`. Agent actions are guarded by the agent token and ownership.

## 11. Out of scope / future

- **Loss or damage at check-in.** Today the quantity must match exactly.
- **Self-delivering estates.** No agent visits them; a factory-collection flow is needed.
- **Planned absence/cover for a future scheduled date.** Covers stay today-only.
- **The owner app.** It will call `createRequests(…, 'mobile')` once owner sign-in exists.
- **Mobile UI for the agent flow.** Only the API is built. Do it after origin/dev is merged.
- **Photo upload (Cloudinary).** Photos are metadata plus an optional `photoUrl`, like
  Collections.
- **Settlement generator.** It will consume deduct-method charges.
- **Release notice.** No owner notice goes out when an undelivered remainder is released.
- **Settings UI.** No admin screen edits `system_settings.fertilizer` yet (SQL/seed only).
