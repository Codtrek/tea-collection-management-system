import { type CliDeps, inCi, runCli } from './platform-cli';
import { seededDb } from './testing/fake-platform-db';

function deps(over: Partial<CliDeps> & { answer?: string } = {}) {
  const db = seededDb();
  const lines: string[] = [];
  const errors: string[] = [];
  const connect = jest.fn(() => Promise.resolve(db));
  const ask = jest.fn(() => Promise.resolve(over.answer ?? ''));
  const d: CliDeps = {
    argv: ['set-factory-status', '1', 'inactive'],
    env: { BREAK_GLASS: '1' },
    isTTY: true,
    connect,
    ask,
    out: (l) => lines.push(l),
    err: (l) => errors.push(l),
    generatePassword: () => 'Temp-pass-123',
    hash: (p) => Promise.resolve(`hash(${p})`),
    ...over,
  };
  return { d, db, lines, errors, connect, ask };
}

describe('platform CLI guards — refuse before touching the database', () => {
  it('without BREAK_GLASS=1: refused, never connects', async () => {
    const { d, connect, errors } = deps({ env: {} });
    expect(await runCli(d)).toBe(1);
    expect(connect).not.toHaveBeenCalled();
    expect(errors.join()).toMatch(/set BREAK_GLASS=1/);
  });

  it('inside CI: refused even with BREAK_GLASS=1, never connects', async () => {
    for (const env of [
      { BREAK_GLASS: '1', CI: 'true' },
      { BREAK_GLASS: '1', CI: '1' },
      { BREAK_GLASS: '1', GITHUB_ACTIONS: 'true' },
    ]) {
      const { d, connect, errors } = deps({ env });
      expect(await runCli(d)).toBe(1);
      expect(connect).not.toHaveBeenCalled();
      expect(errors.join()).toMatch(/never from a pipeline/);
    }
    expect(inCi({ CI: 'false' })).toBe(false);
    expect(inCi({})).toBe(false);
  });

  it('without an interactive terminal: refused, never connects', async () => {
    const { d, connect, errors } = deps({ isTTY: false });
    expect(await runCli(d)).toBe(1);
    expect(connect).not.toHaveBeenCalled();
    expect(errors.join()).toMatch(/interactive terminal/);
  });

  it('help and bad arguments need no guard and never connect', async () => {
    const help = deps({ env: {}, isTTY: false, argv: ['help'] });
    expect(await runCli(help.d)).toBe(0);
    expect(help.lines.join()).toMatch(/BREAK_GLASS=1/);
    const bad = deps({ argv: ['drop-factory'] });
    expect(await runCli(bad.d)).toBe(1);
    expect(bad.connect).not.toHaveBeenCalled();
  });
});

describe('platform CLI — every write is re-typed', () => {
  it('a wrong confirmation changes nothing (and the connection is closed)', async () => {
    const { d, db, errors } = deps({ answer: 'Some Other Factory' });
    const before = JSON.stringify(db.t);
    expect(await runCli(d)).toBe(1);
    expect(errors.join()).toMatch(/does not match/);
    expect(JSON.stringify(db.t)).toBe(before);
    expect(db.ended).toBe(true);
  });

  it('a refused status change is refused before asking (nothing to re-type)', async () => {
    const { d, ask, errors } = deps({
      argv: ['set-factory-status', '1', 'active'],
    });
    expect(await runCli(d)).toBe(1);
    expect(ask).not.toHaveBeenCalled();
    expect(errors.join()).toMatch(/already active/);
  });

  it('the right factory name closes it; audited', async () => {
    const { d, db, lines } = deps({ answer: 'nuwara eliya tea factory' });
    expect(await runCli(d)).toBe(0);
    expect(db.t.factories[0].status).toBe('inactive');
    expect(db.t.audit[0].action).toBe('Closed a factory');
    expect(lines.join('\n')).toMatch(/now inactive/);
  });

  it('add-factory prints the temporary password once, after the commit; only its hash is stored', async () => {
    const { d, db, lines } = deps({
      argv: [
        'add-factory',
        '--name',
        'Kandy Hills Tea Factory',
        '--area',
        'Kandy',
        '--phone',
        '0812223344',
        '--email',
        'office@kandyhills.lk',
        '--admin-name',
        'K. Silva',
        '--admin-phone',
        '0771112223',
        '--admin-nic',
        '199012345678',
      ],
      answer: 'Kandy Hills Tea Factory',
    });
    expect(await runCli(d)).toBe(0);
    expect(lines.filter((l) => l.includes('Temp-pass-123'))).toHaveLength(1);
    expect(db.t.users.at(-1)!.password_hash).toBe('hash(Temp-pass-123)');
    expect(JSON.stringify(db.t.audit)).not.toContain('Temp-pass-123');
    // F8a: the operator sees, before confirming, that money rates start as "not set"
    expect(lines).toContain(
      '  Money rates:   not set (settlements, payroll and fertilizer approvals are refused until they are)',
    );
    expect(db.t.provisioned.some((x) => x.table === 'grade_rates')).toBe(false);
  });

  it('release-identity: a dry run asks nothing and writes nothing; --apply needs the NIC re-typed', async () => {
    const dry = deps({
      argv: ['release-identity', '--nic', '199512345678', '--reason', 'Typo'],
    });
    const before = JSON.stringify(dry.db.t);
    expect(await runCli(dry.d)).toBe(0);
    expect(dry.ask).not.toHaveBeenCalled();
    expect(JSON.stringify(dry.db.t)).toBe(before);
    expect(dry.lines.join('\n')).toMatch(/Nothing changed/);

    const apply = deps({
      argv: [
        'release-identity',
        '--nic',
        '199512345678',
        '--reason',
        'Typo',
        '--apply',
      ],
      answer: '199512345678',
    });
    expect(await runCli(apply.d)).toBe(0);
    expect(apply.db.t.users.find((u) => u.id === 20)!.status).toBe('suspended');
  });
});

describe('platform CLI — platform settings (F8b)', () => {
  const set = (...fields: string[]) => [
    'set-setting',
    'security',
    ...fields,
    '--reason',
    'Shorter idle limit agreed with the factories',
  ];

  it('settings shows the values in use (defaults when nothing is stored), asks and writes nothing', async () => {
    const { d, db, lines, ask } = deps({ argv: ['settings'] });
    const before = JSON.stringify(db.t);
    expect(await runCli(d)).toBe(0);
    expect(ask).not.toHaveBeenCalled();
    expect(JSON.stringify(db.t)).toBe(before);
    const text = lines.join('\n');
    expect(text).toMatch(/the defaults: nothing is saved yet/);
    expect(text).toMatch(/portalIdleMinutes\s+60\s+\(5–240\)/);
    expect(text).toMatch(/agentSessionDays\s+30/);
    expect(text).toMatch(/tempPasswordHours\s+72/);
  });

  it('settings and set-setting keep the guards: refused in CI, without BREAK_GLASS or a terminal, never connecting', async () => {
    for (const argv of [['settings'], set('portalIdleMinutes=30')]) {
      for (const over of [
        { env: { BREAK_GLASS: '1', CI: 'true' } },
        { env: {} },
        { isTTY: false },
      ]) {
        const { d, connect } = deps({ argv, ...over });
        expect(await runCli(d)).toBe(1);
        expect(connect).not.toHaveBeenCalled();
      }
    }
  });

  it('set-setting shows old → new before asking; a wrong confirmation saves nothing', async () => {
    const { d, db, lines, errors, ask } = deps({
      argv: set('portalIdleMinutes=30'),
      answer: 'securty',
    });
    expect(await runCli(d)).toBe(1);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(lines).toContain('  portalIdleMinutes: 60 → 30');
    expect(errors.join()).toMatch(/does not match/);
    expect(db.t.settings).toEqual([]);
    expect(db.t.audit).toEqual([]);
  });

  it('the right confirmation saves for every factory, merged into what is stored, and audits it', async () => {
    const { d, db, lines } = deps({
      argv: set('portalIdleMinutes=30', 'tempPasswordHours=48'),
      answer: 'security',
    });
    db.t.settings.push({
      key: 'security',
      value: { portalIdleMinutes: 60, agentSessionDays: 14 },
      updated_by: 'migration',
    });
    expect(await runCli(d)).toBe(0);
    expect(db.t.settings).toEqual([
      {
        key: 'security',
        value: {
          portalIdleMinutes: 30,
          agentSessionDays: 14,
          tempPasswordHours: 48,
        },
        updated_by: 'Platform script',
      },
    ]);
    expect(db.t.audit).toHaveLength(1);
    expect(db.t.audit[0]).toMatchObject({
      userName: 'Platform script',
      action: 'Changed a platform setting',
      record: 'Platform settings · Session & security',
      details: 'Changed: portalIdleMinutes, tempPasswordHours (every factory)',
      before: {
        security: {
          portalIdleMinutes: 60,
          agentSessionDays: 14,
          tempPasswordHours: 72,
        },
      },
      after: {
        security: {
          portalIdleMinutes: 30,
          agentSessionDays: 14,
          tempPasswordHours: 48,
        },
      },
      reason: 'Shorter idle limit agreed with the factories',
    });
    expect(lines.at(-1)).toMatch(
      /^Done\. portalIdleMinutes, tempPasswordHours changed\. Audit /,
    );
  });

  it('refuses before asking: a value out of range, an unknown field, or no change', async () => {
    for (const [fields, msg] of [
      [['portalIdleMinutes=4'], /5 to 240/],
      [['agentSessionDays=91'], /7 to 90/],
      [['idle=10'], /no setting "idle"/],
      [['portalIdleMinutes=60'], /Nothing to change/],
    ] as const) {
      const { d, db, ask, errors } = deps({
        argv: set(...fields),
        answer: 'security',
      });
      expect(await runCli(d)).toBe(1);
      expect(ask).not.toHaveBeenCalled();
      expect(errors.join()).toMatch(msg);
      expect(db.t.settings).toEqual([]);
      expect(db.t.audit).toEqual([]);
    }
  });

  it('a failed audit row rolls the setting back', async () => {
    const { d, db } = deps({
      argv: set('portalIdleMinutes=30'),
      answer: 'security',
    });
    db.failAuditWith = { code: '42501' };
    expect(await runCli(d)).toBe(2);
    expect(db.t.settings).toEqual([]);
  });
});
