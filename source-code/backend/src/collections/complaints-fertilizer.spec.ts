import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type {
  PublicComplaint,
  PublicFertilizerComplaint,
} from './complaint-map';
import {
  FR,
  adminB,
  agentAdmin,
  approverAdmin,
  buildComplaintsWorld,
  freeAdmin,
  handoverAdmin,
  owner,
} from './testing/complaints-harness';
import {
  T0,
  freezeClock,
  makeRecord,
  officer,
  setClock,
} from './testing/grading-harness';

function fertilizer(c: PublicComplaint): PublicFertilizerComplaint {
  if (c.kind !== 'fertilizer')
    throw new Error(`expected fertilizer, got ${c.kind}`);
  return c;
}

const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

describe('fertilizer complaints on the portal (#208)', () => {
  let w: ReturnType<typeof buildComplaintsWorld>;

  /** C-1: the owner's fertilizer complaint on FR-2026-0014; C-2: a weight complaint by the Officer. */
  beforeEach(async () => {
    freezeClock(T0);
    w = buildComplaintsWorld();
    w.seedRequest();
    await w.ownerService.raiseFertilizer(
      owner,
      FR,
      'Two bags were torn and wet',
      T0,
    );
    w.h.records.seed(makeRecord());
    await w.h.grading.setGradeLines(
      'GV-2026-0001',
      { lines: [{ grade: 'Super', weightKg: 148 }] },
      officer,
    );
    await w.service.raise('GV-2026-0001', 'Scale disputed', {
      ...freeAdmin,
    });
  });
  afterEach(() => jest.useRealTimers());

  describe('who sees which kind', () => {
    it('lists both kinds with both permissions, newest first, and filters by type', async () => {
      const all = await w.service.list({}, officer);
      expect(all.map((r) => [r.id, r.kind])).toEqual([
        ['C-2', 'weight'],
        ['C-1', 'fertilizer'],
      ]);
      const only = await w.service.list({ type: 'fertilizer' }, officer);
      expect(only).toEqual([
        expect.objectContaining({
          id: 'C-1',
          kind: 'fertilizer',
          raisedBy: 'person',
          raisedByName: 'K. Perera',
          estate: { id: 1, name: 'Green Valley Estate' },
          request: {
            id: FR,
            item: 'Urea Fertilizer',
            deliveredKg: 50,
            deliveredOn: '2026-08-10',
          },
          description: 'Two bags were torn and wet',
        }),
      ]);
    });

    it('with Fertilizer view but no Collections, only fertilizer complaints; a weight one is 404', async () => {
      w.setLevel('Officer', 'collection', 'none');
      expect((await w.service.list({}, officer)).map((r) => r.kind)).toEqual([
        'fertilizer',
      ]);
      expect(await w.service.list({ type: 'weight' }, officer)).toEqual([]);
      await expect(w.service.detail('C-2', officer)).rejects.toThrow(
        NotFoundException,
      );
      await expect(w.service.acknowledge('C-2', officer)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('with Collections view but no Fertilizer, only weight complaints; a fertilizer one is 404', async () => {
      w.setLevel('Officer', 'fertilizer', 'none');
      w.setLevel('Officer', 'collection', 'view');
      expect((await w.service.list({}, officer)).map((r) => r.kind)).toEqual([
        'weight',
      ]);
      await expect(w.service.detail('C-1', officer)).rejects.toThrow(
        NotFoundException,
      );
    });

    it("another factory's staff get 404 and an empty list", async () => {
      expect(await w.service.list({}, adminB)).toEqual([]);
      await expect(w.service.detail('C-1', adminB)).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        w.service.resolve('C-1', 'Checked it', adminB),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('the page', () => {
    it('shows the item, amount, every delivery part, the agent and the owner’s confirmation', async () => {
      const c = fertilizer(await w.service.detail('C-1', officer));
      expect(c.request).toEqual({
        id: FR,
        item: 'Urea Fertilizer',
        deliveredKg: 50,
        deliveredOn: '2026-08-10',
        status: 'Delivered',
        quantityKg: 50,
        approvedKg: 50,
        ratePerKg: 90,
        chargedRs: 4500,
        paymentMethod: 'Cash',
      });
      expect(
        c.parts.map((p) => [
          p.attemptNo,
          p.outcome,
          p.deliveredKg,
          p.agentName,
        ]),
      ).toEqual([
        [1, 'partial', 20, 'N. Perera'],
        [2, 'delivered', 30, 'D. Silva'],
      ]);
      // the complaint is about the last delivered part (the table keeps no part)
      expect(c.part).toMatchObject({
        attemptNo: 2,
        deliveredKg: 30,
        ownerName: 'K. Perera',
        handoverBy: handoverAdmin.name,
        recordedAt: '2026-08-10T07:00:00.000Z',
      });
      expect(c.history.map((h) => [h.kind, h.by, h.role])).toEqual([
        ['raised-person', 'Estate Owner', 'Estate Owner'],
      ]);
    });
  });

  describe('acknowledge and resolve', () => {
    it('Fertilizer edit acknowledges (no Collections needed); view-only staff get 403', async () => {
      w.setLevel('Officer', 'collection', 'none');
      const c = await w.service.acknowledge('C-1', officer);
      expect(c.status).toBe('acknowledged');
      const steps = w.h.auditRows.rows.filter(
        (r) => r.recordHref === '/collections/complaints/C-1',
      );
      expect(steps.map((r) => [r.action, r.module])).toEqual([
        ['Raised a fertilizer complaint', 'Fertilizer'],
        ['Acknowledged a fertilizer complaint', 'Fertilizer'],
      ]);
      // the Manager has Fertilizer view only
      w.h.complaints.rows[0].status = 'open';
      await expect(
        w.service.acknowledge('C-1', {
          name: 'R. Jayasuriya',
          role: 'Manager',
          sub: 8,
          factoryId: 1,
        }),
      ).rejects.toThrow(/Acknowledging needs Fertilizer edit permission/);
    });

    it('whoever approved, handed over or delivered it can’t resolve; another approver can', async () => {
      const as = async (who: typeof freeAdmin) =>
        fertilizer(await w.service.detail('C-1', who)).canResolve;
      expect(await as(approverAdmin)).toEqual({
        allowed: false,
        reason: 'You approved this request, so someone else must resolve it.',
        who: [freeAdmin.name],
      });
      expect((await as(handoverAdmin)).reason).toBe(
        'You handed this fertilizer to the agent, so someone else must resolve it.',
      );
      expect((await as(agentAdmin)).reason).toBe(
        'You delivered this fertilizer, so someone else must resolve it.',
      );
      expect((await as(officer)).reason).toBe(
        'Resolving needs Fertilizer approve permission.',
      );
      for (const who of [approverAdmin, handoverAdmin, agentAdmin])
        await expect(
          w.service.resolve('C-1', 'Checked the bags', who),
        ).rejects.toThrow(/It can be resolved by: M\. Perera\./);
      await expect(
        w.service.resolve('C-1', 'Checked the bags', officer),
      ).rejects.toThrow(ForbiddenException);
      const done = await w.service.resolve(
        'C-1',
        'Two bags replaced from the store',
        freeAdmin,
      );
      expect(done.status).toBe('resolved');
      expect(done.history.map((h) => [h.kind, h.note])).toEqual([
        ['raised-person', null],
        ['resolved', 'Two bags replaced from the store'],
      ]);
    });

    it('resolving changes no stock, charge or payment', async () => {
      const snapshot = () =>
        JSON.stringify([w.requests.rows, w.deliveries.rows, w.charges.rows]);
      const before = snapshot();
      await w.service.acknowledge('C-1', officer);
      await w.service.resolve('C-1', 'Checked the bags', freeAdmin);
      expect(snapshot()).toBe(before);
    });
  });

  describe('notices', () => {
    it('the Managers are told of a new complaint once; the owner of each step once', async () => {
      // the Manager (8): the fertilizer complaint, and the weight complaint from beforeEach
      expect(w.staffNotices()).toEqual([
        [8, 'New fertilizer complaint C-1'],
        [8, 'New weight complaint C-2'],
      ]);
      setClock(at(0));
      await w.service.acknowledge('C-1', officer);
      setClock(at(30));
      await w.service.resolve('C-1', 'Bags replaced', freeAdmin);
      // a different person resolved: both notices stay
      expect(w.ownerNotices()).toEqual([
        [77, 'Fertilizer complaint acknowledged', 'complaint-acknowledged:1'],
        [77, 'Fertilizer complaint resolved', 'complaint-resolved:1'],
      ]);
      expect(
        w.h.notifications.rows.find(
          (n) => n.dedupeKey === 'complaint-resolved:1',
        ),
      ).toMatchObject({
        referenceType: 'complaint',
        referenceId: 1,
        referenceKey: 'C-1',
        factoryId: null,
      });
    });

    it('acknowledged and resolved by the same person within a minute: only the resolved notice', async () => {
      setClock(at(0));
      await w.service.acknowledge('C-1', freeAdmin);
      setClock(at(59));
      await w.service.resolve('C-1', 'Bags replaced', freeAdmin);
      expect(w.ownerNotices()).toEqual([
        [77, 'Fertilizer complaint resolved', 'complaint-resolved:1'],
      ]);
    });

    it('the same person after a minute, or after the owner read it: both notices', async () => {
      setClock(at(0));
      await w.service.acknowledge('C-1', freeAdmin);
      setClock(at(61));
      await w.service.resolve('C-1', 'Bags replaced', freeAdmin);
      expect(w.ownerNotices()).toHaveLength(2);

      // weight complaint C-2: acknowledged, read by the owner, then resolved 10 s later
      setClock(at(100));
      await w.service.acknowledge('C-2', officer);
      const ack = w.h.notifications.rows.find(
        (n) => n.dedupeKey === 'complaint-acknowledged:2',
      )!;
      expect(ack.title).toBe('Weight query acknowledged');
      ack.isRead = true;
      w.h.records.seed(makeRecord({ id: 'X' }));
      setClock(at(110));
      // the Officer can't resolve (Collections edit); the Administrator who raised it can't either
      await expect(
        w.service.resolve('C-2', 'Scale checked', officer),
      ).rejects.toThrow(/Resolving needs Collections approve permission/);
      await w.service.resolve('C-2', 'Scale checked', approverAdmin);
      expect(
        w.ownerNotices().filter(([, , key]) => String(key).endsWith(':2')),
      ).toEqual([
        [77, 'Weight query acknowledged', 'complaint-acknowledged:2'],
        [77, 'Weight query resolved', 'complaint-resolved:2'],
      ]);
    });
  });
});
