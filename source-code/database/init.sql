CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ─── USERS & AUTH ───────────────────────────────────────────────

CREATE TABLE users (
    id            SERIAL PRIMARY KEY,
    phone         VARCHAR(15) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role          VARCHAR(30) NOT NULL
        CHECK (role IN ('estate_owner', 'estate_manager', 'plucking_employee',
                         'collection_agent', 'receiving_officer', 'factory_admin',
                         'factory_officer', 'factory_manager', 'SUPER_ADMIN',
                         'PLATFORM_ADMIN')),
    -- Added 2026-07-28 (Administration slice, 2.6). ADM-02 suspend flips this;
    -- a suspended account is rejected at login. last_login_at is stamped on a
    -- successful login so the Users & Roles list shows a real "last login".
    status        VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'suspended', 'ACTIVE', 'SUSPENDED')),
    last_login_at TIMESTAMP,
    -- Tea Collecting Agent registration provisions the login with a one-time temporary
    -- password; the mobile app blocks until it is changed (2026-10-10).
    must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    password_changed_at TIMESTAMPTZ,
    temp_password_expires_at TIMESTAMPTZ,
    temp_password_requested_at TIMESTAMPTZ,
    created_at    TIMESTAMP DEFAULT NOW()
);

CREATE TABLE admin_audit_logs (
    id              SERIAL PRIMARY KEY,
    actor_user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action          VARCHAR(60) NOT NULL,
    target_type     VARCHAR(40),
    target_id       VARCHAR(60),
    ip_address      VARCHAR(45),
    user_agent      TEXT,
    metadata        JSONB,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_admin_audit_logs_actor_created
    ON admin_audit_logs (actor_user_id, created_at);
CREATE INDEX idx_admin_audit_logs_action_created
    ON admin_audit_logs (action, created_at);

CREATE TABLE admin_password_history (
    id              SERIAL PRIMARY KEY,
    user_id         INTEGER NOT NULL
        CONSTRAINT admin_password_history_user_id_fkey
        REFERENCES users(id) ON DELETE CASCADE,
    password_hash   VARCHAR(255) NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_admin_password_history_user_created
    ON admin_password_history (user_id, created_at DESC);

-- One factory-portal sign-in: the server-enforced idle timeout (migration 1794400039000).
-- The id comes from the app (crypto.randomUUID); last_active_at moves only on sign-in and
-- POST /auth/activity.
CREATE TABLE portal_sessions (
    id              UUID PRIMARY KEY,
    user_id         INTEGER NOT NULL
        CONSTRAINT portal_sessions_user_id_fkey
        REFERENCES users(id) ON DELETE CASCADE,
    created_at      TIMESTAMPTZ NOT NULL,
    last_active_at  TIMESTAMPTZ NOT NULL,
    ended_at        TIMESTAMPTZ,
    end_reason      VARCHAR(20),
    CONSTRAINT portal_sessions_end_reason_check CHECK (
        end_reason IS NULL
        OR end_reason IN ('idle', 'logout', 'password_changed', 'password_reset')
    )
);
CREATE INDEX idx_portal_sessions_user ON portal_sessions (user_id);

-- ─── ESTATE SIDE ─────────────────────────────────────────────────

CREATE TABLE tea_estate_owners (
    id      SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
    name    VARCHAR(100) NOT NULL,
    nic     VARCHAR(20),
    contact VARCHAR(15),
    email   VARCHAR(100)
);

-- Extended 2026-07-26 (Estates + Payments vertical slice) to carry the web
-- portal's `EstateOwner` contract in full — route is system-assigned at
-- registration (never manually picked, §Estates architecture decision) and
-- denormalized alongside route_id the same way tea_collection_records does.
-- Bank fields are nullable: an estate with no bank details on file is
-- automatically excluded from settlement runs (UC-054 exception), never
-- blocked from registering.
CREATE TABLE estates (
    id                 SERIAL PRIMARY KEY,
    owner_id           INTEGER NOT NULL REFERENCES tea_estate_owners(id),
    name               VARCHAR(100) NOT NULL,
    location           TEXT NOT NULL,
    address            TEXT,
    route_id           INTEGER, -- FK to routes(id) added below (routes is defined later in this file)
    route_name         VARCHAR(100),
    self_delivery      BOOLEAN NOT NULL DEFAULT FALSE, -- exempt from transport cost deduction
    status             VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'inactive')),
    ytd_deliveries_kg  DECIMAL(10,2) NOT NULL DEFAULT 0,
    bank_name          VARCHAR(100),
    bank_branch        VARCHAR(100),
    bank_account       VARCHAR(30),
    -- Settlement period view (2026-11-01): how the owner is paid. Cash owners never count as
    -- "missing bank details"; prepares the bank payment file.
    payment_method     VARCHAR(10) NOT NULL DEFAULT 'bank'
        CHECK (payment_method IN ('bank', 'cash')),
    last_updated_by    VARCHAR(100),
    last_updated_on    TIMESTAMP,
    -- Added 2026-07-28 (Estate Owner Lifetime History slice). The tenure
    -- anchor for EST-03's "Member since" / EST-10's Tenure Ribbon origin.
    -- Distinct from created_at (a row-insert timestamp, always ~seed time
    -- for every seeded estate) so backfilled multi-year history is honest.
    registered_on      DATE NOT NULL DEFAULT CURRENT_DATE,
    -- Agent Dispatch (2026-10-09): map pin / route line coordinates. Nullable — set by the seed
    -- or an officer; the dispatch map skips estates without a pin.
    lat                DECIMAL(9,6),
    lng                DECIMAL(9,6),
    created_at         TIMESTAMP DEFAULT NOW()
);

CREATE TABLE estate_documents (
    id          SERIAL PRIMARY KEY,
    estate_id   INTEGER NOT NULL REFERENCES estates(id),
    name        VARCHAR(255) NOT NULL,
    uploaded_on DATE NOT NULL DEFAULT CURRENT_DATE
);

CREATE TABLE estate_employees (
    id            SERIAL PRIMARY KEY,
    user_id       INTEGER NOT NULL UNIQUE REFERENCES users(id),
    estate_id     INTEGER NOT NULL REFERENCES estates(id),
    name          VARCHAR(100) NOT NULL,
    date_of_birth DATE NOT NULL,
    nic           VARCHAR(20) UNIQUE NOT NULL,
    role          VARCHAR(30) NOT NULL
        CHECK (role IN ('manager', 'plucking_employee')),
    is_active     BOOLEAN DEFAULT TRUE
);

CREATE TABLE tea_estate_managers (
    id          SERIAL PRIMARY KEY,
    employee_id INTEGER NOT NULL UNIQUE REFERENCES estate_employees(id),
    estate_id   INTEGER NOT NULL REFERENCES estates(id),
    assigned_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE plucking_employees (
    id                            SERIAL PRIMARY KEY,
    employee_id                   INTEGER NOT NULL UNIQUE REFERENCES estate_employees(id),
    total_weight_plucked_lifetime DECIMAL(10,2) DEFAULT 0,
    avg_monthly_plucking_weight   DECIMAL(10,2) DEFAULT 0,
    rating                        DECIMAL(3,2) CHECK (rating >= 0 AND rating <= 5)
);

CREATE TABLE daily_plucking_records (
    id          SERIAL PRIMARY KEY,
    employee_id INTEGER NOT NULL REFERENCES plucking_employees(id),
    manager_id  INTEGER NOT NULL REFERENCES tea_estate_managers(id),
    date        DATE NOT NULL,
    weight_kg   DECIMAL(8,2) NOT NULL,
    notes       TEXT
);

CREATE TABLE plucking_completion_reports (
    id           SERIAL PRIMARY KEY,
    manager_id   INTEGER NOT NULL REFERENCES tea_estate_managers(id),
    estate_id    INTEGER NOT NULL REFERENCES estates(id),
    report_date  DATE NOT NULL,
    total_weight DECIMAL(10,2) NOT NULL,
    status       VARCHAR(20) DEFAULT 'submitted'
        CHECK (status IN ('submitted', 'reviewed')),
    submitted_at TIMESTAMP DEFAULT NOW()
);

-- ─── FACTORY SIDE ────────────────────────────────────────────────

CREATE TABLE factories (
    id       SERIAL PRIMARY KEY,
    name     VARCHAR(100) NOT NULL,
    location TEXT
);

CREATE TABLE factory_employees (
    id            SERIAL PRIMARY KEY,
    user_id       INTEGER NOT NULL UNIQUE REFERENCES users(id),
    factory_id    INTEGER NOT NULL REFERENCES factories(id),
    name          VARCHAR(100) NOT NULL,
    date_of_birth DATE,
    nic           VARCHAR(20) UNIQUE NOT NULL,
    role          VARCHAR(30) NOT NULL
        CHECK (role IN ('collection_agent', 'receiving_officer', 'factory_admin',
                         'factory_officer', 'factory_manager')),
    is_active     BOOLEAN DEFAULT TRUE
);

CREATE TABLE collection_agents (
    id           SERIAL PRIMARY KEY,
    employee_id  INTEGER NOT NULL UNIQUE REFERENCES factory_employees(id),
    factory_id   INTEGER NOT NULL REFERENCES factories(id),
    is_available BOOLEAN DEFAULT TRUE
);

CREATE TABLE receiving_officers (
    id          SERIAL PRIMARY KEY,
    employee_id INTEGER NOT NULL UNIQUE REFERENCES factory_employees(id),
    factory_id  INTEGER NOT NULL REFERENCES factories(id)
);

CREATE TABLE factory_admins (
    id          SERIAL PRIMARY KEY,
    employee_id INTEGER NOT NULL UNIQUE REFERENCES factory_employees(id),
    factory_id  INTEGER NOT NULL REFERENCES factories(id)
);

-- ─── ROUTES ──────────────────────────────────────────────────────

CREATE TABLE routes (
    id         SERIAL PRIMARY KEY,
    factory_id INTEGER NOT NULL REFERENCES factories(id),
    name       VARCHAR(100)
);

CREATE TABLE estate_route_mapping (
    id         SERIAL PRIMARY KEY,
    route_id   INTEGER NOT NULL REFERENCES routes(id),
    estate_id  INTEGER NOT NULL REFERENCES estates(id),
    factory_id INTEGER NOT NULL REFERENCES factories(id)
);

-- estates.route_id forward-references routes, defined just above.
ALTER TABLE estates ADD CONSTRAINT estates_route_id_fkey
    FOREIGN KEY (route_id) REFERENCES routes(id);

-- ─── TEA COLLECTION WORKFLOW ─────────────────────────────────────
-- Reconciled 2026-07-26 (collections vertical slice) to match the design
-- decisions in Claude.md: photo evidence only, never OTP (§ Weight
-- verification), and the web portal's single-record status chain
-- (Submitted → Approved → Agent Assigned → Collected → Confirmed, plus the
-- web-originated "Pending Agent Confirmation" exception state, §7.1). The old
-- tea_selling_requests / tea_collection_assignments / tea_collection_records
-- (OTP-based) / tea_receiving_records lineage is superseded — collapsed into
-- one collection_records table the web portal reads/writes directly. The
-- full Route/Pickup request state machine (estate-initiated requests,
-- auto-assignment) is mobile-driven and deferred to PLAN.md Phase 3; this
-- table intentionally captures the flattened view the web portal needs now.

CREATE TABLE tea_collection_records (
    id               VARCHAR(20) PRIMARY KEY, -- business key, e.g. 'GV-2026-0714'
    estate_id        INTEGER REFERENCES estates(id),
    -- Opaque estate label from the portal's still-fixture-based Estates module (e.g.
    -- 'EST-0001'), used only for exception entries logged before an estate has a real
    -- estates.id to link to. Independent of estate_id; drop once Estates is wired.
    estate_ref       VARCHAR(20),
    estate_name      VARCHAR(100) NOT NULL, -- denormalized snapshot, as shown in the UI
    route_id         INTEGER REFERENCES routes(id),
    route_name       VARCHAR(100) NOT NULL,
    -- ESTATE weight: what the agent weighed at the estate (owner-confirmed). Grading is
    -- factory-side only and lives in delivery_grade_lines; this stays the mismatch-check input.
    weight_kg        DECIMAL(10,2) NOT NULL,
    status           VARCHAR(30) NOT NULL DEFAULT 'submitted'
        CHECK (status IN ('submitted', 'approved', 'agent_assigned', 'collected',
                           'confirmed', 'pending_agent_confirmation')),
    collection_date  DATE NOT NULL,
    agent_id         INTEGER REFERENCES collection_agents(id),
    agent_name       VARCHAR(100) NOT NULL DEFAULT 'Self-delivered',
    photos           JSONB NOT NULL DEFAULT '[]',   -- [{label, timestamp, takenBy}]
    timeline         JSONB NOT NULL DEFAULT '[]',   -- [{status, timestamp, by}]
    provisional      JSONB, -- {reportedBy, reason} — set on web-originated exception entries
    mismatch         JSONB, -- {complaintId, note} — set when a weight-mismatch complaint exists
    last_updated_by  VARCHAR(100),
    last_updated_on  TIMESTAMP,
    created_at       TIMESTAMP DEFAULT NOW()
);


-- ─── AGENT DISPATCH (2026-10-09) ─────────────────────────────────
-- Spec: docs/specs/Collection-Agent-Dispatch-Addendum.md. Hand-migrated into existing
-- schemas by database/migrations/2026-10-09-agent-dispatch.sql.

-- ─── Route assignments (requests go to a ROUTE; a resolver finds the agent) ──
CREATE TABLE IF NOT EXISTS route_assignments (
    id                   SERIAL PRIMARY KEY,
    route_id             INTEGER NOT NULL REFERENCES routes(id),
    agent_id             INTEGER NOT NULL REFERENCES collection_agents(id),
    type                 VARCHAR(10) NOT NULL
        CHECK (type IN ('PERMANENT', 'COVER')),
    status               VARCHAR(10) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'ACTIVE', 'DECLINED', 'EXPIRED', 'CANCELLED')),
    valid_from           DATE NOT NULL,
    valid_to             DATE, -- null = open-ended (permanent)
    created_by           VARCHAR(100) NOT NULL,
    accepted_at          TIMESTAMP,
    responded_at         TIMESTAMP,
    expires_at           TIMESTAMP, -- PENDING covers lapse here
    reason               TEXT,
    covers_assignment_id INTEGER REFERENCES route_assignments(id), -- the PERMANENT being covered
    stop_scope           JSONB, -- hook: stop-level overrides for splitting a route (not used yet)
    created_at           TIMESTAMP DEFAULT NOW(),
    CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

-- One live (open-ended) permanent assignment per route. A replaced permanent keeps
-- status ACTIVE but gets a valid_to, so history stays date-resolvable.
CREATE UNIQUE INDEX IF NOT EXISTS uq_route_one_open_permanent
    ON route_assignments (route_id)
    WHERE type = 'PERMANENT' AND status = 'ACTIVE' AND valid_to IS NULL;
CREATE INDEX IF NOT EXISTS idx_route_assignments_route ON route_assignments (route_id, valid_from);
CREATE INDEX IF NOT EXISTS idx_route_assignments_agent ON route_assignments (agent_id, status);

-- ─── Neighbouring routes (primary proximity signal; stored symmetric) ───────
CREATE TABLE IF NOT EXISTS route_neighbours (
    route_id           INTEGER NOT NULL REFERENCES routes(id),
    neighbour_route_id INTEGER NOT NULL REFERENCES routes(id),
    PRIMARY KEY (route_id, neighbour_route_id),
    CHECK (route_id <> neighbour_route_id)
);

-- ─── Per-agent per-day availability + shift ─────────────────────────────────
CREATE TABLE IF NOT EXISTS agent_day_status (
    agent_id         INTEGER NOT NULL REFERENCES collection_agents(id),
    day              DATE NOT NULL,
    status           VARCHAR(10) NOT NULL DEFAULT 'AVAILABLE'
        CHECK (status IN ('AVAILABLE', 'ABSENT')),
    source           VARCHAR(10) CHECK (source IN ('self', 'officer')),
    reason           TEXT,
    marked_by        VARCHAR(100),
    shift_started_at TIMESTAMPTZ,
    shift_ended_at   TIMESTAMPTZ,
    PRIMARY KEY (agent_id, day)
);

-- ─── Location pings (shift-only; 30-day retention enforced by a nightly job) ─
CREATE TABLE IF NOT EXISTS agent_location_pings (
    id          BIGSERIAL PRIMARY KEY,
    agent_id    INTEGER NOT NULL REFERENCES collection_agents(id),
    recorded_at TIMESTAMPTZ NOT NULL, -- device clock: when the fix was taken
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), -- server clock: when it arrived
    lat         DECIMAL(9,6) NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng         DECIMAL(9,6) NOT NULL CHECK (lng BETWEEN -180 AND 180),
    accuracy_m  DECIMAL(8,2),
    source      VARCHAR(10) NOT NULL DEFAULT 'ping'
        CHECK (source IN ('ping', 'checkin'))
);
CREATE INDEX IF NOT EXISTS idx_pings_agent_time ON agent_location_pings (agent_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_pings_recorded ON agent_location_pings (recorded_at);

-- ─── Push tokens ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS device_push_tokens (
    token      VARCHAR(200) PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id),
    platform   VARCHAR(10),
    updated_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON device_push_tokens (user_id);

-- ─── Grade lines (grading is FACTORY-SIDE ONLY) ─────────────────────────────
-- One delivery → many lines, at most one per grade. The graded total is always
-- the SUM of lines — there is no stored total to drift. tea_collection_records
-- .weight_kg keeps meaning "estate weight" (agent-entered; mismatch check input).
CREATE TABLE IF NOT EXISTS delivery_grade_lines (
    id          SERIAL PRIMARY KEY,
    delivery_id VARCHAR(20) NOT NULL REFERENCES tea_collection_records(id) ON DELETE CASCADE,
    grade       VARCHAR(10) NOT NULL CHECK (grade IN ('super', 'normal')),
    weight_kg   DECIMAL(10,2) NOT NULL CHECK (weight_kg > 0),
    graded_by   VARCHAR(100) NOT NULL,
    graded_at   TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE (delivery_id, grade)
);
CREATE INDEX IF NOT EXISTS idx_grade_lines_delivery ON delivery_grade_lines (delivery_id);

-- ─── FERTILIZER WORKFLOW ──────────────────────────────────────────
-- (created before complaints, since complaints references fertilizer_requests)

-- Extended 2026-07-27 (Fertilizer vertical slice, 2.4) to carry the web
-- portal's `FertilizerRequest` contract (owner/factory dual approval was
-- never built in the portal — it drives approval off a single `status`
-- lifecycle instead). `owner_status`/`factory_status` are kept, defaulted,
-- for the future mobile owner-approval flow; the portal reads/writes `status`.
-- `requested_by` is now nullable: the Estates module never modeled
-- `estate_employees` managers at the app layer (settlements/advances key
-- off estate_id/owner_id directly), and the portal's FERT-07 "log phoned-in
-- request" flow records against an estate, not a specific manager — same
-- "nullable because this slice doesn't populate it" reasoning as `estates`'
-- bank fields.
CREATE TABLE fertilizer_requests (
    id                SERIAL PRIMARY KEY,
    requested_by      INTEGER REFERENCES estate_employees(id), -- manager; null when logged by factory staff
    estate_id         INTEGER NOT NULL REFERENCES estates(id),
    owner_id          INTEGER NOT NULL REFERENCES tea_estate_owners(id),
    item              VARCHAR(100) NOT NULL DEFAULT 'Urea Fertilizer',
    quantity_kg       DECIMAL(10,2) NOT NULL,
    justification     TEXT,
    owner_status      VARCHAR(20) DEFAULT 'pending'
        CHECK (owner_status IN ('pending', 'approved', 'rejected')),
    factory_id        INTEGER REFERENCES factories(id),
    factory_status    VARCHAR(20) DEFAULT 'pending'
        CHECK (factory_status IN ('pending', 'approved', 'rejected')),
    origin            VARCHAR(10) NOT NULL DEFAULT 'web'
        CHECK (origin IN ('mobile', 'web')),
    status            VARCHAR(20) NOT NULL DEFAULT 'Submitted'
        CHECK (status IN ('Submitted', 'Approved', 'Partially Dispatched',
                           'Dispatched', 'Deducted', 'Rejected', 'Cancelled')),
    approved_qty_kg   DECIMAL(10,2), -- set once decided; may be < quantity_kg (partial fulfilment)
    dispatched_qty_kg DECIMAL(10,2) NOT NULL DEFAULT 0, -- running total against approved_qty_kg
    decided_by        VARCHAR(100),
    decided_on        TIMESTAMP,
    created_at        TIMESTAMP DEFAULT NOW()
);

CREATE TABLE fertilizer_dispatches (
    id                        SERIAL PRIMARY KEY,
    fertilizer_request_id     INTEGER NOT NULL UNIQUE REFERENCES fertilizer_requests(id),
    agent_id                  INTEGER NOT NULL REFERENCES collection_agents(id),
    collection_record_id      VARCHAR(20) REFERENCES tea_collection_records(id), -- dispatched together with tea collection
    dispatched_at             TIMESTAMP,
    delivered_at              TIMESTAMP,
    status                    VARCHAR(20) DEFAULT 'scheduled'
        CHECK (status IN ('scheduled', 'in_transit', 'delivered'))
);

-- fertilizer_charges used to live here, keyed 1:1 on fertilizer_request_id.
-- Redefined 2026-07-28 (Estate Owner Lifetime History slice) below, after
-- stock_movements/settlements — see that definition's comment for why.

-- Stock side (added 2.4, alongside the request workflow above). Batches are
-- FEFO-tracked (`expiry_date` drives allocation, never entry order);
-- `category` folds beneficiary items (rice) into the same batch/movement
-- model as fertilizer proper (addendum §11.25) rather than a parallel table.
CREATE TABLE fertilizer_batches (
    id               SERIAL PRIMARY KEY,
    item             VARCHAR(100) NOT NULL,
    category         VARCHAR(20) NOT NULL DEFAULT 'Fertilizer'
        CHECK (category IN ('Fertilizer', 'Beneficiary')),
    quantity_kg      DECIMAL(10,2) NOT NULL,
    unit             VARCHAR(10) NOT NULL DEFAULT 'kg'
        CHECK (unit IN ('kg', 'bags')),
    received_date    DATE NOT NULL,
    expiry_date      DATE NOT NULL,
    location         VARCHAR(100),
    supplier         VARCHAR(100),
    lot_number       VARCHAR(50),
    quality_notes    TEXT,
    discarded        BOOLEAN NOT NULL DEFAULT FALSE,
    last_updated_by  VARCHAR(100),
    last_updated_on  TIMESTAMP,
    created_at       TIMESTAMP DEFAULT NOW()
);

-- `linked_request_id` is nullable by design — ad-hoc dispatch (no approved
-- request behind it) is allowed alongside request-linked dispatch; both
-- feed the same stock ledger (resolved 2026-07-27, see PLAN.md).
CREATE TABLE stock_movements (
    id                 SERIAL PRIMARY KEY,
    batch_id           INTEGER NOT NULL REFERENCES fertilizer_batches(id),
    type               VARCHAR(10) NOT NULL
        CHECK (type IN ('Incoming', 'Outgoing', 'Write-off')),
    quantity_kg        DECIMAL(10,2) NOT NULL,
    movement_date      DATE NOT NULL DEFAULT CURRENT_DATE,
    destination        VARCHAR(100), -- Outgoing: free-text label (estate, agent, or other location)
    -- Added 2026-07-28 (Estate Owner Lifetime History slice). `destination`
    -- above is a free-text label, not a structured reference, so it can't
    -- drive billing/rollup — this is the real FK, set from linked_request_id's
    -- estate when present, or passed explicitly for an ad-hoc dispatch that's
    -- billable to an estate. Null when the dispatch isn't estate-billable
    -- (e.g. internal use) — a bare destination string is never guessed at.
    estate_id          INTEGER REFERENCES estates(id),
    linked_request_id  INTEGER REFERENCES fertilizer_requests(id),
    supplier           VARCHAR(100), -- Incoming
    -- Incoming: Rs per kg paid (Finance-Reports-Addendum §5, 2026-11-15); NULL before costs were recorded
    unit_cost          DECIMAL(10,2) CHECK (unit_cost IS NULL OR unit_cost > 0),
    -- Write-off only (Fertilizer-Delivery-Addendum §5.2, 2026-11-08)
    write_off_reason   VARCHAR(10)
        CHECK (write_off_reason IN ('expired', 'damaged', 'other')),
    notes              TEXT,
    recorded_by        VARCHAR(100),
    created_at         TIMESTAMP DEFAULT NOW(),
    CONSTRAINT stock_movements_write_off_reason_required
        CHECK (type <> 'Write-off' OR write_off_reason IS NOT NULL)
);

-- ─── COMPLAINTS ───────────────────────────────────────────────────

CREATE TABLE complaints (
    id                     SERIAL PRIMARY KEY,
    type                   VARCHAR(30) NOT NULL
        CHECK (type IN ('weight_mismatch', 'fertilizer_quality')),
    raised_by_user_id      INTEGER NOT NULL REFERENCES users(id),
    collection_record_id   VARCHAR(20) REFERENCES tea_collection_records(id),
    fertilizer_request_id  INTEGER REFERENCES fertilizer_requests(id),
    description            TEXT,
    status                 VARCHAR(20) DEFAULT 'open'
        CHECK (status IN ('open', 'acknowledged', 'resolved')),
    created_at             TIMESTAMP DEFAULT NOW()
);

-- ─── PAYMENTS ────────────────────────────────────────────────────
-- `monthly_payments` / `payment_deduction_items` predated the Estates +
-- Payments vertical slice (2026-07-26) and didn't match the web portal's
-- settlement contract (per-estate, per-period, with a transport/advance
-- breakdown) — superseded for the portal's purposes by `settlements` below.
-- Both were dropped entirely 2026-07-28 (Estate Owner Lifetime History
-- slice): unused (no entity, 0 rows), and payment_deduction_items' only
-- reason to exist was pinning down `fertilizer_charges`' old shape, which
-- this slice redefines below anyway. See Claude.md's Payment calculation
-- section.

-- `estate_advances` (EST-05/06) — money issued to an estate owner ahead of
-- settlement, deducted at the next processed run for that estate.
CREATE TABLE estate_advances (
    id          VARCHAR(20) PRIMARY KEY, -- business key, e.g. 'EADV-2026-0031'
    estate_id   INTEGER NOT NULL REFERENCES estates(id),
    estate_name VARCHAR(100) NOT NULL,
    amount      DECIMAL(12,2) NOT NULL,
    reason      TEXT NOT NULL,
    date_issued DATE NOT NULL,
    issued_by   VARCHAR(100) NOT NULL,
    status      VARCHAR(20) NOT NULL DEFAULT 'pending_deduction'
        CHECK (status IN ('pending_deduction', 'recovering', 'deducted')),
    -- repayment plan (Estate-Owner-Advances-Addendum §4): one installment a settlement period
    installment_amount DECIMAL(12,2),
    installment_months INTEGER,
    start_period       VARCHAR(30), -- e.g. 'December 2026'
    created_at  TIMESTAMP DEFAULT NOW()
);

-- `settlements` (EST-07/08) — one row per estate per period. Denormalized
-- with snapshot rate/deduction values (mirrors the portal's fixture shape)
-- rather than joined from grade_rates/fertilizer_dispatches, since neither
-- of those exist yet (ADM-01, FERT — PLAN.md Phase 2.6/2.4). Net payable =
-- gross − transport − fertilizer − advance; NO per-transaction bank charge
-- is deducted (resolved 2026-07-26: the factory is billed a separate
-- periodic platform fee instead — see Claude.md's Payment calculation
-- section). Missing-bank estates are excluded from processing, not blocked
-- from having a settlement computed (UC-054 exception).
CREATE TABLE settlements (
    id                   VARCHAR(20) PRIMARY KEY, -- business key, e.g. 'SET-2026-07-001'
    estate_id            INTEGER NOT NULL REFERENCES estates(id),
    estate_name          VARCHAR(100) NOT NULL,
    period               VARCHAR(20) NOT NULL, -- e.g. 'July 2026'
    super_kg             DECIMAL(10,2) NOT NULL DEFAULT 0,
    normal_kg            DECIMAL(10,2) NOT NULL DEFAULT 0,
    super_rate           DECIMAL(8,2) NOT NULL,
    normal_rate          DECIMAL(8,2) NOT NULL,
    transport_cost       DECIMAL(10,2) NOT NULL DEFAULT 0,
    fertilizer_deduction DECIMAL(10,2) NOT NULL DEFAULT 0,
    advance_deduction    DECIMAL(10,2) NOT NULL DEFAULT 0,
    status               VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processed')),
    self_delivery        BOOLEAN NOT NULL DEFAULT FALSE,
    missing_bank         BOOLEAN NOT NULL DEFAULT FALSE,
    processed_by         VARCHAR(100),
    processed_on         TIMESTAMP,
    created_at           TIMESTAMP DEFAULT NOW()
);

-- Which settlement recovered how much of an estate advance (Estate-Owner-Advances-Addendum §3).
-- remaining = estate_advances.amount − Σ amount — the shared estate-advance-balance.ts rule.
-- kind 'settlement' = one settlement period (planned vs deducted — a short period shows its
-- carry-forward); 'cash' / 'bank' = an early repayment recorded by an officer (settlement_id null).
CREATE TABLE estate_advance_recoveries (
    id             SERIAL PRIMARY KEY,
    advance_id     VARCHAR(20) NOT NULL REFERENCES estate_advances(id),
    settlement_id  VARCHAR(20) REFERENCES settlements(id),
    kind           VARCHAR(12) NOT NULL DEFAULT 'settlement'
        CHECK (kind IN ('settlement', 'cash', 'bank')),
    period         VARCHAR(30),
    planned_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
    amount         DECIMAL(12,2) NOT NULL CHECK (amount >= 0),
    status         VARCHAR(10) NOT NULL DEFAULT 'recovered'
        CHECK (status IN ('reserved', 'recovered')),
    reference      VARCHAR(100),
    paid_on        DATE,
    recorded_by    VARCHAR(100),
    recovered_at   TIMESTAMP NOT NULL,
    created_at     TIMESTAMP DEFAULT NOW(),
    UNIQUE (advance_id, settlement_id)
);
CREATE INDEX estate_advance_recoveries_advance_idx ON estate_advance_recoveries (advance_id);

-- A plan change on an estate advance — approved by someone other than the requester.
CREATE TABLE estate_advance_reschedules (
    id                   SERIAL PRIMARY KEY,
    advance_id           VARCHAR(20) NOT NULL REFERENCES estate_advances(id) ON DELETE CASCADE,
    installment_amount   DECIMAL(12,2) NOT NULL CHECK (installment_amount > 0),
    start_period         VARCHAR(30) NOT NULL,
    note                 TEXT NOT NULL,
    status               VARCHAR(10) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
    requested_by_user_id INTEGER REFERENCES users(id),
    requested_by_name    VARCHAR(100),
    decided_by           VARCHAR(100),
    decided_on           TIMESTAMP,
    decision_reason      TEXT,
    created_at           TIMESTAMP DEFAULT NOW()
);
CREATE INDEX idx_estate_advance_reschedules_advance ON estate_advance_reschedules(advance_id);

-- Redefined 2026-07-28 (Estate Owner Lifetime History slice). The original
-- shape (one row per fertilizer_request_id, UNIQUE) couldn't hold an ad-hoc
-- dispatch (no request behind it) or the repeated partial dispatches one
-- approved request legitimately produces (Approved → Partially Dispatched →
-- Dispatched, each a separate stock_movements row). This table was never
-- modeled by the Fertilizer module (no entity, no rows) so redefining it is
-- safe. One row per *dispatch event* now: estate_id is EST-10's Outstanding
-- figure's source (Σ total_charge − Σ recovered-via-settlement); settlement_id
-- is set when a settlement's fertilizer_deduction recovers it (no FK — the
-- settlement/fertilizer modules don't cross-reference tables at the DB level
-- elsewhere either, e.g. settlements.fertilizer_deduction is a plain decimal).
CREATE TABLE fertilizer_charges (
    id                     SERIAL PRIMARY KEY,
    stock_movement_id      INTEGER NOT NULL UNIQUE REFERENCES stock_movements(id),
    estate_id              INTEGER REFERENCES estates(id), -- null: not billable to an estate
    fertilizer_request_id  INTEGER REFERENCES fertilizer_requests(id), -- null: ad-hoc dispatch
    rate_per_kg            DECIMAL(8,2) NOT NULL,
    quantity_kg            DECIMAL(10,2) NOT NULL,
    total_charge           DECIMAL(10,2) NOT NULL,
    settlement_id          VARCHAR(20), -- set once recovered at a settlement; null = outstanding
    calculated_at          TIMESTAMP DEFAULT NOW()
);

-- ─── EMPLOYEES + PAYROLL ─────────────────────────────────────────
-- `employees` (EMP-01..14) is the HR roster shown in the web portal — a new,
-- separate table from `factory_employees` above. `factory_employees` remains
-- the auth/permission subtype table backing the 3 factory login roles
-- (Administrator/Officer/Manager); `employees` is the broader HR record set
-- (Machine Operators, Drivers, etc.), most of which have no login at all
-- (`user_id` nullable). The two are intentionally unrelated at the DB level.
CREATE TABLE employees (
    id               SERIAL PRIMARY KEY,
    user_id          INTEGER UNIQUE REFERENCES users(id), -- null: HR record only, no login
    name             VARCHAR(100) NOT NULL,
    nic              VARCHAR(20) UNIQUE NOT NULL,
    dob              DATE,
    contact          VARCHAR(20),
    address          TEXT,
    role             VARCHAR(50) NOT NULL, -- free-text job title, not the factory_employees role enum
    department       VARCHAR(50),
    hire_date        DATE,
    employment_type  VARCHAR(20) NOT NULL DEFAULT 'Permanent'
        CHECK (employment_type IN ('Permanent', 'Contract', 'Casual')),
    status           VARCHAR(20) NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Suspended', 'Inactive')),
    bank_name        VARCHAR(100),
    bank_branch      VARCHAR(100),
    bank_account     VARCHAR(50),
    -- Payroll filters (2026-11-01): how the employee is paid. Cash-paid employees never count
    -- as "No bank details" and never block processing.
    payment_method   VARCHAR(10) NOT NULL DEFAULT 'bank'
        CHECK (payment_method IN ('bank', 'cash')),
    -- Installments (2026-11-02): when the employee left — their final payroll month
    deactivated_on   DATE,
    -- Attendance-Leave-Addendum: office staff (Shop & Office Act) vs factory workers (Wages Board)
    category         VARCHAR(10) NOT NULL DEFAULT 'factory' CHECK (category IN ('factory', 'office')),
    day_rate         DECIMAL(8,2) NOT NULL DEFAULT 0,
    day_ot_rate      DECIMAL(8,2) NOT NULL DEFAULT 0,
    night_rate       DECIMAL(8,2) NOT NULL DEFAULT 0,
    night_ot_rate    DECIMAL(8,2) NOT NULL DEFAULT 0,
    has_login        BOOLEAN NOT NULL DEFAULT FALSE,
    last_updated_by  VARCHAR(100),
    last_updated_on  TIMESTAMP,
    created_at       TIMESTAMP DEFAULT NOW()
);

-- A Tea Collecting Agent IS an employee (job title = 'Tea Collecting Agent', see
-- backend/src/employees/employee-roles.ts). collection_agents stays dispatch's identity
-- (route assignments, pings and day status key on it) and links to the HR record, which is the
-- source of truth for who is an agent and whether they are active. (2026-10-10)
ALTER TABLE collection_agents
    ADD COLUMN hr_employee_id INTEGER UNIQUE REFERENCES employees(id);

-- One row per employee per day; upserted on re-marking. Hours feed payroll
-- generation (shift-based: Day/Day-OT/Night/Night-OT, per Claude.md).
CREATE TABLE employee_attendance (
    id             SERIAL PRIMARY KEY,
    employee_id    INTEGER NOT NULL REFERENCES employees(id),
    date           DATE NOT NULL,
    status         VARCHAR(20) NOT NULL
        CHECK (status IN ('Present', 'Absent', 'Leave', 'Half-day', 'Short leave')),
    day_hours      DECIMAL(5,2) NOT NULL DEFAULT 0,
    day_ot_hours   DECIMAL(5,2) NOT NULL DEFAULT 0,
    night_hours    DECIMAL(5,2) NOT NULL DEFAULT 0,
    night_ot_hours DECIMAL(5,2) NOT NULL DEFAULT 0,
    marked_by      VARCHAR(100),
    -- Attendance-Leave-Addendum Phase 1
    half             VARCHAR(2) CHECK (half IS NULL OR half IN ('AM', 'PM')),
    short_out        TIME,
    short_back       TIME,
    holiday_worked   BOOLEAN NOT NULL DEFAULT FALSE,   -- worked on a non-working day (payroll flag)
    leave_request_id INTEGER,
    marked_at        TIMESTAMPTZ,
    edit_reason      TEXT,                              -- an older-day edit (Manager)
    source           VARCHAR(10) NOT NULL DEFAULT 'portal'
        CHECK (source IN ('portal', 'dispatch', 'app', 'leave', 'holiday')),
    created_at     TIMESTAMP DEFAULT NOW(),
    UNIQUE (employee_id, date)
);

-- Employee-requested salary advance (EMP-09/10). `deducted` tracks whether an
-- Approved advance has already been applied to a processed payroll run,
-- separate from the approval-workflow `status`.
CREATE TABLE salary_advances (
    id             VARCHAR(20) PRIMARY KEY, -- business key, e.g. 'EMP-ADV-0231'
    employee_id    INTEGER NOT NULL REFERENCES employees(id),
    employee_name  VARCHAR(100) NOT NULL,
    amount         DECIMAL(12,2) NOT NULL,
    reason         TEXT NOT NULL,
    date_requested DATE NOT NULL,
    status         VARCHAR(20) NOT NULL DEFAULT 'Pending'
        CHECK (status IN ('Pending', 'Approved', 'Rejected')),
    deducted       BOOLEAN NOT NULL DEFAULT FALSE,
    decided_by     VARCHAR(100),
    decided_on     TIMESTAMP,
    -- Salary advances (2026-11-01): the reason given with the decision (required to reject);
    -- payroll_period = the payroll month whose row deducts it (reserved at Generate, so it is
    -- counted once); recovered_period = the month it was recovered (stamped at Process).
    decision_reason  TEXT,
    payroll_period   VARCHAR(30),
    recovered_period VARCHAR(30),
    -- Installments (2026-11-02): the repayment plan (one deduction = installment = amount, 1 month),
    -- the first payroll month, who requested it (no self-approval), and the approver's note when
    -- they changed the plan.
    installment_amount   DECIMAL(12,2),
    installment_months   INTEGER CHECK (installment_months IS NULL OR installment_months >= 1),
    start_period         VARCHAR(30),
    requested_by_user_id INTEGER REFERENCES users(id),
    requested_by_name    VARCHAR(100),
    plan_change_note     TEXT,
    created_at     TIMESTAMP DEFAULT NOW()
);

-- One row per employee per period, generated by aggregating
-- `employee_attendance` × the employee's rates (snapshotted here so a later
-- rate change never retroactively alters a past run — same principle as
-- effective-dated grade rates). NO per-transaction bank charge is deducted
-- (same resolved rule as Estates settlements). Missing-bank employees are
-- excluded from processing, not blocked from having a run generated.
CREATE TABLE payroll_runs (
    id                 VARCHAR(20) PRIMARY KEY, -- business key, e.g. 'PR-0001'
    employee_id        INTEGER NOT NULL REFERENCES employees(id),
    employee_name      VARCHAR(100) NOT NULL,
    period             VARCHAR(20) NOT NULL, -- e.g. 'July 2026'
    day_hours          DECIMAL(6,2) NOT NULL DEFAULT 0,
    day_ot_hours       DECIMAL(6,2) NOT NULL DEFAULT 0,
    night_hours        DECIMAL(6,2) NOT NULL DEFAULT 0,
    night_ot_hours     DECIMAL(6,2) NOT NULL DEFAULT 0,
    day_rate           DECIMAL(8,2) NOT NULL DEFAULT 0,
    day_ot_rate        DECIMAL(8,2) NOT NULL DEFAULT 0,
    night_rate         DECIMAL(8,2) NOT NULL DEFAULT 0,
    night_ot_rate      DECIMAL(8,2) NOT NULL DEFAULT 0,
    gross              DECIMAL(12,2) NOT NULL DEFAULT 0,
    deductions_advances DECIMAL(12,2) NOT NULL DEFAULT 0,
    deductions_other   DECIMAL(12,2) NOT NULL DEFAULT 0,
    status             VARCHAR(20) NOT NULL DEFAULT 'Pending'
        CHECK (status IN ('Pending', 'Processed')),
    missing_bank       BOOLEAN NOT NULL DEFAULT FALSE,
    processed_by       VARCHAR(100),
    processed_on       TIMESTAMP,
    -- Payroll filters (2026-11-01): a bank-paid row with no bank details left out of a run, with
    -- the officer's required reason. The row stays Pending; a later run picks it up once fixed.
    excluded_reason    TEXT,
    excluded_by        VARCHAR(100),
    excluded_on        TIMESTAMP,
    -- Installments (2026-11-02): the leaving month's payroll — the whole advance balance is due
    is_final           BOOLEAN NOT NULL DEFAULT FALSE,
    created_at         TIMESTAMP DEFAULT NOW(),
    UNIQUE (employee_id, period)
);

-- Advance recoveries (2026-11-02): one row per advance per payroll month (and one per cash
-- repayment). A payroll month's row is RESERVED at Generate (amount = what that month deducts,
-- planned = what it meant to deduct; the difference is carried forward) and RECOVERED at Process.
-- Remaining balance = approved amount − Σ recovered (advance-balance.ts).
CREATE TABLE advance_recoveries (
    id             SERIAL PRIMARY KEY,
    advance_id     VARCHAR(20) NOT NULL REFERENCES salary_advances(id) ON DELETE CASCADE,
    kind           VARCHAR(10) NOT NULL DEFAULT 'payroll' CHECK (kind IN ('payroll', 'cash')),
    period         VARCHAR(30),            -- payroll month ('August 2026'); null for cash
    payroll_run_id VARCHAR(20) REFERENCES payroll_runs(id) ON DELETE SET NULL,
    status         VARCHAR(10) NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'recovered')),
    planned_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
    amount         DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
    reference      VARCHAR(100),           -- cash repayment receipt / reference
    paid_on        DATE,                   -- cash repayment date
    recorded_by    VARCHAR(100),
    created_at     TIMESTAMP DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_advance_recoveries_month ON advance_recoveries(advance_id, period) WHERE kind = 'payroll';

-- A change to an approved plan (new installment / start month): needs approval by someone other
-- than the requester; processed months are never changed (they're recovery rows).
CREATE TABLE advance_reschedules (
    id                   SERIAL PRIMARY KEY,
    advance_id           VARCHAR(20) NOT NULL REFERENCES salary_advances(id) ON DELETE CASCADE,
    installment_amount   DECIMAL(12,2) NOT NULL CHECK (installment_amount > 0),
    start_period         VARCHAR(30) NOT NULL,
    note                 TEXT NOT NULL,
    status               VARCHAR(10) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
    requested_by_user_id INTEGER REFERENCES users(id),
    requested_by_name    VARCHAR(100),
    decided_by           VARCHAR(100),
    decided_on           TIMESTAMP,
    decision_reason      TEXT,
    created_at           TIMESTAMP DEFAULT NOW()
);

-- ─── REPORTS ──────────────────────────────────────────────────────
-- Added 2026-07-27 (Reports vertical slice, 2.5). Only holds the *manual*
-- daily operational expenses (RPT-04: utilities/maintenance/misc) that no
-- other workflow generates — the §8.1.6 gap the reports doc flagged. The
-- Payroll/Fertilizer/Transport expense lines RPT-03 also shows are DERIVED
-- at query time from `payroll_runs`/`settlements`, never duplicated here.
-- Finance-Reports-Addendum §6 (2026-11-15): the category list is data, editable by the
-- Administrator; an inactive category stays on the entries that used it.
CREATE TABLE expense_categories (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(60) NOT NULL UNIQUE,
    active      BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    updated_by  VARCHAR(100),
    updated_at  TIMESTAMP,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

INSERT INTO expense_categories (name, sort_order, active) VALUES
    ('Firewood / dryer fuel', 1, TRUE),
    ('Electricity',           2, TRUE),
    ('Water',                 3, TRUE),
    ('Vehicle fuel',          4, TRUE),
    ('Vehicle repairs',       5, TRUE),
    ('Machinery maintenance', 6, TRUE),
    ('Packaging',             7, TRUE),
    ('Office & admin',        8, TRUE),
    ('Miscellaneous',         9, TRUE),
    ('Utilities',            99, FALSE);

CREATE TABLE expense_entries (
    id                 VARCHAR(20) PRIMARY KEY, -- business key, e.g. 'EXP-2026-0001' (expense_entry_seq)
    category_id        INTEGER NOT NULL REFERENCES expense_categories(id),
    description        VARCHAR(200) NOT NULL,
    amount             DECIMAL(12,2) NOT NULL,
    entry_date         DATE NOT NULL,
    paid_via           VARCHAR(4) CHECK (paid_via IN ('cash', 'bank')), -- NULL on entries made before 2026-11-15
    entered_by         VARCHAR(100) NOT NULL,
    created_by_user_id INTEGER REFERENCES users(id),
    updated_by         VARCHAR(100),
    updated_at         TIMESTAMP,
    edit_reason        TEXT, -- the reason given for the latest change made after the edit window
    created_at         TIMESTAMP DEFAULT NOW()
);

CREATE SEQUENCE expense_entry_seq;

-- one receipt per entry, stored in the database until file storage (Cloudinary) lands
CREATE TABLE expense_receipts (
    entry_id     VARCHAR(20) PRIMARY KEY REFERENCES expense_entries(id) ON DELETE CASCADE,
    file_name    VARCHAR(200) NOT NULL,
    mime_type    VARCHAR(100) NOT NULL,
    size_bytes   INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2097152),
    data         BYTEA NOT NULL,
    uploaded_by  VARCHAR(100) NOT NULL,
    uploaded_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ─── ADMINISTRATION ───────────────────────────────────────────────
-- Added 2026-07-28 (Administration vertical slice, 2.6). The four Phase 0
-- tables the admin module makes server-driven: effective-dated grade rates
-- (ADM-01), the editable permission matrix (ADM-02), key/value system config
-- (ADM-03) and the append-only audit trail every module writes to (ADM-04).

-- ADM-01 — grade rates are VERSIONED by effective date. Settlements snapshot
-- the rate onto each row at settlement time, so past settlements never
-- recalculate when a new version is added here; the newest effective_date is
-- "current".
CREATE TABLE grade_rates (
    id             VARCHAR(20) PRIMARY KEY, -- business key, e.g. 'GR-2026-0001'
    super_rate     DECIMAL(8,2) NOT NULL,
    normal_rate    DECIMAL(8,2) NOT NULL,
    effective_date DATE NOT NULL,
    set_by         VARCHAR(100) NOT NULL,
    created_at     TIMESTAMP DEFAULT NOW(),
    -- Administration-Addendum §3: why the rates changed; a scheduled version can be cancelled
    -- before it starts (kept, never deleted)
    reason         TEXT,
    cancelled_at   TIMESTAMP,
    cancelled_by   VARCHAR(100),
    cancel_reason  TEXT
);
-- one LIVE version per date; versions are never edited (Grade-Rates-Addendum)
CREATE UNIQUE INDEX grade_rates_live_effective_key ON grade_rates (effective_date) WHERE cancelled_at IS NULL;

-- Administration-Addendum §4 (2026-11-15): transport rates, effective-dated like grade rates.
-- Nothing calculates with them until the factory confirms the basis (per km / per kg).
CREATE TABLE transport_rates (
    id               SERIAL PRIMARY KEY,
    effective_date   DATE NOT NULL,
    basis            VARCHAR(11) NOT NULL CHECK (basis IN ('per_km', 'per_kg', 'fixed_month')),
    rate             DECIMAL(10,2) NOT NULL CHECK (rate >= 0),
    minimum_charge   DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (minimum_charge >= 0),
    basis_confirmed  BOOLEAN NOT NULL DEFAULT FALSE,
    -- the seeded 42/km row: kept in history, never applied (basis never confirmed)
    never_applied    BOOLEAN NOT NULL DEFAULT FALSE,
    reason           TEXT,
    set_by           VARCHAR(100) NOT NULL,
    created_at       TIMESTAMP NOT NULL DEFAULT NOW(),
    cancelled_at     TIMESTAMP,
    cancelled_by     VARCHAR(100),
    cancel_reason    TEXT
);
CREATE UNIQUE INDEX transport_rates_live_effective_key ON transport_rates (effective_date) WHERE cancelled_at IS NULL;
INSERT INTO transport_rates (effective_date, basis, rate, minimum_charge, basis_confirmed, never_applied,
                             reason, set_by, cancelled_at, cancelled_by, cancel_reason)
VALUES (DATE '2019-01-01', 'per_km', 42, 500, FALSE, TRUE,
        'Values the Transport tab showed before rates were versioned (never saved); basis not confirmed',
        'migration', NOW(), 'migration', 'Never applied — the basis was never confirmed');

-- ADM-02 — the data-driven permission matrix. One row per (role, module).
-- Seeded from the portal's DEFAULT_PERMISSIONS; the backend is now the source
-- of truth and the client constant is only a fallback default.
CREATE TABLE role_permissions (
    role   VARCHAR(20) NOT NULL
        CHECK (role IN ('Administrator', 'Officer', 'Manager', 'ReceivingOfficer')),
    module VARCHAR(30) NOT NULL,
    level  VARCHAR(10) NOT NULL
        CHECK (level IN ('none', 'view', 'edit', 'approve')),
    PRIMARY KEY (role, module)
);

-- ADM-03 — system-level configuration as key/value JSON (notification toggles,
-- session/security). One row per setting key.
CREATE TABLE system_settings (
    key        VARCHAR(60) PRIMARY KEY,
    value      JSONB NOT NULL,
    updated_by VARCHAR(100),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- ADM-04 — append-only audit trail. A shared AuditService writes one row per
-- mutation across every module; the log is read-only in the portal.
CREATE TABLE audit_logs (
    id          VARCHAR(20) PRIMARY KEY, -- business key, e.g. 'AUD-00001'
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    user_id     INTEGER REFERENCES users(id),
    user_name   VARCHAR(100) NOT NULL,
    role        VARCHAR(20) NOT NULL,
    action      VARCHAR(200) NOT NULL,
    module      VARCHAR(40) NOT NULL,
    record      VARCHAR(120),
    record_href VARCHAR(200),
    details     TEXT
);

-- ─── NOTIFICATIONS ────────────────────────────────────────────────

CREATE TABLE notifications (
    id             SERIAL PRIMARY KEY,
    user_id        INTEGER NOT NULL REFERENCES users(id),
    type           VARCHAR(50) NOT NULL
        CHECK (type IN ('delivery_confirmation', 'otp', 'complaint',
                         'fertilizer_approval', 'payment_update',
                         'collection_complete', 'no_agents',
                         'cover_request', 'cover_response', 'missed_checkin',
                         'route_reassigned', 'exception_request',
                         'delivery_graded', 'grade_correction')),
    title          VARCHAR(150),
    body           TEXT,
    is_read        BOOLEAN DEFAULT FALSE,
    reference_id   INTEGER, -- generic FK to relevant record
    reference_type VARCHAR(50), -- e.g. tea_collection_records, fertilizer_requests
    created_at     TIMESTAMP DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════════════
-- Indexes for common lookups
-- ════════════════════════════════════════════════════════════════

CREATE INDEX idx_estates_owner ON estates(owner_id);
CREATE INDEX idx_estate_employees_estate ON estate_employees(estate_id);
CREATE INDEX idx_daily_plucking_employee ON daily_plucking_records(employee_id);
CREATE INDEX idx_daily_plucking_date ON daily_plucking_records(date);
CREATE INDEX idx_collection_records_estate ON tea_collection_records(estate_id);
CREATE INDEX idx_collection_records_status ON tea_collection_records(status);
CREATE INDEX idx_fertilizer_requests_estate ON fertilizer_requests(estate_id);
CREATE INDEX idx_notifications_user ON notifications(user_id);
CREATE INDEX idx_notifications_is_read ON notifications(is_read);
CREATE INDEX idx_estate_documents_estate ON estate_documents(estate_id);
CREATE INDEX idx_estate_advances_estate ON estate_advances(estate_id);
CREATE INDEX idx_settlements_estate ON settlements(estate_id);
CREATE INDEX idx_settlements_status ON settlements(status);
CREATE INDEX idx_employee_attendance_employee ON employee_attendance(employee_id);
CREATE INDEX idx_employee_attendance_date ON employee_attendance(date);
CREATE INDEX idx_salary_advances_employee ON salary_advances(employee_id);
CREATE INDEX idx_advance_recoveries_advance ON advance_recoveries(advance_id);
CREATE INDEX idx_advance_reschedules_advance ON advance_reschedules(advance_id);
CREATE INDEX idx_payroll_runs_employee ON payroll_runs(employee_id);
CREATE INDEX idx_payroll_runs_status ON payroll_runs(status);
CREATE INDEX idx_expense_entries_date ON expense_entries(entry_date);
CREATE INDEX idx_expense_entries_category ON expense_entries(category_id);
CREATE INDEX idx_fertilizer_requests_status ON fertilizer_requests(status);
CREATE INDEX idx_fertilizer_batches_item ON fertilizer_batches(item);
CREATE INDEX idx_stock_movements_batch ON stock_movements(batch_id);
CREATE INDEX idx_grade_rates_effective ON grade_rates(effective_date DESC);
CREATE INDEX idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_logs_module ON audit_logs(module);
CREATE INDEX idx_audit_logs_user ON audit_logs(user_name);
CREATE INDEX idx_stock_movements_estate ON stock_movements(estate_id);
CREATE INDEX idx_fertilizer_charges_estate ON fertilizer_charges(estate_id);
CREATE INDEX idx_fertilizer_charges_settlement ON fertilizer_charges(settlement_id);

-- ════════════════════════════════════════════════════════════════
-- Grading corrections (mirrors migrations/2026-10-16-grading-corrections.sql)
-- Spec: docs/specs/Collection-Grading-Corrections-Addendum.md
-- ════════════════════════════════════════════════════════════════


-- ─── Delivery lifecycle columns ─────────────────────────────────────────────
-- graded_at   when the factory first saved the grading
-- locked_at   graded_at + the correction window AS IT WAS WHEN GRADED (a snapshot — never
--             recomputed from the current setting). NULL on a confirmed row = legacy = locked.
-- finalized_at set when the officer clicks Finalize (locked_at is pulled forward to it)
-- settlement_id the processed settlement that paid this delivery (set at process time)
ALTER TABLE tea_collection_records
    ADD COLUMN IF NOT EXISTS graded_at     TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS locked_at     TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS finalized_at  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS settlement_id VARCHAR(20) REFERENCES settlements(id);

CREATE INDEX IF NOT EXISTS idx_collection_records_settlement ON tea_collection_records(settlement_id);

-- ─── Signed adjustments carried into a settlement ───────────────────────────
ALTER TABLE settlements
    ADD COLUMN IF NOT EXISTS adjustment_amount DECIMAL(12,2) NOT NULL DEFAULT 0;

-- ─── Grade-line revisions (append-only history) ─────────────────────────────
CREATE TABLE IF NOT EXISTS delivery_grade_revisions (
    id          SERIAL PRIMARY KEY,
    delivery_id VARCHAR(20) NOT NULL REFERENCES tea_collection_records(id) ON DELETE CASCADE,
    revision_no INTEGER NOT NULL,
    kind        VARCHAR(20) NOT NULL CHECK (kind IN ('initial', 'open_edit', 'correction')),
    lines       JSONB NOT NULL,                 -- [{grade:'Super', weightKg: 32}, …]
    total_kg    DECIMAL(10,2) NOT NULL,
    reason      TEXT,
    changed_by  VARCHAR(100) NOT NULL,
    changed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    approved_by VARCHAR(100),
    approved_at TIMESTAMPTZ,
    request_id  INTEGER,
    UNIQUE (delivery_id, revision_no)
);
CREATE INDEX IF NOT EXISTS idx_grade_revisions_delivery ON delivery_grade_revisions(delivery_id);

-- ─── Correction requests (LOCKED / SETTLED deliveries) ──────────────────────
CREATE TABLE IF NOT EXISTS grade_correction_requests (
    id            SERIAL PRIMARY KEY,
    delivery_id   VARCHAR(20) NOT NULL REFERENCES tea_collection_records(id) ON DELETE CASCADE,
    lines         JSONB NOT NULL,               -- proposed lines
    reason        TEXT NOT NULL,
    status        VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    requested_by  VARCHAR(100) NOT NULL,
    requested_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_by    VARCHAR(100),
    decided_at    TIMESTAMPTZ,
    decision_note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_correction_one_pending
    ON grade_correction_requests(delivery_id) WHERE status = 'pending';

-- ─── Settlement adjustments (a signed difference, never a rewrite of the past) ─
CREATE TABLE IF NOT EXISTS settlement_adjustments (
    id                    SERIAL PRIMARY KEY,
    estate_id             INTEGER NOT NULL REFERENCES estates(id),
    delivery_id           VARCHAR(20) NOT NULL REFERENCES tea_collection_records(id),
    request_id            INTEGER NOT NULL REFERENCES grade_correction_requests(id),
    origin_settlement_id  VARCHAR(20) NOT NULL REFERENCES settlements(id),
    super_kg_delta        DECIMAL(10,2) NOT NULL,
    normal_kg_delta       DECIMAL(10,2) NOT NULL,
    super_rate            DECIMAL(8,2) NOT NULL,   -- snapshotted from the paying settlement
    normal_rate           DECIMAL(8,2) NOT NULL,
    amount_rs             DECIMAL(12,2) NOT NULL,  -- signed
    status                VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied')),
    applied_settlement_id VARCHAR(20) REFERENCES settlements(id),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (request_id)
);
CREATE INDEX IF NOT EXISTS idx_adjustments_estate_status ON settlement_adjustments(estate_id, status);

-- ─── Owner notification outbox ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS grading_notifications (
    id          SERIAL PRIMARY KEY,
    delivery_id VARCHAR(20) NOT NULL REFERENCES tea_collection_records(id) ON DELETE CASCADE,
    kind        VARCHAR(12) NOT NULL CHECK (kind IN ('graded', 'correction')),
    status      VARCHAR(10) NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled')),
    send_after  TIMESTAMPTZ NOT NULL,
    attempts    INTEGER NOT NULL DEFAULT 0,
    last_error  TEXT,
    sent_at     TIMESTAMPTZ,
    payload     JSONB,                          -- correction: {old:[…], new:[…], reason}
    dedupe_key  VARCHAR(80) NOT NULL UNIQUE,    -- 'graded:<delivery>' / 'correction:<request>'
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_grading_notifications_due ON grading_notifications(status, send_after);

-- Idempotent in-app rows: a retry after a crash can never store the same notification twice.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(80);
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_dedupe ON notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;

-- ════════════════════════════════════════════════════════════════
-- Route schedule (mirrors migrations/2026-10-22-route-schedule.sql)
-- Spec: docs/specs/Route-Schedule-Addendum.md. Routes run on set weekdays plus
-- one-date overrides, not daily. Fresh databases have no routes yet, so the
-- migration's all-weekdays backfill is done by the seed instead.
-- ════════════════════════════════════════════════════════════════

-- Weekly pattern: one row per (route, weekday); 0 = Sunday … 6 = Saturday
CREATE TABLE IF NOT EXISTS route_schedule_weekdays (
    route_id INTEGER  NOT NULL REFERENCES routes(id),
    weekday  SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    PRIMARY KEY (route_id, weekday)
);

-- One-date exceptions. A move = CANCEL(old) + ADD(new) sharing move_group
CREATE TABLE IF NOT EXISTS route_schedule_overrides (
    id         SERIAL PRIMARY KEY,
    route_id   INTEGER NOT NULL REFERENCES routes(id),
    date       DATE NOT NULL,
    kind       VARCHAR(6) NOT NULL CHECK (kind IN ('ADD', 'CANCEL')),
    reason     TEXT NOT NULL,
    move_group UUID,
    created_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (route_id, date)
);
CREATE INDEX IF NOT EXISTS idx_route_overrides_route_date ON route_schedule_overrides (route_id, date);

-- ════════════════════════════════════════════════════════════════
-- Fertilizer delivery (mirrors migrations/2026-10-22-fertilizer-delivery.sql, minus the
-- legacy-row mapping/backfill a fresh database doesn't need).
-- Spec: docs/specs/Fertilizer-Delivery-Addendum.md
-- ════════════════════════════════════════════════════════════════


-- ─── Requests: new lifecycle + the columns the flow needs ──────────────────
ALTER TABLE fertilizer_requests
    ADD COLUMN IF NOT EXISTS order_ref          VARCHAR(30),
    ADD COLUMN IF NOT EXISTS route_id           INTEGER REFERENCES routes(id),
    ADD COLUMN IF NOT EXISTS payment_method     VARCHAR(10) NOT NULL DEFAULT 'deduct',
    ADD COLUMN IF NOT EXISTS decision_reason    TEXT,
    ADD COLUMN IF NOT EXISTS rate_per_kg        DECIMAL(8,2),
    ADD COLUMN IF NOT EXISTS price_id           INTEGER,
    ADD COLUMN IF NOT EXISTS delivered_qty_kg   DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cycle_failures     INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS manager_decided_by VARCHAR(100),
    ADD COLUMN IF NOT EXISTS manager_decided_on TIMESTAMP,
    ADD COLUMN IF NOT EXISTS updated_at         TIMESTAMP DEFAULT NOW();

ALTER TABLE fertilizer_requests DROP CONSTRAINT IF EXISTS fertilizer_requests_payment_method_check;
ALTER TABLE fertilizer_requests ADD CONSTRAINT fertilizer_requests_payment_method_check
    CHECK (payment_method IN ('deduct', 'cash', 'bank'));

ALTER TABLE fertilizer_requests DROP CONSTRAINT IF EXISTS fertilizer_requests_status_check;
-- "Awaiting manager approval" is 25 characters; the column was VARCHAR(20).
ALTER TABLE fertilizer_requests ALTER COLUMN status TYPE VARCHAR(30);
ALTER TABLE fertilizer_requests ALTER COLUMN status SET DEFAULT 'Requested';
ALTER TABLE fertilizer_requests ADD CONSTRAINT fertilizer_requests_status_check
    CHECK (status IN ('Requested', 'Awaiting manager approval', 'Approved', 'Partially approved',
                      'Rejected', 'Ready for dispatch', 'Picked up', 'Out for delivery',
                      'Partially delivered', 'Delivered', 'Failed', 'Returned to factory',
                      'Rescheduled', 'Needs review', 'Cancelled'));

CREATE INDEX IF NOT EXISTS idx_fertilizer_requests_order ON fertilizer_requests(order_ref);

-- ─── Item prices (effective-dated; the rate is SNAPSHOTTED onto a request) ──
CREATE TABLE IF NOT EXISTS fertilizer_item_prices (
    id             SERIAL PRIMARY KEY,
    item           VARCHAR(100) NOT NULL,
    rate_per_kg    DECIMAL(8,2) NOT NULL CHECK (rate_per_kg >= 0), -- the per-kg price a request snapshots
    effective_date DATE NOT NULL,
    set_by         VARCHAR(100) NOT NULL,
    created_at     TIMESTAMP DEFAULT NOW(),
    -- Administration-Addendum §5 (2026-11-15): priced per kg or per bag of bag_size_kg
    unit           VARCHAR(3) NOT NULL DEFAULT 'kg' CHECK (unit IN ('kg', 'bag')),
    bag_size_kg    DECIMAL(8,2) CHECK (bag_size_kg IS NULL OR bag_size_kg > 0),
    price_per_unit DECIMAL(10,2) NOT NULL,
    reason         TEXT,
    cancelled_at   TIMESTAMP,
    cancelled_by   VARCHAR(100),
    cancel_reason  TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS fertilizer_item_prices_live_key
    ON fertilizer_item_prices (item, effective_date) WHERE cancelled_at IS NULL;

-- ─── FEFO allocations: which batch's stock is promised to which request ─────
-- Committed = Σ qty_kg of ACTIVE rows. 'picked' = handed to an agent (left on-hand);
-- 'released' = given back to general stock (cancel / reject / owner refused).
CREATE TABLE IF NOT EXISTS fertilizer_allocations (
    id         SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES fertilizer_requests(id),
    batch_id   INTEGER NOT NULL REFERENCES fertilizer_batches(id),
    qty_kg     DECIMAL(10,2) NOT NULL CHECK (qty_kg > 0),
    state      VARCHAR(10) NOT NULL DEFAULT 'active'
        CHECK (state IN ('active', 'picked', 'released')),
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fert_alloc_request ON fertilizer_allocations(request_id);
CREATE INDEX IF NOT EXISTS idx_fert_alloc_batch_state ON fertilizer_allocations(batch_id, state);

-- ─── Delivery attempts: the fertilizer flag on a route stop (one row per attempt) ──
CREATE TABLE IF NOT EXISTS fertilizer_deliveries (
    id                 SERIAL PRIMARY KEY,
    request_id         INTEGER NOT NULL REFERENCES fertilizer_requests(id),
    attempt_no         INTEGER NOT NULL,
    estate_id          INTEGER NOT NULL REFERENCES estates(id),
    route_id           INTEGER NOT NULL REFERENCES routes(id),
    scheduled_date     DATE NOT NULL,
    -- pickup: the officer's handover moves the stock; the agent's confirmation is evidence
    pickup_agent_id    INTEGER REFERENCES collection_agents(id),
    handover_qty_kg    DECIMAL(10,2),
    handover_by        VARCHAR(100),
    handover_at        TIMESTAMPTZ,
    agent_confirm_qty_kg DECIMAL(10,2),
    agent_confirmed_at TIMESTAMPTZ,                 -- device time
    pickup_mismatch    BOOLEAN NOT NULL DEFAULT FALSE,
    pickup_sync_key    VARCHAR(80) UNIQUE,
    out_for_delivery_at TIMESTAMPTZ,
    -- outcome at the estate
    outcome            VARCHAR(10) CHECK (outcome IN ('delivered', 'partial', 'failed')),
    delivered_qty_kg   DECIMAL(10,2),
    shortfall_reason   TEXT,
    owner_name         VARCHAR(100),
    owner_confirmed_at TIMESTAMPTZ,                 -- device time of the owner's tap
    photos             JSONB NOT NULL DEFAULT '[]', -- [{label, takenAt, takenBy, photoUrl?}]
    fail_reason        VARCHAR(20)
        CHECK (fail_reason IN ('owner_not_available', 'road_not_passable', 'owner_refused',
                               'wrong_estate', 'other')),
    fail_note          TEXT,
    recorded_at        TIMESTAMPTZ,                 -- device time of the outcome
    synced_at          TIMESTAMPTZ,                 -- server time it arrived
    outcome_sync_key   VARCHAR(80) UNIQUE,
    -- check-in of what came back
    checked_in_qty_kg  DECIMAL(10,2),
    checked_in_by      VARCHAR(100),
    checked_in_at      TIMESTAMPTZ,
    cancelled_at       TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (request_id, attempt_no)
);
CREATE INDEX IF NOT EXISTS idx_fert_deliveries_route_date ON fertilizer_deliveries(route_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_fert_deliveries_agent ON fertilizer_deliveries(pickup_agent_id);

-- ─── Timeline: who did what, when, and why (append-only) ────────────────────
CREATE TABLE IF NOT EXISTS fertilizer_request_events (
    id          SERIAL PRIMARY KEY,
    request_id  INTEGER NOT NULL REFERENCES fertilizer_requests(id),
    at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    device_at   TIMESTAMPTZ,                        -- set when the agent's phone recorded it
    actor       VARCHAR(100) NOT NULL,
    actor_role  VARCHAR(30) NOT NULL,
    action      VARCHAR(80) NOT NULL,
    from_status VARCHAR(30),
    to_status   VARCHAR(30),
    note        TEXT
);
CREATE INDEX IF NOT EXISTS idx_fert_events_request ON fertilizer_request_events(request_id, at);

-- ─── Charges: one per DELIVERY now (qty delivered × snapshot rate) ──────────
ALTER TABLE fertilizer_charges ALTER COLUMN stock_movement_id DROP NOT NULL;
ALTER TABLE fertilizer_charges
    ADD COLUMN IF NOT EXISTS delivery_id    INTEGER UNIQUE REFERENCES fertilizer_deliveries(id),
    ADD COLUMN IF NOT EXISTS payment_method VARCHAR(10);

-- ─── Cash / bank payments recorded by an officer ────────────────────────────
CREATE TABLE IF NOT EXISTS fertilizer_payments (
    id          SERIAL PRIMARY KEY,
    request_id  INTEGER NOT NULL REFERENCES fertilizer_requests(id),
    estate_id   INTEGER NOT NULL REFERENCES estates(id),
    amount      DECIMAL(12,2) NOT NULL CHECK (amount > 0),
    paid_on     DATE NOT NULL,
    method      VARCHAR(10) NOT NULL CHECK (method IN ('cash', 'bank')),
    reference   VARCHAR(100),
    recorded_by VARCHAR(100) NOT NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    CHECK (method <> 'bank' OR reference IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_fert_payments_request ON fertilizer_payments(request_id);
CREATE INDEX IF NOT EXISTS idx_fert_payments_estate ON fertilizer_payments(estate_id);

-- ─── Owner notification outbox (same claim/sweep design as grading_notifications) ──
CREATE TABLE IF NOT EXISTS fertilizer_notifications (
    id               SERIAL PRIMARY KEY,
    request_id       INTEGER NOT NULL REFERENCES fertilizer_requests(id),
    kind             VARCHAR(20) NOT NULL
        CHECK (kind IN ('approved', 'partially_approved', 'rejected', 'dispatched',
                        'delivered', 'failed', 'cancelled')),
    status           VARCHAR(10) NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled')),
    send_after       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    attempts         INTEGER NOT NULL DEFAULT 0,
    last_error       TEXT,
    sent_at          TIMESTAMPTZ,
    device_delivered BOOLEAN,                       -- false = stored for the owner, no device to push to
    payload          JSONB NOT NULL DEFAULT '{}',
    dedupe_key       VARCHAR(80) NOT NULL UNIQUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fert_notifications_due ON fertilizer_notifications(status, send_after);

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
    CHECK (type IN ('delivery_confirmation', 'otp', 'complaint',
                    'fertilizer_approval', 'payment_update',
                    'collection_complete', 'no_agents',
                    'cover_request', 'cover_response', 'missed_checkin',
                    'route_reassigned', 'exception_request',
                    'delivery_graded', 'grade_correction', 'fertilizer_update',
                    'holiday_declared', 'holiday_request', 'holiday_cancelled'));

-- ─── Holiday calendar (Attendance-Leave-Addendum Phase 1) ──────────────────
-- Paid / work-allowed defaults per holiday type (the Administrator edits these).
CREATE TABLE IF NOT EXISTS holiday_types (
    type         VARCHAR(10) PRIMARY KEY CHECK (type IN ('poya', 'public', 'weekly', 'closure')),
    label        VARCHAR(40) NOT NULL,
    paid         BOOLEAN NOT NULL,
    work_allowed BOOLEAN NOT NULL,
    updated_by   VARCHAR(100),
    updated_at   TIMESTAMPTZ DEFAULT NOW()
);
INSERT INTO holiday_types (type, label, paid, work_allowed) VALUES
    ('poya',    'Poya day',            TRUE,  TRUE),
    ('public',  'Public holiday',      TRUE,  TRUE),
    ('weekly',  'Weekly holiday',      FALSE, TRUE),
    ('closure', 'Factory closure',     FALSE, FALSE)
ON CONFLICT (type) DO NOTHING;

-- Dated holidays: Poya / public (entered per year) and declared closures.
CREATE TABLE IF NOT EXISTS holidays (
    id               SERIAL PRIMARY KEY,
    date             DATE NOT NULL,
    name             VARCHAR(100) NOT NULL,
    type             VARCHAR(10) NOT NULL CHECK (type IN ('poya', 'public', 'closure')),
    paid             BOOLEAN,            -- null = the type's default
    work_allowed     BOOLEAN,            -- null = the type's default
    applies_to       VARCHAR(10) NOT NULL DEFAULT 'all' CHECK (applies_to IN ('all', 'factory', 'office')),
    collection_stops BOOLEAN NOT NULL DEFAULT FALSE,
    declare_group    UUID,               -- one "Declare holiday" over a range
    reason           TEXT,
    created_by       VARCHAR(100),
    created_at       TIMESTAMPTZ DEFAULT NOW(),
    cancelled_at     TIMESTAMPTZ,
    cancelled_by     VARCHAR(100),
    cancel_reason    TEXT,
    created_by_user_id INTEGER REFERENCES users(id),   -- a Manager edits only their own
    source           VARCHAR(10) NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'google', 'file')),
    external_uid     VARCHAR(200),       -- the iCal UID of an imported holiday (re-sync)
    imported_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_holidays_date ON holidays(date);
CREATE INDEX IF NOT EXISTS idx_holidays_external_uid ON holidays(external_uid);

-- Manager proposals / requests for the Administrator, and emergency closures awaiting review.
CREATE TABLE IF NOT EXISTS holiday_requests (
    id                   SERIAL PRIMARY KEY,
    kind                 VARCHAR(12) NOT NULL CHECK (kind IN ('weekly_rule', 'closure', 'emergency')),
    status               VARCHAR(10) NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending', 'approved', 'rejected', 'kept', 'reverted')),
    payload              JSONB NOT NULL,          -- the DTO as requested
    date_from            DATE NOT NULL,           -- for the calendar's "Awaiting approval" chips
    date_to              DATE NOT NULL,
    requested_by         VARCHAR(100) NOT NULL,
    requested_by_user_id INTEGER REFERENCES users(id),
    requested_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_by           VARCHAR(100),
    decided_at           TIMESTAMPTZ,
    decision_reason      TEXT,
    declare_group        UUID,                    -- the holidays it created (emergency / approved closure)
    snapshot             JSONB                    -- attendance as it was before (emergency revert)
);
CREATE INDEX IF NOT EXISTS idx_holiday_requests_status ON holiday_requests(status);

-- Imported events the Administrator unticked — a re-sync doesn't offer them again.
CREATE TABLE IF NOT EXISTS holiday_import_skips (
    id         SERIAL PRIMARY KEY,
    uid        VARCHAR(200) NOT NULL UNIQUE,   -- the iCal UID
    year       INTEGER NOT NULL,
    name       VARCHAR(100) NOT NULL,
    date       DATE NOT NULL,
    skipped_by VARCHAR(100),
    skipped_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_holiday_import_skips_year ON holiday_import_skips(year);

-- Weekly holiday per category; a change adds a row with a later effective_from (past weeks keep theirs).
CREATE TABLE IF NOT EXISTS weekly_holiday_rules (
    id               SERIAL PRIMARY KEY,
    category         VARCHAR(10) NOT NULL CHECK (category IN ('factory', 'office')),
    weekdays         INTEGER[] NOT NULL,   -- 0 = Sunday … 6 = Saturday
    half_day_weekday INTEGER CHECK (half_day_weekday BETWEEN 0 AND 6),
    effective_from   DATE NOT NULL,
    created_by       VARCHAR(100),
    created_at       TIMESTAMPTZ DEFAULT NOW()
);
INSERT INTO weekly_holiday_rules (category, weekdays, half_day_weekday, effective_from, created_by)
SELECT c, ARRAY[0], NULL, DATE '2000-01-01', 'migration 2026-11-05'
FROM (VALUES ('factory'), ('office')) v(c)
WHERE NOT EXISTS (SELECT 1 FROM weekly_holiday_rules w WHERE w.category = v.c);

-- A per-employee rest day (7-day factories) — overrides the category's weekly holiday.
CREATE TABLE IF NOT EXISTS employee_rest_days (
    id             SERIAL PRIMARY KEY,
    employee_id    INTEGER NOT NULL REFERENCES employees(id),
    weekday        INTEGER CHECK (weekday BETWEEN 0 AND 6),   -- null = back to the category rule
    effective_from DATE NOT NULL,
    created_by     VARCHAR(100),
    created_at     TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_employee_rest_days_employee ON employee_rest_days(employee_id);


-- ─── Settings + permissions ─────────────────────────────────────────────────
INSERT INTO system_settings (key, value, updated_by)
VALUES ('attendance', '{"editWindowDays": 3}'::jsonb, 'migration')
ON CONFLICT (key) DO NOTHING;

INSERT INTO role_permissions (role, module, level) VALUES
    ('Administrator',    'holidayCalendar',  'approve'),
    ('Officer',          'holidayCalendar',  'view'),
    ('Manager',          'holidayCalendar',  'edit'),
    ('ReceivingOfficer', 'holidayCalendar',  'none'),
    ('Administrator',    'holidayStatutory', 'approve'),
    ('Officer',          'holidayStatutory', 'view'),
    ('Manager',          'holidayStatutory', 'view'),
    ('ReceivingOfficer', 'holidayStatutory', 'none')
ON CONFLICT (role, module) DO NOTHING;

-- Performance-Addendum §5: the Manager's private notes from conversations (audited).
CREATE TABLE IF NOT EXISTS performance_notes (
    id             SERIAL PRIMARY KEY,
    employee_id    INTEGER NOT NULL REFERENCES employees(id),
    note           TEXT NOT NULL,
    author         VARCHAR(100) NOT NULL,
    author_user_id INTEGER REFERENCES users(id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_performance_notes_employee ON performance_notes(employee_id);

-- Performance-Addendum: Manager edit (measures + notes), Administrator approve, Officer none.
INSERT INTO role_permissions (role, module, level) VALUES
    ('Administrator',    'performance', 'approve'),
    ('Manager',          'performance', 'edit'),
    ('Officer',          'performance', 'none'),
    ('ReceivingOfficer', 'performance', 'none')
ON CONFLICT (role, module) DO NOTHING;

INSERT INTO system_settings (key, value, updated_by)
VALUES ('fertilizer', '{"managerApprovalAboveKg": 500, "maxDeliveryAttempts": 3}'::jsonb, 'migration')
ON CONFLICT (key) DO NOTHING;

-- Estate owner advances (Estate-Owner-Advances-Addendum §4). deductionCapPct 50 is a placeholder,
-- not a confirmed rule; deductionOrder is the order a settlement takes its deductions in.
INSERT INTO system_settings (key, value, updated_by)
VALUES ('estateAdvances', '{"deductionCapPct": 50, "maxInstallmentMonths": 6, "netWarnPct": 50, "deductionOrder": ["transport", "fertilizer", "advances"]}'::jsonb, 'migration')
ON CONFLICT (key) DO NOTHING;

-- fertilizerApproval        approve = approve / partially approve / reject a request
-- fertilizerManagerApproval approve = the second sign-off above managerApprovalAboveKg
-- Separate keys because `approve` implies `edit`; the Administrator audits (view).
INSERT INTO role_permissions (role, module, level) VALUES
    ('Administrator',    'fertilizerApproval',        'view'),
    ('Officer',          'fertilizerApproval',        'approve'),
    ('Manager',          'fertilizerApproval',        'view'),
    ('ReceivingOfficer', 'fertilizerApproval',        'none'),
    ('Administrator',    'fertilizerManagerApproval', 'view'),
    ('Officer',          'fertilizerManagerApproval', 'view'),
    ('Manager',          'fertilizerManagerApproval', 'approve'),
    ('ReceivingOfficer', 'fertilizerManagerApproval', 'none'),
    -- Estate Owner Advances (EST-05) — its own sidebar entry, seeded at each role's Estate Owner level
    ('Administrator',    'estateAdvances',            'approve'),
    ('Officer',          'estateAdvances',            'edit'),
    ('Manager',          'estateAdvances',            'view'),
    ('ReceivingOfficer', 'estateAdvances',            'none')
ON CONFLICT (role, module) DO NOTHING;

-- Finance-Reports-Addendum §7 (2026-11-15): daily expense entries. edit = log and change your own
-- within the window; approve = change any (after the window, with a reason); Administrator views.
INSERT INTO role_permissions (role, module, level) VALUES
    ('Administrator',    'expenses', 'view'),
    ('Officer',          'expenses', 'edit'),
    ('Manager',          'expenses', 'approve'),
    ('ReceivingOfficer', 'expenses', 'none')
ON CONFLICT (role, module) DO NOTHING;

INSERT INTO system_settings (key, value, updated_by)
VALUES ('expenses', '{"editWindowDays": 7}'::jsonb, 'migration')
ON CONFLICT (key) DO NOTHING;

-- Administration-Addendum §2 (2026-11-15): the factory's details and bank account.
INSERT INTO system_settings (key, value, updated_by)
VALUES ('factoryProfile',
        '{"name": "Nuwara Eliya Tea Factory", "registrationNo": "REG-TF-1998-0042", "address": "Kandapola Rd, Nuwara Eliya", "contact": "0522223344", "email": "info@harboost.lk", "bank": {"bank": "", "branch": "", "accountName": "", "accountNumber": ""}}'::jsonb,
        'migration')
ON CONFLICT (key) DO NOTHING;

-- Administration-Addendum §5: Item Prices — the Administrator sets them; Officers and the Manager view.
INSERT INTO role_permissions (role, module, level) VALUES
    ('Administrator',    'itemPrices', 'approve'),
    ('Officer',          'itemPrices', 'view'),
    ('Manager',          'itemPrices', 'view'),
    ('ReceivingOfficer', 'itemPrices', 'none')
ON CONFLICT (role, module) DO NOTHING;

-- Administration-Addendum §6 (2026-11-15): pay history — the 4 hourly rates, effective-dated per
-- role (default) with a per-employee override. Inserted, never edited. The seed fills it from the
-- employees' rates (same backfill as migration 2026-11-15-pay-rates.sql).
CREATE TABLE IF NOT EXISTS pay_rates (
    id             SERIAL PRIMARY KEY,
    scope          VARCHAR(8) NOT NULL CHECK (scope IN ('role', 'employee')),
    role           VARCHAR(100),
    employee_id    INTEGER REFERENCES employees(id),
    effective_date DATE NOT NULL,
    day_rate       DECIMAL(8,2) NOT NULL CHECK (day_rate >= 0),
    day_ot_rate    DECIMAL(8,2) NOT NULL CHECK (day_ot_rate >= 0),
    night_rate     DECIMAL(8,2) NOT NULL CHECK (night_rate >= 0),
    night_ot_rate  DECIMAL(8,2) NOT NULL CHECK (night_ot_rate >= 0),
    reason         TEXT NOT NULL,
    set_by         VARCHAR(100) NOT NULL,
    source         VARCHAR(12) NOT NULL CHECK (source IN ('migration', 'registration', 'adjustment')),
    adjustment_id  INTEGER,
    created_at     TIMESTAMP NOT NULL DEFAULT NOW(),
    CHECK ((scope = 'role' AND role IS NOT NULL AND employee_id IS NULL)
        OR (scope = 'employee' AND employee_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS pay_rates_role_date_key ON pay_rates (role, effective_date) WHERE scope = 'role';
CREATE UNIQUE INDEX IF NOT EXISTS pay_rates_employee_date_key ON pay_rates (employee_id, effective_date) WHERE scope = 'employee';

INSERT INTO role_permissions (role, module, level) VALUES
    ('Administrator',    'payRates', 'approve'),
    ('Officer',          'payRates', 'none'),
    ('Manager',          'payRates', 'edit'),
    ('ReceivingOfficer', 'payRates', 'none')
ON CONFLICT (role, module) DO NOTHING;

-- Administration-Addendum §8 (2026-11-15): pay adjustments — prepared by the Manager, approved by
-- the Administrator; written to pay_rates only on approval.
CREATE TABLE IF NOT EXISTS pay_adjustments (
    id                    SERIAL PRIMARY KEY,
    status                VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    scope                 VARCHAR(10) NOT NULL CHECK (scope IN ('all', 'role', 'employees')),
    role                  VARCHAR(100),
    direction             VARCHAR(8) NOT NULL CHECK (direction IN ('increase', 'decrease')),
    kind                  VARCHAR(7) NOT NULL CHECK (kind IN ('percent', 'amount')),
    amount                DECIMAL(10,2) NOT NULL CHECK (amount > 0),
    rounding              INTEGER NOT NULL DEFAULT 0 CHECK (rounding IN (0, 10, 50)),
    effective_date        DATE NOT NULL,
    reason                TEXT NOT NULL,
    decrease_agreement    BOOLEAN NOT NULL DEFAULT FALSE,
    total_monthly_change  DECIMAL(12,2) NOT NULL,
    requested_by          VARCHAR(100) NOT NULL,
    requested_by_user_id  INTEGER REFERENCES users(id),
    requested_at          TIMESTAMP NOT NULL DEFAULT NOW(),
    decided_by            VARCHAR(100),
    decided_by_user_id    INTEGER REFERENCES users(id),
    decided_at            TIMESTAMP,
    decision_reason       TEXT
);

CREATE TABLE IF NOT EXISTS pay_adjustment_lines (
    id              SERIAL PRIMARY KEY,
    adjustment_id   INTEGER NOT NULL REFERENCES pay_adjustments(id) ON DELETE CASCADE,
    employee_id     INTEGER NOT NULL REFERENCES employees(id),
    employee_name   VARCHAR(100) NOT NULL,
    category        VARCHAR(10) NOT NULL,
    role            VARCHAR(100) NOT NULL,
    on_override     BOOLEAN NOT NULL,
    old_day_rate    DECIMAL(8,2) NOT NULL,
    old_day_ot_rate DECIMAL(8,2) NOT NULL,
    old_night_rate  DECIMAL(8,2) NOT NULL,
    old_night_ot_rate DECIMAL(8,2) NOT NULL,
    new_day_rate    DECIMAL(8,2) NOT NULL,
    new_day_ot_rate DECIMAL(8,2) NOT NULL,
    new_night_rate  DECIMAL(8,2) NOT NULL,
    new_night_ot_rate DECIMAL(8,2) NOT NULL,
    hours_basis     DECIMAL(8,2) NOT NULL,
    monthly_change  DECIMAL(12,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pay_adjustment_lines_adjustment ON pay_adjustment_lines(adjustment_id);

ALTER TABLE pay_rates ADD CONSTRAINT pay_rates_adjustment_fk FOREIGN KEY (adjustment_id) REFERENCES pay_adjustments(id);

-- Administration-Addendum §4 (2026-11-15): what a settlement was charged for transport (fixed
-- monthly), frozen when it is processed. NULL status = settled before transport was configured.
ALTER TABLE settlements
    ADD COLUMN transport_status       VARCHAR(14) CHECK (transport_status IN ('charged', 'exempt', 'no_deliveries')),
    ADD COLUMN transport_charge       DECIMAL(10,2),
    ADD COLUMN transport_version_id   INTEGER REFERENCES transport_rates(id),
    ADD COLUMN transport_carried_in   DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN transport_carried_out  DECIMAL(10,2) NOT NULL DEFAULT 0;

-- Settlement generator (Settlement-Addendum, 2026-11-16 — migration 1794400025000). 'legacy' =
-- a seeded snapshot kept read-only and never processed. `calculation` is the generator's whole
-- line-by-line calculation, frozen when processed; `gross_amount` is the gross it priced (rate
-- periods make kg × one rate wrong). One live settlement per estate per period.
ALTER TABLE settlements DROP CONSTRAINT settlements_status_check;
ALTER TABLE settlements ADD CONSTRAINT settlements_status_check
    CHECK (status IN ('pending', 'processed', 'legacy'));
ALTER TABLE settlements
    ADD COLUMN legacy_reason   TEXT,
    ADD COLUMN gross_amount    DECIMAL(12,2),
    ADD COLUMN calculation     JSONB,
    ADD COLUMN payout_method   VARCHAR(4) CONSTRAINT settlements_payout_method_check CHECK (payout_method IN ('bank', 'cash')),
    ADD COLUMN excluded_reason TEXT,
    ADD COLUMN prepared_by     VARCHAR(100),
    ADD COLUMN prepared_at     TIMESTAMPTZ;
CREATE UNIQUE INDEX settlements_estate_period_live_key
    ON settlements (estate_id, period) WHERE status <> 'legacy';

-- A delivery left out of a settlement month, with the reason; it rolls into the next month the
-- estate is settled for. `auto` = left out by the system (still inside the grading window).
CREATE TABLE settlement_delivery_exclusions (
    id           SERIAL PRIMARY KEY,
    delivery_id  VARCHAR(20) NOT NULL UNIQUE REFERENCES tea_collection_records(id),
    month        VARCHAR(7) NOT NULL CHECK (month ~ '^[0-9]{4}-[0-9]{2}$'),
    reason       TEXT NOT NULL,
    auto         BOOLEAN NOT NULL DEFAULT FALSE,
    excluded_by  VARCHAR(100) NOT NULL,
    excluded_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Users & Roles (Users-Roles-Addendum, 2026-11-18 — migration 1794400026000). token_version is
-- carried in the portal JWT (tv) and checked on every request; 5 wrong passwords lock a login for
-- 15 minutes; audit rows can carry before / after / reason. The permission backfill fills the keys
-- the baseline never inserted (ON CONFLICT DO NOTHING: existing choices are kept).
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(120);
ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));

ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS before JSONB;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS after JSONB;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS reason TEXT;

INSERT INTO role_permissions (role, module, level) VALUES
    ('Administrator', 'dashboard', 'approve'),   ('Officer', 'dashboard', 'view'),       ('Manager', 'dashboard', 'view'),
    ('Administrator', 'collection', 'approve'),  ('Officer', 'collection', 'edit'),      ('Manager', 'collection', 'view'),
    ('Administrator', 'fertilizer', 'approve'),  ('Officer', 'fertilizer', 'edit'),      ('Manager', 'fertilizer', 'view'),
    ('Administrator', 'estateOwners', 'approve'),('Officer', 'estateOwners', 'edit'),    ('Manager', 'estateOwners', 'view'),
    -- 1794400008000 copied estateAdvances from estateOwners, which had no rows on a migrations-only DB
    ('Administrator', 'estateAdvances', 'approve'),('Officer', 'estateAdvances', 'edit'),('Manager', 'estateAdvances', 'view'),
    ('Administrator', 'payroll', 'approve'),     ('Officer', 'payroll', 'edit'),         ('Manager', 'payroll', 'view'),
    ('Administrator', 'advances', 'approve'),    ('Officer', 'advances', 'approve'),     ('Manager', 'advances', 'view'),
    ('Administrator', 'employees', 'approve'),   ('Officer', 'employees', 'view'),       ('Manager', 'employees', 'view'),
    ('Administrator', 'attendance', 'approve'),  ('Officer', 'attendance', 'edit'),      ('Manager', 'attendance', 'approve'),
    ('Administrator', 'reports', 'approve'),     ('Officer', 'reports', 'edit'),         ('Manager', 'reports', 'view'),
    ('Administrator', 'dispatch', 'approve'),    ('Officer', 'dispatch', 'edit'),        ('Manager', 'dispatch', 'approve'),
    ('Administrator', 'grading', 'view'),        ('Officer', 'grading', 'edit'),         ('Manager', 'grading', 'view'),
    ('Administrator', 'gradingApproval', 'view'),('Officer', 'gradingApproval', 'view'), ('Manager', 'gradingApproval', 'approve'),
    ('Administrator', 'administration', 'approve'),('Officer', 'administration', 'none'),('Manager', 'administration', 'none')
ON CONFLICT (role, module) DO NOTHING;

-- Routes management (Routes-Addendum, 2026-12-21 — migration 1794400038000). Factories manage their
-- own routes: a code unique per factory, an area, active | archived. An estate keeps its one
-- route_id and gains its visiting order on that route. route_assignments (who runs a route,
-- primary and cover) gains its factory. A stop change made while a route is collecting today
-- waits in route_pending_stop_changes. A settlement stores its route, frozen when processed.
-- NOTE: this file is not run by docker-compose or CI and still lacks migrations 1794400027000–
-- 1794400037000; the migrations are the source of truth. The composite key below comes from
-- 1794400031000 and is added here only when missing, so this section runs on its own.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_id_factory_id_key') THEN
        ALTER TABLE routes ADD CONSTRAINT routes_id_factory_id_key UNIQUE (id, factory_id);
    END IF;
END $$;

ALTER TABLE routes ADD COLUMN code VARCHAR(20);
ALTER TABLE routes ADD COLUMN area TEXT;
ALTER TABLE routes ADD COLUMN status VARCHAR(10) NOT NULL DEFAULT 'active';
ALTER TABLE routes ADD COLUMN created_by_user_id INTEGER REFERENCES users(id);
ALTER TABLE routes ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE routes ADD COLUMN archived_at TIMESTAMPTZ;
UPDATE routes SET code = 'R' || COALESCE(left(substring(name FROM '[0-9]+'), 8), id::text);
UPDATE routes r SET code = r.code || '-' || r.id
 WHERE EXISTS (SELECT 1 FROM routes o
                WHERE o.factory_id = r.factory_id AND o.code = r.code AND o.id < r.id);
ALTER TABLE routes ALTER COLUMN code SET NOT NULL;
ALTER TABLE routes ADD CONSTRAINT routes_status_check CHECK (status IN ('active', 'archived'));
ALTER TABLE routes ADD CONSTRAINT routes_code_format_check CHECK (code ~ '^[A-Z0-9-]{1,20}$');
ALTER TABLE routes ADD CONSTRAINT routes_archived_check
    CHECK ((status = 'archived') = (archived_at IS NOT NULL));
ALTER TABLE routes ADD CONSTRAINT uq_routes_factory_code UNIQUE (factory_id, code);

ALTER TABLE estates ADD COLUMN route_stop_order INTEGER;
UPDATE estates e SET route_stop_order = o.n
  FROM (SELECT id, row_number() OVER (PARTITION BY route_id ORDER BY id) AS n
          FROM estates WHERE route_id IS NOT NULL) o
 WHERE o.id = e.id;
ALTER TABLE estates ADD CONSTRAINT estates_route_stop_check CHECK (
    (route_id IS NULL AND route_stop_order IS NULL)
 OR (route_id IS NOT NULL AND route_stop_order >= 1));
CREATE UNIQUE INDEX uq_estates_route_stop
    ON estates (route_id, route_stop_order) WHERE route_id IS NOT NULL;

ALTER TABLE route_assignments ADD COLUMN factory_id INTEGER;
ALTER TABLE route_assignments ADD COLUMN created_by_user_id INTEGER REFERENCES users(id);
UPDATE route_assignments a SET factory_id = r.factory_id FROM routes r WHERE r.id = a.route_id;
ALTER TABLE route_assignments ALTER COLUMN factory_id SET NOT NULL;
ALTER TABLE route_assignments ADD CONSTRAINT route_assignments_route_factory_fkey
    FOREIGN KEY (route_id, factory_id) REFERENCES routes(id, factory_id);
CREATE INDEX idx_route_assignments_agent_history ON route_assignments (agent_id, type, valid_from);

CREATE TABLE route_pending_stop_changes (
    id                 SERIAL PRIMARY KEY,
    factory_id         INTEGER      NOT NULL,
    change_group       UUID         NOT NULL,
    route_id           INTEGER      NOT NULL,
    estate_ids         INTEGER[]    NOT NULL,  -- the route's whole stop list, in order
    effective_date     DATE         NOT NULL,
    reason             TEXT,
    created_by_user_id INTEGER REFERENCES users(id),
    created_by_name    VARCHAR(100) NOT NULL,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    status             VARCHAR(10)  NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'applied', 'cancelled')),
    resolved_at        TIMESTAMPTZ,
    cancel_note        TEXT,
    FOREIGN KEY (route_id, factory_id) REFERENCES routes(id, factory_id)
);
CREATE UNIQUE INDEX uq_route_pending_stop_change
    ON route_pending_stop_changes (route_id) WHERE status = 'pending';
CREATE INDEX idx_route_pending_stop_changes_due
    ON route_pending_stop_changes (status, effective_date);

-- Backfilled from the estate's current route: the best data available (settlements never stored a
-- route before). Only the two route columns are written; no amount is touched.
ALTER TABLE settlements ADD COLUMN route_id INTEGER REFERENCES routes(id);
ALTER TABLE settlements ADD COLUMN route_name VARCHAR(100);
UPDATE settlements s SET route_id = e.route_id, route_name = COALESCE(e.route_name, r.name)
  FROM estates e LEFT JOIN routes r ON r.id = e.route_id
 WHERE e.id = s.estate_id AND e.route_id IS NOT NULL;

INSERT INTO role_permissions (role, module, level) VALUES
    ('Administrator', 'routes', 'approve'), ('Manager', 'routes', 'approve'),
    ('Officer', 'routes', 'view'),          ('ReceivingOfficer', 'routes', 'none')
ON CONFLICT (role, module) DO NOTHING;

-- ─── Portal inbox (System Settings Part 2, PR 3; migration 1794400040000) ──────────
-- Reuses notifications: these columns are set only on portal inbox rows; the agent app's and
-- the owner app's rows keep them NULL. The nine inbox types join the type CHECK.
ALTER TABLE notifications
    ADD COLUMN factory_id INTEGER
        CONSTRAINT notifications_factory_id_fkey
        REFERENCES factories(id) ON DELETE CASCADE,
    ADD COLUMN read_at TIMESTAMPTZ,
    ADD COLUMN reference_key VARCHAR(50);
CREATE INDEX idx_notifications_inbox
    ON notifications (user_id, factory_id, created_at)
    WHERE factory_id IS NOT NULL;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
    CHECK (type IN ('delivery_confirmation', 'otp', 'complaint',
                    'fertilizer_approval', 'payment_update',
                    'collection_complete', 'no_agents',
                    'cover_request', 'cover_response', 'missed_checkin',
                    'route_reassigned', 'exception_request',
                    'delivery_graded', 'grade_correction', 'fertilizer_update',
                    'holiday_declared', 'holiday_request', 'holiday_cancelled',
                    'membership_decision',
                    'advance_decided', 'advance_reschedule_decided',
                    'estate_advance_reschedule_decided', 'pay_change_decided',
                    'holiday_request_decided', 'holiday_changed',
                    'payroll_processed', 'settlement_processed',
                    'grade_correction_decided'));
-- Who asked for a grade correction; older requests keep NULL (never guessed from the name).
ALTER TABLE grade_correction_requests
    ADD COLUMN requested_by_user_id INTEGER
        CONSTRAINT grade_correction_requests_requested_by_user_id_fkey
        REFERENCES users(id) ON DELETE SET NULL;
