import { NotFoundException } from '@nestjs/common';
import { FindOperator, type Repository } from 'typeorm';
import type { NotificationEntity } from '../dispatch/notification.entity';
import { INBOX_PAGE_SIZE, InboxService } from './inbox.service';

/**
 * A `notifications` table that understands the TypeORM operators the service uses (In, Not,
 * IsNull, LessThan), so these tests check the real WHERE clauses — not a hand-written filter.
 */
function table(seed: Partial<NotificationEntity>[]) {
  const rows = seed.map((r, i) => ({ id: i + 1, ...r }) as NotificationEntity);
  const test = (value: unknown, cond: unknown): boolean => {
    if (!(cond instanceof FindOperator)) return value === cond;
    const op = cond as FindOperator<unknown[]>;
    switch (op.type) {
      case 'in':
        return op.value.includes(value);
      case 'isNull':
        return value === null || value === undefined;
      case 'not':
        return !test(value, op.child ?? op.value);
      case 'lessThan':
        return (value as Date) < (op.value as unknown as Date);
      default:
        throw new Error(`operator ${op.type} not faked`);
    }
  };
  const matches = (row: NotificationEntity, where: object) =>
    Object.entries(where).every(([k, cond]) =>
      test((row as unknown as Record<string, unknown>)[k], cond),
    );
  const repo = {
    rows,
    findAndCount: ({
      where,
      skip = 0,
      take = 1000,
    }: {
      where: object;
      skip?: number;
      take?: number;
    }) => {
      const hits = rows
        .filter((r) => matches(r, where))
        .sort(
          (a, b) =>
            b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
        );
      return Promise.resolve([hits.slice(skip, skip + take), hits.length]);
    },
    count: ({ where }: { where: object }) =>
      Promise.resolve(rows.filter((r) => matches(r, where)).length),
    findOne: ({ where }: { where: object }) =>
      Promise.resolve(rows.find((r) => matches(r, where)) ?? null),
    save: (r: NotificationEntity) => Promise.resolve(r),
    update: (where: object, patch: Partial<NotificationEntity>) => {
      const hits = rows.filter((r) => matches(r, where));
      hits.forEach((r) => Object.assign(r, patch));
      return Promise.resolve({ affected: hits.length });
    },
    delete: (where: object) => {
      const keep = rows.filter((r) => !matches(r, where));
      const affected = rows.length - keep.length;
      rows.splice(0, rows.length, ...keep);
      return Promise.resolve({ affected });
    },
  };
  return repo;
}

const NOW = new Date('2026-12-23T06:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

/** User 5 is in factory 1. User 6 is another portal user. 70 is an agent, 80 an estate owner. */
const ME = { userId: 5, factoryId: 1 };
const inboxRow = (
  o: Partial<NotificationEntity>,
): Partial<NotificationEntity> => ({
  userId: 5,
  factoryId: 1,
  type: 'advance_decided',
  title: 'Salary advance approved — N. Silva',
  body: 'Rs. 8,000 approved by A. Bandara.',
  isRead: false,
  readAt: null,
  referenceType: 'salary_advance',
  referenceKey: 'EMP-ADV-0001',
  createdAt: daysAgo(1),
  ...o,
});

function setup(rows: Partial<NotificationEntity>[]) {
  const repo = table(rows);
  const service = new InboxService(
    repo as unknown as Repository<NotificationEntity>,
  );
  return { service, repo };
}

describe('InboxService — what a user sees', () => {
  it('only their own inbox items in their own factory, newest first, with the link reference', async () => {
    const { service } = setup([
      inboxRow({ title: 'older', createdAt: daysAgo(3) }),
      inboxRow({ title: 'newer', createdAt: daysAgo(1) }),
      inboxRow({ userId: 6, title: 'someone else’s' }),
      inboxRow({ factoryId: 2, title: 'from a factory I left' }),
      // the agent app's and owner app's rows for the same user id never show
      inboxRow({ type: 'route_reassigned', factoryId: null, title: 'agent' }),
      inboxRow({
        type: 'membership_decision',
        factoryId: null,
        title: 'owner',
      }),
    ]);
    const page = await service.list(ME);
    expect(page.items.map((i) => i.title)).toEqual(['newer', 'older']);
    expect(page).toMatchObject({ total: 2, unread: 2, page: 1 });
    expect(page.items[0]).toMatchObject({
      type: 'advance_decided',
      read: false,
      ref: { type: 'salary_advance', key: 'EMP-ADV-0001' },
    });
  });

  it('unread only, the unread count, and pages of 25', async () => {
    const rows = Array.from({ length: 30 }, (_, i) =>
      inboxRow({ title: `n${i}`, createdAt: daysAgo(30 - i), isRead: i < 4 }),
    );
    const { service } = setup(rows);
    expect(await service.unreadCount(ME)).toBe(26);
    const unread = await service.list(ME, { unreadOnly: true });
    expect(unread.total).toBe(26);
    expect(unread.items).toHaveLength(INBOX_PAGE_SIZE);
    const second = await service.list(ME, { page: 2 });
    expect(second.items.map((i) => i.title)).toEqual([
      'n4',
      'n3',
      'n2',
      'n1',
      'n0',
    ]);
  });
});

describe('InboxService — read / unread', () => {
  it('opening an item marks it read once, with the time', async () => {
    const { service, repo } = setup([inboxRow({})]);
    const item = await service.markRead(ME, 1, NOW);
    expect(item.read).toBe(true);
    expect(repo.rows[0]).toMatchObject({ isRead: true, readAt: NOW });
    // again later: still the first time
    await service.markRead(ME, 1, daysAgo(-1));
    expect(repo.rows[0].readAt).toEqual(NOW);
    expect(await service.unreadCount(ME)).toBe(0);
  });

  it('another user’s item — or an agent’s or owner’s row — is a 404 and is not changed', async () => {
    const { service, repo } = setup([
      inboxRow({ userId: 6 }),
      inboxRow({ factoryId: 2 }),
      inboxRow({ userId: 5, type: 'route_reassigned', factoryId: null }),
    ]);
    for (const id of [1, 2, 3, 99]) {
      await expect(service.markRead(ME, id, NOW)).rejects.toThrow(
        NotFoundException,
      );
    }
    expect(repo.rows.every((r) => !r.isRead)).toBe(true);
  });

  it('mark all read touches only my unread inbox items', async () => {
    const { service, repo } = setup([
      inboxRow({}),
      inboxRow({}),
      inboxRow({ isRead: true, readAt: daysAgo(2) }),
      inboxRow({ userId: 6 }),
      inboxRow({ userId: 5, type: 'route_reassigned', factoryId: null }),
    ]);
    expect(await service.markAllRead(ME, NOW)).toEqual({ marked: 2 });
    expect(repo.rows.map((r) => r.isRead)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(repo.rows[2].readAt).toEqual(daysAgo(2));
  });
});

describe('InboxService — the 90-day clean-up', () => {
  it('deletes only portal inbox items older than 90 days; agents’ and owners’ rows are never touched', async () => {
    const { service, repo } = setup([
      inboxRow({ title: 'old inbox', createdAt: daysAgo(91) }),
      inboxRow({
        title: 'old inbox, read',
        createdAt: daysAgo(200),
        isRead: true,
      }),
      inboxRow({ title: 'recent inbox', createdAt: daysAgo(89) }),
      inboxRow({
        title: 'old, other factory',
        factoryId: 2,
        createdAt: daysAgo(120),
      }),
      // the agent app (no factory_id, agent types)
      {
        userId: 70,
        type: 'route_reassigned',
        title: 'old agent',
        factoryId: null,
        createdAt: daysAgo(400),
      },
      {
        userId: 70,
        type: 'holiday_declared',
        title: 'old agent holiday',
        factoryId: null,
        createdAt: daysAgo(400),
      },
      // the owner app (no factory_id, owner types)
      {
        userId: 80,
        type: 'membership_decision',
        title: 'old owner',
        factoryId: null,
        createdAt: daysAgo(400),
      },
      {
        userId: 80,
        type: 'delivery_graded',
        title: 'old owner delivery',
        factoryId: null,
        createdAt: daysAgo(400),
      },
      // a portal-type row with no factory (never written by the inbox) is left alone too
      inboxRow({
        title: 'no factory',
        factoryId: null,
        createdAt: daysAgo(400),
      }),
    ]);
    expect(await service.purgeOld(NOW)).toBe(3);
    expect(repo.rows.map((r) => r.title)).toEqual([
      'recent inbox',
      'old agent',
      'old agent holiday',
      'old owner',
      'old owner delivery',
      'no factory',
    ]);
  });
});

describe('InboxService — weight complaints share the "complaint" type with the owner app (#208)', () => {
  /** A Manager's inbox row (has a factory) and the estate owner's resolved notice (none). */
  const staffComplaint = (o: Partial<NotificationEntity> = {}) =>
    inboxRow({
      type: 'complaint',
      title: 'New weight complaint C-4',
      referenceType: 'complaint',
      referenceKey: 'C-4',
      ...o,
    });
  const ownerComplaint = (
    o: Partial<NotificationEntity> = {},
  ): Partial<NotificationEntity> => ({
    userId: 80,
    factoryId: null,
    type: 'complaint',
    title: 'Weight query resolved',
    isRead: false,
    referenceType: 'estate',
    referenceId: 3,
    createdAt: daysAgo(1),
    ...o,
  });

  it('the 90-day clean-up deletes old staff complaint notices and keeps the owner’s', async () => {
    const { service, repo } = setup([
      staffComplaint({ title: 'old staff', createdAt: daysAgo(91) }),
      staffComplaint({ title: 'recent staff', createdAt: daysAgo(10) }),
      ownerComplaint({ title: 'old owner', createdAt: daysAgo(400) }),
    ]);
    expect(await service.purgeOld(NOW)).toBe(1);
    expect(repo.rows.map((r) => r.title)).toEqual([
      'recent staff',
      'old owner',
    ]);
  });

  it('the staff inbox and its unread count show only that staff member’s own complaint notices', async () => {
    const { service } = setup([
      staffComplaint({ title: 'mine' }),
      staffComplaint({ title: 'another manager', userId: 6 }),
      staffComplaint({ title: 'other factory', factoryId: 2 }),
      // even an owner row given to the same user id is not an inbox row: it has no factory
      ownerComplaint({ title: 'owner row', userId: 5 }),
    ]);
    const page = await service.list(ME);
    expect(page.items.map((i) => i.title)).toEqual(['mine']);
    expect(page.items[0].ref).toEqual({ type: 'complaint', key: 'C-4' });
    expect(page.unread).toBe(1);
    expect(await service.unreadCount(ME)).toBe(1);
  });
});
