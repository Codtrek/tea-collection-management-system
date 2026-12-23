import { howEnded, removalOf, type Removal } from './assignment-ends';

type Row = Parameters<typeof howEnded>[0];

const row = (over: Partial<Row> & { id: number; agentId: number }): Row => ({
  routeId: 4,
  type: 'PERMANENT',
  status: 'ACTIVE',
  validFrom: '2026-01-01',
  validTo: null,
  reason: null,
  ...over,
});
const names: Record<number, string> = { 7: 'R. Senanayake', 9: 'K. Perera' };
const nameOf = (id: number) => names[id] ?? `Agent ${id}`;

describe('how an assignment ended', () => {
  it('replaced: the next primary starts the day after, and its reason is read from its row', () => {
    const old = row({ id: 1, agentId: 7, validTo: '2026-12-21' });
    const next = row({
      id: 2,
      agentId: 9,
      validFrom: '2026-12-22',
      reason: 'Moved to the factory floor',
    });
    expect(howEnded(old, [old, next], [], nameOf)).toEqual({
      kind: 'replaced',
      agentName: 'K. Perera',
      reason: 'Moved to the factory floor',
    });
  });

  it('replaced on the day it would have started: a cancelled primary still names its replacement', () => {
    const old = row({
      id: 1,
      agentId: 7,
      validFrom: '2026-12-22',
      status: 'CANCELLED',
    });
    const next = row({ id: 2, agentId: 9, validFrom: '2026-12-22' });
    expect(howEnded(old, [old, next], [], nameOf)).toEqual({
      kind: 'replaced',
      agentName: 'K. Perera',
      reason: null,
    });
  });

  it('removed: the reason comes from the audit entry that lists the assignment', () => {
    const old = row({ id: 1, agentId: 7, validTo: '2026-12-21' });
    const removals: Removal[] = [
      { assignmentIds: [1], reason: 'Route split in two' },
    ];
    expect(howEnded(old, [old], removals, nameOf)).toEqual({
      kind: 'removed',
      reason: 'Route split in two',
    });
  });

  it('removed and then reassigned the same day still reads as removed', () => {
    const old = row({ id: 1, agentId: 7, validTo: '2026-12-21' });
    const later = row({ id: 2, agentId: 9, validFrom: '2026-12-22' });
    expect(
      howEnded(
        old,
        [old, later],
        [{ assignmentIds: [1], reason: 'On leave' }],
        nameOf,
      ),
    ).toEqual({ kind: 'removed', reason: 'On leave' });
  });

  it('no replacement and no audit link (the agent was deactivated): nothing to say', () => {
    const old = row({ id: 1, agentId: 7, validTo: '2026-12-21' });
    // a primary that started later is not this one's replacement
    const later = row({ id: 2, agentId: 9, validFrom: '2027-01-05' });
    expect(howEnded(old, [old, later], [], nameOf)).toBeNull();
    // nor is an earlier row, nor the same agent coming back
    const earlier = row({ id: 0, agentId: 9, validFrom: '2026-12-22' });
    const same = row({ id: 3, agentId: 7, validFrom: '2026-12-22' });
    expect(howEnded(old, [earlier, old, same], [], nameOf)).toBeNull();
  });

  it('open primaries and covers have not ended', () => {
    const open = row({ id: 1, agentId: 7 });
    const cover = row({
      id: 2,
      agentId: 9,
      type: 'COVER',
      validFrom: '2026-12-20',
      validTo: '2026-12-20',
    });
    expect(howEnded(open, [open], [], nameOf)).toBeNull();
    expect(howEnded(cover, [cover], [], nameOf)).toBeNull();
  });

  it('reads the audit entry defensively', () => {
    expect(
      removalOf({ before: { assignmentIds: [3, 'x', 5] }, reason: 'Why' }),
    ).toEqual({ assignmentIds: [3, 5], reason: 'Why' });
    expect(removalOf({ before: null })).toEqual({
      assignmentIds: [],
      reason: null,
    });
  });
});
