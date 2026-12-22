import { NEVER_CLEARED, SPARE_OWN_ROWS, spareRefusal } from './spare-cleanup';

describe('the demo spare agent on reset', () => {
  it('lets reset go on when his payroll is only Pending', () => {
    expect(spareRefusal([])).toBeNull();
    expect(
      spareRefusal([{ period: 'December 2026', status: 'Pending' }]),
    ).toBeNull();
  });

  it('refuses, naming the month, when he is in a Processed payroll', () => {
    const msg = spareRefusal([
      { period: 'December 2026', status: 'Processed' },
    ]);
    expect(msg).toContain('N. Jayasinghe (demo)');
    expect(msg).toContain('December 2026');
    expect(msg).toContain('never deleted');
  });

  it('names every processed month, once each, and not the Pending ones', () => {
    const msg = spareRefusal([
      { period: 'November 2026', status: 'Processed' },
      { period: 'December 2026', status: 'Processed' },
      { period: 'December 2026', status: 'Processed' },
      { period: 'January 2027', status: 'Pending' },
    ])!;
    expect(msg).toContain('November 2026, December 2026');
    expect(msg.match(/December 2026/g)).toHaveLength(1);
    expect(msg).not.toContain('January 2027');
  });

  it('clears payroll only while Pending', () => {
    const payroll = SPARE_OWN_ROWS.filter((t) => t.table === 'payroll_runs');
    expect(payroll).toEqual([
      expect.objectContaining({ onlyWhere: `status = 'Pending'` }),
    ]);
  });

  it('never clears audit logs, money decisions or his work on routes', () => {
    const cleared = SPARE_OWN_ROWS.map((t) => t.table);
    for (const t of NEVER_CLEARED) expect(cleared).not.toContain(t);
    expect(NEVER_CLEARED).toContain('audit_logs');
  });
});
