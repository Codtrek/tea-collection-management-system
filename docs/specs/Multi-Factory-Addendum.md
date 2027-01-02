# Multi-Factory — Addendum

**Decided:** 2026-12-05
**Status:** decided; built step by step (§6). Step 1 (account hardening, #127) and step 2 (factory context + platform script, #128) are built. Step 3 (memberships) is being built: the backend first, then the portal queue and the app screens.
**Amends:**
- estate-owner sign-up (replaces the owner-level verification drafted in #121);
- estate registration (EST-02 route auto-assignment);
- collection requests;
- settlements, fertilizer and advances (per factory);
- the permission matrix (a new key).

## 1. Why

The platform serves **many factories**. An estate owner may supply more than one factory, and each factory decides for itself whether it takes an estate. Today the code assumes one factory:

| Today | Effect with a second factory |
|---|---|
| Only `routes`, `collection_agents` and `factory_employees` carry `factory_id`; no query filters by factory | A factory's staff would see every other factory's owners, settlements, payroll and settings |
| An estate reaches a factory only through its single `route_id`; the app's "add estate" picks the least-loaded route of **any** factory | An estate can belong to one factory at most, and may land on another factory's route |
| One global grade rate per effective date; one settlement per estate per month | No per-factory rates or settlements |
| Creating agents and portal users falls back to "the first factory" | New staff go to the wrong factory |

The owner-level verification drafted in #121 verified the wrong unit (the owner, not the estate–factory link), so it is replaced by this addendum. #121's factory-agnostic fixes ship on their own (§6, step 1).

## 2. Accounts

- Any estate owner can sign up in the app and **is active at once**: sign-up returns a session, and the app keeps it.
- The account alone gives **no factory data**. The owner can manage their own estates, see the factory directory, and ask to join a factory per estate.
- Releasing a phone number or NIC that someone else registered with, and adding a factory, are **platform jobs**: a server-only script for now, a platform-admin role later. No factory's staff can do either.
- **The script** (`src/platform/`) has the same guards as break-glass recovery (Users-Roles-Addendum §10). It is run by hand in the backend container: `docker exec -it -e BREAK_GLASS=1 <backend-container> npm run platform -- <command> …` (`help` lists the commands).
  - It is compiled (`dist/`) and uses the backend's `DATABASE_URL`. There is no HTTP endpoint.
  - It refuses unless `BREAK_GLASS=1` is set, refuses inside CI (`CI` / `GITHUB_ACTIONS`), and needs an interactive terminal. Every write asks the operator to re-type what it acts on (the factory name, or the phone / NIC). Never put it in a pipeline.
  - Each job is one transaction that includes its audit row ("Platform script", role Platform, under Administration). If any step fails, the audit row included, nothing changes.
  - `add-factory`: the factory starts **inactive** and not accepting new suppliers, with its first Administrator login (temporary password printed once, changed at first sign-in).
  - `set-factory-status <id> active|inactive`: an inactive factory's staff and agents can't sign in. **Until per-factory data isolation is built (§6 steps 5–7), only one factory can be active**; the script refuses a second.
  - `release-identity (--phone | --nic) --reason … [--apply]`: estate-owner logins only (staff identities are their factory's job). Without `--apply` it only shows the holder. With it, the login keeps a placeholder phone (`RELEASED-000123`) and no NIC, is suspended and signed out, and the owner profile loses its contact and NIC, so the real person can register.
  - `settings` and `set-setting security <field>=<number> … --reason …` (F8b-1): show and change the session & security settings, which apply to every factory (a factory's Administrator sees them read-only). It shows the old and new values, checks them with the System Settings rules, asks for the key to be re-typed, and audits the change.

## 3. The factory directory

- **Who sees it:** signed-in estate owners only.
- **What it lists:** **active** factories, with name, area (`factories.location`), contact, and the current grade rates (Super, Normal and their effective date; nothing else).
- **Accepting new suppliers:** each factory has an on/off setting for this, set by its Administrator (Factory Setup; audited). A factory that is off is still listed, but a join request to it is refused.
- **Rates:** grade rates have no `factory_id` until step 5, so the directory shows the rate in force today. This is right while only one factory can be active (§2).

## 4. Estate–factory links (memberships)

**Approval is per estate–factory link.** One estate may link to several factories, and each link has its own status:

| Status | Meaning |
|---|---|
| Pending | the owner asked; the factory hasn't decided |
| Approved | the factory took the estate: it has a route of **that** factory, a supplier number (unique within the factory) and a payout method |
| Rejected | turned down, with a reason |
| Left | the owner left the factory |
| Suspended | the factory paused the link |

- **Who decides:** **either** the Officer **or** the Manager approves or rejects, alone, in one step. A reason is required to reject. Every decision is audited (before / after), and the owner sees it in the app (the link's status, and a "Factory updates" notification).
- **Approving** sets one of the factory's own routes, a supplier number and a payout method (bank or cash).
  - The supplier number is unique within the factory and never reused; the next free number is suggested.
  - Until steps 4–5, the route and payout are also written on the estate (dispatch, collections and settlements still read them there), so an estate another factory already routes can't be approved.
- **Registration:** an estate added in the owner app has **no route and no factory** until a factory approves it, and can't request collection until then. An estate the factory's Administrator registers in the portal is that factory's approved supplier at once, on one of its routes.
- **One request at a time:** at most one pending request per estate per factory.
- **After a rejection** the estate can ask again only after a **waiting period**:
  - one platform setting, **14 days** (`system_settings.estateMemberships.reapplyWaitDays`; no factory screen changes it);
  - the factory's approver can **allow an early re-request** (audited).
- **Access:** only an **approved** link gives access to that factory's data for that estate. A factory never sees an owner's data from another factory.
- **Collection requests** for an estate linked to several factories name the factory.
- **Settlements, fertilizer and advances** are per factory.
- **Leaving** a factory is blocked while money is owed to that factory (advances, fertilizer), unless the factory releases it.

**Permission key `estateMemberships`** (a separation-of-duties key, like `grading`):

| Role | Default |
|---|---|
| Officer | Approve |
| Manager | Approve |
| Administrator | View (capped at View: it audits this duty) |

## 5. Data (planned)

- **`factories`** gains `status` (active / inactive), `contact_phone`, `contact_email`, `accepting_new_suppliers` (migration 1794400030000, step 2). The area is the existing `location`. Existing factories stay active and accepting; with exactly one factory, its contacts come from the Factory Setup profile.
- **`estate_factory_memberships`** (migration 1794400031000, step 3):
  - **Columns:**
    - `estate_id`, `factory_id`, `status`;
    - set on approval: `route_id` (must be a route of the same factory), `supplier_no`, `payout_method`;
    - who / when / why for request, decision, leave, suspend and release;
    - `reapply_after`.
  - **Constraints:** at most one pending / approved / suspended row per estate and factory; `supplier_no` unique within a factory (never reused); the route FK is on `(route_id, factory_id)`, so a link's route is always its factory's.
  - **Backfill:** existing estates with a route become approved links of that route's factory, with the same route and payout and their estate number as supplier number (EST-0007 → 0007). An **inactive** estate with a route becomes a **suspended** link (not unlinked, so the portal still shows it and its history; it can't request collection or re-apply). Estates without a route get no link and can ask to join. An owner login's status doesn't change links; links follow the estate.
  - **Deactivating** an estate in the portal suspends that factory's approved link.
  - The leave / suspend / release columns come with step 6.
- **`factory_id`** is added to:
  - collection requests and records;
  - settlements (one per estate, factory and month);
  - estate advances;
  - fertilizer requests, charges, payments and stock;
  - grade, transport and item rates;
  - later, employees, payroll, holidays, expenses, settings and permissions.
- **Portal users** keep their one factory (`factory_employees.factory_id`). The server resolves it on each request, and every portal query filters by it.
  - *Step 1 (F1, migration `FactoryOnEveryRecord1798276200570`):* added to every factory-side record, employees, payroll, holidays and expenses included. Rates, settings and permissions come later.
- **New tables from now on carry `factory_id`**, so the later steps don't keep growing. Give a new one a rule in `FACTORY_STAMP_RULES` (`common/factory-stamp.subscriber.ts`).

## 6. Order of work (smallest safe step first; each its own PR)

1. **Account hardening** (no factory change):
   - only an `active` login gets in anywhere (allow-list, not "not suspended");
   - collection requests re-check the login, so a suspended owner's old token stops working;
   - an owner with no estate yet can sign in;
   - the app keeps the session after sign-up.
2. **Factory context** (built):
   - the directory fields on `factories`;
   - the actor's factory resolved on the server: the portal and agent session checks read `factory_employees` → `factories` on every request (never the token), refuse a login with no factory or an inactive one, and hand controllers `req.user.factoryId`; sign-in refuses the same before any token is issued;
   - no "first factory" fallbacks: new portal logins and new agents join the acting user's factory;
   - the platform script (§2).
   - Not yet: the Factory Setup switch for "Accepting new suppliers" and the directory itself (step 3). A freshly seeded database has factory 1 not accepting; switch it on in step 3's seed.
3. **Memberships** (three PRs: backend, portal, app):
   - the table and its backfill;
   - the app's directory and join requests;
   - the portal's "Membership requests" queue (`estateMemberships`) and the Factory Setup "Accepting new suppliers" switch;
   - estate registration stops auto-assigning a route;
   - the portal's estate list, directory and detail show only the factory's linked estates.
4. **Owner data through an approved link only:**
   - collection requests name the factory;
   - the owner's settlements, fertilizer and advances are shown per factory.
5. **Factory-side data scoped, module by module,** each with a test that one factory can't see another's rows.
6. **Leaving and suspension,** with the money-owed block.
7. **Per-factory back office:** settings, permissions, employees, payroll, holidays, expenses. Needed before a second factory goes live on the same deployment.
