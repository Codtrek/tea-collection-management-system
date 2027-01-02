import type { EstateMembershipService } from './estate-membership.service';
import {
  DEFAULT_ESTATE_ADVANCE_SETTINGS,
  type EstateAdvanceSettingsService,
} from './estate-advance-settings.service';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { CollectionRecordEntity } from '../collections/collection-record.entity';
import type { SettlementAdjustmentEntity } from '../collections/settlement-adjustment.entity';
import type { UsersService } from '../users/users.service';
import type { EstateAdvanceEntity } from './estate-advance.entity';
import type { EstateDocumentEntity } from './estate-document.entity';
import type { EstateOwnerEntity } from './estate-owner.entity';
import type { EstateEntity } from './estate.entity';
import { type Actor, EstatesService } from './estates.service';
import type { TransportStatusService } from './transport-status.service';
import type { TransportVersion } from '../admin/transport-rules';
import { IssueAdvanceDto } from './dto/issue-advance.dto';
import type { RouteEntity } from './route.entity';
import type { SettlementEntity } from './settlement.entity';
import type { EstateAdvanceRecoveryEntity } from './estate-advance-recovery.entity';
import { routeRow } from '../route-management/testing/route-row';
import { attachSerialTx, type SerialTxManager } from '../testing/tx-fakes';
import { EstateEntity as EstateEntityClass } from './estate.entity';
import { EstateAdvanceEntity as EstateAdvanceEntityClass } from './estate-advance.entity';
import { EstateAdvanceRecoveryEntity as EstateAdvanceRecoveryEntityClass } from './estate-advance-recovery.entity';

/** Minimal in-memory stand-in for the TypeORM Repository surface the service uses. */
class FakeRepository<T extends { id: string | number }> {
  private readonly store = new Map<string | number, T>();

  seed(record: T): void {
    this.store.set(record.id, record);
  }

  find(opts?: { where?: Partial<T> }): Promise<T[]> {
    const where = opts?.where;
    return Promise.resolve(
      [...this.store.values()].filter(
        (r) =>
          !where ||
          (Object.entries(where) as [keyof T, unknown][]).every(
            ([k, v]) => r[k] === v,
          ),
      ),
    );
  }

  findOne({ where }: { where: Partial<T> }): Promise<T | null> {
    const [key, value] = Object.entries(where)[0] as [keyof T, unknown];
    return Promise.resolve(
      [...this.store.values()].find((r) => r[key] === value) ?? null,
    );
  }

  findOneBy(where: Partial<T>): Promise<T | null> {
    return this.findOne({ where });
  }

  create(partial: Partial<T>): T {
    return partial as T;
  }

  save(record: T): Promise<T> {
    // a SERIAL id, like the DB, for rows created without one
    if (record.id === undefined) {
      (record as { id: number }).id = this.store.size + 1000;
    }
    this.store.set(record.id, record);
    return Promise.resolve(record);
  }
}

function makeEstate(overrides: Partial<EstateEntity> = {}): EstateEntity {
  return {
    id: 1,
    ownerId: 1,
    name: 'Green Valley Estate',
    location: 'Nuwara Eliya',
    address: 'Kandapola Rd',
    routeId: 3,
    routeName: 'Route 3',
    selfDelivery: false,
    status: 'active',
    ytdDeliveriesKg: '12480.00',
    bankName: 'Bank of Ceylon',
    bankBranch: 'Nuwara Eliya',
    bankAccount: '8802345671',
    paymentMethod: 'bank',
    lastUpdatedBy: null,
    lastUpdatedOn: null,
    lat: null,
    lng: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeOwner(
  overrides: Partial<EstateOwnerEntity> = {},
): EstateOwnerEntity {
  return {
    id: 1,
    userId: 1,
    name: 'K. Perera',
    nic: '197845678123',
    contact: '0772345678',
    email: 'kperera@gmail.com',
    ...overrides,
  };
}

describe('EstatesService', () => {
  let estateRepo: FakeRepository<EstateEntity>;
  let ownerRepo: FakeRepository<EstateOwnerEntity>;
  let documentRepo: FakeRepository<EstateDocumentEntity>;
  let advanceRepo: FakeRepository<EstateAdvanceEntity>;
  let settlementRepo: FakeRepository<SettlementEntity>;
  let routeRepo: FakeRepository<RouteEntity>;
  let collectionRepo: FakeRepository<CollectionRecordEntity>;
  let adjustmentRepo: FakeRepository<SettlementAdjustmentEntity>;
  let recoveryRepo: FakeRepository<EstateAdvanceRecoveryEntity>;
  let service: EstatesService;
  let linkOnRegistration: jest.Mock;
  let suspendForInactiveEstate: jest.Mock;
  let createUser: jest.Mock;
  let estateAudit: jest.Mock;
  let tx: SerialTxManager;

  const admin: Actor = {
    name: 'A. Bandara',
    role: 'Administrator',
    factoryId: 1,
  };
  const officer: Actor = { name: 'S. Fernando', role: 'Officer', factoryId: 1 };
  /** estate ids each factory works with (approved or suspended link) */
  const linkedTo: Record<number, number[]> = { 1: [1, 2, 3], 2: [9] };
  // one monthly transport charge covering every month unless a test changes it
  const monthly = (o: Partial<TransportVersion> = {}): TransportVersion => ({
    id: 1,
    effectiveDate: '2019-01-01',
    basis: 'fixed_month',
    rate: 5000,
    minimumCharge: 0,
    basisConfirmed: true,
    neverApplied: false,
    cancelledAt: null,
    ...o,
  });
  let transportVersions: TransportVersion[];

  beforeEach(() => {
    transportVersions = [monthly()];
    estateRepo = new FakeRepository();
    ownerRepo = new FakeRepository();
    documentRepo = new FakeRepository();
    advanceRepo = new FakeRepository();
    settlementRepo = new FakeRepository();
    routeRepo = new FakeRepository();
    collectionRepo = new FakeRepository();
    adjustmentRepo = new FakeRepository();
    recoveryRepo = new FakeRepository();
    ownerRepo.seed(makeOwner());
    routeRepo.seed(routeRow({ id: 3, factoryId: 1, name: 'Route 3' }));
    linkOnRegistration = jest.fn().mockResolvedValue('0043');
    suspendForInactiveEstate = jest.fn().mockResolvedValue(true);
    createUser = jest.fn().mockResolvedValue({ id: 77 });
    estateAudit = jest.fn().mockResolvedValue(undefined);
    // the advance issue's transaction: one at a time, rolled back when it throws
    tx = attachSerialTx([
      [EstateEntityClass, estateRepo],
      [EstateAdvanceEntityClass, advanceRepo],
      [EstateAdvanceRecoveryEntityClass, recoveryRepo],
    ]);

    service = new EstatesService(
      estateRepo as unknown as Repository<EstateEntity>,
      ownerRepo as unknown as Repository<EstateOwnerEntity>,
      documentRepo as unknown as Repository<EstateDocumentEntity>,
      advanceRepo as unknown as Repository<EstateAdvanceEntity>,
      settlementRepo as unknown as Repository<SettlementEntity>,
      routeRepo as unknown as Repository<RouteEntity>,
      collectionRepo as unknown as Repository<CollectionRecordEntity>,
      adjustmentRepo as unknown as Repository<SettlementAdjustmentEntity>,
      recoveryRepo as unknown as Repository<EstateAdvanceRecoveryEntity>,
      { createUser } as unknown as UsersService,
      {
        record: estateAudit,
        recordOrThrow: estateAudit,
      } as unknown as import('../audit/audit.service').AuditService,
      {
        get: () => Promise.resolve(DEFAULT_ESTATE_ADVANCE_SETTINGS),
      } as unknown as EstateAdvanceSettingsService,
      // transport configured, so these tests exercise the rest of processing; the
      // not-configured block has its own test below
      {
        versions: () => Promise.resolve(transportVersions),
      } as unknown as TransportStatusService,
      {
        linkOnRegistration,
        suspendForInactiveEstate,
        linkedEstateIds: (factoryId: number) =>
          Promise.resolve(new Set(linkedTo[factoryId] ?? [])),
      } as unknown as EstateMembershipService,
    );
  });

  describe('registration and factories (Multi-Factory-Addendum §4)', () => {
    const registration = {
      ownerName: 'N. Silva',
      nic: '198012345678',
      contact: '0771234567',
      estateName: 'Hill Top Estate',
      location: 'Kandy',
      address: 'Hill Rd',
      selfDelivery: false,
      bank: '',
      branch: '',
      account: '',
      paymentMethod: 'cash' as const,
    };

    it('an estate added in the owner app gets no route until a factory approves it', async () => {
      const added = await service.registerForOwner(1, {
        name: 'New Estate',
        address: 'Main Rd',
        areaAcres: 2,
      });
      const saved = await estateRepo.findOne({ where: { id: added.id } });
      expect(saved?.routeId).toBeNull();
      expect(saved?.routeName).toBeNull();
      expect(linkOnRegistration).not.toHaveBeenCalled();
    });

    it("the portal's registration routes the estate on the Administrator's own factory and links it", async () => {
      routeRepo.seed(routeRow({ id: 9, factoryId: 2, name: 'Route 9' }));
      const result = await service.create(registration, {
        ...admin,
        factoryId: 2,
      });
      expect(result.route).toBe('Route 9');
      expect(linkOnRegistration).toHaveBeenCalledWith(
        expect.objectContaining({ routeId: 9 }),
        2,
        expect.objectContaining({ name: admin.name }),
        expect.any(Date),
      );
    });

    it('appends the new estate after the last stop of its route', async () => {
      routeRepo.seed(routeRow({ id: 9, factoryId: 2, name: 'Route 9' }));
      estateRepo.seed(
        makeEstate({
          id: 40,
          routeId: 9,
          routeName: 'Route 9',
          routeStopOrder: 2,
        }),
      );
      await service.create(registration, { ...admin, factoryId: 2 });
      const added = (await estateRepo.find()).find((e) => e.id !== 40);
      expect(added).toMatchObject({ routeId: 9, routeStopOrder: 3 });
    });

    it('never puts a new estate on an archived route', async () => {
      routeRepo.seed(
        routeRow({ id: 9, factoryId: 2, name: 'Route 9', status: 'archived' }),
      );
      await expect(
        service.create(registration, { ...admin, factoryId: 2 }),
      ).rejects.toThrow('No collection routes are configured');
    });

    it('refuses when the factory has no routes, without picking another factory’s', async () => {
      await expect(
        service.create(registration, { ...admin, factoryId: 5 }),
      ).rejects.toThrow('No collection routes are configured');
      expect(linkOnRegistration).not.toHaveBeenCalled();
    });

    it("deactivating an estate suspends its link with the Administrator's factory", async () => {
      estateRepo.seed(makeEstate());
      await service.deactivate('EST-0001', admin);
      expect(suspendForInactiveEstate).toHaveBeenCalledWith(
        1,
        1,
        admin,
        expect.any(Date),
      );
    });

    it("refuses a login that isn't linked to a factory", async () => {
      await expect(
        service.create(registration, { ...admin, factoryId: undefined }),
      ).rejects.toThrow("Your login isn't linked to a factory.");
      expect(createUser).not.toHaveBeenCalled();
    });
  });

  describe('register/deactivate — Administrator only', () => {
    it('allows Administrator to deactivate', async () => {
      estateRepo.seed(makeEstate());
      const result = await service.deactivate('EST-0001', admin);
      expect(result.status).toBe('Inactive');
      expect(result.lastUpdatedBy).toBe(admin.name);
    });
  });

  describe('update — Manager read-only', () => {
    it('allows Officer to edit, and route stays untouched', async () => {
      estateRepo.seed(makeEstate());
      const result = await service.update(
        'EST-0001',
        {
          ownerName: 'K. Perera',
          nic: '197845678123',
          contact: '0772345678',
          estateName: 'Green Valley Estate',
          address: 'New address',
          location: 'Nuwara Eliya',
          selfDelivery: true,
          bank: 'Bank of Ceylon',
          branch: 'Nuwara Eliya',
          account: '8802345671',
        },
        officer,
      );
      expect(result.address).toBe('New address');
      expect(result.selfDelivery).toBe(true);
      expect(result.route).toBe('Route 3');
      expect(result.lastUpdatedBy).toBe(officer.name);
    });
  });

  describe('map location (the estate pin)', () => {
    const edit = {
      ownerName: 'K. Perera',
      nic: '197845678123',
      contact: '0772345678',
      estateName: 'Green Valley Estate',
      address: 'Kandapola Rd',
      location: 'Nuwara Eliya',
      selfDelivery: false,
      bank: 'Bank of Ceylon',
      branch: 'Nuwara Eliya',
      account: '8802345671',
    };
    const saved = () => estateRepo.findOne({ where: { id: 1 } });
    const lastAudit = () =>
      (estateAudit.mock.calls as unknown[][]).at(-1)?.[1] as
        | { details?: string }
        | undefined;

    it('sets a pin, returns it, and audits the change', async () => {
      estateRepo.seed(makeEstate());
      const result = await service.update(
        'EST-0001',
        { ...edit, lat: 6.8763611, lng: 79.902 },
        officer,
      );
      expect(await saved()).toMatchObject({
        lat: '6.876361',
        lng: '79.902000',
      });
      expect(result).toMatchObject({ lat: 6.876361, lng: 79.902, routeId: 3 });
      expect(lastAudit()?.details).toBe(
        'Map location: — → 6.876361, 79.902000',
      );
    });

    it('moves and clears a pin', async () => {
      estateRepo.seed(makeEstate({ lat: '6.876361', lng: '79.902000' }));
      await service.update('EST-0001', { ...edit, lat: 6.9, lng: 80.1 }, admin);
      expect(lastAudit()?.details).toBe(
        'Map location: 6.876361, 79.902000 → 6.900000, 80.100000',
      );
      const cleared = await service.update(
        'EST-0001',
        { ...edit, lat: null, lng: null },
        admin,
      );
      expect(await saved()).toMatchObject({ lat: null, lng: null });
      expect(cleared).toMatchObject({ lat: null, lng: null });
      expect(lastAudit()?.details).toBe(
        'Map location: 6.900000, 80.100000 → cleared',
      );
    });

    it('keeps the saved pin when neither value is sent, and audits no pin change', async () => {
      estateRepo.seed(makeEstate({ lat: '6.876361', lng: '79.902000' }));
      await service.update('EST-0001', { ...edit, address: 'New Rd' }, admin);
      expect(await saved()).toMatchObject({
        lat: '6.876361',
        lng: '79.902000',
        address: 'New Rd',
      });
      expect(lastAudit()?.details).toBeUndefined();
    });

    it.each([
      [{ lat: 6.9 }, /Enter both latitude and longitude/],
      [{ lat: 13.08, lng: 80.27 }, /outside Sri Lanka/],
      [{ lat: 79.902, lng: 6.876 }, /swapped/],
    ])(
      'refuses %j with a 400 before writing anything',
      async (pin, message) => {
        estateRepo.seed(makeEstate());
        await expect(
          service.update(
            'EST-0001',
            { ...edit, ownerName: 'Changed', ...pin },
            admin,
          ),
        ).rejects.toThrow(message);
        expect((await ownerRepo.findOne({ where: { id: 1 } }))?.name).toBe(
          'K. Perera',
        );
        expect(await saved()).toMatchObject({ lat: null, lng: null });
        expect(estateAudit).not.toHaveBeenCalled();
      },
    );

    it('registration saves a pin and notes it in the audit', async () => {
      await service.create(
        {
          ...edit,
          ownerName: 'N. Silva',
          contact: '0771234567',
          lat: 7.2906,
          lng: 80.6337,
        },
        admin,
      );
      const added = (await estateRepo.find())[0];
      expect(added).toMatchObject({ lat: '7.290600', lng: '80.633700' });
      expect(lastAudit()?.details).toMatch(/· map location set$/);
    });

    it('registration refuses a bad pin before creating the owner login', async () => {
      await expect(
        service.create(
          { ...edit, ownerName: 'N. Silva', lat: 79.9, lng: 6.9 },
          admin,
        ),
      ).rejects.toThrow(/swapped/);
      expect(createUser).not.toHaveBeenCalled();
    });
  });

  describe('issueAdvance — Manager read-only', () => {
    it('allows Officer and stamps issuedBy', async () => {
      estateRepo.seed(makeEstate());
      const dto: IssueAdvanceDto = {
        estateId: 'EST-0001',
        amount: 25000,
        reason: 'Fertilizer application labour',
      };
      const result = await service.issueAdvance(dto, officer);
      expect(result.amount).toBe(25000);
      expect(result.issuedBy).toBe(officer.name);
      expect(result.status).toBe('Pending deduction');
      expect(result.estateId).toBe('EST-0001');
      const [saved] = await advanceRepo.find();
      // default plan: one deduction
      expect([saved.installmentAmount, saved.installmentMonths]).toEqual([
        '25000',
        1,
      ]);
    });

    it('refuses an inactive estate', async () => {
      estateRepo.seed(makeEstate({ status: 'inactive' }));
      await expect(
        service.issueAdvance(
          { estateId: 'EST-0001', amount: 25000, reason: 'x' },
          officer,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('stores an installment plan and validates it against the max months', async () => {
      estateRepo.seed(makeEstate());
      await service.issueAdvance(
        {
          estateId: 'EST-0001',
          amount: 50000,
          reason: 'x',
          installmentAmount: 10000,
          startMonth: '2099-12',
        },
        officer,
      );
      const [saved] = await advanceRepo.find();
      expect([
        saved.installmentAmount,
        saved.installmentMonths,
        saved.startPeriod,
      ]).toEqual(['10000', 5, 'December 2099']);
      // a second estate: EST-0001 now has an open advance (one open per estate)
      estateRepo.seed(makeEstate({ id: 2 }));
      await expect(
        service.issueAdvance(
          {
            estateId: 'EST-0002',
            amount: 50000,
            reason: 'x',
            installmentAmount: 5000,
          },
          officer,
        ),
      ).rejects.toThrow('That plan runs 10 months — the most allowed is 6.');
      await expect(
        service.issueAdvance(
          {
            estateId: 'EST-0002',
            amount: 50000,
            reason: 'x',
            installmentAmount: 60000,
          },
          officer,
        ),
      ).rejects.toThrow('The installment can’t be more than the advance.');
    });
  });

  describe('not found', () => {
    it('rejects an unknown estate id', async () => {
      await expect(service.findById('EST-9999', 1)).rejects.toThrow();
    });

    it('rejects a malformed estate id', async () => {
      await expect(service.findById('nope', 1)).rejects.toThrow();
    });
  });

  describe('estate documents (F6)', () => {
    it('a factory sees its own documents and the owner’s own papers, never another factory’s', async () => {
      estateRepo.seed(makeEstate());
      const doc = (id: number, name: string, factoryId: number | null) => {
        const row: EstateDocumentEntity = {
          id,
          estateId: 1,
          name,
          uploadedOn: '2026-01-01',
          factoryId,
        };
        documentRepo.seed(row);
      };
      doc(1, 'Kept by factory 1', 1);
      doc(2, 'Kept by factory 2', 2);
      doc(3, 'Owner deed', null);
      const names = async (factoryId: number) =>
        (await service.findById('EST-0001', factoryId)).documents.map(
          (d) => d.name,
        );
      expect(await names(1)).toEqual(['Kept by factory 1', 'Owner deed']);
      expect(await names(2)).toEqual(['Kept by factory 2', 'Owner deed']);
      const [listed] = await service.findAll(1);
      expect(listed.documents.map((d) => d.name)).toEqual([
        'Kept by factory 1',
        'Owner deed',
      ]);
    });
  });

  describe('issueAdvance — separated by factory (F4)', () => {
    it("an estate this factory doesn't work with is 404, before the limit is read; nothing saved", async () => {
      estateRepo.seed(makeEstate());
      const officerB: Actor = { ...officer, factoryId: 2 };
      await expect(
        service.issueAdvance(
          { estateId: 'EST-0001', amount: 25000, reason: 'x' },
          officerB,
        ),
      ).rejects.toThrow(new NotFoundException('No estate "EST-0001".'));
      expect(await advanceRepo.find()).toEqual([]);
      expect(estateAudit).not.toHaveBeenCalled();
    });

    it('a new advance carries the issuing factory', async () => {
      estateRepo.seed(makeEstate());
      await service.issueAdvance(
        { estateId: 'EST-0001', amount: 25000, reason: 'x' },
        officer,
      );
      const [saved] = await advanceRepo.find();
      expect(saved.factoryId).toBe(1);
    });
  });

  describe('issueAdvance — limits and the self-issue check', () => {
    const body = (e: unknown) =>
      (e as ConflictException).getResponse() as {
        code: string;
        rule?: string;
        limitRs?: number | null;
        message: string;
      };
    const issue = (
      amount: number,
      actor: Actor = officer,
      estateId = 'EST-0001',
    ) => service.issueAdvance({ estateId, amount, reason: 'x' }, actor);

    it('the maximum (Rs. 100,000) is allowed; a paisa over is refused with the numbers', async () => {
      estateRepo.seed(makeEstate());
      estateRepo.seed(makeEstate({ id: 2, name: 'Hill Top Estate' }));
      const err: unknown = await issue(100000.01).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(body(err)).toMatchObject({
        code: 'ADVANCE_LIMIT',
        rule: 'cap',
        limitRs: 100000,
      });
      expect(body(err).message).toContain('Rs. 100,000');
      expect(await advanceRepo.find()).toHaveLength(0);
      await expect(issue(100000, officer, 'EST-0002')).resolves.toMatchObject({
        amount: 100000,
      });
    });

    it('one open advance per estate: a second is refused while the first is being recovered', async () => {
      estateRepo.seed(makeEstate());
      const first = await issue(25000);
      const err: unknown = await issue(1000).catch((e: unknown) => e);
      expect(body(err).rule).toBe('one_open');
      expect(body(err).message).toBe(
        `Green Valley Estate already has an advance being recovered (${first.id}, Rs. 25,000 left). One open advance per estate.`,
      );
    });

    it('SELF-ISSUE IS BLOCKED ON THE SERVER — the owner’s own login, or a matching NIC in the other format, before any limit', async () => {
      // inactive AND over the max, so the 403 must come first
      estateRepo.seed(makeEstate({ status: 'inactive' }));
      const byLogin: unknown = await issue(500000, {
        ...officer,
        sub: 1,
      }).catch((e: unknown) => e);
      expect(byLogin).toBeInstanceOf(ForbiddenException);
      expect(body(byLogin)).toMatchObject({
        code: 'SELF_ISSUE',
        message: 'You can’t issue an advance to an estate you own.',
      });
      ownerRepo.seed(makeOwner({ nic: '853202937V' }));
      const byNic: unknown = await issue(1000, {
        ...officer,
        sub: 9,
        nic: '198532002937',
      }).catch((e: unknown) => e);
      expect(body(byNic).code).toBe('SELF_ISSUE');
      expect(await advanceRepo.find()).toHaveLength(0);
    });

    it('a missing NIC doesn’t block, but the audit row says the identity check couldn’t run', async () => {
      estateRepo.seed(makeEstate());
      ownerRepo.seed(makeOwner({ nic: null }));
      await issue(25000, { ...officer, sub: 9, nic: '199012345678' });
      expect(estateAudit).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          details: expect.stringContaining(
            'identity check by NIC couldn’t run',
          ) as string,
        }),
        expect.anything(),
      );
    });
  });

  describe('issueAdvance — locked, fail-closed, this factory’s limit (F6)', () => {
    const issue = (actor: Actor = officer, amount = 25000) =>
      service.issueAdvance(
        { estateId: 'EST-0001', amount, reason: 'x' },
        actor,
      );
    const officerB: Actor = { ...officer, sub: 8, factoryId: 2 };
    let undo: (() => void)[] = [];
    const afterThis = (fn: () => void) => undo.push(fn);
    afterEach(() => {
      undo.forEach((fn) => fn());
      undo = [];
    });

    it('another factory’s open advance to the same estate doesn’t count towards this factory’s limit', async () => {
      estateRepo.seed(makeEstate());
      linkedTo[2] = [1, 9];
      afterThis(() => (linkedTo[2] = [9]));
      const theirs = await issue(officerB, 90000);
      expect(theirs.amount).toBe(90000);
      // factory 1 has no open advance of its own: allowed
      await expect(issue(officer, 25000)).resolves.toMatchObject({
        amount: 25000,
      });
      const check = await service.advanceIssueCheck('EST-0001', officer, 1);
      expect(check.limit.ok).toBe(false); // its own Rs. 25,000 is now open
      const saved = await advanceRepo.find();
      expect(saved.map((a) => a.factoryId).sort()).toEqual([1, 2]);
    });

    it('two advances issued in the same millisecond get different references; both are saved', async () => {
      // the old reference came from the clock's last 4 digits + 1 random digit: frozen here, the
      // two advances used to get the same one and the second overwrote the first
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_767_312_000_123);
      const rnd = jest.spyOn(Math, 'random').mockReturnValue(0.5);
      afterThis(() => (now.mockRestore(), rnd.mockRestore()));
      estateRepo.seed(makeEstate());
      linkedTo[2] = [1, 9];
      afterThis(() => (linkedTo[2] = [9]));
      const theirs = await issue(officerB, 90000);
      const ours = await issue(officer, 25000);
      expect(theirs.id).not.toBe(ours.id);
      const saved = await advanceRepo.find();
      expect(saved.map((a) => a.id).sort()).toEqual(
        [ours.id, theirs.id].sort(),
      );
      for (const a of saved) expect(a.id).toMatch(/^EADV-\d{4}-\d{5}$/);
    });

    it('two issues at the same moment: the second waits for the first and is refused (one open advance)', async () => {
      estateRepo.seed(makeEstate());
      const [a, b] = await Promise.allSettled([issue(), issue()]);
      const results = [a, b].map((r) => r.status);
      expect(results.sort()).toEqual(['fulfilled', 'rejected']);
      const refused = [a, b].find((r) => r.status === 'rejected');
      expect(
        (
          (refused as PromiseRejectedResult).reason as ConflictException
        ).getResponse(),
      ).toMatchObject({ rule: 'one_open' });
      expect(await advanceRepo.find()).toHaveLength(1);
    });

    it('takes the estate’s lock before reading the advances', async () => {
      estateRepo.seed(makeEstate());
      const lock = jest.spyOn(estateRepo, 'findOne');
      const read = jest.spyOn(advanceRepo, 'find');
      await issue();
      const locked = lock.mock.calls.findIndex(
        ([o]) => (o as { lock?: unknown }).lock !== undefined,
      );
      expect(locked).toBeGreaterThanOrEqual(0);
      expect(read).toHaveBeenCalled();
      expect(lock.mock.invocationCallOrder[locked]).toBeLessThan(
        Math.min(...read.mock.invocationCallOrder),
      );
    });

    it('if the audit row can’t be written, nothing is issued', async () => {
      estateRepo.seed(makeEstate());
      estateAudit.mockRejectedValueOnce(new Error('audit down'));
      await expect(issue()).rejects.toThrow('audit down');
      expect(await advanceRepo.find()).toEqual([]);
      expect(tx.rolledBack).toBe(1);
    });
  });
});
