import { NotificationEntity } from '../../dispatch/notification.entity';
import { EstateOwnerEntity } from '../../estates/estate-owner.entity';
import { EstateEntity } from '../../estates/estate.entity';
import { EstateEmployee } from '../../users/estate-employee.entity';
import { EstateManager } from '../../users/estate-manager.entity';
import { DailyPluckingRecordEntity } from '../daily-plucking-record.entity';
import type { EstateActor } from '../plucking-access.service';
import { PluckingAccessService } from '../plucking-access.service';
import { PluckingCompletionReportEntity } from '../plucking-completion-report.entity';
import { PluckingEmployeeEntity } from '../plucking-employee.entity';
import { PluckingRecordRevisionEntity } from '../plucking-record-revision.entity';
import { PluckingRecordsService } from '../plucking-records.service';
import { PluckingReportEventEntity } from '../plucking-report-event.entity';
import { PluckingReportsService } from '../plucking-reports.service';
import { FakeDb } from './fake-db';

/** 11:30 in Colombo on 2026-12-27. */
export const NOW = new Date('2026-12-27T06:00:00.000Z');
export const TODAY = '2026-12-27';

export const ownerA: EstateActor = { userId: 100, role: 'Estate Owner' };
export const ownerB: EstateActor = { userId: 200, role: 'Estate Owner' };
/** Manages estate 1 (both links agree). */
export const managerA: EstateActor = { userId: 500, role: 'Estate Manager' };
/** Manages estate 3, owner B's. */
export const managerC: EstateActor = { userId: 600, role: 'Estate Manager' };
/** A manager with no estate. */
export const managerNone: EstateActor = { userId: 700, role: 'Estate Manager' };

/**
 * Owner A owns estates 1 and 2; owner B owns estate 3. Manager A manages estate 1, manager C
 * estate 3. Estate 1 has one active plucker (worker 1) and one inactive (worker 2).
 */
export function buildPluckingHarness() {
  const db = new FakeDb();
  db.table(EstateOwnerEntity).seed(
    { id: 10, userId: 100, name: 'Owner A' },
    { id: 20, userId: 200, name: 'Owner B' },
  );
  db.table(EstateEntity).seed(
    { id: 1, ownerId: 10, name: 'Green Hill', managerId: 5 },
    { id: 2, ownerId: 10, name: 'Second Hill', managerId: null },
    { id: 3, ownerId: 20, name: 'Other Estate', managerId: 6 },
  );
  db.table(EstateEmployee).seed(
    {
      id: 50,
      user_id: 500,
      estate_id: 1,
      name: 'Manager A',
      role: 'manager',
      is_active: true,
    },
    {
      id: 60,
      user_id: 600,
      estate_id: 3,
      name: 'Manager C',
      role: 'manager',
      is_active: true,
    },
    {
      id: 70,
      user_id: 700,
      estate_id: 2,
      name: 'Manager None',
      role: 'manager',
      is_active: true,
    },
    {
      id: 80,
      user_id: null,
      estate_id: 1,
      name: 'Kamala',
      role: 'plucking_employee',
      is_active: true,
      contact_number: null,
    },
    {
      id: 81,
      user_id: null,
      estate_id: 1,
      name: 'Left Worker',
      role: 'plucking_employee',
      is_active: false,
      contact_number: null,
    },
    {
      id: 82,
      user_id: null,
      estate_id: 3,
      name: 'Other Worker',
      role: 'plucking_employee',
      is_active: true,
      contact_number: null,
    },
  );
  db.table(EstateManager).seed(
    { id: 5, employee_id: 50, estate_id: 1 },
    { id: 6, employee_id: 60, estate_id: 3 },
    { id: 7, employee_id: 70, estate_id: null },
  );
  db.table(PluckingEmployeeEntity).seed(
    { id: 1, employeeId: 80 },
    { id: 2, employeeId: 81 },
    { id: 3, employeeId: 82 },
  );
  for (const [id, name] of [
    [100, 'Owner A'],
    [200, 'Owner B'],
    [500, 'Manager A'],
    [600, 'Manager C'],
  ] as const)
    db.names.set(id, name);

  const access = new PluckingAccessService(db as never);
  const records = new PluckingRecordsService(db as never, access);
  const reports = new PluckingReportsService(db as never, access, records);
  return {
    db,
    access,
    records,
    reports,
    t: {
      records: db.table(DailyPluckingRecordEntity),
      reports: db.table(PluckingCompletionReportEntity),
      revisions: db.table(PluckingRecordRevisionEntity),
      events: db.table(PluckingReportEventEntity),
      notifications: db.table(NotificationEntity),
      employees: db.table(EstateEmployee),
      pluckers: db.table(PluckingEmployeeEntity),
    },
  };
}

/** A weighing already in the table, outside the API (e.g. an older day). */
export function seedRecord(
  h: ReturnType<typeof buildPluckingHarness>,
  overrides: Partial<DailyPluckingRecordEntity> = {},
): DailyPluckingRecordEntity {
  const row = {
    employeeId: 1,
    managerId: 5,
    estateId: 1,
    date: TODAY,
    weightKg: '10.00',
    notes: null,
    recordedByUserId: 500,
    recordedAt: NOW,
    updatedAt: null,
    deletedAt: null,
    completionReportId: null,
    ...overrides,
  } as DailyPluckingRecordEntity;
  h.t.records.seed(row);
  return h.t.records.rows[h.t.records.rows.length - 1];
}
