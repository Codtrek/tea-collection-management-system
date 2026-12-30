import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { FERTILIZER_COMPLAINT_HOURS } from './complaint-windows';
import {
  FR,
  REQUEST_ID,
  buildComplaintsWorld,
  estateManager,
  freeAdmin,
  hoursBefore,
  owner,
  ownerB,
} from './testing/complaints-harness';
import {
  T0,
  admin,
  freezeClock,
  makeRecord,
  makeSettlement,
  officer,
} from './testing/grading-harness';

const ID = 'GV-2026-0001';

/** The 400's body: the code the app reads. */
async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof BadRequestException || err instanceof ForbiddenException)
      return (err.getResponse() as { code: string }).code;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('complaints from the estate app (#208)', () => {
  let w: ReturnType<typeof buildComplaintsWorld>;

  beforeEach(async () => {
    freezeClock(T0);
    w = buildComplaintsWorld();
    w.h.records.seed(makeRecord());
    await w.h.grading.setGradeLines(
      ID,
      {
        lines: [
          { grade: 'Super', weightKg: 100 },
          { grade: 'Normal', weightKg: 45 },
        ],
      },
      officer,
    );
  });
  afterEach(() => jest.useRealTimers());

  describe('the owner’s graded deliveries', () => {
    it('newest first, 20 a page, kg and grades only; the manager is refused and another owner gets 404', async () => {
      for (let i = 1; i <= 24; i++)
        w.h.records.seed(
          makeRecord({
            id: `GV-OLD-${String(i).padStart(2, '0')}`,
            collectionDate: `2026-07-${String(i).padStart(2, '0')}`,
            gradeLines: [
              { grade: 'super', weightKg: '10.00', gradedBy: 'S. Fernando' },
            ] as never,
          }),
        );
      // not graded: never listed
      w.h.records.seed(
        makeRecord({ id: 'GV-NEW', collectionDate: '2026-08-11' }),
      );
      const first = await w.ownerService.deliveries(owner, 1);
      expect(first).toMatchObject({ total: 25, page: 1, pageSize: 20 });
      expect(first.items[0]).toEqual({
        id: ID,
        date: '2026-08-10',
        estateKg: 150,
        factoryKg: 145,
        diffKg: -5,
        grades: [
          { grade: 'Super', kg: 100 },
          { grade: 'Normal', kg: 45 },
        ],
        complaint: null,
        canComplain: true,
        closedReason: null,
      });
      expect(first.items[1].id).toBe('GV-OLD-24');
      expect(JSON.stringify(first)).not.toMatch(/Fernando|Rs|price/i);
      const second = await w.ownerService.deliveries(owner, 1, 2);
      expect(second.items.map((r) => r.id)).toEqual([
        'GV-OLD-05',
        'GV-OLD-04',
        'GV-OLD-03',
        'GV-OLD-02',
        'GV-OLD-01',
      ]);
      expect(await codeOf(w.ownerService.deliveries(estateManager, 1))).toBe(
        'OWNER_ONLY',
      );
      await expect(w.ownerService.deliveries(ownerB, 1)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('a processed month is closed (SETTLED); a pending one is open', async () => {
      w.h.settlements.seed(
        makeSettlement({ period: 'August 2026', status: 'pending' }),
      );
      expect(
        (await w.ownerService.deliveries(owner, 1)).items[0],
      ).toMatchObject({ canComplain: true, closedReason: null });
      w.h.settlements.rows[0].status = 'processed';
      expect(
        (await w.ownerService.deliveries(owner, 1)).items[0],
      ).toMatchObject({ canComplain: false, closedReason: 'SETTLED' });
    });
  });

  describe('a weight complaint', () => {
    it('needs a description; the owner raises one; the Managers are told; the portal shows it', async () => {
      expect(await codeOf(w.ownerService.raiseWeight(owner, ID, '  '))).toBe(
        'DESCRIPTION_REQUIRED',
      );
      expect(
        await codeOf(w.ownerService.raiseWeight(owner, ID, undefined)),
      ).toBe('DESCRIPTION_REQUIRED');
      const { created, complaint } = await w.ownerService.raiseWeight(
        owner,
        ID,
        'My scale read 160 kg at pickup',
      );
      expect(created).toBe(true);
      expect(complaint).toEqual({
        id: 'C-1',
        kind: 'weight',
        status: 'open',
        raisedAt: T0.toISOString(),
        raisedBy: 'You',
        description: 'My scale read 160 kg at pickup',
        estate: { id: 'EST-0001', name: 'Green Valley Estate' },
        delivery: {
          id: ID,
          date: '2026-08-10',
          estateKg: 150,
          factoryKg: 145,
          diffKg: -5,
          grades: [
            { grade: 'Super', kg: 100 },
            { grade: 'Normal', kg: 45 },
          ],
        },
        fertilizer: null,
        history: [{ at: T0.toISOString(), step: 'raised', by: 'You' }],
        finalNote: null,
        resolvedAt: null,
      });
      expect(w.h.complaints.rows[0]).toMatchObject({
        factoryId: 1,
        raisedByUserId: 77,
        type: 'weight_mismatch',
      });
      // audited for the delivery's factory, with the owner as the actor
      expect(w.h.audit.recordOrThrow).toHaveBeenLastCalledWith(
        { name: 'Estate Owner', role: 'Estate Owner', sub: 77 },
        expect.objectContaining({
          action: 'Raised a weight complaint',
          module: 'Collection',
          factoryId: 1,
        }),
        expect.anything(),
      );
      expect(w.staffNotices()).toEqual([[8, 'New weight complaint C-1']]);
      const onPortal = await w.service.detail('C-1', officer);
      expect(onPortal).toMatchObject({ raisedBy: 'person', kind: 'weight' });
    });

    it('a repeated tap returns the open one; a second complaint only after it is resolved', async () => {
      await w.ownerService.raiseWeight(owner, ID, 'Scale read 160 kg');
      const again = await w.ownerService.raiseWeight(owner, ID, 'Again');
      expect(again.created).toBe(false);
      expect(again.complaint.id).toBe('C-1');
      expect(w.h.complaints.rows).toHaveLength(1);
      expect(w.staffNotices()).toHaveLength(1);
      await w.service.resolve('C-1', 'Scale checked', admin);
      const next = await w.ownerService.raiseWeight(owner, ID, 'Still wrong');
      expect(next).toMatchObject({ created: true, complaint: { id: 'C-2' } });
    });

    it('not before grading (NOT_GRADED), not after the month is processed (SETTLED)', async () => {
      w.h.records.seed(makeRecord({ id: 'UNGRADED' }));
      expect(
        await codeOf(w.ownerService.raiseWeight(owner, 'UNGRADED', 'Wrong')),
      ).toBe('NOT_GRADED');
      w.h.settlements.seed(makeSettlement({ period: 'August 2026' }));
      expect(await codeOf(w.ownerService.raiseWeight(owner, ID, 'Wrong'))).toBe(
        'SETTLED',
      );
      // a read-only legacy month is settled too
      w.h.settlements.rows[0].status = 'legacy';
      expect(await codeOf(w.ownerService.raiseWeight(owner, ID, 'Wrong'))).toBe(
        'SETTLED',
      );
      expect(w.h.complaints.rows).toHaveLength(0);
    });

    it('the estate manager is refused (403); another owner and a missing delivery are 404', async () => {
      expect(
        await codeOf(w.ownerService.raiseWeight(estateManager, ID, 'Wrong')),
      ).toBe('OWNER_ONLY');
      await expect(
        w.ownerService.raiseWeight(ownerB, ID, 'Wrong'),
      ).rejects.toThrow(NotFoundException);
      await expect(
        w.ownerService.raiseWeight(owner, 'NOPE', 'Wrong'),
      ).rejects.toThrow(NotFoundException);
      expect(w.h.complaints.rows).toHaveLength(0);
    });
  });

  describe('a fertilizer complaint', () => {
    const deadline = new Date(
      hoursBefore(T0, 2).getTime() + FERTILIZER_COMPLAINT_HOURS * 3600_000,
    );

    it('within 48 hours of the last delivered part reaching the server, with the exact deadline', async () => {
      w.seedRequest();
      const { created, complaint } = await w.ownerService.raiseFertilizer(
        owner,
        FR,
        'Two bags torn',
        new Date(deadline.getTime() - 1000),
      );
      expect(created).toBe(true);
      expect(complaint).toMatchObject({
        id: 'C-1',
        kind: 'fertilizer',
        raisedBy: 'You',
        estate: { id: 'EST-0001', name: 'Green Valley Estate' },
        delivery: null,
        fertilizer: {
          requestId: FR,
          item: 'Urea Fertilizer',
          deliveredKg: 50,
          part: { date: '2026-08-10', kg: 30 },
          complaintDeadline: deadline.toISOString(),
        },
      });
      expect(w.h.complaints.rows[0]).toMatchObject({
        type: 'fertilizer_quality',
        fertilizerRequestId: REQUEST_ID,
        factoryId: 1,
      });
      expect(w.staffNotices()).toEqual([[8, 'New fertilizer complaint C-1']]);
    });

    it('at the deadline it is closed (WINDOW_CLOSED); the server time counts, not the phone’s', async () => {
      w.seedRequest();
      expect(
        await codeOf(
          w.ownerService.raiseFertilizer(owner, FR, 'Torn bags', deadline),
        ),
      ).toBe('WINDOW_CLOSED');
      // the device time is an hour earlier: by it the window would already be closed here
      const { created } = await w.ownerService.raiseFertilizer(
        owner,
        FR,
        'Torn bags',
        new Date(deadline.getTime() - 30 * 60_000),
      );
      expect(created).toBe(true);
    });

    it('a request delivered in parts: the window runs from the last part', async () => {
      // part 2 arrived 47 h before T0; part 1 earlier still
      w.seedRequest({}, hoursBefore(T0, 47));
      expect(
        (await w.ownerService.raiseFertilizer(owner, FR, 'Short', T0)).created,
      ).toBe(true);
    });

    it('nothing delivered yet (NOT_DELIVERED); the manager 403; another owner 404', async () => {
      w.seedRequest({ status: 'Out for delivery', deliveredQtyKg: '0' });
      for (const d of w.deliveries.rows) d.outcome = null;
      expect(
        await codeOf(w.ownerService.raiseFertilizer(owner, FR, 'Late', T0)),
      ).toBe('NOT_DELIVERED');
      expect(
        await codeOf(
          w.ownerService.raiseFertilizer(estateManager, FR, 'Late', T0),
        ),
      ).toBe('OWNER_ONLY');
      await expect(
        w.ownerService.raiseFertilizer(ownerB, FR, 'Late', T0),
      ).rejects.toThrow(NotFoundException);
      await expect(
        w.ownerService.raiseFertilizer(owner, 'FR-2026-9999', 'Late', T0),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('reading', () => {
    beforeEach(async () => {
      w.seedRequest();
      await w.ownerService.raiseFertilizer(owner, FR, 'Two bags torn', T0);
      await w.service.raise(ID, 'Scale disputed by the factory', freeAdmin);
    });

    it('every complaint on the owner’s estates, newest first; staff are "Factory", never by name', async () => {
      await w.service.acknowledge('C-1', officer);
      await w.service.resolve('C-1', 'Two bags replaced', freeAdmin);
      const list = await w.ownerService.list(owner);
      expect(list.map((c) => [c.id, c.kind, c.raisedBy])).toEqual([
        ['C-2', 'weight', 'Factory'],
        ['C-1', 'fertilizer', 'You'],
      ]);
      const c1 = list[1];
      expect(c1.history.map((h) => [h.step, h.by])).toEqual([
        ['raised', 'You'],
        ['acknowledged', 'Factory'],
        ['resolved', 'Factory'],
      ]);
      expect(c1).toMatchObject({
        status: 'resolved',
        finalNote: 'Two bags replaced',
        resolvedAt: T0.toISOString(),
      });
      const text = JSON.stringify(list);
      for (const staff of [
        officer.name,
        freeAdmin.name,
        admin.name,
        'D. Silva',
      ])
        expect(text).not.toContain(staff);
      expect(
        (await w.ownerService.list(owner, { status: 'unresolved' })).map(
          (c) => c.id,
        ),
      ).toEqual(['C-2']);
    });

    it('the manager reads the estate’s complaints (the owner’s say "Estate owner")', async () => {
      const list = await w.ownerService.list(estateManager);
      expect(list.map((c) => [c.id, c.raisedBy])).toEqual([
        ['C-2', 'Factory'],
        ['C-1', 'Estate owner'],
      ]);
      expect(
        (await w.ownerService.detail(estateManager, 'C-1')).history[0].by,
      ).toBe('Estate owner');
    });

    it('another owner sees none of them and gets 404 for each', async () => {
      expect(await w.ownerService.list(ownerB)).toEqual([]);
      for (const id of ['C-1', 'C-2', 'C-99', 'nonsense'])
        await expect(w.ownerService.detail(ownerB, id)).rejects.toThrow(
          NotFoundException,
        );
      await expect(
        w.ownerService.list(ownerB, { estateId: 1 }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
