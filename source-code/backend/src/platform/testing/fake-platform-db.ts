import type { Queryable } from '../../scripts/admin-recover';

/* eslint-disable @typescript-eslint/require-await */

export interface FFactory {
  id: number;
  name: string;
  location: string | null;
  status: 'active' | 'inactive';
  contact_phone: string | null;
  contact_email: string | null;
  accepting_new_suppliers: boolean;
}
export interface FUser {
  id: number;
  phone: string;
  name: string;
  nic: string | null;
  role: string;
  status: string;
  password_hash: string;
  must_change_password: boolean;
  token_version: number;
}
export interface FProfile {
  user_id: number;
  factory_id: number;
  name: string;
  nic: string;
  role: string;
}
export interface FOwner {
  id: number;
  user_id: number;
  name: string;
  nic: string | null;
  contact: string | null;
}
export interface FAudit {
  id: string;
  userName: string;
  action: string;
  record: string;
  details: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
}

/** A row the factory set-up step (factory-defaults.ts) wrote: its table and its values. */
export interface FProvisioned {
  table: string;
  params: unknown[];
}

interface Tables {
  /** every set-up row, in order (permissions, categories, …, and any given rates) */
  provisioned: FProvisioned[];
  factories: FFactory[];
  users: FUser[];
  profiles: FProfile[];
  owners: FOwner[];
  estates: { id: number; owner_id: number }[];
  audit: FAudit[];
  /** `system_settings` (F8b: the platform's keys) */
  settings: { key: string; value: unknown; updated_by: string | null }[];
}

const clone = (t: Tables): Tables => ({
  provisioned: t.provisioned.map((r) => ({ ...r, params: [...r.params] })),
  factories: t.factories.map((r) => ({ ...r })),
  users: t.users.map((r) => ({ ...r })),
  profiles: t.profiles.map((r) => ({ ...r })),
  owners: t.owners.map((r) => ({ ...r })),
  estates: t.estates.map((r) => ({ ...r })),
  audit: t.audit.map((r) => ({ ...r })),
  settings: t.settings.map((r) => ({
    ...r,
    value: JSON.parse(JSON.stringify(r.value)) as unknown,
  })),
});

const up = (s: unknown) =>
  (typeof s === 'string' ? s : '').trim().toUpperCase();

/**
 * In-memory stand-in for the tables the platform jobs touch, answering exactly the SQL they
 * send. BEGIN snapshots and ROLLBACK restores, so "nothing changes on failure" is really tested
 * (as in admin-recover.spec).
 */
export class FakePlatformDb implements Queryable {
  t: Tables;
  failAuditWith: { code?: string } | null = null;
  ended = false;
  private snapshot: Tables | null = null;
  private savepoint: FAudit[] | null = null;

  constructor(seed: Partial<Tables> = {}) {
    this.t = clone({
      provisioned: [],
      factories: [],
      users: [],
      profiles: [],
      owners: [],
      estates: [],
      audit: [],
      settings: [],
      ...seed,
    });
  }

  private nextId(rows: { id: number }[]) {
    return rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  }

  private holder(u: FUser | undefined) {
    return u
      ? [
          {
            id: u.id,
            name: u.name,
            phone: u.phone,
            nic: u.nic,
            role: u.role,
            status: u.status,
          },
        ]
      : [];
  }

  async query<R extends Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<{ rows: R[] }> {
    const s = sql.replace(/\s+/g, ' ').trim();
    const out = (r: unknown[]) => ({ rows: r as R[] });
    const t = this.t;

    if (s === 'BEGIN') {
      this.snapshot = clone(t);
      return out([]);
    }
    if (s === 'COMMIT') {
      this.snapshot = null;
      return out([]);
    }
    if (s === 'ROLLBACK') {
      if (this.snapshot) this.t = this.snapshot;
      this.snapshot = null;
      return out([]);
    }
    if (s.startsWith('SAVEPOINT')) {
      this.savepoint = [...t.audit];
      return out([]);
    }
    if (s.startsWith('RELEASE')) return out([]);
    if (s.startsWith('ROLLBACK TO')) {
      t.audit = this.savepoint ?? t.audit;
      return out([]);
    }
    if (s.startsWith('LOCK TABLE factories')) return out([]);

    if (s.startsWith('SELECT id FROM factories WHERE lower(btrim(name))')) {
      const n = String(params[0]).toLowerCase();
      return out(
        t.factories
          .filter((f) => f.name.trim().toLowerCase() === n)
          .map((f) => ({ id: f.id })),
      );
    }
    if (s.startsWith('SELECT 1 AS taken FROM users WHERE phone = ANY')) {
      const phones = params[0] as string[];
      return out(
        t.users
          .filter((u) => phones.includes(u.phone))
          .map(() => ({ taken: 1 })),
      );
    }
    if (s.startsWith('SELECT 1 AS taken FROM factory_employees')) {
      const nic = String(params[0]);
      return out(
        [
          ...t.profiles.filter((p) => up(p.nic) === nic),
          ...t.users.filter((u) => up(u.nic) === nic),
        ].map(() => ({ taken: 1 })),
      );
    }
    if (s.startsWith('INSERT INTO factories')) {
      const id = this.nextId(t.factories);
      const [name, location, contact_phone, contact_email] = params as string[];
      t.factories.push({
        id,
        name,
        location,
        status: 'inactive',
        contact_phone,
        contact_email,
        accepting_new_suppliers: false,
      });
      return out([{ id }]);
    }
    if (s.startsWith('INSERT INTO users')) {
      const id = this.nextId(t.users);
      const [phone, name, password_hash] = params as string[];
      t.users.push({
        id,
        phone,
        name,
        nic: null,
        role: 'factory_admin',
        status: 'active',
        password_hash,
        must_change_password: true,
        token_version: 0,
      });
      return out([{ id }]);
    }
    if (s.startsWith('INSERT INTO factory_employees')) {
      const [user_id, factory_id, name, nic] = params as [
        number,
        number,
        string,
        string,
      ];
      t.profiles.push({
        user_id,
        factory_id,
        name,
        nic,
        role: 'factory_admin',
      });
      return out([]);
    }
    if (s === 'SELECT count(*)::int AS n FROM audit_logs') {
      return out([{ n: t.audit.length }]);
    }
    if (s.startsWith('INSERT INTO audit_logs')) {
      if (this.failAuditWith) {
        throw Object.assign(
          new Error('audit insert failed'),
          this.failAuditWith,
        );
      }
      const [id, userName, action, record, , details, before, after, reason] =
        params as (string | null)[];
      t.audit.push({
        id: id!,
        userName: userName!,
        action: action!,
        record: record!,
        details: details!,
        before:
          before === null ? null : (JSON.parse(before) as FAudit['before']),
        after: after === null ? null : (JSON.parse(after) as FAudit['after']),
        reason,
      });
      return out([]);
    }
    if (s.startsWith('SELECT id, name, status FROM factories WHERE id = $1')) {
      return out(
        t.factories
          .filter((f) => f.id === params[0])
          .map(({ id, name, status }) => ({ id, name, status })),
      );
    }
    if (s.startsWith('SELECT id, name, status FROM factories ORDER BY id')) {
      return out(
        t.factories.map(({ id, name, status }) => ({ id, name, status })),
      );
    }
    if (s.startsWith('UPDATE factories SET status')) {
      const f = t.factories.find((x) => x.id === params[0]);
      if (f) f.status = params[1] as FFactory['status'];
      return out([]);
    }
    if (
      s.startsWith(
        'SELECT id, name, phone, nic, role, status FROM users WHERE phone = ANY',
      )
    ) {
      const phones = params[0] as string[];
      return out(this.holder(t.users.find((u) => phones.includes(u.phone))));
    }
    if (
      s.startsWith(
        'SELECT id, name, phone, nic, role, status FROM users WHERE upper(btrim(nic))',
      )
    ) {
      return out(this.holder(t.users.find((u) => up(u.nic) === params[0])));
    }
    if (
      s.startsWith(
        'SELECT id, name, phone, nic, role, status FROM users WHERE id = $1',
      )
    ) {
      return out(this.holder(t.users.find((u) => u.id === params[0])));
    }
    if (
      s.startsWith(
        'SELECT user_id FROM tea_estate_owners WHERE upper(btrim(nic))',
      )
    ) {
      return out(
        t.owners
          .filter((o) => up(o.nic) === params[0])
          .map((o) => ({ user_id: o.user_id })),
      );
    }
    if (
      s.startsWith('SELECT id, name, nic FROM tea_estate_owners WHERE user_id')
    ) {
      return out(
        t.owners
          .filter((o) => o.user_id === params[0])
          .map(({ id, name, nic }) => ({ id, name, nic })),
      );
    }
    if (s.startsWith('SELECT count(*)::int AS n FROM estates WHERE owner_id')) {
      return out([
        { n: t.estates.filter((e) => e.owner_id === params[0]).length },
      ]);
    }
    if (s.startsWith('UPDATE users SET phone = $2')) {
      const u = t.users.find((x) => x.id === params[0])!;
      Object.assign(u, {
        phone: params[1] as string,
        nic: null,
        status: 'suspended',
        token_version: u.token_version + 1,
      });
      return out([]);
    }
    if (s.startsWith('UPDATE tea_estate_owners SET contact = NULL')) {
      for (const o of t.owners.filter((x) => x.user_id === params[0])) {
        o.contact = null;
        o.nic = null;
      }
      return out([]);
    }
    // factory-defaults.ts: each insert counts what it wrote
    const set = /^WITH w AS \(INSERT INTO (\w+) /.exec(s);
    if (set) {
      t.provisioned.push({ table: set[1], params: [...params] });
      return out([{ n: '1' }]);
    }
    if (s.startsWith('SELECT value FROM system_settings WHERE key = $1')) {
      const row = t.settings.find((r) => r.key === params[0]);
      return out(row ? [{ value: row.value }] : []);
    }
    if (s.startsWith('INSERT INTO system_settings')) {
      const value = JSON.parse(String(params[1])) as unknown;
      const row = t.settings.find((r) => r.key === params[0]);
      if (row) Object.assign(row, { value, updated_by: params[2] as string });
      else
        t.settings.push({
          key: params[0] as string,
          value,
          updated_by: params[2] as string,
        });
      return out([]);
    }
    if (s.startsWith('SELECT pg_advisory_xact_lock')) return out([]);
    if (s.startsWith('SELECT coalesce(max(substring(id from')) {
      const seqs = t.provisioned
        .filter((r) => r.table === 'grade_rates')
        .map((r) => Number(/-(\d+)$/.exec(String(r.params[0]))?.[1] ?? 0));
      return out([{ seq: Math.max(0, ...seqs) + 1 }]);
    }
    throw new Error(`FakePlatformDb: unexpected SQL ${s}`);
  }

  end() {
    this.ended = true;
    return Promise.resolve();
  }
}

/** The local dev picture: factory 1 active, its Administrator, and one owner with an estate. */
export function seededDb(): FakePlatformDb {
  return new FakePlatformDb({
    factories: [
      {
        id: 1,
        name: 'Nuwara Eliya Tea Factory',
        location: 'Nuwara Eliya',
        status: 'active',
        contact_phone: '0522223344',
        contact_email: 'info@harboost.lk',
        accepting_new_suppliers: true,
      },
    ],
    users: [
      {
        id: 1,
        phone: '0771234567',
        name: 'A. Bandara',
        nic: null,
        role: 'factory_admin',
        status: 'active',
        password_hash: 'x',
        must_change_password: false,
        token_version: 0,
      },
      {
        id: 20,
        phone: '+94777000001',
        name: 'Wrong Person',
        nic: '199512345678',
        role: 'estate_owner',
        status: 'active',
        password_hash: 'x',
        must_change_password: false,
        token_version: 2,
      },
    ],
    profiles: [
      {
        user_id: 1,
        factory_id: 1,
        name: 'A. Bandara',
        nic: '198512345601',
        role: 'factory_admin',
      },
    ],
    owners: [
      {
        id: 5,
        user_id: 20,
        name: 'Wrong Person',
        nic: '199512345678',
        contact: '+94777000001',
      },
    ],
    estates: [{ id: 9, owner_id: 5 }],
  });
}
