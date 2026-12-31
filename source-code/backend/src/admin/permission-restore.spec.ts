import { defaultMatrix } from '../auth/default-permissions';
import { MODULE_KEYS, PORTAL_ROLES, SEPARATED_KEYS } from './admin-map';
import {
  assertNoLockout,
  LockoutError,
  restorePlan,
  sameChanges,
  type StoredCell,
} from './permission-restore';

/** Every cell at its default level — a factory that was never changed. */
function defaultRows(): StoredCell[] {
  const d = defaultMatrix();
  return PORTAL_ROLES.flatMap((role) =>
    MODULE_KEYS.map((module) => ({ role, module, level: d[role][module] })),
  );
}

describe('restorePlan (#190)', () => {
  it('has nothing to change for a factory at its defaults', () => {
    const plan = restorePlan(defaultRows());
    expect(plan.changes).toEqual([]);
    expect(plan.fill).toEqual([]);
    expect(plan.after).toEqual(defaultMatrix());
  });

  it('lists every customised cell, from the stored level to the default', () => {
    const rows = defaultRows().map((r) =>
      r.role === 'Officer' && r.module === 'routes'
        ? { ...r, level: 'approve' }
        : r.role === 'Manager' && r.module === 'payroll'
          ? { ...r, level: 'none' }
          : r,
    );
    const d = defaultMatrix();
    expect(restorePlan(rows).changes).toEqual([
      {
        role: 'Officer',
        module: 'routes',
        from: 'approve',
        to: d.Officer.routes,
      },
      {
        role: 'Manager',
        module: 'payroll',
        from: 'none',
        to: d.Manager.payroll,
      },
    ]);
  });

  it('writes never-had keys: a change when the default grants access, a silent fill when it is None', () => {
    const d = defaultMatrix();
    const grantKey = MODULE_KEYS.find((k) => d.Officer[k] !== 'none')!;
    const noneKey = MODULE_KEYS.find((k) => d.Officer[k] === 'none')!;
    const rows = defaultRows().filter(
      (r) =>
        !(
          r.role === 'Officer' &&
          (r.module === grantKey || r.module === noneKey)
        ),
    );
    const plan = restorePlan(rows);
    expect(plan.changes).toEqual([
      {
        role: 'Officer',
        module: grantKey,
        from: 'none',
        to: d.Officer[grantKey],
      },
    ]);
    expect(plan.fill).toEqual([{ role: 'Officer', module: noneKey }]);
  });

  it('repairs a dropped or lowered Administrator cell back to Approve (no lockout)', () => {
    // a factory whose Administrator rows were all set to None, and the dashboard row dropped
    const rows = defaultRows()
      .filter((r) => !(r.role === 'Administrator' && r.module === 'dashboard'))
      .map((r) => (r.role === 'Administrator' ? { ...r, level: 'none' } : r));
    const plan = restorePlan(rows);
    for (const k of MODULE_KEYS) {
      if (SEPARATED_KEYS.includes(k)) continue;
      expect(plan.after.Administrator[k]).toBe('approve');
      expect(plan.changes).toContainEqual({
        role: 'Administrator',
        module: k,
        from: 'none',
        to: 'approve',
      });
    }
    expect(plan.after.Administrator.administration).toBe('approve');
  });

  it('ignores rows of other roles (the ReceivingOfficer row) and unknown keys', () => {
    const rows = [
      ...defaultRows(),
      { role: 'ReceivingOfficer', module: 'dispatch', level: 'edit' },
      { role: 'Officer', module: 'retiredKey', level: 'approve' },
    ];
    expect(restorePlan(rows).changes).toEqual([]);
  });

  it('refuses a default list that would lock the Administrator out', () => {
    const broken = defaultMatrix();
    broken.Administrator.administration = 'view';
    expect(() => restorePlan(defaultRows(), broken)).toThrow(LockoutError);
    const capped = defaultMatrix();
    capped.Administrator.expenses = 'approve';
    expect(() => assertNoLockout(capped)).toThrow(LockoutError);
    expect(() => assertNoLockout(defaultMatrix())).not.toThrow();
  });
});

describe('sameChanges', () => {
  const planned = [
    {
      role: 'Officer' as const,
      module: 'routes' as const,
      from: 'approve' as const,
      to: 'edit' as const,
    },
    {
      role: 'Manager' as const,
      module: 'payroll' as const,
      from: 'none' as const,
      to: 'approve' as const,
    },
  ];
  it('accepts the same cells in any order', () => {
    expect(
      sameChanges(
        [
          { role: 'Manager', module: 'payroll', level: 'approve' },
          { role: 'Officer', module: 'routes', level: 'edit' },
        ],
        planned,
      ),
    ).toBe(true);
  });
  it('refuses a partial list, another level, or a cell sent twice', () => {
    expect(
      sameChanges(
        [{ role: 'Officer', module: 'routes', level: 'edit' }],
        planned,
      ),
    ).toBe(false);
    expect(
      sameChanges(
        [
          { role: 'Officer', module: 'routes', level: 'view' },
          { role: 'Manager', module: 'payroll', level: 'approve' },
        ],
        planned,
      ),
    ).toBe(false);
    expect(
      sameChanges(
        [
          { role: 'Officer', module: 'routes', level: 'edit' },
          { role: 'Officer', module: 'routes', level: 'edit' },
        ],
        planned,
      ),
    ).toBe(false);
  });
});
