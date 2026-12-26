import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  NOW,
  TODAY,
  buildPluckingHarness,
  managerA,
  managerC,
  ownerA,
  ownerB,
  seedRecord,
} from './testing/plucking-harness';

const LATER = new Date(NOW.getTime() + 60 * 60_000);

describe('PluckingReportsService (#220)', () => {
  let h: ReturnType<typeof buildPluckingHarness>;
  beforeEach(() => {
    h = buildPluckingHarness();
    seedRecord(h, { weightKg: '10.25' });
    seedRecord(h, { weightKg: '4.75', employeeId: 1 });
  });

  const submitToday = () =>
    h.reports.submit(managerA, 1, { date: TODAY, notes: 'all done' }, NOW);

  describe('submit', () => {
    it("works out the total and count itself, locks the day's records, logs the step and notifies the owner", async () => {
      const r = await submitToday();
      expect(r).toMatchObject({
        status: 'submitted',
        totalKg: 15,
        recordCount: 2,
        estateName: 'Green Hill',
        notes: 'all done',
      });
      expect(h.t.records.rows.every((x) => x.completionReportId === r.id)).toBe(
        true,
      );
      expect(h.t.events.rows).toEqual([
        expect.objectContaining({
          action: 'submitted',
          byUserId: 500,
          byRole: 'manager',
          totalWeight: '15.00',
        }),
      ]);
      expect(h.t.notifications.rows).toEqual([
        expect.objectContaining({
          userId: 100,
          type: 'plucking_report_submitted',
          referenceType: 'estate',
          referenceId: 1,
        }),
      ]);
      await expect(
        h.records.editRecord(
          managerA,
          1,
          h.t.records.rows[0].id,
          { weightKg: 1, reason: 'too late' },
          NOW,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('deleted records are not counted', async () => {
      await h.records.deleteRecord(
        managerA,
        1,
        h.t.records.rows[1].id,
        'twice',
        NOW,
      );
      expect(await submitToday()).toMatchObject({
        totalKg: 10.25,
        recordCount: 1,
      });
    });

    it('only the manager submits; an owner gets 403 and another manager 404', async () => {
      await expect(
        h.reports.submit(ownerA, 1, { date: TODAY }, NOW),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        h.reports.submit(managerC, 1, { date: TODAY }, NOW),
      ).rejects.toThrow(NotFoundException);
      expect(h.t.reports.rows).toHaveLength(0);
    });

    it('one report per estate per day; an empty or future day is refused', async () => {
      await submitToday();
      await expect(submitToday()).rejects.toThrow(ConflictException);
      await expect(
        h.reports.submit(managerA, 1, { date: '2026-12-26' }, NOW),
      ).rejects.toThrow(BadRequestException);
      await expect(
        h.reports.submit(managerA, 1, { date: '2026-12-28' }, NOW),
      ).rejects.toThrow(BadRequestException);
      expect(h.t.reports.rows).toHaveLength(1);
    });
  });

  describe('return, correct, resubmit, review', () => {
    it('the owner returns it with a reason: records reopen (even after 7 days), the manager is told, and it goes back', async () => {
      const r = await submitToday();
      const muchLater = new Date('2027-01-20T06:00:00.000Z');

      await expect(
        h.reports.returnReport(managerA, r.id, 'nope', muchLater),
      ).rejects.toThrow(ForbiddenException);
      const ret = await h.reports.returnReport(
        ownerA,
        r.id,
        '  Kamala weighed twice ',
        muchLater,
      );
      expect(ret).toMatchObject({
        status: 'returned',
        returnReason: 'Kamala weighed twice',
      });
      expect(h.t.notifications.rows.at(-1)).toMatchObject({
        userId: 500,
        type: 'plucking_report_returned',
      });

      // 24 days after the day: open only because the report was returned
      await h.records.deleteRecord(
        managerA,
        1,
        h.t.records.rows[1].id,
        'weighed twice',
        muchLater,
      );
      await expect(h.reports.review(ownerA, r.id, muchLater)).rejects.toThrow(
        ConflictException,
      );

      const again = await h.reports.resubmit(managerA, 1, r.id, {}, muchLater);
      expect(again).toMatchObject({
        status: 'submitted',
        totalKg: 10.25,
        recordCount: 1,
      });
      expect(h.t.notifications.rows.at(-1)).toMatchObject({
        userId: 100,
        type: 'plucking_report_resubmitted',
      });
      await expect(
        h.records.editRecord(
          managerA,
          1,
          h.t.records.rows[0].id,
          { weightKg: 1, reason: 'x x' },
          muchLater,
        ),
      ).rejects.toThrow(ConflictException);

      const done = await h.reports.review(ownerA, r.id, muchLater);
      expect(done.status).toBe('reviewed');
      expect(h.t.notifications.rows.at(-1)).toMatchObject({
        userId: 500,
        type: 'plucking_report_reviewed',
      });
      expect(
        h.t.events.rows.map((e) => [e.action, e.byRole, e.reason]),
      ).toEqual([
        ['submitted', 'manager', null],
        ['returned', 'owner', 'Kamala weighed twice'],
        ['resubmitted', 'manager', null],
        ['reviewed', 'owner', null],
      ]);
    });

    it('a record added to a returned day joins the report on resubmit', async () => {
      const r = await submitToday();
      await h.reports.returnReport(ownerA, r.id, 'missing one', LATER);
      await h.records.addRecord(
        managerA,
        1,
        { workerId: 1, weightKg: 2 },
        LATER,
      );
      expect(
        await h.reports.resubmit(managerA, 1, r.id, {}, LATER),
      ).toMatchObject({
        totalKg: 17,
        recordCount: 3,
      });
    });

    it('steps out of order are refused (409)', async () => {
      const r = await submitToday();
      await expect(
        h.reports.resubmit(managerA, 1, r.id, {}, LATER),
      ).rejects.toThrow(ConflictException);
      await h.reports.review(ownerA, r.id, LATER);
      await expect(
        h.reports.returnReport(ownerA, r.id, 'too late', LATER),
      ).rejects.toThrow(ConflictException);
      await expect(h.reports.review(ownerA, r.id, LATER)).rejects.toThrow(
        ConflictException,
      );
    });

    it("another owner can't return, review or open it, and another estate's manager can't resubmit it (404)", async () => {
      const r = await submitToday();
      await expect(
        h.reports.returnReport(ownerB, r.id, 'not mine', LATER),
      ).rejects.toThrow(NotFoundException);
      await expect(h.reports.review(ownerB, r.id, LATER)).rejects.toThrow(
        NotFoundException,
      );
      await expect(h.reports.detail(ownerB, r.id, LATER)).rejects.toThrow(
        NotFoundException,
      );
      await expect(h.reports.detail(managerC, r.id, LATER)).rejects.toThrow(
        NotFoundException,
      );
      await h.reports.returnReport(ownerA, r.id, 'fix it', LATER);
      await expect(
        h.reports.resubmit(managerC, 3, r.id, {}, LATER),
      ).rejects.toThrow(NotFoundException);
      expect(h.t.reports.rows[0].status).toBe('returned');
    });
  });

  describe('reading', () => {
    it('the detail has the day’s records and the steps, for the owner and the manager', async () => {
      const r = await submitToday();
      const d = await h.reports.detail(ownerA, r.id, LATER);
      expect(d.records.map((x) => x.weightKg)).toEqual([10.25, 4.75]);
      expect(d.events).toEqual([
        expect.objectContaining({
          action: 'submitted',
          by: { name: 'Manager A', role: 'manager' },
        }),
      ]);
      await expect(
        h.reports.detail(managerA, r.id, LATER),
      ).resolves.toMatchObject({ id: r.id });
    });

    it("the owner's list covers all of their estates, filtered by status, and nobody else's", async () => {
      const r = await submitToday();
      h.t.reports.seed({
        estateId: 3,
        reportDate: TODAY,
        status: 'submitted',
        managerId: 6,
        totalWeight: '1.00',
        recordCount: 1,
      });
      expect(
        (await h.reports.listForOwner(ownerA, {})).map((x) => x.id),
      ).toEqual([r.id]);
      expect(
        await h.reports.listForOwner(ownerA, { status: 'reviewed' }),
      ).toEqual([]);
      expect(
        (await h.reports.listForOwner(ownerB, {})).map((x) => x.estateId),
      ).toEqual([3]);
      await expect(h.reports.listForOwner(managerA, {})).rejects.toThrow(
        ForbiddenException,
      );
      expect(
        (await h.reports.listForEstate(managerA, 1)).map((x) => x.id),
      ).toEqual([r.id]);
    });

    it('the preview sums the live records and shows the report if any', async () => {
      expect(await h.reports.preview(managerA, 1, TODAY)).toEqual({
        date: TODAY,
        totalKg: 15,
        recordCount: 2,
        workerCount: 1,
        report: null,
      });
      const r = await submitToday();
      expect((await h.reports.preview(ownerA, 1, TODAY)).report).toEqual({
        id: r.id,
        status: 'submitted',
      });
    });
  });
});
