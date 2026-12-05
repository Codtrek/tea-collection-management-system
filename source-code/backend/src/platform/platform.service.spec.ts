import * as bcrypt from 'bcrypt';
import type { DataSource } from 'typeorm';
import type { AuditActor, AuditRecordInput } from '../audit/audit.service';
import { FakeManager, FakeRepo } from '../collections/testing/fake-repo';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEntity } from '../estates/estate.entity';
import { FactoryEmployee } from '../users/factory-employee.entity';
import { Factory } from '../users/factory.entity';
import { User } from '../users/user.entity';
import { parseCommand, type PlatformCommand } from './platform-rules';
import { PlatformRefusal, PlatformService } from './platform.service';

function build() {
  const factories = new FakeRepo<Factory>();
  const users = new FakeRepo<User>();
  const profiles = new FakeRepo<FactoryEmployee>();
  const owners = new FakeRepo<EstateOwnerEntity>();
  const estates = new FakeRepo<EstateEntity>();
  const m = new FakeManager();
  m.register(Factory, factories as unknown as FakeRepo<object>);
  m.register(User, users as unknown as FakeRepo<object>);
  m.register(FactoryEmployee, profiles as unknown as FakeRepo<object>);
  m.register(EstateOwnerEntity, owners as unknown as FakeRepo<object>);
  m.register(EstateEntity, estates as unknown as FakeRepo<object>);

  factories.seed({
    id: 1,
    name: 'Nuwara Eliya Tea Factory',
    location: 'Nuwara Eliya',
    status: 'active',
    contactPhone: '0522223344',
    contactEmail: 'info@harboost.lk',
    acceptingNewSuppliers: true,
  });
  users.seed(
    {
      id: 1,
      phone: '0771234567',
      name: 'A. Bandara',
      role: 'factory_admin',
      status: 'active',
      nic: null,
      token_version: 0,
    } as User,
    {
      id: 20,
      phone: '+94777000001',
      name: 'Wrong Person',
      role: 'estate_owner',
      status: 'active',
      nic: '199512345678',
      token_version: 2,
    } as User,
  );
  profiles.seed({
    id: 1,
    user_id: 1,
    factory_id: 1,
    name: 'A. Bandara',
    nic: '198512345601',
    role: 'factory_admin',
  } as FactoryEmployee);
  owners.seed({
    id: 5,
    userId: 20,
    name: 'Wrong Person',
    nic: '199512345678',
    contact: '+94777000001',
  } as EstateOwnerEntity);
  estates.seed({ id: 9, ownerId: 5, name: 'Hill Estate' } as EstateEntity);

  const audit = {
    record: jest
      .fn<Promise<void>, [AuditActor, AuditRecordInput]>()
      .mockResolvedValue(undefined),
  };
  const svc = new PlatformService(m as unknown as DataSource, audit);
  return { svc, factories, users, profiles, owners, audit };
}

const cmd = <K extends PlatformCommand['kind']>(argv: string[]) =>
  parseCommand(argv) as Extract<PlatformCommand, { kind: K }>;

const add = (over: Record<string, string> = {}) => {
  const o = {
    name: 'Kandy Hills Tea Factory',
    area: 'Kandy',
    phone: '0812223344',
    email: 'office@kandyhills.lk',
    'admin-name': 'K. Silva',
    'admin-phone': '0771112223',
    'admin-nic': '199012345678',
    ...over,
  };
  return cmd<'add-factory'>([
    'add-factory',
    ...Object.entries(o).flatMap(([k, v]) => [`--${k}`, v]),
  ]);
};

describe('PlatformService.addFactory', () => {
  it('adds the factory inactive and not accepting, with its first Administrator (temporary password, forced change)', async () => {
    const { svc, factories, users, profiles, audit } = build();
    const res = await svc.addFactory(add());

    expect(factories.rows.find((f) => f.id === res.factoryId)).toMatchObject({
      name: 'Kandy Hills Tea Factory',
      location: 'Kandy',
      status: 'inactive',
      acceptingNewSuppliers: false,
      contactPhone: '0812223344',
      contactEmail: 'office@kandyhills.lk',
    });
    const admin = users.rows.find((u) => u.id === res.adminUserId)!;
    expect(admin).toMatchObject({
      phone: '0771112223',
      role: 'factory_admin',
      status: 'active',
      must_change_password: true,
    });
    expect(admin.password_hash).not.toContain(res.temporaryPassword);
    expect(
      await bcrypt.compare(res.temporaryPassword, admin.password_hash),
    ).toBe(true);
    expect(profiles.rows.find((p) => p.user_id === admin.id)).toMatchObject({
      factory_id: res.factoryId,
      nic: '199012345678',
      role: 'factory_admin',
    });
    // audited as the platform, NIC masked, password never written
    const [actor, entry] = audit.record.mock.calls[0];
    expect(actor).toMatchObject({ name: 'Platform script', role: 'Platform' });
    expect(entry).toMatchObject({ action: 'Added a factory' });
    const logged = JSON.stringify(audit.record.mock.calls);
    expect(logged).not.toContain('199012345678');
    expect(logged).not.toContain(res.temporaryPassword);
  });

  it('refuses a duplicate factory name, a phone in use (either form) or a NIC that has a login; writes nothing', async () => {
    const { svc, factories, users, audit } = build();
    const before = [factories.rows.length, users.rows.length];
    for (const bad of [
      add({ name: 'nuwara eliya tea factory' }),
      add({ 'admin-phone': '+94771234567' }), // = 0771234567, already a login
      add({ 'admin-nic': '198512345601' }), // staff NIC
      add({ 'admin-nic': '199512345678' }), // an owner's NIC
    ]) {
      await expect(svc.addFactory(bad)).rejects.toThrow(PlatformRefusal);
    }
    expect([factories.rows.length, users.rows.length]).toEqual(before);
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('PlatformService.setFactoryStatus', () => {
  it('opening a second factory is refused while another is active; closing then opening works', async () => {
    const { svc, factories, audit } = build();
    const { factoryId } = await svc.addFactory(add());
    audit.record.mockClear();

    await expect(
      svc.setFactoryStatus(
        cmd(['set-factory-status', String(factoryId), 'active']),
      ),
    ).rejects.toThrow(/isn't built yet/);
    expect(factories.rows.find((f) => f.id === factoryId)!.status).toBe(
      'inactive',
    );

    await svc.setFactoryStatus(cmd(['set-factory-status', '1', 'inactive']));
    await svc.setFactoryStatus(
      cmd(['set-factory-status', String(factoryId), 'active']),
    );
    expect(factories.rows.map((f) => f.status)).toEqual(['inactive', 'active']);
    expect(audit.record.mock.calls.map((c) => c[1].action)).toEqual([
      'Closed a factory',
      'Opened a factory',
    ]);
  });
});

describe('PlatformService.releaseIdentity', () => {
  const release = (...extra: string[]) =>
    cmd<'release-identity'>([
      'release-identity',
      ...extra,
      '--reason',
      'Registered with the real owner’s number',
    ]);

  it('a dry run shows the holder (masked) and changes nothing', async () => {
    const { svc, users, owners, audit } = build();
    const { applied, summary } = await svc.releaseIdentity(
      release('--phone', '0777000001'), // stored as +94777000001
    );
    expect(applied).toBe(false);
    expect(summary).toEqual({
      userId: 20,
      name: 'Wrong Person',
      role: 'estate_owner',
      status: 'active',
      phone: '•••••••••001',
      nic: '••••••••5678',
      estates: 1,
    });
    expect(users.rows.find((u) => u.id === 20)!.phone).toBe('+94777000001');
    expect(owners.rows[0].nic).toBe('199512345678');
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('--apply frees the phone and NIC, suspends the login and ends its sessions; audited with the reason', async () => {
    const { svc, users, owners, audit } = build();
    const { applied } = await svc.releaseIdentity(
      release('--nic', '199512345678', '--apply'),
    );
    expect(applied).toBe(true);
    expect(users.rows.find((u) => u.id === 20)).toMatchObject({
      phone: 'RELEASED-000020',
      nic: null,
      status: 'suspended',
      token_version: 3,
    });
    expect(owners.rows[0]).toMatchObject({ contact: null, nic: null });
    expect(audit.record.mock.calls[0][1]).toMatchObject({
      action: 'Released a phone / NIC',
      reason: 'Registered with the real owner’s number',
      after: { phone: 'RELEASED-000020', nic: null, status: 'suspended' },
    });
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(
      '199512345678',
    );

    // a second release is refused
    await expect(
      svc.releaseIdentity(release('--phone', '0777000001', '--apply')),
    ).rejects.toThrow(/No login holds/);
  });

  it('staff identities, unknown ones and already-released logins are refused', async () => {
    const { svc, users } = build();
    await expect(
      svc.releaseIdentity(release('--phone', '0771234567', '--apply')),
    ).rejects.toThrow(/factory_admin login/);
    await expect(
      svc.releaseIdentity(release('--nic', '200001234567')),
    ).rejects.toThrow(/No login holds this NIC/);
    users.rows.find((u) => u.id === 20)!.nic = '199999999999';
    users.rows.find((u) => u.id === 20)!.phone = 'RELEASED-000020';
    await expect(
      svc.releaseIdentity(release('--nic', '199999999999')),
    ).rejects.toThrow(/already released/);
    expect(users.rows.find((u) => u.id === 1)!.status).toBe('active');
  });
});
