import {
  LIVE_MONTH,
  SETTLE_MONTHS,
  type SettleDeps,
  settleDemo,
  settleRefusal,
} from './demo-settle';

/* The step's own logic over stub services: the real settlement and bank-file rules are the real
   services' (their specs), and the whole step runs for real in `npm run demo:rebuild`. */
function stubs(already: { processed?: string[]; files?: string[] } = {}) {
  const calls: string[] = [];
  let fileNo = 0;
  const deps: SettleDeps = {
    run: (month) => {
      calls.push(`run ${month}`);
      return Promise.resolve({
        processed: already.processed?.includes(month) ? 12 : 0,
      });
    },
    prepare: (month) => {
      calls.push(`prepare ${month}`);
      return Promise.resolve({ net: 1000 });
    },
    process: (month, expectedNet) => {
      calls.push(`process ${month} ${expectedNet}`);
      return Promise.resolve({ processed: 35, net: expectedNet });
    },
    activeOwnersFile: (month) => {
      calls.push(`file? ${month}`);
      return Promise.resolve(
        already.files?.includes(month) ? { number: 'BF-00009' } : null,
      );
    },
    previewOwnersFile: (month) => {
      calls.push(`preview ${month}`);
      return Promise.resolve({
        blocked: null,
        count: 34,
        total: 250_000.5,
        leftOut: [{ payeeName: 'D. Herath', reason: 'Not processed yet' }],
      });
    },
    createOwnersFile: (month, count, total) => {
      calls.push(`create ${month} ${count} ${total}`);
      fileNo += 1;
      return Promise.resolve({
        number: `BF-0000${fileNo}`,
        count,
        total,
      });
    },
  };
  return { deps, calls };
}

const quiet = () => undefined;

describe('seed:demo:settle', () => {
  it('processes August, then September, then October, each with its owners’ bank file', async () => {
    const { deps, calls } = stubs();
    const out = await settleDemo(deps, quiet);
    expect(SETTLE_MONTHS).toEqual(['2026-08', '2026-09', '2026-10']);
    expect(calls).toEqual(
      SETTLE_MONTHS.flatMap((m) => [
        `run ${m}`,
        `prepare ${m}`,
        // processed at exactly the net the prepared run showed
        `process ${m} 1000`,
        `file? ${m}`,
        `preview ${m}`,
        // the file is made with the preview's count and total
        `create ${m} 34 250000.5`,
      ]),
    );
    expect(out.map((m) => m.file?.number)).toEqual([
      'BF-00001',
      'BF-00002',
      'BF-00003',
    ]);
    expect(out[0].leftOut).toEqual(['D. Herath (Not processed yet)']);
  });

  it('never touches November: it is left to do live', async () => {
    const { deps, calls } = stubs();
    const lines: string[] = [];
    await settleDemo(deps, (l) => lines.push(l));
    expect(calls.some((c) => c.includes(LIVE_MONTH))).toBe(false);
    expect(lines.at(-1)).toBe(
      'November 2026 is left ready to prepare and process live.',
    );
  });

  it('a second run changes nothing: processed months and made files are skipped', async () => {
    const { deps, calls } = stubs({
      processed: [...SETTLE_MONTHS],
      files: [...SETTLE_MONTHS],
    });
    const out = await settleDemo(deps, quiet);
    expect(
      calls.filter((c) => /^(prepare|process|preview|create)/.test(c)),
    ).toEqual([]);
    expect(out.every((m) => m.processed === null && m.file === null)).toBe(
      true,
    );
  });

  it('stops when a month can’t have a bank file, naming why', async () => {
    const { deps } = stubs();
    deps.previewOwnersFile = () =>
      Promise.resolve({
        blocked: 'Bank files start from September 2026.',
        count: 0,
        total: 0,
        leftOut: [],
      });
    await expect(settleDemo(deps, quiet)).rejects.toThrow(
      "August 2026: no owners' bank file can be made: Bank files start from September 2026.",
    );
  });

  it('refuses tea_dev and a database without the demo data', () => {
    expect(settleRefusal('tea_dev', 500)).toMatch(/never runs on tea_dev/);
    expect(settleRefusal('trial_x', 0)).toMatch(
      /no demo data.*npm run demo:rebuild/,
    );
    expect(settleRefusal('tea_demo', 500)).toBeNull();
  });
});
