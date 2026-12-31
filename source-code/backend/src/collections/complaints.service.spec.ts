import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DispatchAccessService } from '../dispatch/dispatch-access.service';
import { FactoryEmployee } from '../users/factory-employee.entity';
import type { User } from '../users/user.entity';
import { CollectionSettingsService } from './collection-settings.service';
import type { Actor } from './collections.service';
import { complaintCode } from './complaint-map';
import { ComplaintsService } from './complaints.service';
import type { PublicComplaint, PublicWeightComplaint } from './complaint-map';
import {
  admin,
  buildGradingHarness,
  freezeClock,
  makeRecord,
  manager,
  minutes,
  officer,
  setClock,
  T0,
} from './testing/grading-harness';

const ID = 'GV-2026-0001';
/** within the 5% tolerance of the 150 kg estate weight */
const FAIR = [{ grade: 'Super' as const, weightKg: 148 }];
/** 20% under: grading raises a complaint */
const SHORT = [{ grade: 'Super' as const, weightKg: 120 }];

/** A second Officer who never graded anything. */
const officer2: Actor = {
  name: 'P. Wickrama',
  role: 'Officer',
  sub: 11,
  factoryId: 1,
};

/** A second Administrator (Collections approve) who never graded or raised anything. */
const admin2: Actor = {
  name: 'K. Herath',
  role: 'Administrator',
  sub: 12,
  factoryId: 1,
};

/** A weight complaint's page (the detail answers both kinds). */
function weight(c: PublicComplaint): PublicWeightComplaint {
  if (c.kind !== 'weight')
    throw new Error(`expected a weight complaint, got ${c.kind}`);
  return c;
}

function world() {
  const h = buildGradingHarness();
  // Collections defaults: Administrator approve, Officer edit, Manager view; each factory has its
  // own matrix (F8a)
  for (const factoryId of [1, 2])
    for (const [role, level] of [
      ['Administrator', 'approve'],
      ['Officer', 'edit'],
      ['Manager', 'view'],
    ] as const)
      h.perms.seed({ role, module: 'collection', level, factoryId });
  h.users.seed({
    id: 11,
    role: 'factory_officer',
    status: 'active',
  } as User);
  h.staff.seed({ user_id: 11, factory_id: 1 } as FactoryEmployee);
  h.users.seed({ id: 12, role: 'factory_admin', status: 'active' } as User);
  h.staff.seed({ user_id: 12, factory_id: 1 } as FactoryEmployee);
  const names: Record<number, string> = {
    7: officer.name,
    8: manager.name,
    9: admin.name,
    11: officer2.name,
    12: admin2.name,
  };
  for (const u of h.users.rows) u.name = names[u.id] ?? `User ${u.id}`;
  const service = new ComplaintsService(
    h.complaints as never,
    h.records as never,
    new CollectionSettingsService(h.settingRows as never),
    new DispatchAccessService(h.perms as never),
    h.audit as never,
  );
  const inbox = () =>
    h.notifications.rows
      .filter((n) => n.type === 'complaint')
      .map((n) => [n.userId, n.factoryId]);
  return { h, service, inbox };
}

describe('weight complaints (#208)', () => {
  let w: ReturnType<typeof world>;
  const record = () => w.h.records.rows[0];

  beforeEach(() => {
    freezeClock(T0);
    w = world();
    w.h.records.seed(makeRecord());
  });
  afterEach(() => jest.useRealTimers());

  describe('raised by a person', () => {
    beforeEach(async () => {
      await w.h.grading.setGradeLines(ID, { lines: FAIR }, officer);
    });

    it('needs a description, makes one open complaint, links the delivery and tells the Managers once', async () => {
      await expect(w.service.raise(ID, '   ', officer2)).rejects.toThrow(
        BadRequestException,
      );
      const { created, complaint } = await w.service.raise(
        ID,
        'Owner says the scale read 160 kg',
        officer2,
      );
      expect(created).toBe(true);
      expect(complaint).toMatchObject({
        id: 'C-1',
        status: 'open',
        raisedBy: 'person',
        raisedByName: officer2.name,
        estateKg: 150,
        factoryKg: 148,
        diffKg: -2,
        diffPct: 1.3,
        tolerancePct: 5,
        overTolerance: false,
      });
      expect(complaint.history.map((e) => [e.kind, e.by])).toEqual([
        ['raised-person', officer2.name],
      ]);
      expect(record().mismatch).toEqual({
        complaintId: 'C-1',
        note: 'Owner says the scale read 160 kg',
      });
      // the Manager of factory 1, not the person who raised it
      expect(w.inbox()).toEqual([[8, 1]]);
    });

    it('a repeated tap returns the open complaint instead of a second one, and tells nobody again', async () => {
      await w.service.raise(ID, 'Scale reading disputed', officer2);
      const again = await w.service.raise(
        ID,
        'Scale reading disputed',
        officer2,
      );
      expect(again.created).toBe(false);
      expect(again.complaint.id).toBe('C-1');
      expect(w.h.complaints.rows).toHaveLength(1);
      expect(w.inbox()).toHaveLength(1);
    });

    it('an acknowledged complaint still counts as open', async () => {
      await w.service.raise(ID, 'Scale reading disputed', officer2);
      await w.service.acknowledge('C-1', officer);
      const again = await w.service.raise(ID, 'Another one', admin);
      expect(again).toMatchObject({ created: false, complaint: { id: 'C-1' } });
    });

    it('another factory’s delivery is a 404; an ungraded delivery has no weight to compare', async () => {
      w.h.records.seed(makeRecord({ id: 'OTHER', factoryId: 2 }));
      await expect(w.service.raise('OTHER', 'x x x', officer2)).rejects.toThrow(
        NotFoundException,
      );
      w.h.records.seed(makeRecord({ id: 'UNGRADED' }));
      await expect(
        w.service.raise('UNGRADED', 'x x x', officer2),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('acknowledge and resolve', () => {
    beforeEach(async () => {
      // Officer 7 grades it 20% short: grading raises C-1
      await w.h.grading.setGradeLines(ID, { lines: SHORT }, officer);
    });

    it('grading raises it once, audited as raised by grading, and tells the Managers once', async () => {
      expect(w.h.complaints.rows).toHaveLength(1);
      expect(w.inbox()).toEqual([[8, 1]]);
      const c = weight(await w.service.detail('C-1', admin));
      expect(c.raisedBy).toBe('system');
      expect(c.history.map((e) => [e.kind, e.by])).toEqual([
        ['raised-system', officer.name],
      ]);
      expect(c.overTolerance).toBe(true);
      // an edit in the open window that is still short refreshes it: no second complaint or notice
      await w.h.grading.setGradeLines(
        ID,
        { lines: [{ grade: 'Super', weightKg: 121 }], reason: 'recount' },
        officer,
      );
      expect(w.h.complaints.rows).toHaveLength(1);
      expect(w.inbox()).toHaveLength(1);
    });

    it('acknowledge: open → acknowledged, once, audited', async () => {
      const c = await w.service.acknowledge('C-1', officer2);
      expect(c.status).toBe('acknowledged');
      expect(c.history.map((e) => e.kind)).toEqual([
        'raised-system',
        'acknowledged',
      ]);
      await expect(w.service.acknowledge('C-1', officer2)).rejects.toThrow(
        ConflictException,
      );
    });

    it('the grader, a view-only Manager and an empty note are refused; the page says why and who can', async () => {
      const asGrader = await w.service.detail('C-1', officer);
      expect(asGrader.canResolve).toEqual({
        allowed: false,
        // the grading Officer has only edit; the grader block itself is the next test (with approve)
        reason: 'Resolving needs Collections approve permission.',
        // only Collections approve resolves: Officer 2 (edit) isn't listed
        who: [admin.name, admin2.name],
      });
      await expect(
        w.service.resolve('C-1', 'Checked the scale', officer),
      ).rejects.toThrow(ForbiddenException);

      const asManager = await w.service.detail('C-1', manager);
      expect(asManager.canResolve.allowed).toBe(false);
      expect(asManager.canAcknowledge).toBe(false);
      await expect(
        w.service.resolve('C-1', 'Checked the scale', manager),
      ).rejects.toThrow(ForbiddenException);

      await expect(w.service.resolve('C-1', '  ', admin2)).rejects.toThrow(
        BadRequestException,
      );
      expect(w.h.complaints.rows[0].status).toBe('open');
    });

    it('Collections edit can acknowledge but not resolve; only approve resolves', async () => {
      const asOfficer = await w.service.detail('C-1', officer2);
      expect(asOfficer.canAcknowledge).toBe(true);
      expect(asOfficer.canResolve).toEqual({
        allowed: false,
        reason: 'Resolving needs Collections approve permission.',
        who: [admin.name, admin2.name],
      });
      await w.service.acknowledge('C-1', officer2);
      await expect(
        w.service.resolve('C-1', 'Checked the scale', officer2),
      ).rejects.toThrow(
        /approve permission\. It can be resolved by: A\. Bandara, K\. Herath\./,
      );
      expect(w.h.complaints.rows[0].status).toBe('acknowledged');

      const c = await w.service.resolve('C-1', 'Checked the scale', admin2);
      expect(c.status).toBe('resolved');
    });

    it('the person who graded can’t resolve it even with approve permission', async () => {
      // the Administrator (approve) edited the grading in the open window
      w.h.auditRows.rows.push({
        ...w.h.auditRows.rows[0],
        id: 'AUD-X',
        userId: admin.sub!,
        userName: admin.name,
        action: 'Edited grading (open window)',
        recordHref: `/collections/${ID}`,
      });
      const c = await w.service.detail('C-1', admin);
      expect(c.canResolve.allowed).toBe(false);
      expect(c.canResolve.who).toEqual([admin2.name]);
      await expect(
        w.service.resolve('C-1', 'Checked the scale', admin),
      ).rejects.toThrow(/It can be resolved by: K\. Herath\./);
    });

    it('resolve: a note, audited, the owner told once; no weight and no payment changes', async () => {
      const before = JSON.stringify({
        lines: record().gradeLines,
        weightKg: record().weightKg,
        settlementId: record().settlementId,
      });
      const settlementsBefore = JSON.stringify(w.h.settlements.rows);

      const c = await w.service.resolve(
        'C-1',
        'Scale at the estate re-checked: it reads 25 kg high',
        admin2,
      );
      expect(c.status).toBe('resolved');
      expect(c.canResolve).toMatchObject({
        allowed: false,
        reason: 'This complaint is resolved.',
      });
      expect(c.history.map((e) => [e.kind, e.note])).toEqual([
        ['raised-system', null],
        ['resolved', 'Scale at the estate re-checked: it reads 25 kg high'],
      ]);

      // the estate owner (user 77): one row, no factory, linked to the complaint
      const owner = w.h.notifications.rows.filter((n) => n.userId === 77);
      expect(
        owner
          .filter((n) => n.type === 'complaint')
          .map((n) => ({
            factoryId: n.factoryId,
            referenceType: n.referenceType,
            referenceId: n.referenceId,
            dedupeKey: n.dedupeKey,
          })),
      ).toEqual([
        {
          factoryId: null,
          referenceType: 'complaint',
          referenceId: 1,
          dedupeKey: 'complaint-resolved:1',
        },
      ]);

      await expect(
        w.service.resolve('C-1', 'again please', admin),
      ).rejects.toThrow(ConflictException);
      expect(
        w.h.notifications.rows.filter(
          (n) => n.userId === 77 && n.type === 'complaint',
        ),
      ).toHaveLength(1);

      expect(
        JSON.stringify({
          lines: record().gradeLines,
          weightKg: record().weightKg,
          settlementId: record().settlementId,
        }),
      ).toBe(before);
      expect(JSON.stringify(w.h.settlements.rows)).toBe(settlementsBefore);
    });

    it('the person who raised it can’t resolve it, even with approve permission', async () => {
      w.h.records.seed(makeRecord({ id: 'P' }));
      await w.h.grading.setGradeLines('P', { lines: FAIR }, officer);
      const { complaint } = await w.service.raise(
        'P',
        'Owner disputes it',
        admin,
      );
      expect(complaint.canResolve).toMatchObject({
        allowed: false,
        reason: 'You raised this complaint, so someone else must resolve it.',
      });
      await expect(
        w.service.resolve(complaint.id, 'Checked', admin),
      ).rejects.toThrow(ForbiddenException);
      // the raiser is blocked and Officers have only edit, so only the other Administrator can
      expect(complaint.canResolve.who).toEqual([admin2.name]);
    });

    it('another factory’s complaint is a 404 for every step', async () => {
      const other: Actor = { ...officer2, factoryId: 2 };
      await expect(w.service.detail('C-1', other)).rejects.toThrow(
        NotFoundException,
      );
      await expect(w.service.acknowledge('C-1', other)).rejects.toThrow(
        NotFoundException,
      );
      await expect(w.service.resolve('C-1', 'Checked', other)).rejects.toThrow(
        NotFoundException,
      );
      await expect(w.service.detail('nonsense', admin)).rejects.toThrow(
        NotFoundException,
      );
      expect(w.h.complaints.rows[0].status).toBe('open');
    });
  });

  describe('grading closes only the complaints it raised', () => {
    it('a regrade back within tolerance closes grading’s open complaint', async () => {
      await w.h.grading.setGradeLines(ID, { lines: SHORT }, officer);
      await w.h.grading.setGradeLines(
        ID,
        { lines: FAIR, reason: 'typo' },
        officer,
      );
      expect(w.h.complaints.rows[0].status).toBe('resolved');
      expect(record().mismatch).toBeNull();
      const c = await w.service.detail('C-1', admin);
      expect(c.history.map((e) => e.kind)).toEqual([
        'raised-system',
        'closed-regrade',
      ]);
    });

    it('an acknowledged one stays for a person, and a regrade still short makes no duplicate', async () => {
      await w.h.grading.setGradeLines(ID, { lines: SHORT }, officer);
      await w.service.acknowledge('C-1', officer2);
      await w.h.grading.setGradeLines(
        ID,
        { lines: [{ grade: 'Super', weightKg: 119 }], reason: 'recount' },
        officer,
      );
      expect(w.h.complaints.rows).toHaveLength(1);
      await w.h.grading.setGradeLines(
        ID,
        { lines: FAIR, reason: 'typo' },
        officer,
      );
      expect(w.h.complaints.rows[0].status).toBe('acknowledged');
      expect(record().mismatch?.complaintId).toBe('C-1');
    });

    it('a complaint a person raised is never closed or rewritten by grading', async () => {
      await w.h.grading.setGradeLines(ID, { lines: FAIR }, officer);
      await w.service.raise(ID, 'Owner disputes the weight', officer2);
      await w.h.grading.setGradeLines(
        ID,
        { lines: SHORT, reason: 'recount' },
        officer,
      );
      expect(w.h.complaints.rows).toHaveLength(1);
      expect(w.h.complaints.rows[0].description).toBe(
        'Owner disputes the weight',
      );
      await w.h.grading.setGradeLines(
        ID,
        { lines: FAIR, reason: 'recount' },
        officer,
      );
      expect(w.h.complaints.rows[0].status).toBe('open');
    });
  });

  describe('the list and the dashboard figure', () => {
    beforeEach(async () => {
      w.h.records.seed(
        makeRecord({ id: 'B', estateId: 2, estateName: 'Hill Top' }),
        makeRecord({ id: 'X', factoryId: 2 }),
      );
      await w.h.grading.setGradeLines(ID, { lines: SHORT }, officer);
      setClock(minutes(T0, 60 * 24 * 3));
      await w.h.grading.setGradeLines('B', { lines: SHORT }, officer);
      // another factory's complaint, raised the same way
      w.h.complaints.seed({
        type: 'weight_mismatch',
        raisedByUserId: 7,
        collectionRecordId: 'X',
        description: 'other factory',
        status: 'open',
        createdAt: T0,
        factoryId: 2,
        fertilizerRequestId: null,
      } as never);
      await w.service.resolve('C-1', 'Checked and closed', admin2);
    });

    it('only this factory, with the status, estate and date filters', async () => {
      const ids = async (f: Parameters<ComplaintsService['list']>[0]) =>
        (await w.service.list(f, admin)).map((r) => r.id);
      expect(await ids({})).toEqual(expect.arrayContaining(['C-1', 'C-2']));
      expect(await ids({})).toHaveLength(2);
      expect(await ids({ status: 'unresolved' })).toEqual(['C-2']);
      expect(await ids({ status: 'resolved' })).toEqual(['C-1']);
      expect(await ids({ estateId: 2 })).toEqual(['C-2']);
      expect(await ids({ from: '2026-08-12' })).toEqual(['C-2']);
      expect(await ids({ to: '2026-08-10' })).toEqual(['C-1']);
    });

    it('openCount counts open and acknowledged in one factory', async () => {
      expect(await w.service.openCount(1)).toBe(1);
      await w.service.acknowledge('C-2', officer2);
      expect(await w.service.openCount(1)).toBe(1);
      expect(await w.service.openCount(2)).toBe(1);
    });
  });

  it('a complaint from before its steps were audited starts with "raised by grading"', async () => {
    w.h.records.rows[0].gradeLines = SHORT.map(
      (l) => ({ grade: 'super', weightKg: String(l.weightKg) }) as never,
    );
    w.h.complaints.seed({
      type: 'weight_mismatch',
      raisedByUserId: 7,
      collectionRecordId: ID,
      description: 'Estate weight 150 kg vs factory graded total 120 kg',
      status: 'open',
      createdAt: T0,
      factoryId: 1,
      fertilizerRequestId: null,
    } as never);
    const c = await w.service.detail('C-1', admin);
    expect(c.raisedBy).toBe('system');
    expect(c.history).toEqual([
      {
        at: T0.toISOString(),
        kind: 'raised-system',
        by: officer.name,
        role: '',
        note: null,
      },
    ]);
  });
});

describe('each factory its own tolerance (F8a)', () => {
  /** factory 2's Officer */
  const officerB: Actor = {
    name: 'B. Silva',
    role: 'Officer',
    sub: 21,
    factoryId: 2,
  };
  /** 2% under the 150 kg estate weight: inside 5%, outside 1% */
  const GAP = [{ grade: 'Super' as const, weightKg: 147 }];

  it('the complaint page and grading use the complaint’s own factory’s tolerance', async () => {
    freezeClock(T0);
    const w = world();
    w.h.setSetting({ mismatchTolerancePct: 5 }, 1);
    w.h.setSetting({ mismatchTolerancePct: 1 }, 2);
    w.h.users.seed({
      id: 21,
      role: 'factory_officer',
      status: 'active',
      name: officerB.name,
    } as User);
    w.h.staff.seed({ user_id: 21, factory_id: 2 } as FactoryEmployee);
    w.h.records.seed(makeRecord(), makeRecord({ id: 'B-1', factoryId: 2 }));

    // the same 2% gap: grading raises a complaint only in factory 2 (1%)
    await w.h.grading.setGradeLines(ID, { lines: GAP }, officer);
    await w.h.grading.setGradeLines('B-1', { lines: GAP }, officerB);
    expect(
      w.h.complaints.rows.map((c) => [c.factoryId, c.collectionRecordId]),
    ).toEqual([[2, 'B-1']]);
    const b = await w.service.detail(
      complaintCode(w.h.complaints.rows[0].id),
      officerB,
    );
    expect(b).toMatchObject({
      tolerancePct: 1,
      diffPct: 2,
      overTolerance: true,
    });

    // factory 1: a person raises one on the same gap; its page shows factory 1's 5%
    const { complaint: a } = await w.service.raise(
      ID,
      'Owner says the scale read 150 kg',
      officer2,
    );
    expect(a).toMatchObject({
      tolerancePct: 5,
      diffPct: 2,
      overTolerance: false,
    });

    // each factory sees only its own complaint
    await expect(w.service.detail(b.id, officer)).rejects.toThrow(
      NotFoundException,
    );
    await expect(w.service.detail(a.id, officerB)).rejects.toThrow(
      NotFoundException,
    );
    jest.useRealTimers();
  });
});
