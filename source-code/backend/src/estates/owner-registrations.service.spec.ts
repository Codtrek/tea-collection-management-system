import { ConflictException, NotFoundException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import type { AuditService } from '../audit/audit.service';
import { User } from '../users/user.entity';
import { EstateOwnerEntity } from './estate-owner.entity';
import { OwnerRegistrationsService } from './owner-registrations.service';

const actor = { name: 'S. Fernando', role: 'Officer' as const, sub: 2 };

/** An in-memory pair of tables and a manager that reads / saves them (one transaction = one call). */
function setup() {
  const users: User[] = [];
  const owners: EstateOwnerEntity[] = [];
  const add = (u: Partial<User>, o: Partial<EstateOwnerEntity> = {}) => {
    const user = {
      role: 'estate_owner',
      status: 'pending',
      created_at: new Date('2026-12-01T04:00:00Z'),
      nic: null,
      ...u,
    } as User;
    users.push(user);
    owners.push({
      id: owners.length + 1,
      userId: user.id,
      name: user.name,
      nic: user.nic,
      contact: user.phone,
      email: null,
      selfRegistered: true,
      verifiedAt: null,
      verifiedBy: null,
      rejectedAt: null,
      rejectedBy: null,
      rejectionReason: null,
      releasedAt: null,
      releasedBy: null,
      releaseReason: null,
      ...o,
    });
  };
  const matches = (
    row: Record<string, unknown>,
    where: Record<string, unknown>,
  ) =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && '_type' in v) {
        // TypeORM Not(x)
        return row[k] !== (v as { _value: unknown })._value;
      }
      return row[k] === v;
    });
  const table = (e: unknown) =>
    (e === User ? users : owners) as unknown as Record<string, unknown>[];
  const manager = {
    findOne: jest.fn((e: unknown, opts: { where: Record<string, unknown> }) =>
      Promise.resolve(table(e).find((r) => matches(r, opts.where)) ?? null),
    ),
    save: jest.fn((_e: unknown, row: unknown) => Promise.resolve(row)),
  } as unknown as EntityManager;
  const db = {
    transaction: jest.fn((fn: (m: EntityManager) => unknown) => fn(manager)),
  } as unknown as DataSource;
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const svc = new OwnerRegistrationsService(
    db,
    audit as unknown as AuditService,
  );
  return { svc, users, owners, add, audit };
}

describe('Officer queue — verify, reject, correct, release (one transaction + audit each)', () => {
  it('verify: pending → active, stamped with who and when; audited', async () => {
    const { svc, users, owners, add, audit } = setup();
    add({ id: 7, name: 'A. Owner', phone: '0771000001', nic: '199012345678' });
    const r = await svc.verify(7, actor);
    expect(users[0].status).toBe('active');
    expect(owners[0]).toMatchObject({ verifiedBy: 'S. Fernando' });
    expect(owners[0].verifiedAt).toBeInstanceOf(Date);
    expect(r.status).toBe('active');
    const [[who, entry]] = audit.record.mock.calls as [
      [{ name: string }, Record<string, unknown>],
    ];
    expect(who.name).toBe('S. Fernando');
    expect(entry).toMatchObject({
      action: 'Verified owner registration',
      module: 'Estate Owner',
      before: { status: 'pending', nic: '••••••••5678' },
      after: { status: 'active' },
    });
  });

  it('reject keeps the row as rejected, with the reason; an Officer can still verify it later', async () => {
    const { svc, users, owners, add } = setup();
    add({ id: 7, name: 'A. Owner', phone: '0771000001' });
    await svc.reject(7, '  Not a supplier  ', actor);
    expect(users[0].status).toBe('rejected');
    expect(owners[0]).toMatchObject({
      rejectionReason: 'Not a supplier',
      rejectedBy: 'S. Fernando',
    });
    await svc.verify(7, actor);
    expect(users[0].status).toBe('active');
  });

  it('a decision in the wrong state is a 409; an unknown id is a 404', async () => {
    const { svc, add } = setup();
    add({ id: 7, name: 'A. Owner', phone: '0771000001', status: 'active' });
    await expect(svc.verify(7, actor)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(svc.release(7, 'x reason', actor)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(svc.verify(99, actor)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('correct details: updates both tables; refuses a phone or NIC that belongs to someone else; audits before / after (NIC masked)', async () => {
    const { svc, users, owners, add, audit } = setup();
    add({ id: 7, name: 'A. Owner', phone: '0771000001', nic: '199012345678' });
    add({
      id: 8,
      name: 'B. Other',
      phone: '0771000002',
      nic: '199099999999',
      status: 'active',
    });
    await expect(
      svc.correct(7, { phone: '0771000002', reason: 'typo' }, actor),
    ).rejects.toThrow(/phone number is already registered/);
    await expect(
      svc.correct(7, { nic: '199099999999', reason: 'typo' }, actor),
    ).rejects.toThrow(/NIC is already registered/);
    await svc.correct(
      7,
      { name: 'A. Owner Senior', nic: '199012345670', reason: 'NIC mistyped' },
      actor,
    );
    expect(users[0]).toMatchObject({
      name: 'A. Owner Senior',
      nic: '199012345670',
    });
    expect(owners[0]).toMatchObject({
      name: 'A. Owner Senior',
      nic: '199012345670',
    });
    expect(users[0].status).toBe('pending'); // correcting does not verify
    const calls = audit.record.mock.calls as [
      unknown,
      Record<string, unknown>,
    ][];
    expect(calls[calls.length - 1][1]).toMatchObject({
      action: 'Corrected owner registration details',
      before: { nic: '••••••••5678' },
      after: { nic: '••••••••5670' },
      reason: 'NIC mistyped',
    });
  });

  it('release (rejected only): frees the phone and NIC, keeps the row; it can no longer change', async () => {
    const { svc, users, owners, add } = setup();
    add({ id: 7, name: 'A. Owner', phone: '0771000001', nic: '199012345678' });
    await expect(svc.release(7, 'impersonation', actor)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await svc.reject(7, 'impersonation', actor);
    const r = await svc.release(7, 'Impersonated K. Perera', actor);
    expect(users[0]).toMatchObject({
      phone: 'RELEASED-000007',
      nic: null,
      status: 'rejected',
    });
    expect(owners[0]).toMatchObject({
      nic: null,
      contact: null,
      releaseReason: 'Impersonated K. Perera',
    });
    expect(r.phone).toBeNull();
    await expect(svc.verify(7, actor)).rejects.toThrow(/released/);
  });
});
