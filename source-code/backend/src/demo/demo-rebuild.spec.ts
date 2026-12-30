import {
  DEMO_DB,
  demoTarget,
  type Queryable,
  recreate,
  runSteps,
  STEPS,
} from './demo-rebuild';

/* demo:rebuild drops a database, so every way it could reach the wrong one is refused. */

const LOCAL = 'postgresql://tea@localhost:5433/tea_dev';

describe('demoTarget: which database demo:rebuild may rebuild', () => {
  it('takes DATABASE_URL and always swaps the name for tea_demo', () => {
    const t = demoTarget({ DATABASE_URL: `${LOCAL}?host=::1` }, []);
    expect(new URL(t.url).pathname).toBe(`/${DEMO_DB}`);
    expect(new URL(t.url).searchParams.get('host')).toBe('::1');
    expect(new URL(t.maintenance).pathname).toBe('/postgres');
  });

  it('accepts DEMO_DATABASE_URL naming tea_demo', () => {
    const t = demoTarget(
      {
        DEMO_DATABASE_URL: 'postgresql://tea@[::1]:5433/tea_demo',
        DATABASE_URL: LOCAL,
      },
      [],
    );
    expect(new URL(t.url).pathname).toBe('/tea_demo');
  });

  it.each([
    ['tea_dev', 'postgresql://tea@localhost:5433/tea_dev'],
    ['another name', 'postgresql://tea@localhost:5433/harboost_dev'],
    ['no name', 'postgresql://tea@localhost:5433/'],
  ])('refuses DEMO_DATABASE_URL naming %s', (_, url) => {
    expect(() => demoTarget({ DEMO_DATABASE_URL: url }, [])).toThrow(
      /Refusing to rebuild: DEMO_DATABASE_URL names the database/,
    );
  });

  it('refuses another name hidden in the query string', () => {
    expect(() =>
      demoTarget({ DATABASE_URL: `${LOCAL}?dbname=tea_dev` }, []),
    ).toThrow(/dbname parameter names "tea_dev"/);
    expect(() =>
      demoTarget(
        {
          DEMO_DATABASE_URL:
            'postgresql://tea@localhost/tea_demo?database=tea_dev',
        },
        [],
      ),
    ).toThrow(/database parameter names "tea_dev"/);
  });

  it.each([
    ['a remote host', 'postgresql://tea@harboost.example.com:5432/tea_dev'],
    ['a remote host parameter', `${LOCAL}?host=10.0.0.5`],
    ['a remote hostaddr parameter', `${LOCAL}?hostaddr=20.1.2.3`],
  ])('refuses %s', (_, url) => {
    expect(() => demoTarget({ DATABASE_URL: url }, [])).toThrow(
      /Refusing to rebuild: .*not this machine/,
    );
  });

  it('refuses a URL with no host (pg would fall back to PGHOST)', () => {
    expect(() =>
      demoTarget({ DEMO_DATABASE_URL: 'postgresql:///tea_demo' }, []),
    ).toThrow(/names no host/);
  });

  it.each([
    [
      'in the URL',
      { DATABASE_URL: 'postgresql://tea@localhost:15432/tea_dev' },
    ],
    [
      'as a parameter',
      { DATABASE_URL: `postgresql://tea@localhost/tea_dev?port=15432` },
    ],
    [
      'from PGPORT',
      { DATABASE_URL: 'postgresql://tea@localhost/tea_dev', PGPORT: '15432' },
    ],
  ])('refuses port 15432 (the hosted-database tunnel) %s', (_, env) => {
    expect(() => demoTarget(env, [])).toThrow(/port 15432 is the tunnel/);
  });

  it('takes no options — not even a database name', () => {
    expect(() => demoTarget({ DATABASE_URL: LOCAL }, ['tea_dev'])).toThrow(
      /takes no options \(got "tea_dev"\)/,
    );
  });

  it('refuses when no URL is set', () => {
    expect(() => demoTarget({}, [])).toThrow(
      /neither DEMO_DATABASE_URL nor DATABASE_URL/,
    );
  });
});

describe('recreate: only after the server says it is on this machine', () => {
  const fake = (addr: string | null) => {
    const sql: string[] = [];
    let ended = false;
    const db: Queryable = {
      query: (s: string) => {
        sql.push(s);
        return Promise.resolve({ rows: [{ addr }] });
      },
      end: () => {
        ended = true;
        return Promise.resolve();
      },
    };
    return { db, sql, ended: () => ended };
  };

  it('drops nothing on a server behind a tunnel', async () => {
    const f = fake('20.1.2.3');
    await expect(recreate(f.db)).rejects.toThrow(/not on this machine/);
    expect(f.sql.some((s) => /DROP|CREATE/.test(s))).toBe(false);
    expect(f.ended()).toBe(true);
  });

  it('drops and re-creates tea_demo — and nothing else — on a local server', async () => {
    const f = fake('::1');
    await recreate(f.db);
    expect(f.sql.slice(1)).toEqual([
      'DROP DATABASE IF EXISTS tea_demo WITH (FORCE)',
      'CREATE DATABASE tea_demo',
    ]);
  });
});

describe('runSteps', () => {
  it('runs the six steps in order', () => {
    const ran: string[] = [];
    runSteps(
      STEPS,
      (s) => (ran.push(s), 0),
      () => undefined,
    );
    expect(ran).toEqual([
      'migration:run',
      'seed',
      'seed:holidays',
      'seed:demo',
      'seed:demo:today',
      'seed:demo:settle',
    ]);
  });

  it('stops at the first failing step and names it', () => {
    const ran: string[] = [];
    expect(() =>
      runSteps(
        STEPS,
        (s) => (ran.push(s), s === 'seed:holidays' ? 1 : 0),
        () => undefined,
      ),
    ).toThrow(
      /Step "npm run seed:holidays" failed \(exit code 1\); the steps after it did not run/,
    );
    expect(ran).toEqual(['migration:run', 'seed', 'seed:holidays']);
  });
});
