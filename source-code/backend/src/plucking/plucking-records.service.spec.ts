import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { dayIsOpen } from './plucking-records.service';
import {
  NOW,
  TODAY,
  buildPluckingHarness,
  managerA,
  managerC,
  managerNone,
  ownerA,
  ownerB,
  seedRecord,
} from './testing/plucking-harness';

describe('PluckingRecordsService (#219)', () => {
  let h: ReturnType<typeof buildPluckingHarness>;
  beforeEach(() => {
    h = buildPluckingHarness();
  });

  describe('workers', () => {
    it('adds a plucker with no login, NIC or birth date, and lists the estate’s pluckers only', async () => {
      const w = await h.records.addWorker(managerA, 1, {
        name: '  Nimal  ',
        contactNumber: '0771234567',
      });
      expect(w).toMatchObject({
        name: 'Nimal',
        contactNumber: '0771234567',
        isActive: true,
      });
      const emp = h.t.employees.rows.find((e) => e.name === 'Nimal')!;
      expect(emp).toMatchObject({
        user_id: null,
        nic: null,
        date_of_birth: null,
        role: 'plucking_employee',
        estate_id: 1,
      });
      expect(h.t.pluckers.rows.find((p) => p.id === w.id)?.employeeId).toBe(
        emp.id,
      );

      const list = await h.records.listWorkers(ownerA, 1);
      expect(list.map((x) => x.name)).toEqual([
        'Kamala',
        'Left Worker',
        'Nimal',
      ]);
      await expect(h.records.listWorkers(ownerB, 1)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('edits and deactivates only this estate’s workers', async () => {
      const w = await h.records.updateWorker(managerA, 1, 1, {
        isActive: false,
        name: 'Kamala P.',
      });
      expect(w).toMatchObject({ name: 'Kamala P.', isActive: false });
      await expect(
        h.records.updateWorker(managerA, 1, 3, { name: 'x' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('adding records', () => {
    it('saves a weighing for today with who entered it, and writes a "create" revision', async () => {
      const r = await h.records.addRecord(
        managerA,
        1,
        { workerId: 1, weightKg: 12.5 },
        NOW,
      );
      expect(r).toMatchObject({
        workerName: 'Kamala',
        date: TODAY,
        weightKg: 12.5,
        editable: true,
        recordedBy: { name: 'Manager A', role: 'manager' },
        reportId: null,
      });
      expect(h.t.records.rows[0]).toMatchObject({
        managerId: 5,
        recordedByUserId: 500,
        estateId: 1,
      });
      expect(h.t.revisions.rows).toEqual([
        expect.objectContaining({
          action: 'create',
          newWeightKg: '12.50',
          changedByRole: 'manager',
        }),
      ]);
      expect(h.db.dayLocks).toEqual([`1:plucking:${TODAY}`]);
    });

    it("an owner's entry has no manager and says so", async () => {
      const r = await h.records.addRecord(
        ownerA,
        1,
        { workerId: 1, weightKg: 3 },
        NOW,
      );
      expect(r.recordedBy).toEqual({ name: 'Owner A', role: 'owner' });
      expect(h.t.records.rows[0].managerId).toBeNull();
    });

    it('several weighings per worker per day are allowed', async () => {
      await h.records.addRecord(managerA, 1, { workerId: 1, weightKg: 5 }, NOW);
      await h.records.addRecord(managerA, 1, { workerId: 1, weightKg: 6 }, NOW);
      expect(h.t.records.rows).toHaveLength(2);
    });

    it('refuses a future day, a day older than 7 days, an invalid date, and an inactive or unknown worker', async () => {
      await expect(
        h.records.addRecord(
          managerA,
          1,
          { workerId: 1, weightKg: 5, date: '2026-12-28' },
          NOW,
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        h.records.addRecord(
          managerA,
          1,
          { workerId: 1, weightKg: 5, date: '2026-12-19' },
          NOW,
        ),
      ).rejects.toThrow(ConflictException);
      await expect(
        h.records.addRecord(
          managerA,
          1,
          { workerId: 1, weightKg: 5, date: '2026-02-30' },
          NOW,
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        h.records.addRecord(managerA, 1, { workerId: 2, weightKg: 5 }, NOW),
      ).rejects.toThrow(ConflictException);
      await expect(
        h.records.addRecord(managerA, 1, { workerId: 3, weightKg: 5 }, NOW),
      ).rejects.toThrow(NotFoundException);
      // exactly 7 days back is still open
      await expect(
        h.records.addRecord(
          managerA,
          1,
          { workerId: 1, weightKg: 5, date: '2026-12-20' },
          NOW,
        ),
      ).resolves.toMatchObject({ date: '2026-12-20' });
      expect(h.t.records.rows).toHaveLength(1);
    });

    it('nobody else adds records: another owner or manager 404, a manager with no estate 403', async () => {
      const dto = { workerId: 1, weightKg: 5 };
      await expect(h.records.addRecord(ownerB, 1, dto, NOW)).rejects.toThrow(
        NotFoundException,
      );
      await expect(h.records.addRecord(managerC, 1, dto, NOW)).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        h.records.addRecord(managerNone, 1, dto, NOW),
      ).rejects.toThrow(ForbiddenException);
      expect(h.t.records.rows).toHaveLength(0);
    });

    it('a day in a submitted or reviewed report is locked; in a returned one it is open at any age and joins the report', async () => {
      h.t.reports.seed({
        id: 9,
        estateId: 1,
        reportDate: TODAY,
        status: 'submitted',
        managerId: 5,
      });
      await expect(
        h.records.addRecord(managerA, 1, { workerId: 1, weightKg: 5 }, NOW),
      ).rejects.toThrow(ConflictException);

      h.t.reports.seed({
        id: 10,
        estateId: 1,
        reportDate: '2026-11-01',
        status: 'returned',
        managerId: 5,
      });
      const r = await h.records.addRecord(
        managerA,
        1,
        { workerId: 1, weightKg: 5, date: '2026-11-01' },
        NOW,
      );
      expect(r).toMatchObject({ editable: true, reportId: 10 });
      expect(h.t.records.rows[0].completionReportId).toBe(10);
    });
  });

  describe('editing and deleting', () => {
    it('an edit needs an open day, keeps old and new weight with the reason', async () => {
      const { id } = seedRecord(h);
      const r = await h.records.editRecord(
        managerA,
        1,
        id,
        { weightKg: 11, reason: 'misread scale' },
        NOW,
      );
      expect(r.weightKg).toBe(11);
      expect(h.t.revisions.rows).toEqual([
        expect.objectContaining({
          action: 'edit',
          oldWeightKg: '10.00',
          newWeightKg: '11.00',
          reason: 'misread scale',
        }),
      ]);
      const hist = await h.records.history(ownerA, 1, id);
      expect(hist).toEqual([
        expect.objectContaining({
          action: 'edit',
          oldWeightKg: 10,
          newWeightKg: 11,
          changedBy: { name: 'Manager A', role: 'manager' },
        }),
      ]);
    });

    it('records older than 7 days, or in a submitted report, are read-only', async () => {
      const old = seedRecord(h, { date: '2026-12-01' });
      await expect(
        h.records.editRecord(
          managerA,
          1,
          old.id,
          { weightKg: 1, reason: 'x x' },
          NOW,
        ),
      ).rejects.toThrow(ConflictException);
      const sub = seedRecord(h);
      h.t.reports.seed({
        id: 9,
        estateId: 1,
        reportDate: TODAY,
        status: 'reviewed',
        managerId: 5,
      });
      await expect(
        h.records.deleteRecord(managerA, 1, sub.id, 'dup entry', NOW),
      ).rejects.toThrow(ConflictException);
      expect(h.t.revisions.rows).toHaveLength(0);
    });

    it('a returned report reopens even an old day', async () => {
      h.t.reports.seed({
        id: 9,
        estateId: 1,
        reportDate: '2026-11-01',
        status: 'returned',
        managerId: 5,
      });
      const old = seedRecord(h, { date: '2026-11-01', completionReportId: 9 });
      const r = await h.records.editRecord(
        managerA,
        1,
        old.id,
        { weightKg: 9, reason: 'owner asked' },
        NOW,
      );
      expect(r).toMatchObject({ weightKg: 9, editable: true });
    });

    it('a delete keeps the row (deleted_at) with a "delete" revision; it leaves the list and can’t be edited again', async () => {
      const { id } = seedRecord(h);
      await h.records.deleteRecord(managerA, 1, id, 'entered twice', NOW);
      expect(h.t.records.rows[0].deletedAt).toEqual(NOW);
      expect(h.t.revisions.rows[0]).toMatchObject({
        action: 'delete',
        oldWeightKg: '10.00',
        newWeightKg: null,
      });
      expect(
        (await h.records.listRecords(managerA, 1, {}, NOW)).records,
      ).toEqual([]);
      await expect(
        h.records.editRecord(
          managerA,
          1,
          id,
          { weightKg: 1, reason: 'x x' },
          NOW,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it("another estate's record is 404 even with a valid estate", async () => {
      const { id } = seedRecord(h, {
        estateId: 3,
        employeeId: 3,
        managerId: 6,
      });
      await expect(
        h.records.editRecord(
          managerA,
          1,
          id,
          { weightKg: 1, reason: 'x x' },
          NOW,
        ),
      ).rejects.toThrow(NotFoundException);
      await expect(h.records.history(ownerA, 1, id)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('an edit must change something', async () => {
      const { id } = seedRecord(h);
      await expect(
        h.records.editRecord(managerA, 1, id, { reason: 'nothing' }, NOW),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('listing', () => {
    it('lists the range (default: this month), this estate only, with the total', async () => {
      seedRecord(h, { date: '2026-12-26', weightKg: '4.25' });
      seedRecord(h, { date: '2026-12-27', weightKg: '5.50' });
      seedRecord(h, { date: '2026-11-30', weightKg: '7.00' });
      seedRecord(h, { estateId: 3, employeeId: 3, weightKg: '99.00' });
      const out = await h.records.listRecords(ownerA, 1, {}, NOW);
      expect(out.records.map((r) => r.date)).toEqual([
        '2026-12-27',
        '2026-12-26',
      ]);
      expect(out.totalKg).toBe(9.75);
      const nov = await h.records.listRecords(
        ownerA,
        1,
        { from: '2026-11-01', to: '2026-11-30' },
        NOW,
      );
      expect(nov.records.map((r) => r.weightKg)).toEqual([7]);
    });

    it('refuses a reversed or too long range', async () => {
      await expect(
        h.records.listRecords(
          ownerA,
          1,
          { from: '2026-12-10', to: '2026-12-01' },
          NOW,
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        h.records.listRecords(
          ownerA,
          1,
          { from: '2026-01-01', to: '2026-12-01' },
          NOW,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  it('dayIsOpen: returned reopens, submitted/reviewed lock, otherwise 7 days up to today', () => {
    expect(dayIsOpen({ status: 'returned' }, '2020-01-01', TODAY)).toBe(true);
    expect(dayIsOpen({ status: 'submitted' }, TODAY, TODAY)).toBe(false);
    expect(dayIsOpen({ status: 'reviewed' }, TODAY, TODAY)).toBe(false);
    expect(dayIsOpen(null, '2026-12-20', TODAY)).toBe(true);
    expect(dayIsOpen(null, '2026-12-19', TODAY)).toBe(false);
    expect(dayIsOpen(null, '2026-12-28', TODAY)).toBe(false);
  });
});
