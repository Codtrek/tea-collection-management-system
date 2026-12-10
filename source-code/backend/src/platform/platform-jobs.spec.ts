import {
  addFactory,
  findHolder,
  PLATFORM_ACTOR,
  PlatformRefusal,
  releaseIdentity,
  setFactoryStatus,
} from './platform-jobs';
import { parseCommand, type PlatformCommand } from './platform-rules';
import { seededDb } from './testing/fake-platform-db';

const cmd = <K extends PlatformCommand['kind']>(argv: string[]) =>
  parseCommand(argv) as Extract<PlatformCommand, { kind: K }>;

const add = (over: Record<string, string> = {}) =>
  cmd<'add-factory'>([
    'add-factory',
    ...Object.entries({
      name: 'Kandy Hills Tea Factory',
      area: 'Kandy',
      phone: '0812223344',
      email: 'office@kandyhills.lk',
      'admin-name': 'K. Silva',
      'admin-phone': '0771112223',
      'admin-nic': '199012345678',
      ...over,
    }).flatMap(([k, v]) => [`--${k}`, v]),
  ]);

const release = (...extra: string[]) =>
  cmd<'release-identity'>([
    'release-identity',
    ...extra,
    '--reason',
    'Registered with the real owner’s number',
  ]);

describe('addFactory — one transaction, audit row included', () => {
  it('adds the factory inactive and not accepting, with its first Administrator (forced password change)', async () => {
    const db = seededDb();
    const r = await addFactory(db, add(), 'HASH');

    expect(db.t.factories.find((f) => f.id === r.factoryId)).toMatchObject({
      name: 'Kandy Hills Tea Factory',
      location: 'Kandy',
      status: 'inactive',
      accepting_new_suppliers: false,
      contact_phone: '0812223344',
      contact_email: 'office@kandyhills.lk',
    });
    expect(db.t.users.find((u) => u.id === r.adminUserId)).toMatchObject({
      phone: '0771112223',
      role: 'factory_admin',
      status: 'active',
      password_hash: 'HASH',
      must_change_password: true,
    });
    expect(
      db.t.profiles.find((p) => p.user_id === r.adminUserId),
    ).toMatchObject({ factory_id: r.factoryId, nic: '199012345678' });
    expect(db.t.audit).toHaveLength(1);
    expect(db.t.audit[0]).toMatchObject({
      id: r.auditId,
      userName: PLATFORM_ACTOR,
      action: 'Added a factory',
      record: `Factory #${r.factoryId} Kandy Hills Tea Factory`,
    });
    // the NIC and the password hash never reach the audit trail
    expect(JSON.stringify(db.t.audit)).not.toContain('199012345678');
    expect(JSON.stringify(db.t.audit)).not.toContain('HASH');
  });

  it('refuses a duplicate name, a phone in use (either form) or a NIC that has a login; writes nothing', async () => {
    const db = seededDb();
    const before = JSON.stringify(db.t);
    for (const bad of [
      add({ name: '  nuwara eliya tea factory ' }),
      add({ 'admin-phone': '+94771234567' }), // = 0771234567, already a login
      add({ 'admin-nic': '198512345601' }), // a staff NIC
      add({ 'admin-nic': '199512345678' }), // an owner's NIC
    ]) {
      await expect(addFactory(db, bad, 'HASH')).rejects.toThrow(
        PlatformRefusal,
      );
    }
    expect(JSON.stringify(db.t)).toBe(before);
  });

  it('if the audit row fails, the factory and its Administrator are rolled back too', async () => {
    const db = seededDb();
    db.failAuditWith = { code: '42501' };
    const before = JSON.stringify(db.t);
    await expect(addFactory(db, add(), 'HASH')).rejects.toThrow(
      'audit insert failed',
    );
    expect(JSON.stringify(db.t)).toBe(before);
  });
});

describe('setFactoryStatus — one active factory until data isolation is built', () => {
  it('opening a second factory is refused; closing one and opening the other works, each audited', async () => {
    const db = seededDb();
    const { factoryId } = await addFactory(db, add(), 'HASH');
    const statusCmd = (id: number, s: string) =>
      cmd<'set-factory-status'>(['set-factory-status', String(id), s]);

    await expect(
      setFactoryStatus(db, statusCmd(factoryId, 'active')),
    ).rejects.toThrow(/isn't built yet/);
    expect(db.t.factories.map((f) => f.status)).toEqual(['active', 'inactive']);

    await setFactoryStatus(db, statusCmd(1, 'inactive'));
    await setFactoryStatus(db, statusCmd(factoryId, 'active'));
    expect(db.t.factories.map((f) => f.status)).toEqual(['inactive', 'active']);
    expect(db.t.audit.map((a) => [a.action, a.before, a.after])).toEqual([
      ['Added a factory', null, expect.any(Object)],
      ['Closed a factory', { status: 'active' }, { status: 'inactive' }],
      ['Opened a factory', { status: 'inactive' }, { status: 'active' }],
    ]);
  });

  it('a failing audit row leaves the status as it was', async () => {
    const db = seededDb();
    db.failAuditWith = { code: '42501' };
    await expect(
      setFactoryStatus(
        db,
        cmd<'set-factory-status'>(['set-factory-status', '1', 'inactive']),
      ),
    ).rejects.toThrow();
    expect(db.t.factories[0].status).toBe('active');
  });
});

describe('release-identity — estate-owner logins only', () => {
  it('findHolder (the dry run) shows the holder masked and changes nothing', async () => {
    const db = seededDb();
    const before = JSON.stringify(db.t);
    // stored as +94777000001; found by either form
    expect(await findHolder(db, release('--phone', '0777000001'))).toEqual({
      userId: 20,
      name: 'Wrong Person',
      role: 'estate_owner',
      status: 'active',
      phone: '•••••••••001',
      nic: '••••••••5678',
      estates: 1,
    });
    expect(JSON.stringify(db.t)).toBe(before);
  });

  it('frees the phone and NIC, suspends the login and ends its sessions; audited with the reason', async () => {
    const db = seededDb();
    const { auditId } = await releaseIdentity(
      db,
      release('--nic', '199512345678', '--apply'),
    );
    expect(db.t.users.find((u) => u.id === 20)).toMatchObject({
      phone: 'RELEASED-000020',
      nic: null,
      status: 'suspended',
      token_version: 3,
    });
    expect(db.t.owners[0]).toMatchObject({ contact: null, nic: null });
    expect(db.t.audit[0]).toMatchObject({
      id: auditId,
      action: 'Released a phone / NIC',
      reason: 'Registered with the real owner’s number',
      after: { phone: 'RELEASED-000020', nic: null, status: 'suspended' },
    });
    expect(JSON.stringify(db.t.audit)).not.toContain('199512345678');
    // the same phone can't be released twice
    await expect(
      releaseIdentity(db, release('--phone', '0777000001', '--apply')),
    ).rejects.toThrow(/No login holds/);
  });

  it('staff identities, unknown ones and already-released logins are refused; a failed audit undoes the release', async () => {
    const db = seededDb();
    await expect(
      releaseIdentity(db, release('--phone', '0771234567', '--apply')),
    ).rejects.toThrow(/factory_admin login/);
    await expect(
      findHolder(db, release('--nic', '200001234567')),
    ).rejects.toThrow(/No login holds this NIC/);

    db.failAuditWith = { code: '42501' };
    await expect(
      releaseIdentity(db, release('--phone', '0777000001', '--apply')),
    ).rejects.toThrow('audit insert failed');
    expect(db.t.users.find((u) => u.id === 20)).toMatchObject({
      phone: '+94777000001',
      status: 'active',
    });

    db.failAuditWith = null;
    db.t.users.find((u) => u.id === 20)!.phone = 'RELEASED-000020';
    await expect(
      findHolder(db, release('--nic', '199512345678')),
    ).rejects.toThrow(/already released/);
  });
});
