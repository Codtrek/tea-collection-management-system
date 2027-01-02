import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { AuditService } from '../audit/audit.service';
import { GRADE_RATE_ID_LOCK } from '../common/money-locks';
import { AdminService, type Actor } from './admin.service';
import type { GradeRateEntity } from './grade-rate.entity';
import type { RolePermissionEntity } from './role-permission.entity';
import type { SystemSettingEntity } from './system-setting.entity';
import { FactorySettingEntity } from './factory-setting.entity';
import { defaultMatrix } from '../auth/default-permissions';
import { MODULE_KEYS, PORTAL_ROLES, SEPARATED_KEYS } from './admin-map';
import { restorePlan } from './permission-restore';

/** Flexible in-memory Repository stand-in, keyed by a caller-supplied function. */
class FakeRepository<T extends object> {
  readonly store = new Map<unknown, T>();

  constructor(private readonly keyOf: (row: T) => unknown) {}

  /** Raw statements (the advisory locks) run through the transaction's manager. */
  readonly queries: unknown[][] = [];

  /** Other entities' fakes the transaction's `getRepository(entity)` hands out. */
  readonly linked = new Map<unknown, FakeRepository<object>>();

  /** `manager.transaction(fn)` hands fn an EntityManager-like whose repository is this one. */
  readonly manager = {
    transaction: <R>(
      fn: (m: {
        save: (_e: unknown, row: T) => Promise<T>;
        query: (sql: string, params?: unknown[]) => Promise<unknown[]>;
        getRepository: (e?: unknown) => FakeRepository<T>;
      }) => Promise<R>,
    ): Promise<R> =>
      fn({
        save: (_e, row) => this.save(row),
        query: (sql, params = []) => {
          this.queries.push([sql, ...params]);
          return Promise.resolve([]);
        },
        getRepository: (e?: unknown) =>
          (this.linked.get(e) as FakeRepository<T> | undefined) ?? this,
      }),
  };

  seed(row: T): void {
    this.store.set(this.keyOf(row), row);
  }

  find(opts?: {
    order?: Record<string, 'ASC' | 'DESC'>;
    where?: Partial<T>;
  }): Promise<T[]> {
    let rows = [...this.store.values()];
    if (opts?.where) {
      const where = Object.entries(opts.where) as [keyof T, unknown][];
      rows = rows.filter((r) => where.every(([k, v]) => r[k] === v));
    }
    if (opts?.order) {
      const [field, dir] = Object.entries(opts.order)[0];
      rows = rows.sort((a, b) => {
        const av = String((a as Record<string, unknown>)[field]);
        const bv = String((b as Record<string, unknown>)[field]);
        return dir === 'DESC' ? bv.localeCompare(av) : av.localeCompare(bv);
      });
    }
    return Promise.resolve(rows);
  }

  findOne(opts: { where: Partial<T> }): Promise<T | null> {
    const where = Object.entries(opts.where) as [keyof T, unknown][];
    return Promise.resolve(
      [...this.store.values()].find((r) =>
        where.every(([k, v]) => r[k] === v),
      ) ?? null,
    );
  }

  count(): Promise<number> {
    return Promise.resolve(this.store.size);
  }

  create(partial: Partial<T>): T {
    return partial as T;
  }

  save(row: T): Promise<T> {
    this.store.set(this.keyOf(row), row);
    return Promise.resolve(row);
  }
}

const admin: Actor = {
  name: 'A. Bandara',
  role: 'Administrator',
  sub: 1,
  factoryId: 1,
};
const officer: Actor = {
  name: 'S. Fernando',
  role: 'Officer',
  sub: 2,
  factoryId: 1,
};

function build() {
  const gradeRepo = new FakeRepository<GradeRateEntity>((r) => r.id);
  // the real key (M2): each factory its own matrix
  const permRepo = new FakeRepository<RolePermissionEntity>(
    (r) => `${r.factoryId}:${r.role}:${r.module}`,
  );
  const settingRepo = new FakeRepository<SystemSettingEntity>((r) => r.key);
  const factorySettingRepo = new FakeRepository<FactorySettingEntity>(
    (r) => `${r.factoryId}:${r.key}`,
  );
  settingRepo.linked.set(FactorySettingEntity, factorySettingRepo);
  const audit = { record: jest.fn().mockResolvedValue(undefined) };

  const service = new AdminService(
    gradeRepo as unknown as Repository<GradeRateEntity>,
    permRepo as unknown as Repository<RolePermissionEntity>,
    settingRepo as unknown as Repository<SystemSettingEntity>,
    factorySettingRepo as unknown as Repository<FactorySettingEntity>,
    audit as unknown as AuditService,
  );

  return {
    service,
    gradeRepo,
    permRepo,
    settingRepo,
    factorySettingRepo,
    audit,
  };
}

describe('AdminService — grade rates (ADM-01)', () => {
  // Colombo 2026-03-15 09:30 — every version below is "today or later" when published
  const MARCH = new Date('2026-03-15T04:00:00Z');
  const rate = (
    superRate: number,
    normalRate: number,
    effectiveDate: string,
  ) => ({ superRate, normalRate, effectiveDate, reason: 'Board decision' });

  it('refuses a version that would start in the past — it would reprice leaf already delivered', async () => {
    const { service, gradeRepo } = build();
    await expect(
      service.createGradeRate(rate(190, 98, '2026-03-14'), admin, MARCH),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await gradeRepo.count()).toBe(0);
    // today itself is allowed
    await expect(
      service.createGradeRate(rate(190, 98, '2026-03-15'), admin, MARCH),
    ).resolves.toMatchObject({ current: true });
  });

  it('refuses a second version on the same date (versions are never edited)', async () => {
    const { service } = build();
    await service.createGradeRate(rate(180, 92, '2026-04-01'), admin, MARCH);
    await expect(
      service.createGradeRate(rate(181, 93, '2026-04-01'), admin, MARCH),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('"current" is the version in force today; a later one is scheduled, not current', async () => {
    const { service, audit } = build();
    await service.createGradeRate(rate(172, 88, '2026-03-15'), admin, MARCH);
    const later = await service.createGradeRate(
      rate(180, 92, '2026-04-01'),
      admin,
      MARCH,
    );
    expect(later).toMatchObject({
      id: 'GR-2026-0002',
      current: false,
      scheduled: true,
    });

    const inMarch = await service.listGradeRates(1, MARCH);
    expect(
      inMarch.filter((r) => r.current).map((r) => r.effectiveDate),
    ).toEqual(['2026-03-15']);

    const inApril = await service.listGradeRates(
      1,
      new Date('2026-04-02T04:00:00Z'),
    );
    expect(inApril.find((r) => r.current)?.effectiveDate).toBe('2026-04-01');
    expect(inApril.some((r) => r.scheduled)).toBe(false);
    expect(audit.record).toHaveBeenCalledTimes(2);
  });

  it('each factory its own versions, one GR- numbering under the lock (F8a)', async () => {
    const { service, gradeRepo } = build();
    const adminB: Actor = { ...admin, factoryId: 2 };
    await service.createGradeRate(rate(180, 92, '2026-04-01'), admin, MARCH);
    // the same date is free at factory 2: its versions are its own
    const b = await service.createGradeRate(
      rate(170, 90, '2026-04-01'),
      adminB,
      MARCH,
    );
    expect(b.id).toBe('GR-2026-0002');
    expect(gradeRepo.queries).toEqual([
      ['SELECT pg_advisory_xact_lock($1)', GRADE_RATE_ID_LOCK],
      ['SELECT pg_advisory_xact_lock($1)', GRADE_RATE_ID_LOCK],
    ]);
    expect((await service.listGradeRates(1, MARCH)).map((r) => r.id)).toEqual([
      'GR-2026-0001',
    ]);
    expect((await service.listGradeRates(2, MARCH)).map((r) => r.id)).toEqual([
      'GR-2026-0002',
    ]);
    // factory 2 can't cancel factory 1's version: 404, like a missing one
    await expect(
      service.cancelGradeRate('GR-2026-0001', 'Wrong figure', adminB, MARCH),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(
      (await gradeRepo.findOne({ where: { id: 'GR-2026-0001' } }))
        ?.cancelledAt ?? null,
    ).toBeNull();
  });
});

describe('AdminService — grade rates: reason, identical, cancel (Administration-Addendum §3)', () => {
  const MARCH = new Date('2026-03-15T04:00:00Z');
  const rate = (
    superRate: number,
    normalRate: number,
    effectiveDate: string,
    reason = 'Board decision',
  ) => ({
    superRate,
    normalRate,
    effectiveDate,
    reason,
  });

  it('a reason is required', async () => {
    const { service } = build();
    await expect(
      service.createGradeRate(rate(190, 98, '2026-04-01', '  '), admin, MARCH),
    ).rejects.toThrow(/reason/);
  });

  it('refuses a version identical to the one it would follow', async () => {
    const { service } = build();
    await service.createGradeRate(rate(180, 92, '2026-03-15'), admin, MARCH);
    await expect(
      service.createGradeRate(rate(180, 92, '2026-04-01'), admin, MARCH),
    ).rejects.toThrow(/same as the grade rate in force from 2026-03-15/);
    await expect(
      service.createGradeRate(rate(181, 92, '2026-04-01'), admin, MARCH),
    ).resolves.toMatchObject({ scheduled: true });
  });

  it('a scheduled version can be cancelled before it starts: kept, audited, ignored', async () => {
    const { service, audit } = build();
    await service.createGradeRate(rate(180, 92, '2026-03-15'), admin, MARCH);
    const next = await service.createGradeRate(
      rate(190, 98, '2026-04-01'),
      admin,
      MARCH,
    );
    const list = await service.cancelGradeRate(
      next.id,
      'Wrong figure',
      admin,
      MARCH,
    );
    expect(list.find((r) => r.id === next.id)).toMatchObject({
      status: 'cancelled',
      scheduled: false,
      cancelled: { by: 'A. Bandara', reason: 'Wrong figure' },
    });
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'Cancelled scheduled grade rates' }),
    );
    // in April the cancelled version never took over: March's rates are still current
    const april = await service.listGradeRates(
      1,
      new Date('2026-04-02T04:00:00Z'),
    );
    expect(april.find((r) => r.current)?.effectiveDate).toBe('2026-03-15');
    // and its date is free again
    await expect(
      service.createGradeRate(rate(191, 99, '2026-04-01'), admin, MARCH),
    ).resolves.toMatchObject({ scheduled: true });
  });

  it('a version that has started can’t be cancelled', async () => {
    const { service } = build();
    const now = await service.createGradeRate(
      rate(180, 92, '2026-03-15'),
      admin,
      MARCH,
    );
    await expect(
      service.cancelGradeRate(now.id, 'x y z', admin, MARCH),
    ).rejects.toThrow(/already started/);
  });

  it('the audit line shows old → new rates', async () => {
    const { service, audit } = build();
    await service.createGradeRate(rate(180, 92, '2026-03-15'), admin, MARCH);
    await service.createGradeRate(
      rate(185, 95, '2026-04-01', 'Market price'),
      admin,
      MARCH,
    );
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        details:
          'Super Rs. 180 → 185/kg · Normal Rs. 92 → 95/kg — Market price',
      }),
    );
  });
});

describe('AdminService — factory profile (Administration-Addendum §2)', () => {
  const profile = {
    name: 'Nuwara Eliya Tea Factory',
    registrationNo: 'REG-1',
    address: 'Kandapola',
    contact: '0522223344',
    email: 'info@harboost.lk',
    bank: 'BOC',
    branch: 'Nuwara Eliya',
    accountName: 'NETF Ltd',
    accountNumber: '0071 2345 6789',
  };

  it('stores the account number but only ever returns its last 4 digits; audit is masked too', async () => {
    const { service, audit, factorySettingRepo } = build();
    const saved = await service.updateFactoryProfile(profile, admin);
    expect(saved.bank).toEqual({
      bank: 'BOC',
      branch: 'Nuwara Eliya',
      accountName: 'NETF Ltd',
      accountNumberMasked: '••••6789',
    });
    expect(
      JSON.stringify(await service.getFactoryProfile(admin)),
    ).not.toContain('0071');
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('00712345');
    expect(
      (
        await factorySettingRepo.findOne({
          where: { factoryId: 1, key: 'factoryProfile' },
        })
      )?.value,
    ).toMatchObject({ bank: { accountNumber: '007123456789' } });
  });

  it('omitting the account number keeps the one on record', async () => {
    const { service } = build();
    await service.updateFactoryProfile(profile, admin);
    const { accountNumber: _omit, ...rest } = profile;
    void _omit;
    const saved = await service.updateFactoryProfile(
      { ...rest, branch: 'Kandy' },
      admin,
    );
    expect(saved.bank).toMatchObject({
      branch: 'Kandy',
      accountNumberMasked: '••••6789',
    });
  });

  it('is kept out of the generic settings map, and can’t be written through it', async () => {
    const { service } = build();
    await service.updateFactoryProfile(profile, admin);
    expect(await service.getSettings(1)).not.toHaveProperty('factoryProfile');
    await expect(
      service.updateSettings({ settings: { factoryProfile: {} } }, admin),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('Administrator only, and the number must be digits', async () => {
    const { service } = build();
    await expect(service.getFactoryProfile(officer)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.updateFactoryProfile({ ...profile, accountNumber: 'abc' }, admin),
    ).rejects.toThrow(/6 to 20 digits/);
  });
  it('the factory location: both or neither, inside Sri Lanka, kept when omitted, cleared with null, audited', async () => {
    const { service, audit } = build();
    const saved = await service.updateFactoryProfile(
      { ...profile, lat: 6.9697, lng: 80.7891 },
      admin,
    );
    expect(saved).toMatchObject({ lat: 6.9697, lng: 80.7891 });
    expect(JSON.stringify(audit.record.mock.calls.at(-1))).toContain(
      'location: — → 6.9697, 80.7891',
    );
    // omitted → kept
    expect(
      await service.updateFactoryProfile(
        { ...profile, branch: 'Kandy' },
        admin,
      ),
    ).toMatchObject({ lat: 6.9697, lng: 80.7891 });
    await expect(
      service.updateFactoryProfile({ ...profile, lat: 6.97, lng: null }, admin),
    ).rejects.toThrow(/both latitude and longitude/);
    await expect(
      service.updateFactoryProfile(
        { ...profile, lat: 51.5, lng: -0.12 },
        admin,
      ),
    ).rejects.toThrow(/outside Sri Lanka/);
    // null clears both
    expect(
      await service.updateFactoryProfile(
        { ...profile, lat: null, lng: null },
        admin,
      ),
    ).toMatchObject({ lat: null, lng: null });
  });
});

describe('AdminService — permission matrix (ADM-02, Users-Roles-Addendum §4)', () => {
  const cell = (
    role: string,
    module: string,
    level: string,
  ): RolePermissionEntity => ({ role, module, level, factoryId: 1 });

  it("each factory its own matrix: factory 2's change never reaches factory 1's (F8a)", async () => {
    const { service, permRepo, audit } = build();
    permRepo.seed(cell('Officer', 'dispatch', 'view'));
    permRepo.seed({ ...cell('Officer', 'dispatch', 'view'), factoryId: 2 });
    const adminB: Actor = { ...admin, factoryId: 2 };

    const b = await service.updatePermissions(
      { entries: [{ role: 'Officer', module: 'dispatch', level: 'edit' }] },
      adminB,
    );
    expect(b.Officer.dispatch).toBe('edit');
    expect((await service.getPermissionMatrix(1)).Officer.dispatch).toBe(
      'view',
    );
    expect((await permRepo.find()).map((r) => [r.factoryId, r.level])).toEqual([
      [1, 'view'],
      [2, 'edit'],
    ]);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('round-trips rows into the nested matrix', async () => {
    const { service, permRepo } = build();
    permRepo.seed(cell('Officer', 'reports', 'edit'));
    permRepo.seed(cell('Manager', 'reports', 'view'));

    const matrix = await service.getPermissionMatrix(1);
    expect(matrix.Officer.reports).toBe('edit');
    expect(matrix.Manager.reports).toBe('view');
  });

  it('saves a changed Officer cell and audits before → after with the reason', async () => {
    const { service, permRepo, audit } = build();
    permRepo.seed(cell('Officer', 'dispatch', 'view'));
    const matrix = await service.updatePermissions(
      { entries: [{ role: 'Officer', module: 'dispatch', level: 'edit' }] },
      admin,
    );
    expect(matrix.Officer.dispatch).toBe('edit');
    expect(audit.record).toHaveBeenCalledTimes(1);
    const [, entry] = audit.record.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(entry).toMatchObject({
      action: 'Updated role permissions',
      before: { 'Officer · dispatch': 'view' },
      after: { 'Officer · dispatch': 'edit' },
      details: 'Officer · dispatch: view → edit',
    });
  });

  it('an unchanged cell is not written or audited', async () => {
    const { service, permRepo, audit } = build();
    permRepo.seed(cell('Officer', 'dispatch', 'edit'));
    await service.updatePermissions(
      { entries: [{ role: 'Officer', module: 'dispatch', level: 'edit' }] },
      admin,
    );
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('requires a reason when a change touches an approval level or a finance key', async () => {
    const { service, permRepo, audit } = build();
    permRepo.seed(cell('Officer', 'expenses', 'edit'));
    permRepo.seed(cell('Manager', 'dispatch', 'approve'));
    // finance key
    await expect(
      service.updatePermissions(
        { entries: [{ role: 'Officer', module: 'expenses', level: 'view' }] },
        admin,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    // approval level (from approve)
    await expect(
      service.updatePermissions(
        {
          entries: [{ role: 'Manager', module: 'dispatch', level: 'edit' }],
          reason: '  ',
        },
        admin,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(permRepo.store.get('1:Officer:expenses')?.level).toBe('edit');
    // with a reason it goes through and the reason is audited
    await service.updatePermissions(
      {
        entries: [{ role: 'Manager', module: 'dispatch', level: 'edit' }],
        reason: 'Dispatch moves to the Officer',
      },
      admin,
    );
    expect(permRepo.store.get('1:Manager:dispatch')?.level).toBe('edit');
    const [, entry] = audit.record.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(entry.reason).toBe('Dispatch moves to the Officer');
  });

  it('a locked Administrator cell is refused even when unchanged (pinned to full access)', async () => {
    const { service } = build();
    for (const level of ['approve', 'view'] as const) {
      for (const module of [
        'collection',
        'dispatch',
        'administration',
      ] as const) {
        await expect(
          service.updatePermissions(
            {
              entries: [{ role: 'Administrator', module, level }],
              reason: 'x',
            },
            admin,
          ),
        ).rejects.toBeInstanceOf(ForbiddenException);
      }
    }
  });

  it('caps the Administrator at None / View on the separated keys: it can never grant itself the duty it audits', async () => {
    const { service, permRepo } = build();
    for (const module of [
      'grading',
      'gradingApproval',
      'fertilizerApproval',
      'fertilizerManagerApproval',
      'expenses',
    ] as const) {
      for (const level of ['edit', 'approve'] as const) {
        await expect(
          service.updatePermissions(
            {
              entries: [{ role: 'Administrator', module, level }],
              reason: 'x',
            },
            admin,
          ),
        ).rejects.toBeInstanceOf(ForbiddenException);
      }
    }
    const matrix = await service.updatePermissions(
      {
        entries: [
          { role: 'Administrator', module: 'grading', level: 'none' },
          { role: 'Administrator', module: 'gradingApproval', level: 'view' },
          { role: 'Manager', module: 'gradingApproval', level: 'approve' },
        ],
        reason: 'Corrections move to the Manager',
      },
      admin,
    );
    expect(matrix.Administrator.grading).toBe('none');
    expect(matrix.Administrator.gradingApproval).toBe('view');
    expect(matrix.Manager.gradingApproval).toBe('approve');
    expect(permRepo.store.size).toBe(3);
  });

  it('refuses the same cell twice in one save', async () => {
    const { service } = build();
    await expect(
      service.updatePermissions(
        {
          entries: [
            { role: 'Officer', module: 'dispatch', level: 'edit' },
            { role: 'Officer', module: 'dispatch', level: 'view' },
          ],
        },
        admin,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a non-Administrator', async () => {
    const { service } = build();
    await expect(
      service.updatePermissions(
        { entries: [{ role: 'Officer', module: 'reports', level: 'view' }] },
        officer,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('AdminService — Restore defaults (#190)', () => {
  const manager: Actor = { ...officer, name: 'K. Silva', role: 'Manager' };

  /** factory 1 at its defaults, factory 2 too (the control). */
  function seeded() {
    const b = build();
    const d = defaultMatrix();
    for (const factoryId of [1, 2]) {
      for (const role of PORTAL_ROLES) {
        for (const module of MODULE_KEYS) {
          b.permRepo.seed({ factoryId, role, module, level: d[role][module] });
        }
      }
    }
    return b;
  }
  const rowsOf = async (
    permRepo: ReturnType<typeof build>['permRepo'],
    factoryId: number,
  ) => (await permRepo.find()).filter((r) => r.factoryId === factoryId);
  /** What the portal sends: every change of the plan, as entries. */
  const entriesFor = async (
    permRepo: ReturnType<typeof build>['permRepo'],
    factoryId = 1,
  ) =>
    restorePlan(await rowsOf(permRepo, factoryId)).changes.map((c) => ({
      role: c.role,
      module: c.module,
      level: c.to,
    }));

  it('gives the default list to an Administrator only', () => {
    const { service } = build();
    expect(service.getPermissionDefaults(admin)).toEqual(defaultMatrix());
    expect(() => service.getPermissionDefaults(officer)).toThrow(
      ForbiddenException,
    );
    expect(() => service.getPermissionDefaults(manager)).toThrow(
      ForbiddenException,
    );
  });

  it('restores customised and never-had cells, for this factory only, with one audit row', async () => {
    const { service, permRepo, audit } = seeded();
    // factory 1: two customised cells, a dropped row with a default above None, a dropped None row
    const d = defaultMatrix();
    const noneKey = MODULE_KEYS.find((k) => d.Officer[k] === 'none')!;
    permRepo.seed({
      factoryId: 1,
      role: 'Officer',
      module: 'routes',
      level: 'approve',
    });
    permRepo.seed({
      factoryId: 1,
      role: 'Manager',
      module: 'payroll',
      level: 'none',
    });
    permRepo.store.delete('1:Officer:collection');
    permRepo.store.delete(`1:Officer:${noneKey}`);
    const before2 = JSON.stringify(await rowsOf(permRepo, 2));

    const entries = await entriesFor(permRepo);
    expect(entries).toHaveLength(3);
    const matrix = await service.updatePermissions(
      {
        entries,
        reason: 'Restored the default permissions',
        restoredDefaults: true,
      },
      admin,
    );

    expect(matrix).toEqual(d);
    expect(await rowsOf(permRepo, 1)).toHaveLength(
      PORTAL_ROLES.length * MODULE_KEYS.length,
    );
    expect(JSON.stringify(await rowsOf(permRepo, 2))).toBe(before2);
    expect(audit.record).toHaveBeenCalledTimes(1);
    const [, entry] = audit.record.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(entry.action).toBe('Restored default role permissions');
    expect(entry.reason).toBe('Restored the default permissions');
    expect(entry.details).toContain('Officer · routes: approve → view');
    expect(entry.details).toContain('1 missing cell written as none');
    expect(entry.before).toMatchObject({ 'Officer · collection': 'none' });
  });

  it('refuses a partial or stale list with 409 and writes nothing', async () => {
    const { service, permRepo, audit } = seeded();
    permRepo.seed({
      factoryId: 1,
      role: 'Officer',
      module: 'routes',
      level: 'approve',
    });
    permRepo.seed({
      factoryId: 1,
      role: 'Manager',
      module: 'payroll',
      level: 'none',
    });
    const entries = await entriesFor(permRepo);
    const snapshot = JSON.stringify(await permRepo.find());

    await expect(
      service.updatePermissions(
        { entries: entries.slice(1), reason: 'r', restoredDefaults: true },
        admin,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    // someone else changed a cell after the review was opened
    permRepo.seed({
      factoryId: 1,
      role: 'Officer',
      module: 'reports',
      level: 'approve',
    });
    const stale = JSON.stringify(await permRepo.find());
    await expect(
      service.updatePermissions(
        { entries, reason: 'r', restoredDefaults: true },
        admin,
      ),
    ).rejects.toThrow('Press it again to see the new list');
    expect(JSON.stringify(await permRepo.find())).toBe(stale);
    expect(stale).not.toBe(snapshot);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('needs a reason when a change touches approve or a finance key', async () => {
    const { service, permRepo } = seeded();
    permRepo.seed({
      factoryId: 1,
      role: 'Manager',
      module: 'payroll',
      level: 'approve',
    });
    const entries = await entriesFor(permRepo);
    await expect(
      service.updatePermissions({ entries, restoredDefaults: true }, admin),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts a locked Administrator cell only at its default level', async () => {
    const { service, permRepo } = seeded();
    permRepo.seed({
      factoryId: 1,
      role: 'Administrator',
      module: 'dashboard',
      level: 'none',
    });
    await expect(
      service.updatePermissions(
        {
          entries: [
            { role: 'Administrator', module: 'dashboard', level: 'edit' },
          ],
          reason: 'r',
          restoredDefaults: true,
        },
        admin,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.updatePermissions(
        {
          entries: [
            { role: 'Administrator', module: 'expenses', level: 'approve' },
          ],
          reason: 'r',
          restoredDefaults: true,
        },
        admin,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('can never lock the Administrator out: a factory whose Administrator lost every cell gets Approve back', async () => {
    const { service, permRepo } = seeded();
    for (const module of MODULE_KEYS) {
      permRepo.seed({
        factoryId: 1,
        role: 'Administrator',
        module,
        level: 'none',
      });
    }
    permRepo.store.delete('1:Administrator:administration');
    permRepo.store.delete('1:Administrator:dashboard');

    const matrix = await service.updatePermissions(
      {
        entries: await entriesFor(permRepo),
        reason: 'r',
        restoredDefaults: true,
      },
      admin,
    );
    for (const module of MODULE_KEYS) {
      if (SEPARATED_KEYS.includes(module)) {
        expect(['none', 'view']).toContain(matrix.Administrator[module]);
      } else {
        expect(matrix.Administrator[module]).toBe('approve');
      }
    }
    expect(matrix.Administrator.administration).toBe('approve');
    // and the next normal save still works
    await service.updatePermissions(
      {
        entries: [{ role: 'Officer', module: 'reports', level: 'view' }],
        reason: 'r',
      },
      admin,
    );
  });

  it('refuses a non-Administrator restore', async () => {
    const { service, permRepo } = seeded();
    permRepo.seed({
      factoryId: 1,
      role: 'Officer',
      module: 'routes',
      level: 'approve',
    });
    await expect(
      service.updatePermissions(
        {
          entries: await entriesFor(permRepo),
          reason: 'r',
          restoredDefaults: true,
        },
        manager,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('AdminService — system settings (ADM-03, validated per key)', () => {
  it('merges a patch into what is stored and reads it back as a map', async () => {
    const { service, factorySettingRepo } = build();
    factorySettingRepo.seed({
      factoryId: 1,
      key: 'payroll',
      value: { advanceDeductionCapPct: 40, standardHoursPerDay: 8 },
    } as FactorySettingEntity);
    const saved = await service.updateSettings(
      {
        settings: {
          expenses: { editWindowDays: 3 },
          payroll: { standardHoursPerDay: 9 },
        },
      },
      admin,
    );
    // the cap another screen set is kept; the advance limits read back as applied
    expect(saved.payroll).toEqual({
      advanceDeductionCapPct: 40,
      standardHoursPerDay: 9,
      advanceMaxAmount: 50000,
      advanceMaxPctOfGross: 50,
    });
    expect(await service.getSettings(1)).toEqual(saved);
  });

  it('says which advance limits a System Settings save has confirmed: unset or invalid ones are still placeholders (#288 #22)', async () => {
    const { service, factorySettingRepo } = build();
    expect((await service.getSettings(1)).advanceLimitsConfirmed).toEqual({
      salaryAmount: false,
      salaryPct: false,
      estateAmount: false,
    });
    factorySettingRepo.seed({
      factoryId: 1,
      key: 'payroll',
      value: { advanceMaxAmount: 40000, advanceDeductionCapPct: 40 },
    } as FactorySettingEntity);
    factorySettingRepo.seed({
      factoryId: 1,
      key: 'estateAdvances',
      value: { deductionCapPct: 40, maxAmount: 'lots' },
    } as FactorySettingEntity);
    expect((await service.getSettings(1)).advanceLimitsConfirmed).toEqual({
      salaryAmount: true,
      salaryPct: false,
      estateAmount: false,
    });
    const saved = await service.updateSettings(
      {
        settings: {
          estateAdvances: { deductionCapPct: 40, maxAmount: 75000 },
          payroll: {
            advanceDeductionCapPct: 40,
            advanceMaxAmount: 40000,
            advanceMaxPctOfGross: 30,
          },
        },
      },
      admin,
    );
    expect(saved.advanceLimitsConfirmed).toEqual({
      salaryAmount: true,
      salaryPct: true,
      estateAmount: true,
    });
  });

  it('reads the advance limits back as the server applies them (placeholders where unset), other fields as stored', async () => {
    const { service, factorySettingRepo } = build();
    factorySettingRepo.seed({
      factoryId: 1,
      key: 'estateAdvances',
      value: { deductionCapPct: 40, maxAmount: 'lots' },
    } as FactorySettingEntity);
    const got = await service.getSettings(1);
    expect(got.estateAdvances).toEqual({
      deductionCapPct: 40,
      maxAmount: 100000,
    });
    expect(got.payroll).toEqual({
      advanceMaxAmount: 50000,
      advanceMaxPctOfGross: 50,
    });
    const saved = await service.updateSettings(
      {
        settings: { estateAdvances: { deductionCapPct: 40, maxAmount: 75000 } },
      },
      admin,
    );
    expect(saved.estateAdvances).toEqual({
      deductionCapPct: 40,
      maxAmount: 75000,
    });
  });

  it('always returns the full security settings, defaults where nothing is stored', async () => {
    const { service } = build();
    expect((await service.getSettings(1)).security).toEqual({
      portalIdleMinutes: 60,
      agentSessionDays: 30,
      tempPasswordHours: 72,
    });
  });

  it('one audit row per CHANGED key, with before → after; an unchanged key is neither written nor audited', async () => {
    const { service, factorySettingRepo, audit } = build();
    factorySettingRepo.seed({
      factoryId: 1,
      key: 'expenses',
      value: { editWindowDays: 7 },
    } as FactorySettingEntity);
    await service.updateSettings(
      {
        settings: {
          expenses: { editWindowDays: 7 },
          payroll: { standardHoursPerDay: 9 },
        },
      },
      admin,
    );
    expect(audit.record).toHaveBeenCalledTimes(1);
    const [, entry] = audit.record.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(entry).toMatchObject({
      action: 'Updated system setting',
      module: 'Administration',
      record: 'System settings · Payroll rules',
      details: 'Changed: standardHoursPerDay',
      before: { payroll: null },
      after: { payroll: { standardHoursPerDay: 9 } },
    });
  });

  it("F8b: refuses the platform's session & security settings (403) — whole request, nothing written or audited", async () => {
    const { service, settingRepo, factorySettingRepo, audit } = build();
    const platformBodies = [
      { security: { portalIdleMinutes: 30 } },
      // the value stored today, sent back unchanged: still refused
      { security: { portalIdleMinutes: 60, agentSessionDays: 30 } },
      { security: { portalIdleMinutes: 4 } },
      { security: {} },
    ];
    for (const settings of platformBodies) {
      await expect(
        service.updateSettings(
          // a valid factory key alongside: refused with it
          { settings: { expenses: { editWindowDays: 3 }, ...settings } },
          admin,
        ),
      ).rejects.toMatchObject({
        status: 403,
        message: 'This setting is managed by the platform.',
      });
    }
    expect(settingRepo.store.size).toBe(0);
    expect(factorySettingRepo.store.size).toBe(0);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('F8b: shows the security settings as read-only (readOnlyKeys), still with their values', async () => {
    const { service } = build();
    const got = await service.getSettings(1);
    expect(got.readOnlyKeys).toEqual(['security']);
    expect(got.security).toEqual({
      portalIdleMinutes: 60,
      agentSessionDays: 30,
      tempPasswordHours: 72,
    });
  });

  it('refuses out-of-range values, unknown and retired keys — and writes nothing', async () => {
    const { service, settingRepo, factorySettingRepo } = build();
    // (the security settings are refused with 403 before any check: see the F8b test)
    const bad = [
      { sessionTimeout: '30' },
      { passwordPolicy: 'strict' },
      { dispatch: { shiftStartTime: '05:00' } },
      { expenses: { editWindowDays: 32 } },
      { payroll: { standardHoursPerDay: 0 } },
      // retired with the inbox (PR 3): even a value the old page would have sent is refused
      { defaultChannel: 'in-app' },
      { notifications: { 'route-assigned': true } },
    ];
    for (const settings of bad) {
      await expect(
        service.updateSettings(
          // a good key alongside (the bad value wins a clash), to show nothing at all is saved
          { settings: { expenses: { editWindowDays: 3 }, ...settings } },
          admin,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(settingRepo.store.size).toBe(0);
    expect(factorySettingRepo.store.size).toBe(0);
  });

  it("F8a: reads and writes only the factory's own rows; the old shared factory keys are never read", async () => {
    const { service, settingRepo, factorySettingRepo } = build();
    // the old copy left in system_settings until M3, and another factory's own row
    settingRepo.seed({
      key: 'expenses',
      value: { editWindowDays: 30 },
    } as SystemSettingEntity);
    factorySettingRepo.seed({
      factoryId: 2,
      key: 'expenses',
      value: { editWindowDays: 14 },
    } as FactorySettingEntity);
    expect(await service.getSettings(1)).not.toHaveProperty('expenses');
    await service.updateSettings(
      { settings: { expenses: { editWindowDays: 3 } } },
      admin,
    );
    expect(
      (
        await factorySettingRepo.findOne({
          where: { factoryId: 1, key: 'expenses' },
        })
      )?.value,
    ).toEqual({ editWindowDays: 3 });
    expect(
      (
        await factorySettingRepo.findOne({
          where: { factoryId: 2, key: 'expenses' },
        })
      )?.value,
    ).toEqual({ editWindowDays: 14 });
    expect(
      (await settingRepo.findOne({ where: { key: 'expenses' } }))?.value,
    ).toEqual({ editWindowDays: 30 });
  });

  it('a field the page sends back unchanged is accepted even if this screen does not edit it', async () => {
    const { service, factorySettingRepo } = build();
    factorySettingRepo.seed({
      factoryId: 1,
      key: 'payroll',
      value: { someLegacyField: 'x', standardHoursPerDay: 8 },
    } as FactorySettingEntity);
    await expect(
      service.updateSettings(
        {
          settings: {
            payroll: { someLegacyField: 'x', standardHoursPerDay: 8 },
          },
        },
        admin,
      ),
    ).resolves.toBeDefined();
    await expect(
      service.updateSettings(
        { settings: { payroll: { someLegacyField: 'y' } } },
        admin,
      ),
    ).rejects.toThrow(/no setting "someLegacyField"/);
  });

  it('hides the retired keys from the read', async () => {
    const { service, settingRepo } = build();
    settingRepo.seed({
      key: 'sessionTimeout',
      value: '30',
    } as SystemSettingEntity);
    settingRepo.seed({
      key: 'passwordPolicy',
      value: 'standard',
    } as SystemSettingEntity);
    settingRepo.seed({
      key: 'notifications',
      value: { 'route-assigned': true },
    } as SystemSettingEntity);
    settingRepo.seed({
      key: 'defaultChannel',
      value: 'in-app',
    } as SystemSettingEntity);
    const got = await service.getSettings(1);
    expect(got).not.toHaveProperty('sessionTimeout');
    expect(got).not.toHaveProperty('passwordPolicy');
    expect(got).not.toHaveProperty('notifications');
    expect(got).not.toHaveProperty('defaultChannel');
    // the rows themselves are left in the table
    expect(settingRepo.store.size).toBe(4);
  });

  it('rejects a non-Administrator', async () => {
    const { service } = build();
    await expect(
      service.updateSettings({ settings: { x: 1 } }, officer),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
