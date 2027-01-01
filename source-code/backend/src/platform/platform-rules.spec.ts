import {
  maskNic,
  maskPhone,
  phoneVariants,
  releasedPhone,
} from './identity-rules';
import {
  activationRefusal,
  parseCommand,
  PlatformUsageError,
} from './platform-rules';

const addArgs = [
  'add-factory',
  '--name',
  'Kandy Hills Tea Factory',
  '--area',
  'Kandy',
  '--phone',
  '0812223344',
  '--email',
  'Office@KandyHills.lk',
  '--admin-name',
  'K. Silva',
  '--admin-phone',
  '0771112223',
  '--admin-nic',
  '199012345678',
];

describe('parseCommand — the platform script refuses unclear input before touching the database', () => {
  it('reads add-factory (email lower-cased, NIC upper-cased)', () => {
    expect(parseCommand(addArgs)).toEqual({
      kind: 'add-factory',
      name: 'Kandy Hills Tea Factory',
      area: 'Kandy',
      phone: '0812223344',
      email: 'office@kandyhills.lk',
      adminName: 'K. Silva',
      adminPhone: '0771112223',
      adminNic: '199012345678',
    });
    const old = [...addArgs];
    old[old.indexOf('199012345678')] = '901234567v';
    expect(parseCommand(old)).toMatchObject({ adminNic: '901234567V' });
  });

  it('refuses a missing field, a bad phone / email / NIC, an unknown option or a repeated one', () => {
    const without = (key: string) => {
      const i = addArgs.indexOf(key);
      return [...addArgs.slice(0, i), ...addArgs.slice(i + 2)];
    };
    const replace = (key: string, value: string) => {
      const a = [...addArgs];
      a[a.indexOf(key) + 1] = value;
      return a;
    };
    for (const bad of [
      without('--admin-nic'),
      replace('--phone', '12345'),
      replace('--admin-phone', '0771112'),
      replace('--email', 'not-an-email'),
      replace('--admin-nic', '12345'),
      replace('--name', '   '),
      [...addArgs, '--colour', 'green'],
      [...addArgs, '--name', 'Twice'],
      [...addArgs, '--apply'],
      ['add-factory', '--name'],
    ]) {
      expect(() => parseCommand(bad)).toThrow(PlatformUsageError);
    }
  });

  it('reads set-factory-status and refuses anything else', () => {
    expect(parseCommand(['set-factory-status', '2', 'active'])).toEqual({
      kind: 'set-factory-status',
      factoryId: 2,
      status: 'active',
    });
    for (const bad of [
      ['set-factory-status', '2'],
      ['set-factory-status', 'x', 'active'],
      ['set-factory-status', '0', 'inactive'],
      ['set-factory-status', '2', 'open'],
      ['set-factory-status', '2', 'active', 'extra'],
    ]) {
      expect(() => parseCommand(bad)).toThrow(PlatformUsageError);
    }
  });

  it('release-identity: exactly one of --phone / --nic, a reason, and a dry run unless --apply', () => {
    expect(
      parseCommand([
        'release-identity',
        '--phone',
        '+94771234567',
        '--reason',
        'Registered by someone else',
      ]),
    ).toEqual({
      kind: 'release-identity',
      by: 'phone',
      value: '+94771234567',
      reason: 'Registered by someone else',
      apply: false,
    });
    expect(
      parseCommand([
        'release-identity',
        '--nic',
        '901234567x',
        '--reason',
        'Typo at sign-up',
        '--apply',
      ]),
    ).toMatchObject({ by: 'nic', value: '901234567X', apply: true });
    for (const bad of [
      ['release-identity', '--reason', 'r'],
      ['release-identity', '--phone', '0771234567'],
      [
        'release-identity',
        '--phone',
        '0771234567',
        '--nic',
        '199012345678',
        '--reason',
        'r',
      ],
      ['release-identity', '--nic', 'ABC', '--reason', 'r'],
    ]) {
      expect(() => parseCommand(bad)).toThrow(PlatformUsageError);
    }
  });

  it('help, and an unknown command', () => {
    expect(parseCommand([])).toEqual({ kind: 'help' });
    expect(parseCommand(['add-factory', '--help'])).toEqual({ kind: 'help' });
    expect(() => parseCommand(['drop-factory'])).toThrow(/Unknown command/);
  });
});

describe('activationRefusal — one active factory until data isolation is built (Multi-Factory §6)', () => {
  const factories = [
    { id: 1, status: 'active' as const },
    { id: 2, status: 'inactive' as const },
  ];

  it('refuses to open a second factory while another is active', () => {
    expect(activationRefusal(2, 'active', factories)).toMatch(
      /Data isolation between factories isn't built yet/,
    );
  });

  it('allows closing one, then opening another; refuses a no-op or an unknown id', () => {
    expect(activationRefusal(1, 'inactive', factories)).toBeNull();
    expect(
      activationRefusal(2, 'active', [
        { id: 1, status: 'inactive' },
        { id: 2, status: 'inactive' },
      ]),
    ).toBeNull();
    expect(activationRefusal(1, 'active', factories)).toMatch(/already active/);
    expect(activationRefusal(9, 'active', factories)).toMatch(/no factory #9/);
  });
});

describe('identity rules', () => {
  it('a released phone is unique, never a real number, and fits VARCHAR(15)', () => {
    expect(releasedPhone(123)).toBe('RELEASED-000123');
    expect(releasedPhone(123)).toHaveLength(15);
  });

  it('masks NICs and phones for the audit trail and the console', () => {
    expect(maskNic('199012345678')).toBe('••••••••5678');
    expect(maskNic(null)).toBeNull();
    expect(maskPhone('0771234567')).toBe('•••••••567');
    expect(maskPhone('RELEASED-000123')).toBe('RELEASED-000123');
  });

  it('both stored forms of a mobile number are looked up', () => {
    expect(phoneVariants('0771234567')).toEqual(['0771234567', '+94771234567']);
    expect(phoneVariants('+94 77 123-4567')).toEqual([
      '+94771234567',
      '0771234567',
    ]);
  });
});

describe('add-factory --rates (F8a): real figures or nothing, never 0', () => {
  const base = [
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
  ];
  const withRates = (json: string) => parseCommand([...base, '--rates', json]);

  it('without --rates the command carries no rates (they start as "not set")', () => {
    expect(parseCommand(base)).not.toHaveProperty('rates');
  });

  it('reads the known kinds', () => {
    expect(
      withRates('{"leafPrice":{"superRate":190,"normalRate":98}}'),
    ).toMatchObject({
      rates: { leafPrice: { superRate: 190, normalRate: 98 } },
    });
  });

  it.each([
    ['not JSON', '{leaf', /must be JSON/],
    ['not an object', '[1]', /must be a JSON object/],
    ['an unknown kind', '{"bonus":{}}', /has no "bonus"/],
    [
      'a leaf price of 0',
      '{"leafPrice":{"superRate":0,"normalRate":98}}',
      /above 0/,
    ],
    [
      'a negative transport rate',
      '{"transport":{"basis":"per_kg","rate":-1}}',
      /above 0/,
    ],
    [
      'an unknown basis',
      '{"transport":{"basis":"per_trip","rate":5}}',
      /basis/,
    ],
    [
      'a bag without its size',
      '{"itemPrices":[{"item":"Urea","unit":"bag","pricePerUnit":5000}]}',
      /bag size/,
    ],
    [
      'an item priced twice',
      '{"itemPrices":[{"item":"Urea","unit":"kg","pricePerUnit":100},{"item":"urea","unit":"kg","pricePerUnit":90}]}',
      /priced twice/,
    ],
    [
      'an unknown job title',
      '{"rolePay":[{"role":"Pilot","dayRate":1,"dayOtRate":0,"nightRate":0,"nightOtRate":0}]}',
      /isn't a job title/,
    ],
    [
      'a day rate of 0',
      '{"rolePay":[{"role":"Machine Operator","dayRate":0,"dayOtRate":0,"nightRate":0,"nightOtRate":0}]}',
      /above 0/,
    ],
  ])('refuses %s', (_what, json, message) => {
    expect(() => withRates(json)).toThrow(PlatformUsageError);
    expect(() => withRates(json)).toThrow(message);
  });
});

describe('parseCommand — platform settings (F8b)', () => {
  const r = ['--reason', 'Agreed'];

  it('settings takes nothing; set-setting names a platform key, field=number pairs and a reason', () => {
    expect(parseCommand(['settings'])).toEqual({ kind: 'settings' });
    expect(
      parseCommand([
        'set-setting',
        'security',
        'portalIdleMinutes=30',
        'tempPasswordHours=48',
        ...r,
      ]),
    ).toEqual({
      kind: 'set-setting',
      key: 'security',
      patch: { portalIdleMinutes: 30, tempPasswordHours: 48 },
      reason: 'Agreed',
    });
  });

  it.each([
    [['settings', 'x'], /no arguments/],
    [['set-setting', 'payroll', 'x=1', ...r], /platform's: security/],
    [['set-setting', 'passwordPolicy', 'x=1', ...r], /platform's: security/],
    [['set-setting', 'security', ...r], /at least one field=number/],
    [
      ['set-setting', 'security', 'portalIdleMinutes=thirty', ...r],
      /field=number/,
    ],
    [['set-setting', 'security', 'portalIdleMinutes=-5', ...r], /field=number/],
    [['set-setting', 'security', 'a=1', 'a=2', ...r], /given twice/],
    [['set-setting', 'security', 'portalIdleMinutes=30'], /reason is required/],
    [
      ['set-setting', 'security', 'portalIdleMinutes=30', '--apply', ...r],
      /no --apply/,
    ],
  ])('refuses %j', (argv, msg) => {
    expect(() => parseCommand(argv)).toThrow(msg);
  });
});
