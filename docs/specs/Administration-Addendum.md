# Administration: Factory Setup, Item Prices, Pay Rates and pay changes (Addendum)

Status: implemented on `feat/factory-setup-pay-rates` · 2026-11-15

## Why this addendum

Factory Setup (ADM-01) was half stub:
- General Info, Transport Rates and Beneficiary Item Types saved nothing.
- One page-level "Save Changes" was a fake.
- Spec references leaked into the screens.

There was also no single place for what estate owners are charged for items, and pay had no
history: editing an employee's rates overwrote them. This addendum makes every money rate
**effective-dated**, adds **Item Prices** and **Pay Rates**, and adds an approved **pay change** flow.

Related:
- `Grade-Rates-Addendum.md` (grade rates)
- `Finance-Reports-Addendum.md` (wages in the Expense report)
- `Fertilizer-Delivery-Addendum.md` §2 (price snapshot at approval)

## 1. One rule for every money rate

Grade rates, transport rates, item prices and pay rates all follow `backend/src/admin/versioning.ts`:

- **Dated:** a version applies from its effective date until the next one. Versions are inserted, never edited, so a past calculation never changes.
- **Never in the past:** a new version starts today or later.
- **One per date:** only one live version per date.
- **A real change:** never identical to the version it follows ("nothing would change").
- **A reason** is required, and the change is audited old → new.
- **Cancellable before it starts:** a scheduled version (starting after today) can be cancelled with a reason. It is kept, marked cancelled, audited, and ignored from then on. The uniqueness of dates covers live versions only, so a cancelled date can be reused.

## 2. Factory Setup and System Settings

**Every tab saves or publishes on its own.** There is no page-level save. Switching tabs, or leaving
the page, with unsaved changes asks first (react-router `useBlocker` + `beforeunload`).

| Factory Setup (business data) | Contents |
|---|---|
| General Info | Factory name, registration no., address, contact, email; **bank account** (bank, branch, account name, account number). No logo upload until file storage is built |
| Grade Rates | Super / Normal Rs per kg, versioned (§3) |
| Transport Rates | One versioned monthly transport charge per estate (§4) |
| Item Prices | Selling prices for items given to estate owners (§5) |
| Pay Rates | Role rates, overrides, history, pay changes (§6–8) |
| Expense Categories | Daily expense categories (Finance-Reports-Addendum §6) |

| System Settings (behaviour) | Contents |
|---|---|
| Session & security | Sign out after inactivity (minutes), agent app session length (days), temporary password expiry (hours): Users-Roles-Addendum §4b |
| Payroll rules | **Standard hours per day** (8); **minimum daily pay** for factory and for office (blank = not entered) |
| Salary advances (employees) | **Maximum amount** (Rs. 50,000) and **maximum % of last processed gross** (50%): placeholders, labelled "Placeholder — confirm with the factory". Stored in `payroll.advanceMaxAmount` / `advanceMaxPctOfGross` (Salary-Advances-Addendum §6) |
| Estate owner advances | **Maximum amount** (Rs. 100,000): placeholder, same label. Stored in `estateAdvances.maxAmount` (Estate-Owner-Advances-Addendum §4.8) |
| Daily expense entries | Edit window (days) |

**Settings with no screen yet** (in `system_settings`, changed in the database today):
- `collection`: usual range, correction window, mismatch tolerance
- `attendance.editWindowDays`
- `fertilizer`: manager approval above kg, max delivery attempts
- `estateAdvances`: cap %, months, warn %, deduction order (only `maxAmount` has a screen)
- `payroll`: advance deduction cap %, max installment months
- `dispatch`: shift start, cover timeout
- `holidays.weekStartsOn`, which is edited on the Holiday Calendar page

**Proposal (not done):** surface these in System Settings, grouped by module, with the same Save.

**Validated write (2026-12-22, `feat/system-settings-2`).** `PUT /admin/settings` used to upsert any key with any JSON. Now (`admin/settings-schema.ts`):
- Only the keys System Settings edits are accepted: `security`, `payroll`, `estateAdvances`, `expenses`. Any other key, including the retired ones, is a 400. (`notifications` and `defaultChannel` were accepted until the portal inbox, §11, retired them.)
  - `estateAdvances` was added with the advance limits (PR 2). Only `maxAmount` may change, Rs. 1 to Rs. 10,000,000. Its other fields (deduction cap and order, months, warn %) are accepted only unchanged.
  - The salary limits are checked the same way: `payroll.advanceMaxAmount` Rs. 1 to Rs. 10,000,000; `advanceMaxPctOfGross` a whole number from 1 to 100.
- `GET /admin/settings` returns the three advance-limit figures as the server applies them, with the placeholder default where nothing is stored. The page shows the figure in force and never fills in a default itself.
- Each value is a patch merged into what is stored, so a save never drops a field another screen set. Every field is range-checked; a field the page doesn't know is accepted only if unchanged.
- One bad field refuses the whole save (400 naming the field and range); nothing is written.
- Only keys whose value actually changed are written, in one transaction. Each gets its own audit row: "Updated system setting", record "System settings · <label>", details "Changed: <fields>", with before → after.
- **Removed controls:** "Session timeout" (replaced by Sign out after inactivity) and "Password policy" (a real policy is a later item). With the portal inbox (§11, 2026-12-23) also the "Notifications" per-event switches and "Default delivery channel": nothing read them, and the inbox is always on and in-app only. The Profile page's "Notification Preferences" toggles (never saved anywhere) went too. Their old rows (`sessionTimeout`, `passwordPolicy`, `notifications`, `defaultChannel`) were left in the table, no longer read back or accepted; migration M3 (F8b-1, 2027-01-01) removed them, keeping a copy in `m3_retired_settings` for its `down()`.
- **Session & security is the platform's (F8b-1, 2027-01-01).** It applies to every factory, so a factory's Administrator sees it read-only ("These settings are managed by the platform team."). `PUT /admin/settings` with `security` is a 403 "This setting is managed by the platform.", and the whole save is refused. The platform team changes it with the platform script (`npm run platform -- set-setting security …`), audited as "Platform script".

**The bank account** is stored in `system_settings.factoryProfile`:
- It is read and written only through `GET` / `PUT /admin/factory-profile`, Administrator only.
- It is kept out of the generic settings map.
- The API never returns more than the last 4 digits (`••••1234`), and the audit log shows the masked form too.
- Changing the number means typing it in full; leaving the field empty keeps the number on record.

## 3. Grade rates

- **Which rate applies.** The backend values a delivery at the version whose effective date is on or before the **delivery date** (`rateVersionFor`). Values are worked out when reports and settlements are produced, not stored on the delivery. So a version starting **today** prices every delivery dated today, including ones recorded before publishing.
- **On the page:**
  - The date defaults to **tomorrow**.
  - Choosing today shows that warning.
  - The confirm modal shows the effective date, old → new rates and the reason.
- **Cancelled versions** are ignored by the Leaf Purchase and Expense reports.
- **Schema:** `grade_rates` gains `reason`, `cancelled_at`, `cancelled_by` and `cancel_reason`, with a partial unique index on live dates.

## 4. Transport: a fixed monthly charge per estate

**Decided 2026-11-15:** transport is a **fixed amount per month, the same for every estate**.

**Before:**
- No transport formula existed anywhere; `settlements.transport_cost` held seeded numbers.
- The old tab's "Rs 42 per km, minimum Rs 500" were never saved or charged.
- Until the method was decided, settlement processing refused estates that pay transport ("Transport: not configured").

**The setting (Factory Setup → Transport Rates):**
- One versioned value, **"Monthly transport charge per estate (Rs)"**, with a reason; audited old → new.
- It **charges from a month**. The page picks a month and stores its 1st. In general a version applies from the first month that starts on or after its effective date, so there are no mid-month splits.
- Statuses are the usual Scheduled / Current / past / cancelled. A scheduled version can be cancelled before it starts.
- **Preview before publishing:** "Last month (October 2026) this would have charged N estates, total Rs Y" (`GET /admin/transport-rates/preview?amount=`): estates with at least one confirmed delivery last month, self-delivery left out.
- **The one exception to "never in the past":** while no monthly charge has ever been published, the **first** may start from a past month, no earlier than the earliest month with unprocessed settlements, so the settlements already waiting can be processed. It is labelled "First version, back-dated" in history and in the audit line. Every later version starts next month or later.
- `transport_rates.basis` keeps `per_km` / `per_kg` for the future; the page offers only the monthly charge (`fixed_month`).
- The seeded 42/km row is kept in history, cancelled and marked **Never applied** (`never_applied`).

**The charge (`admin/transport-rules.ts`, `estates/settlement-transport.ts`):**
- An estate is charged **once** for a settlement month in which it has **at least one confirmed delivery**, however many deliveries.
- **No deliveries = no charge.** **Self-delivery estates are exempt** (`estates.self_delivery`).
- The version used is the one covering that month.
- **Due** = the month's charge + whatever was carried out of the estate's last processed settlement.
- **Order:** adjustments, transport, fertilizer, advances. While fertilizer and advance deductions are still stored figures (no settlement generator yet), they can't shrink, so transport is the step that gives way. It takes at most gross + adjustment − those deductions, so net never goes below Rs 0. What isn't taken is **carried forward** to the estate's next settlement.

**Processing (`processSettlements`):**
- Blocked with "Transport: not configured. No monthly transport charge covers <Month>…" until a version covers the month. Self-delivery estates still process.
- **Frozen at processing:** `settlements.transport_status` (charged / exempt / no_deliveries), `transport_charge`, `transport_version_id`, `transport_carried_in`, `transport_carried_out`, and `transport_cost` = what was taken. A later version never changes a processed settlement.
- Settlements processed before this have no transport line (`transport_status` NULL); they show their stored figure and carry nothing.

**What the pages show:**
- Pending settlements work the line out live, on the list, the process page and the detail page:
  - "Transport (fixed monthly) Rs X — version effective <Month>"
  - "exempt (self-delivery)"
  - "no deliveries this month, no charge"
  - "Not configured"
- A carry-forward note is added in or out when there is one (`features/estates/transport-line.ts`).

**Checked on a copy of local `tea_dev` (2026-11-15):**
- Before: not configured. Processing July was refused for the 2 estates that pay transport.
- Back-dating the first version to June was refused, because the earliest unprocessed month is July. Rs 5,000 from July 2026 was accepted.
- A second back-dated version was refused.
- July lines: Green Valley and Hilltop charged Rs 5,000; Mount Rest exempt; Silver Peak no deliveries (missing bank, so not processed).
- After processing, the lines were frozen. A December version (Rs 9,000) left them unchanged.
- The preview for October 2026: 36 estates, Rs 180,000 at Rs 5,000.

**Known gap:** the estate page's Payments tab (EST-03 lifetime) still shows a pending settlement's stored seeded transport figure. The settlement pages show the live line.

## 5. Item Prices

**One price source:** `fertilizer_item_prices`, for fertilizer and other items given to estate owners. It used to show on System Settings.
- **Price per unit:** the price is per kg, or per **bag of N kg** (`unit`, `bag_size_kg`, `price_per_unit`).
- **Snapshot:** `rate_per_kg` is the derived per-kg price. A request snapshots it **when approved**, so approved requests keep their price and a cancelled scheduled price never applies.
- **Purchase cost, for information:** the weighted average Rs per kg of costed stock-ins (`stock_movements.unit_cost`, kg batches) in the last 90 days, with "Selling below cost" when the price is lower. No stock-in has a cost yet, so the page says "No purchase cost recorded yet".
- **Permission `itemPrices`:** Administrator sets prices; Officer and Manager view them (Fertilizer → Item Prices, read-only).
- **API:** `GET /fertilizer/prices`, `GET /fertilizer/prices/costs`, `POST /fertilizer/prices`, `POST /fertilizer/prices/:id/cancel`.

## 6. Pay history

**How payroll got pay before:**
- Each employee had four **hourly** rates (day, day-OT, night, night-OT) on their record.
- Payroll multiplied the month's attendance hours by the *current* rates.
- Registration and edits overwrote them.
- This applied to factory and office staff alike.

That model is kept (your choice); it now has history.

**`pay_rates`:**
- The 4 hourly rates, effective-dated, for a **role** (the default) or one **employee** (an override).
- Inserted, never edited.
- `source`: migration | registration | adjustment.

**Resolution (`pay-resolution.ts`):** an employee's pay on a date is their **override** in force that day, otherwise their **role's** rate in force that day.

**Payroll and the Expense report's wage estimate:**
- Both price **each attendance day** at the rates in force that day (`grossByDay`).
- Processed payroll keeps its snapshot and is never recalculated.
- `employees.*_rate` stays as a cache of today's pay.

**Migration:**
- Each role's most common rate set became its default.
- An employee who differed got an override.
- Everything is effective 2019-01-01.
- On local `tea_dev` the result was 5 role rates and 0 overrides; every employee matched their role.
- All 48 employee-months price exactly as before (opt-in `pay-history.sql.spec`).

**Screens:**
- Registration starts the history: an override from the hire date, unless the rates equal the role rate.
- The edit form shows pay read-only, and the API refuses a silent rate change.
- Pay Rates (Factory Setup tab, and People → Pay Rates): each role with its rate in force, the next change, and who is on the role rate vs their own rate; each role opens its history.
- The employee page has a **Pay** tab.

**Permission `payRates`:** Administrator approve; Manager edit (prepares changes); Officer none.

## 7. Payroll rules (System Settings)

- **Standard hours per day,** default 8. A day's pay = day rate × these hours.
- **Minimum daily pay** per category (factory: Wages Board; office: Shop & Office Act). It is **blank until entered**: pay changes are then not checked against it, and the preview says "No minimum set — not checked". Figures are never guessed.

## 8. Pay changes (prepare → approve)

**Preparing (the Manager, `payRates: edit`)** at `/employees/pay-rates/change`, or "Change pay" on an employee:
1. **Who:** all active employees, a role, or selected employees.
2. **Change:**
   - an increase or decrease, by **%** or a **fixed Rs per hour**, on all 4 rates
   - optional rounding to Rs 10 or Rs 50
   - a rate of Rs 0, meaning not paid by the hour (collection agents), is left alone
3. **Effective date:**
   - today or later
   - **never in or before a month whose payroll is processed** for any of them
4. **Preview** (server-computed, `pay-adjustment-rules.ts`):
   - one row per employee: current → new rates, a day's pay, own rate vs role rate, and the monthly cost change (Δrates × their hours last month)
   - the total at the bottom
   - anyone who would fall **below the minimum** is listed and blocks the change
   - a **decrease** shows "Reducing an employee's pay usually needs their written agreement. Confirm this has been obtained." with a required checkbox
5. **Reason → send for approval.** Nothing applies yet.

**Approval (the Administrator, `payRates: approve`):**
- **Who can decide:** nobody approves a change they prepared, or one that **includes themselves** (the advance rule: requester, or same NIC).
- **Confirming:** approval goes through `HighStakesConfirmFlow`, re-typing the monthly cost change. A rejection needs a reason.
- **Re-checked at approval:** the rules run again on that day's data, so a month processed meanwhile, a minimum entered meanwhile, or a date that has passed refuses it.
- **What gets written:**
  - Approval writes `pay_rates`.
  - A role-wide change moves the role rate once and gives each person on their own rate a new override.
  - A change for selected people gives each of them an override.
- **One transaction (2026-12-23):**
  - The re-check, the `pay_rates` rows, the status change and the preparer's inbox item are written together or not at all. A failure leaves no pay history and the change stays pending.
  - The audit entry is the last write and is **fail-closed** (changed 2026-12-24, `fix/money-approval-locks`): `AuditService.recordOrThrow` writes it inside the transaction, and if it fails the whole decision rolls back and the caller gets the error. This reverses the best-effort choice of #160 for money decisions only; non-money audit entries (settings, users, permissions) stay best-effort.
  - The `pay_adjustments` row is locked first. A second decision on the same change (an approval or a rejection) waits, then gets 409 "already approved" / "already rejected".
  - Two changes for the same person or role and date, approved at the same moment: the second is refused with a 409 (unique index).
  - The `employees.*_rate` cache is refreshed after the commit.
  - Check for rows left by the old behaviour: `database/checks/pay-change-orphans.sql` (read-only, counts only).
- **Audit:** request, approval and rejection are all audited.
- **Schema:** `pay_adjustments` + `pay_adjustment_lines` (old → new rates, hours basis, monthly change).

## 9. Beneficiary Item Types (removed 2026-11-16)

- The tab was a hard-coded list (Rice, Dhal, Flour) that **nothing read**. It has been removed, together with its list.
- Beneficiary items stay where they really live: `fertilizer_batches.category = 'Beneficiary'` (today only **Rice**, 1 batch).
- They are requested through the fertilizer request flow and priced on **Item Prices** (§5).

## 10. Migrations (local `tea_dev` only)

`2026-11-15-factory-setup.sql`, `-item-prices.sql`, `-pay-rates.sql`, `-pay-adjustments.sql`, `-transport-monthly.sql`.

## 11. Portal inbox (2026-12-23, `feat/portal-inbox`, migration 40000)

**One rule keeps the inbox and the dashboard apart.** The dashboard's "Needs your action" queue is
open work right now: approvals waiting, payroll due, settlements to process. It shows counts that
go away when the work is done. The inbox is what happened to you: one-off and personal, kept as
history. Nothing in the queue also gets an inbox item, so approvers are never told twice. A new
holiday request no longer messages every Administrator in every factory; the queue's holiday row
tells `holidayCalendar: approve` holders in the request's own factory.

| Event | Who gets it | Opens |
|---|---|---|
| Salary advance approved / rejected | the requester | the advance |
| Salary advance reschedule decided | the requester | the advance |
| Estate advance reschedule decided | the requester | the estate advance |
| Pay change approved / rejected | the requester | Pay Rates |
| Holiday request approved / rejected | the requester | the calendar, on that month |
| Holiday declared / cancelled | `holidayCalendar: view` holders | the calendar, on that month |
| Payroll processed | `payroll: edit` holders | Payroll, on that month |
| Settlements processed | `estateOwners: edit` holders | Estate Owner Payments, on that month |
| Grade correction approved / rejected | the requester | the delivery |

- **Recipients:** active portal users in the factory where it happened, never the person who did
  it. Permission recipients come from `role_permissions` (the level or above) within that
  factory's `factory_employees`. A requester with no user id (older grade correction requests
  store only a name) gets nothing; the name is never used to guess.
- **Same transaction:** each item is written in the transaction that saves the decision or run.
  A decision that rolls back leaves no item. A failed inbox write fails the decision too, so it
  can be retried.
- **Read state** is per item (`is_read`, `read_at`). Opening an item marks it read; "Mark all as
  read" marks every item of yours. Reading or marking works only for the item's own recipient in
  their current factory; anyone else's item is a 404.
- **Links:** the item stores what it is about (`reference_type` + `reference_key`), never a URL.
  The portal maps it to a page (`features/notifications/inbox-links.ts`). A user who can't view
  that page sees the item without a link.
- **Refresh:** the bell asks for the unread count every 60 s while the tab is visible and stops
  while it is hidden. These are plain GETs: they never count as activity, so an open tab doesn't
  keep an idle session alive (Users-Roles-Addendum §4b).
- **Retention:** a daily job at 03:30 deletes portal inbox items older than 90 days. It touches
  only the nine inbox types with a factory set; agents' and estate owners' rows in the same table
  are never deleted by it.
- **API:** `GET /notifications` (`?unread=true&page=`, 25 a page, newest first),
  `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read-all`.
- **Not in v1:** per-user muting (a later item); weight-mismatch complaints from owners (a later
  PR, as a queue row for `collection: approve`); payroll due (queue only).

**Migration 40000** (`1794400040000-PortalInbox`): `notifications.factory_id` (FK, cascade),
`read_at`, `reference_key`, a partial index for inbox reads, the nine types in the type CHECK, and
`grade_correction_requests.requested_by_user_id` (FK, set null). No backfill: existing rows keep
NULL, so older portal rows don't show in the inbox. **Down** first deletes the rows of the nine
inbox types (the restored CHECK can't hold them). Agents' and owners' rows are untouched, and
correction requests keep their rows but lose the requester id with the column. Read-only check
for an Azure copy: `database/checks/portal-inbox.sql` (counts only).
