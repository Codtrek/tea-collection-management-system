import type { EntityManager } from 'typeorm';
import { ForbiddenException } from '@nestjs/common';
import {
  inboxActor,
  toFactoryManagers,
  toHolders,
  toRequester,
  type InboxItem,
} from './portal-inbox';
import { attachTx, inboxWorld } from './testing/inbox-fakes';

const item: InboxItem = {
  type: 'advance_decided',
  title: 'Salary advance approved — N. Silva',
  body: 'Rs. 8,000 approved by A. Bandara.',
  refType: 'salary_advance',
  refKey: 'EMP-ADV-0001',
};

function world() {
  const w = inboxWorld({
    people: [
      { id: 1, role: 'factory_admin', factoryId: 1 },
      { id: 2, role: 'factory_officer', factoryId: 1 },
      { id: 3, role: 'factory_manager', factoryId: 1 },
      { id: 4, role: 'factory_officer', factoryId: 1, status: 'inactive' },
      { id: 5, role: 'factory_officer', factoryId: 2 },
      { id: 6, role: 'factory_officer', factoryId: null }, // no factory profile
      { id: 70, role: 'collection_agent', factoryId: 1 },
      { id: 80, role: 'estate_owner', factoryId: null },
    ],
    grants: [
      { role: 'Administrator', module: 'payroll', level: 'approve' },
      { role: 'Officer', module: 'payroll', level: 'edit' },
      { role: 'Manager', module: 'payroll', level: 'view' },
    ],
  });
  const m = attachTx(w.entries) as unknown as EntityManager;
  const sent = () => w.notifications.rows.map((n) => [n.userId, n.factoryId]);
  return { w, m, sent };
}

describe('portal inbox — who gets an item', () => {
  it('toRequester: the requester, in the factory where it was decided', async () => {
    const { m, sent } = world();
    expect(await toRequester(m, { sub: 1, factoryId: 1 }, 2, item)).toBe(1);
    expect(sent()).toEqual([[2, 1]]);
  });

  it('toRequester: nobody at another factory (F6)', async () => {
    const { m, sent } = world();
    // user 5 works at factory 2: a decision taken at factory 1 isn't sent there
    expect(await toRequester(m, { sub: 1, factoryId: 1 }, 5, item)).toBe(0);
    expect(sent()).toEqual([]);
  });

  it('toRequester: nobody for a NULL id, the actor themself, an inactive user, a user with no factory, an agent or an owner', async () => {
    const { m, sent } = world();
    for (const id of [null, undefined, 1, 4, 6, 70, 80, 999]) {
      expect(await toRequester(m, { sub: 1, factoryId: 1 }, id, item)).toBe(0);
    }
    expect(sent()).toEqual([]);
  });

  it('toHolders: by role_permissions level, in the actor’s factory, never the actor', async () => {
    const { m, sent } = world();
    // payroll: edit → the Administrator (approve) and the Officer (edit); not the Manager (view)
    expect(
      await toHolders(
        m,
        { sub: 2, factoryId: 1 },
        { module: 'payroll', level: 'edit' },
        item,
      ),
    ).toBe(1);
    expect(sent()).toEqual([[1, 1]]);
  });

  it('toHolders: only the actor’s factory, never a holder at another factory (F6)', async () => {
    const { m, sent } = world();
    await toHolders(
      m,
      { sub: 3, factoryId: 1 },
      { module: 'payroll', level: 'view' },
      item,
    );
    // user 5 (an Officer at factory 2) holds payroll too, and gets nothing
    expect(sent()).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  it('inboxActor: a login with no factory is refused before anything is written', () => {
    expect(() => inboxActor({ sub: 1 })).toThrow(ForbiddenException);
    expect(inboxActor({ sub: 1, factoryId: 1 })).toEqual({
      sub: 1,
      factoryId: 1,
    });
  });

  it('toHolders: a module nobody holds → no items', async () => {
    const { m, sent } = world();
    expect(
      await toHolders(
        m,
        { sub: 1, factoryId: 1 },
        { module: 'expenses', level: 'view' },
        item,
      ),
    ).toBe(0);
    expect(sent()).toEqual([]);
  });
});

describe('portal inbox — a new weight complaint (#208)', () => {
  const complaint: InboxItem = {
    type: 'complaint',
    title: 'New weight complaint C-4',
    body: 'Green Valley Estate, delivery GV-2026-0001',
    refType: 'complaint',
    refKey: 'C-4',
  };

  it('toFactoryManagers: only the active Managers of the actor’s factory, never the actor', async () => {
    const w = inboxWorld({
      people: [
        { id: 1, role: 'factory_admin', factoryId: 1 },
        { id: 2, role: 'factory_officer', factoryId: 1 },
        { id: 3, role: 'factory_manager', factoryId: 1 },
        { id: 4, role: 'factory_manager', factoryId: 1, status: 'inactive' },
        { id: 5, role: 'factory_manager', factoryId: 2 },
        { id: 7, role: 'factory_manager', factoryId: 1 },
        { id: 80, role: 'estate_owner', factoryId: null },
      ],
      grants: [],
    });
    const m = attachTx(w.entries) as unknown as EntityManager;
    expect(
      await toFactoryManagers(m, { sub: 7, factoryId: 1 }, complaint),
    ).toBe(1);
    expect(
      w.notifications.rows.map((n) => [n.userId, n.factoryId, n.type]),
    ).toEqual([[3, 1, 'complaint']]);
  });
});
