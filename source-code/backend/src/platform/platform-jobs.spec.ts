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

describe('addFactory — every new factory starts with its own defaults (F8a)', () => {
  const MONEY = [
    'grade_rates',
    'transport_rates',
    'fertilizer_item_prices',
    'pay_rates',
  ];
  const tally = (db: ReturnType<typeof seededDb>) =>
    db.t.provisioned.reduce<Record<string, number>>(
      (n, r) => ({ ...n, [r.table]: (n[r.table] ?? 0) + 1 }),
      {},
    );

  it('without rates: the default set for the new factory only, and no money row', async () => {
    const db = seededDb();
    const r = await addFactory(db, add(), 'HASH');

    expect(tally(db)).toEqual({
      role_permissions: 78, // 3 roles × 26 modules, the portal's matrix
      expense_categories: 9,
      holiday_types: 4,
      weekly_holiday_rules: 2,
      factory_settings: 6, // 5 non-money settings + its own profile
    });
    expect(db.t.provisioned.every((x) => x.params[0] === r.factoryId)).toBe(
      true,
    );
    expect(db.t.provisioned.some((x) => MONEY.includes(x.table))).toBe(false);
    expect(r.provisioned).toEqual({
      permissions: 78,
      expenseCategories: 9,
      holidayTypes: 4,
      weeklyRules: 2,
      settings: 6,
      rates: 0,
      items: 0,
    });
    expect(db.t.audit[0].details).toContain('Starting rates: none (not set)');
  });

  it('rates given: saved for the new factory, dated the day it is added', async () => {
    const db = seededDb();
    const rates = {
      leafPrice: { superRate: 190, normalRate: 98 },
      transport: { basis: 'per_kg', rate: 6 },
      itemPrices: [
        { item: 'Urea', unit: 'bag', pricePerUnit: 5000, bagSizeKg: 50 },
      ],
      rolePay: [
        {
          role: 'Machine Operator',
          dayRate: 1500,
          dayOtRate: 250,
          nightRate: 1800,
          nightOtRate: 300,
        },
      ],
    };
    // 23:30 on 4 January in Colombo is still the 4th there (UTC is 18:00 the same day)
    const r = await addFactory(
      db,
      add({ rates: JSON.stringify(rates) }),
      'HASH',
      new Date('2027-01-04T18:00:00Z'),
    );
    const money = db.t.provisioned.filter((x) => MONEY.includes(x.table));
    expect(money.map((x) => x.table)).toEqual(MONEY);
    expect(r.provisioned.rates).toBe(4);
    const [grade, transport, item, pay] = money;
    expect(grade.params.slice(1, 5)).toEqual([
      r.factoryId,
      190,
      98,
      '2027-01-04',
    ]);
    expect(grade.params[0]).toMatch(/^GR-2027-\d+$/);
    expect(transport.params.slice(0, 4)).toEqual([
      r.factoryId,
      '2027-01-04',
      'per_kg',
      6,
    ]);
    // Rs 5000 a 50 kg bag = Rs 100 a kg
    expect(item.params.slice(0, 7)).toEqual([
      r.factoryId,
      'Urea',
      'bag',
      50,
      5000,
      100,
      '2027-01-04',
    ]);
    expect(pay.params.slice(0, 4)).toEqual([
      r.factoryId,
      'Machine Operator',
      '2027-01-04',
      1500,
    ]);
    expect(db.t.audit[0].details).toContain('Starting rates: leaf price');
    // #192: the priced item is also the factory's item, added before its price
    const items = db.t.provisioned.filter((x) => x.table === 'supply_items');
    expect(items.map((x) => x.params)).toEqual([
      [r.factoryId, 'Urea', 'Fertilizer', null, 'bags', 'Platform script'],
    ]);
    expect(
      db.t.provisioned.findIndex((x) => x.table === 'supply_items'),
    ).toBeLessThan(
      db.t.provisioned.findIndex((x) => x.table === 'fertilizer_item_prices'),
    );
    expect(r.provisioned.items).toBe(1);
  });

  it('items (#192): no "kind" = Fertilizer; a Beneficiary item without a price gets no price row ("No charge")', async () => {
    const db = seededDb();
    const rates = {
      itemPrices: [
        { item: ' Urea ', unit: 'kg', pricePerUnit: 150 },
        { item: 'Rice', kind: 'Beneficiary' },
        {
          item: 'Dhal',
          kind: 'Beneficiary',
          unit: 'bag',
          bagSizeKg: 5,
          pricePerUnit: 900,
        },
      ],
    };
    const r = await addFactory(
      db,
      add({ rates: JSON.stringify(rates) }),
      'HASH',
      new Date('2027-01-04T06:00:00Z'),
    );
    expect(
      db.t.provisioned
        .filter((x) => x.table === 'supply_items')
        .map((x) => x.params.slice(0, 5)),
    ).toEqual([
      [r.factoryId, 'Urea', 'Fertilizer', null, 'kg'],
      [r.factoryId, 'Rice', 'Beneficiary', 'Rice', 'kg'],
      [r.factoryId, 'Dhal', 'Beneficiary', 'Other', 'bags'],
    ]);
    expect(
      db.t.provisioned
        .filter((x) => x.table === 'fertilizer_item_prices')
        .map((x) => x.params[1]),
    ).toEqual(['Urea', 'Dhal']);
    expect(r.provisioned).toMatchObject({ items: 3, rates: 2 });
    expect(db.t.audit[0].details).toContain('3 item(s) with 2 item price(s)');
  });

  it.each([
    [
      'the same name twice',
      [
        { item: 'Urea', unit: 'kg', pricePerUnit: 150 },
        { item: 'urea ', unit: 'kg', pricePerUnit: 140 },
      ],
      'urea is given twice.',
    ],
    [
      'one name as both kinds',
      [
        { item: 'Rice', kind: 'Beneficiary' },
        { item: 'rice', unit: 'kg', pricePerUnit: 90 },
      ],
      'rice is given twice, as Beneficiary and as Fertilizer. An item has one kind.',
    ],
    [
      'a kind that is neither',
      [{ item: 'Toys', kind: 'Gift' }],
      'The kind for Toys must be Fertilizer or Beneficiary.',
    ],
    [
      'a Fertilizer item without a price',
      [{ item: 'Urea', kind: 'Fertilizer', unit: 'kg' }],
      'Urea needs a price above 0. Only a Beneficiary item may have no price ("No charge").',
    ],
  ])(
    'items (#192): %s stops the job and nothing is created',
    async (_what, itemPrices, message) => {
      const db = seededDb();
      // past the command-line check too: the job checks again before it writes anything
      const command = add();
      const bad = {
        ...command,
        rates: { itemPrices },
      } as unknown as typeof command;
      await expect(addFactory(db, bad, 'HASH')).rejects.toThrow(message);
      expect(db.t.provisioned).toEqual([]);
      expect(db.t.audit).toEqual([]);
      expect(() => add({ rates: JSON.stringify({ itemPrices }) })).toThrow(
        message,
      );
    },
  );

  it('a failing audit row undoes the defaults and the rates too', async () => {
    const db = seededDb();
    db.failAuditWith = { code: '42501' };
    await expect(
      addFactory(
        db,
        add({ rates: '{"leafPrice":{"superRate":190,"normalRate":98}}' }),
        'HASH',
      ),
    ).rejects.toThrow('audit insert failed');
    expect(db.t.provisioned).toEqual([]);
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
