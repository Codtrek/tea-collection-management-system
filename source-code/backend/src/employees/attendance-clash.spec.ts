import { isAttendanceClash } from './attendance.service';

describe('attendance saved twice at the same moment (bug hunt #288, #19)', () => {
  it('is the unique violation on one employee’s day', () => {
    expect(
      isAttendanceClash({
        driverError: {
          code: '23505',
          constraint: 'employee_attendance_employee_id_date_key',
        },
      }),
    ).toBe(true);
    expect(
      isAttendanceClash({
        code: '23505',
        constraint: 'employee_attendance_employee_id_date_key',
      }),
    ).toBe(true);
  });

  it('anything else still surfaces as it is', () => {
    expect(
      isAttendanceClash({
        driverError: { code: '23505', constraint: 'x_key' },
      }),
    ).toBe(false);
    expect(isAttendanceClash(new Error('boom'))).toBe(false);
    expect(isAttendanceClash(undefined)).toBe(false);
  });
});
