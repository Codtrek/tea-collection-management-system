import type { EstateAdvanceRecoveryEntity } from './estate-advance-recovery.entity';
import type { FertilizerPaymentEntity } from '../fertilizer/fertilizer-payment.entity';
import type { Repository } from 'typeorm';
import type { AuditLogEntity } from '../audit/audit-log.entity';
import type { CollectionRecordEntity } from '../collections/collection-record.entity';
import type { DeliveryGradeLineEntity } from '../collections/delivery-grade-line.entity';
import type { FertilizerBatchEntity } from '../fertilizer/fertilizer-batch.entity';
import type { FertilizerChargeEntity } from '../fertilizer/fertilizer-charge.entity';
import type { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';
import type { StockMovementEntity } from '../fertilizer/stock-movement.entity';
import type { EstateAdvanceEntity } from './estate-advance.entity';
import type { EstateDocumentEntity } from './estate-document.entity';
import type { EstateMembershipEntity } from './estate-membership.entity';
import { EstateLifetimeService } from './estate-lifetime.service';
import type { EstateOwnerEntity } from './estate-owner.entity';
import type { EstateEntity } from './estate.entity';
import type { SettlementEntity } from './settlement.entity';

/** In-memory stand-in supporting multi-field `where` filtering, since the
 * service queries on more than one column at once (e.g. estateId + status). */
class FakeRepository<T extends { id: string | number }> {
  private readonly store = new Map<string | number, T>();

  /** Rows belong to factory 1 unless a test says otherwise. */
  seed(record: T): void {
    const row = record as T & { factoryId?: number | null };
    if (row.factoryId === undefined) row.factoryId = 1;
    this.store.set(record.id, record);
  }

  find(opts?: { where?: Partial<T> }): Promise<T[]> {
    const rows = [...this.store.values()];
    if (!opts?.where) return Promise.resolve(rows);
    const entries = Object.entries(opts.where) as [keyof T, unknown][];
    // `In([...])` (TypeORM's FindOperator) matches any of its values
    const matches = (value: unknown, want: unknown) => {
      const op = want as { _type?: string; _value?: unknown[] } | null;
      return op && typeof op === 'object' && op._type === 'in'
        ? (op._value ?? []).includes(value)
        : value === want;
    };
    return Promise.resolve(
      rows.filter((r) => entries.every(([k, v]) => matches(r[k], v))),
    );
  }

  findOne({ where }: { where: Partial<T> }): Promise<T | null> {
    const [key, value] = Object.entries(where)[0] as [keyof T, unknown];
    return Promise.resolve(
      [...this.store.values()].find((r) => r[key] === value) ?? null,
    );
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
    registeredOn: '2021-03-01',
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
    nic: '901234567V',
    contact: '0771234567',
    email: null,
    ...overrides,
  };
}

/**
 * Test shorthand: `grade` ('super' | 'normal' | 'pending') becomes a single factory grade
 * line carrying the record's weight; 'pending' (the default for non-confirmed rows) leaves
 * the delivery Ungraded. Real code reads `gradeLines`, never a `grade` column.
 */
type CollectionOverrides = Partial<CollectionRecordEntity> & {
  grade?: 'super' | 'normal' | 'pending';
};

function makeCollection(
  overrides: CollectionOverrides = {},
): CollectionRecordEntity {
  const { grade = 'super', ...rest } = overrides;
  const weightKg = rest.weightKg ?? '210.00';
  return {
    id: 'GV-2026-0714',
    estateId: 1,
    estateRef: null,
    estateName: 'Green Valley Estate',
    routeId: 3,
    routeName: 'Route 3',
    weightKg: '210.00',
    gradeLines:
      grade === 'pending'
        ? []
        : [{ grade, weightKg } as DeliveryGradeLineEntity],
    status: 'confirmed',
    collectionDate: '2026-07-14',
    agentId: 1,
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [],
    provisional: null,
    mismatch: null,
    lastUpdatedBy: null,
    lastUpdatedOn: null,
    createdAt: new Date('2026-07-14T00:00:00.000Z'),
    ...rest,
  } as CollectionRecordEntity;
}

function makeSettlement(
  overrides: Partial<SettlementEntity> = {},
): SettlementEntity {
  return {
    id: 'SET-2026-07-001',
    estateId: 1,
    estateName: 'Green Valley Estate',
    period: 'July 2026',
    superKg: '400.00',
    normalKg: '100.00',
    superRate: '185.00',
    normalRate: '95.00',
    transportCost: '8000.00',
    fertilizerDeduction: '20000.00',
    advanceDeduction: '0.00',
    status: 'processed',
    selfDelivery: false,
    missingBank: false,
    processedBy: 'A. Bandara',
    processedOn: new Date('2026-07-15T00:00:00.000Z'),
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    ...overrides,
  } as SettlementEntity;
}

function makeAdvance(
  overrides: Partial<EstateAdvanceEntity> = {},
): EstateAdvanceEntity {
  return {
    id: 'EADV-2026-0001',
    estateId: 1,
    estateName: 'Green Valley Estate',
    amount: '50000.00',
    reason: 'Pre-season labour',
    dateIssued: '2026-06-01',
    issuedBy: 'S. Fernando',
    status: 'pending_deduction',
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    ...overrides,
  } as EstateAdvanceEntity;
}

function makeCharge(
  overrides: Partial<FertilizerChargeEntity> = {},
): FertilizerChargeEntity {
  return {
    id: 1,
    stockMovementId: 1,
    estateId: 1,
    fertilizerRequestId: null,
    ratePerKg: '95.00',
    quantityKg: '50.00',
    totalCharge: '4750.00',
    settlementId: null,
    calculatedAt: new Date('2026-07-10T00:00:00.000Z'),
    ...overrides,
  } as FertilizerChargeEntity;
}

function makeRequest(
  overrides: Partial<FertilizerRequestEntity> = {},
): FertilizerRequestEntity {
  return {
    id: 1,
    requestedBy: null,
    estateId: 1,
    ownerId: 1,
    item: 'Urea Fertilizer',
    quantityKg: '400.00',
    justification: null,
    factoryId: 1,
    origin: 'web',
    status: 'Dispatched',
    approvedQtyKg: '400.00',
    dispatchedQtyKg: '400.00',
    decidedBy: 'A. Bandara',
    decidedOn: new Date('2026-07-05T00:00:00.000Z'),
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    ...overrides,
  } as FertilizerRequestEntity;
}

function makeMovement(
  overrides: Partial<StockMovementEntity> = {},
): StockMovementEntity {
  return {
    id: 1,
    batchId: 9,
    type: 'Outgoing',
    quantityKg: '55.00',
    movementDate: '2026-07-10',
    destination: null,
    estateId: 1,
    linkedRequestId: null,
    supplier: null,
    notes: null,
    recordedBy: 'A. Bandara',
    createdAt: new Date('2026-07-10T00:00:00.000Z'),
    ...overrides,
  } as StockMovementEntity;
}

function makeBatch(
  overrides: Partial<FertilizerBatchEntity> = {},
): FertilizerBatchEntity {
  return {
    id: 9,
    item: 'Urea Fertilizer',
    category: 'Fertilizer',
    quantityKg: '400.00',
    unit: 'kg',
    receivedDate: '2026-06-01',
    expiryDate: '2027-06-01',
    location: null,
    supplier: null,
    lotNumber: null,
    qualityNotes: null,
    discarded: false,
    lastUpdatedBy: null,
    lastUpdatedOn: null,
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeAudit(overrides: Partial<AuditLogEntity> = {}): AuditLogEntity {
  return {
    id: 'AUD-00001',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    userId: 1,
    userName: 'A. Bandara',
    role: 'Administrator',
    action: 'Registered estate',
    module: 'Estate Owner',
    record: 'EST-0001',
    recordHref: null,
    details: null,
    ...overrides,
  } as AuditLogEntity;
}

function build() {
  const estateRepo = new FakeRepository<EstateEntity>();
  const ownerRepo = new FakeRepository<EstateOwnerEntity>();
  const documentRepo = new FakeRepository<EstateDocumentEntity>();
  const collectionRepo = new FakeRepository<CollectionRecordEntity>();
  const settlementRepo = new FakeRepository<SettlementEntity>();
  const advanceRepo = new FakeRepository<EstateAdvanceEntity>();
  const requestRepo = new FakeRepository<FertilizerRequestEntity>();
  const chargeRepo = new FakeRepository<FertilizerChargeEntity>();
  const movementRepo = new FakeRepository<StockMovementEntity>();
  const batchRepo = new FakeRepository<FertilizerBatchEntity>();
  const auditRepo = new FakeRepository<AuditLogEntity>();
  const paymentRepo = new FakeRepository<FertilizerPaymentEntity>();
  const recoveryRepo = new FakeRepository<EstateAdvanceRecoveryEntity>();
  const membershipRepo = new FakeRepository<EstateMembershipEntity>();

  const service = new EstateLifetimeService(
    estateRepo as unknown as Repository<EstateEntity>,
    ownerRepo as unknown as Repository<EstateOwnerEntity>,
    documentRepo as unknown as Repository<EstateDocumentEntity>,
    collectionRepo as unknown as Repository<CollectionRecordEntity>,
    settlementRepo as unknown as Repository<SettlementEntity>,
    advanceRepo as unknown as Repository<EstateAdvanceEntity>,
    requestRepo as unknown as Repository<FertilizerRequestEntity>,
    chargeRepo as unknown as Repository<FertilizerChargeEntity>,
    movementRepo as unknown as Repository<StockMovementEntity>,
    batchRepo as unknown as Repository<FertilizerBatchEntity>,
    auditRepo as unknown as Repository<AuditLogEntity>,
    paymentRepo as unknown as Repository<FertilizerPaymentEntity>,
    recoveryRepo as unknown as Repository<EstateAdvanceRecoveryEntity>,
    membershipRepo as unknown as Repository<EstateMembershipEntity>,
  );

  return {
    service,
    estateRepo,
    ownerRepo,
    documentRepo,
    collectionRepo,
    settlementRepo,
    advanceRepo,
    requestRepo,
    chargeRepo,
    movementRepo,
    batchRepo,
    recoveryRepo,
    auditRepo,
    paymentRepo,
    membershipRepo,
  };
}

describe('EstateLifetimeService — lifetime() (§3 shared selector)', () => {
  it('counts only Confirmed deliveries toward deliveredKg and grade split', async () => {
    const { service, estateRepo, collectionRepo } = build();
    estateRepo.seed(makeEstate());
    collectionRepo.seed(
      makeCollection({
        id: 'A',
        status: 'confirmed',
        grade: 'super',
        weightKg: '100.00',
      }),
    );
    collectionRepo.seed(
      makeCollection({
        id: 'B',
        status: 'confirmed',
        grade: 'normal',
        weightKg: '50.00',
      }),
    );
    collectionRepo.seed(
      makeCollection({
        id: 'C',
        status: 'pending_agent_confirmation',
        weightKg: '999.00',
      }),
    );

    const result = await service.lifetime('EST-0001', 1);
    expect(result.lifetime.deliveredKg).toBe(150);
    expect(result.lifetime.gradeSuperPct).toBeCloseTo((100 / 150) * 100, 1);
  });

  it('counts only processed settlements toward earnedRs, as gross revenue', async () => {
    const { service, estateRepo, settlementRepo } = build();
    estateRepo.seed(makeEstate());
    settlementRepo.seed(
      makeSettlement({
        id: 'A',
        status: 'processed',
        superKg: '100.00',
        superRate: '185.00',
        normalKg: '0.00',
        normalRate: '95.00',
      }),
    );
    settlementRepo.seed(
      makeSettlement({ id: 'B', status: 'pending', superKg: '9999.00' }),
    );

    const result = await service.lifetime('EST-0001', 1);
    expect(result.lifetime.earnedRs).toBe(18500);
  });

  it('outstanding = charges not yet linked to a settlement; recovered charges are excluded', async () => {
    const { service, estateRepo, chargeRepo } = build();
    estateRepo.seed(makeEstate());
    chargeRepo.seed(
      makeCharge({ id: 1, totalCharge: '4750.00', settlementId: null }),
    );
    chargeRepo.seed(
      makeCharge({
        id: 2,
        totalCharge: '9500.00',
        settlementId: 'SET-2026-06-001',
      }),
    );

    const result = await service.lifetime('EST-0001', 1);
    expect(result.outstanding.fertilizerUndeductedRs).toBe(4750);
    expect(result.outstanding.undeductedDispatchCount).toBe(1);
    expect(result.lifetime.fertilizerRs).toBe(14250); // both charges count toward lifetime taken
  });

  it('a brand-new owner with no history returns Rs. 0, never a crash or NaN', async () => {
    const { service, estateRepo } = build();
    // "Registered today" — computed from wall-clock so this isn't tied to a
    // fixed date; tenureMonths must be 0 regardless of when the suite runs.
    estateRepo.seed(
      makeEstate({
        id: 2,
        registeredOn: new Date().toISOString().slice(0, 10),
      }),
    );

    const result = await service.lifetime('EST-0002', 1);
    expect(result.lifetime.deliveredKg).toBe(0);
    expect(result.lifetime.earnedRs).toBe(0);
    expect(result.outstanding.fertilizerUndeductedRs).toBe(0);
    expect(result.outstanding.lastSettlementRs).toBeNull();
    expect(result.tenureMonths).toBe(0);
  });

  it('disputes roll up mismatch-flagged Confirmed records; resolved is honestly 0 (no resolution tracking exists)', async () => {
    const { service, estateRepo, collectionRepo } = build();
    estateRepo.seed(makeEstate());
    collectionRepo.seed(
      makeCollection({
        id: 'A',
        status: 'confirmed',
        mismatch: { complaintId: 'C-1', note: 'weight mismatch' },
      }),
    );
    collectionRepo.seed(
      makeCollection({ id: 'B', status: 'confirmed', mismatch: null }),
    );

    const result = await service.lifetime('EST-0001', 1);
    expect(result.disputes.total).toBe(1);
    expect(result.disputes.open).toBe(1);
    expect(result.disputes.resolved).toBe(0);
  });

  it('routeHistory has exactly one entry spanning the whole tenure (route reassignment does not exist)', async () => {
    const { service, estateRepo } = build();
    estateRepo.seed(
      makeEstate({ routeName: 'Route 3', registeredOn: '2019-03-01' }),
    );

    const result = await service.lifetime('EST-0001', 1);
    expect(result.routeHistory).toHaveLength(1);
    expect(result.routeHistory[0]).toMatchObject({
      route: 'Route 3',
      from: '2019-03-01',
      to: null,
    });
  });

  it('throws NotFoundException for an unknown estate id', async () => {
    const { service } = build();
    await expect(service.lifetime('EST-9999', 1)).rejects.toThrow();
  });
});

describe('EstateLifetimeService — timeline() (§5 EST-10)', () => {
  it('always ends the feed with a synthetic Registered entry', async () => {
    const { service, estateRepo } = build();
    estateRepo.seed(makeEstate({ registeredOn: '2019-03-01' }));

    const result = await service.timeline('EST-0001', 1, {});
    const last = result.entries[result.entries.length - 1];
    expect(last.type).toBe('Registered');
    expect(new Date(last.date).getFullYear()).toBe(2019);
  });

  it('merges Delivery/Settlement/Advance/Fertilizer entries newest-first', async () => {
    const {
      service,
      estateRepo,
      collectionRepo,
      settlementRepo,
      advanceRepo,
      chargeRepo,
    } = build();
    estateRepo.seed(makeEstate({ registeredOn: '2019-03-01' }));
    collectionRepo.seed(
      makeCollection({ id: 'A', collectionDate: '2026-01-01' }),
    );
    settlementRepo.seed(
      makeSettlement({
        id: 'B',
        processedOn: new Date('2026-03-01T00:00:00.000Z'),
      }),
    );
    advanceRepo.seed(makeAdvance({ id: 'C', dateIssued: '2026-02-01' }));
    chargeRepo.seed(
      makeCharge({ id: 1, calculatedAt: new Date('2026-04-01T00:00:00.000Z') }),
    );

    const result = await service.timeline('EST-0001', 1, { limit: 10 });
    const types = result.entries.map((e) => e.type);
    // newest (Apr fertilizer) first, then Mar settlement, then Feb advance, then Jan delivery, then Registered last
    expect(types).toEqual([
      'Fertilizer',
      'Settlement',
      'Advance',
      'Delivery',
      'Registered',
    ]);
  });

  it("Fertilizer entry recordHref deep-links into this estate's own Fertilizer tab, request-linked charge", async () => {
    const {
      service,
      estateRepo,
      chargeRepo,
      movementRepo,
      requestRepo,
      batchRepo,
    } = build();
    estateRepo.seed(makeEstate({ id: 1, registeredOn: '2019-03-01' }));
    movementRepo.seed(makeMovement({ id: 1, batchId: 9, linkedRequestId: 10 }));
    batchRepo.seed(makeBatch({ id: 9, item: 'Urea Fertilizer' }));
    requestRepo.seed(
      makeRequest({ id: 10, createdAt: new Date('2026-07-27T00:00:00.000Z') }),
    );
    chargeRepo.seed(
      makeCharge({ id: 1, stockMovementId: 1, fertilizerRequestId: 10 }),
    );

    const result = await service.timeline('EST-0001', 1, {
      type: 'Fertilizer',
      limit: 10,
    });
    // Not the factory-side request/batch page — the owner's own tab, with
    // this charge highlighted (an estate's other dispatches often share one
    // factory batch, so a batch-page link would be identical across rows).
    expect(result.entries[0].recordHref).toBe(
      '/estates/EST-0001?tab=fertilizer&record=FC-0001',
    );
    expect(result.entries[0].description).toContain(
      'Urea Fertilizer dispatched',
    );
  });

  it('Fertilizer entry recordHref deep-links the same way for an ad-hoc charge (no linked request)', async () => {
    const { service, estateRepo, chargeRepo, movementRepo, batchRepo } =
      build();
    estateRepo.seed(makeEstate({ id: 1, registeredOn: '2019-03-01' }));
    movementRepo.seed(
      makeMovement({ id: 2, batchId: 9, linkedRequestId: null }),
    );
    batchRepo.seed(makeBatch({ id: 9, item: 'Urea Fertilizer' }));
    chargeRepo.seed(
      makeCharge({ id: 2, stockMovementId: 2, fertilizerRequestId: null }),
    );

    const result = await service.timeline('EST-0001', 1, {
      type: 'Fertilizer',
      limit: 10,
    });
    expect(result.entries[0].recordHref).toBe(
      '/estates/EST-0001?tab=fertilizer&record=FC-0002',
    );
    expect(result.entries[0].description).toContain(
      'Urea Fertilizer dispatched',
    );
  });

  it('Fertilizer entry description falls back to "Dispatched" when the batch can\'t be resolved', async () => {
    const { service, estateRepo, chargeRepo } = build();
    estateRepo.seed(makeEstate({ id: 1, registeredOn: '2019-03-01' }));
    chargeRepo.seed(
      makeCharge({ id: 3, stockMovementId: 999, fertilizerRequestId: null }),
    );

    const result = await service.timeline('EST-0001', 1, {
      type: 'Fertilizer',
      limit: 10,
    });
    // recordHref is always resolvable now (it only needs the estate + charge
    // id, not the movement/batch), unlike the item name in the description.
    expect(result.entries[0].recordHref).toBe(
      '/estates/EST-0001?tab=fertilizer&record=FC-0003',
    );
    expect(result.entries[0].description).toContain('Dispatched');
    expect(result.entries[0].description).not.toContain('undefined');
  });

  it("only includes Account entries from audit_logs that match this estate's formatted id", async () => {
    const { service, estateRepo, auditRepo } = build();
    estateRepo.seed(makeEstate({ id: 1, registeredOn: '2019-03-01' }));
    auditRepo.seed(
      makeAudit({
        id: 'AUD-1',
        record: 'EST-0001',
        action: 'Updated estate details',
      }),
    );
    auditRepo.seed(
      makeAudit({
        id: 'AUD-2',
        record: 'EST-0002',
        action: 'Updated estate details',
      }),
    ); // different estate

    const result = await service.timeline('EST-0001', 1, { limit: 50 });
    const accountEntries = result.entries.filter((e) => e.type === 'Account');
    expect(accountEntries).toHaveLength(1);
  });

  it('filters by type', async () => {
    const { service, estateRepo, collectionRepo, advanceRepo } = build();
    estateRepo.seed(makeEstate({ registeredOn: '2019-03-01' }));
    collectionRepo.seed(
      makeCollection({ id: 'A', collectionDate: '2026-01-01' }),
    );
    advanceRepo.seed(makeAdvance({ id: 'B', dateIssued: '2026-02-01' }));

    const result = await service.timeline('EST-0001', 1, {
      type: 'Delivery',
      limit: 50,
    });
    expect(result.entries.every((e) => e.type === 'Delivery')).toBe(true);
  });

  it('paginates — a long feed loads one page, not everything', async () => {
    const { service, estateRepo, collectionRepo } = build();
    estateRepo.seed(makeEstate({ registeredOn: '2019-03-01' }));
    for (let i = 0; i < 40; i++) {
      collectionRepo.seed(
        makeCollection({
          id: `D-${i}`,
          collectionDate: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
        }),
      );
    }

    const page0 = await service.timeline('EST-0001', 1, { limit: 25, page: 0 });
    expect(page0.entries).toHaveLength(25);
    expect(page0.hasMore).toBe(true);
  });
});

describe('EstateLifetimeService — per-estate paginated lists (§7)', () => {
  it('deliveries: defaults to the last 90 days when no range is given', async () => {
    const { service, estateRepo, collectionRepo } = build();
    estateRepo.seed(makeEstate());
    collectionRepo.seed(
      makeCollection({
        id: 'recent',
        collectionDate: new Date().toISOString().slice(0, 10),
      }),
    );
    collectionRepo.seed(
      makeCollection({ id: 'old', collectionDate: '2020-01-01' }),
    );

    const result = await service.deliveries('EST-0001', 1, {});
    expect(result.rows.map((r) => r.id)).toEqual(['recent']);
  });

  it('an explicit date range overrides the 90-day default', async () => {
    const { service, estateRepo, collectionRepo } = build();
    estateRepo.seed(makeEstate());
    collectionRepo.seed(
      makeCollection({ id: 'old', collectionDate: '2020-01-01' }),
    );

    const result = await service.deliveries('EST-0001', 1, {
      from: '2019-01-01',
      to: '2021-01-01',
    });
    expect(result.rows.map((r) => r.id)).toEqual(['old']);
  });

  it('payments/advances return the same Public* shapes the global list endpoints use', async () => {
    const { service, estateRepo, settlementRepo, advanceRepo } = build();
    estateRepo.seed(makeEstate());
    settlementRepo.seed(
      makeSettlement({ id: 'SET-1', processedOn: new Date() }),
    );
    advanceRepo.seed(
      makeAdvance({
        id: 'EADV-1',
        dateIssued: new Date().toISOString().slice(0, 10),
      }),
    );

    const payments = await service.payments('EST-0001', 1, {});
    const advances = await service.advancesFor('EST-0001', 1, {});
    expect(payments.rows[0]).toMatchObject({
      id: 'SET-1',
      status: 'Processed',
    });
    expect(advances.rows[0]).toMatchObject({ id: 'EADV-1' });
  });
});

describe('EstateLifetimeService — fertilizerFor() (EST-03 amended)', () => {
  it("maps item/lot/rate/total from the charge's movement and batch", async () => {
    const { service, estateRepo, chargeRepo, movementRepo, batchRepo } =
      build();
    estateRepo.seed(makeEstate());
    movementRepo.seed(makeMovement({ id: 1, batchId: 9 }));
    batchRepo.seed(
      makeBatch({ id: 9, item: 'Urea Fertilizer', lotNumber: 'LOT-HIST-0001' }),
    );
    chargeRepo.seed(
      makeCharge({
        id: 1,
        stockMovementId: 1,
        quantityKg: '55.00',
        ratePerKg: '72.00',
        totalCharge: '3960.00',
        calculatedAt: new Date(),
      }),
    );

    const result = await service.fertilizerFor('EST-0001', 1, {});
    expect(result.rows[0]).toMatchObject({
      id: 'FC-0001',
      item: 'Urea Fertilizer',
      quantityKg: 55,
      ratePerKg: 72,
      totalCharge: 3960,
      batchId: 'FB-0009',
      lotNumber: 'LOT-HIST-0001',
    });
  });

  it('settlementId null means outstanding, not yet recovered', async () => {
    const { service, estateRepo, chargeRepo } = build();
    estateRepo.seed(makeEstate());
    chargeRepo.seed(
      makeCharge({
        id: 1,
        stockMovementId: 1,
        settlementId: null,
        calculatedAt: new Date(),
      }),
    );

    const result = await service.fertilizerFor('EST-0001', 1, {});
    expect(result.rows[0].settlementId).toBeNull();
  });

  it('an ad-hoc charge has requestId null; a request-linked one has it formatted', async () => {
    const { service, estateRepo, chargeRepo, requestRepo } = build();
    estateRepo.seed(makeEstate());
    requestRepo.seed(
      makeRequest({ id: 10, createdAt: new Date('2026-07-27T00:00:00.000Z') }),
    );
    chargeRepo.seed(
      makeCharge({
        id: 1,
        stockMovementId: 1,
        fertilizerRequestId: null,
        calculatedAt: new Date(),
      }),
    );
    chargeRepo.seed(
      makeCharge({
        id: 2,
        stockMovementId: 2,
        fertilizerRequestId: 10,
        calculatedAt: new Date(),
      }),
    );

    const result = await service.fertilizerFor('EST-0001', 1, {});
    const adHoc = result.rows.find((r) => r.id === 'FC-0001');
    const linked = result.rows.find((r) => r.id === 'FC-0002');
    expect(adHoc?.requestId).toBeNull();
    expect(linked?.requestId).toBe('FR-2026-0010');
  });

  it('defaults to the last 90 days, same as deliveries/payments/advances', async () => {
    const { service, estateRepo, chargeRepo } = build();
    estateRepo.seed(makeEstate());
    chargeRepo.seed(
      makeCharge({ id: 1, stockMovementId: 1, calculatedAt: new Date() }),
    );
    chargeRepo.seed(
      makeCharge({
        id: 2,
        stockMovementId: 2,
        calculatedAt: new Date('2020-09-01T00:00:00.000Z'),
      }),
    );

    const result = await service.fertilizerFor('EST-0001', 1, {});
    expect(result.rows.map((r) => r.id)).toEqual(['FC-0001']);
  });

  it("an explicit date range overrides the 90-day default — this is how the timeline's deep-link stays reachable for old charges", async () => {
    const { service, estateRepo, chargeRepo } = build();
    estateRepo.seed(makeEstate());
    chargeRepo.seed(
      makeCharge({
        id: 1,
        stockMovementId: 1,
        calculatedAt: new Date('2020-09-01T00:00:00.000Z'),
      }),
    );

    const result = await service.fertilizerFor('EST-0001', 1, {
      from: '2000-01-01',
    });
    expect(result.rows.map((r) => r.id)).toEqual(['FC-0001']);
  });
});

describe('EstateLifetimeService — directory() (EST-01 amended)', () => {
  it('applies the same §3 rules as lifetime(): Confirmed-only deliveries, processed-only earnings, outstanding = unrecovered charges', async () => {
    const {
      service,
      estateRepo,
      ownerRepo,
      documentRepo,
      collectionRepo,
      settlementRepo,
      chargeRepo,
    } = build();
    estateRepo.seed(makeEstate());
    ownerRepo.seed(makeOwner());
    documentRepo.seed({
      id: 1,
      estateId: 1,
      name: 'NIC copy',
      uploadedOn: '2021-03-01',
    });
    collectionRepo.seed(
      makeCollection({
        id: 'A',
        status: 'confirmed',
        grade: 'super',
        weightKg: '100.00',
      }),
    );
    collectionRepo.seed(
      makeCollection({
        id: 'B',
        status: 'pending_agent_confirmation',
        weightKg: '999.00',
      }),
    );
    settlementRepo.seed(
      makeSettlement({
        id: 'S1',
        status: 'processed',
        superKg: '100.00',
        superRate: '185.00',
        normalKg: '0.00',
      }),
    );
    settlementRepo.seed(
      makeSettlement({ id: 'S2', status: 'pending', superKg: '9999.00' }),
    );
    chargeRepo.seed(
      makeCharge({ id: 1, totalCharge: '4750.00', settlementId: null }),
    );
    chargeRepo.seed(
      makeCharge({
        id: 2,
        totalCharge: '9500.00',
        settlementId: 'SET-2026-06-001',
      }),
    );

    const [row] = await service.directory(1);
    expect(row.lifetimeDeliveredKg).toBe(100);
    expect(row.lifetimeEarnedRs).toBe(18500);
    expect(row.outstandingRs).toBe(4750);
    expect(row.hasOutstanding).toBe(true);
    expect(row.documentCount).toBe(1);
  });

  it('a brand-new owner with no history returns 0s, never null/NaN, and hasOutstanding false', async () => {
    const { service, estateRepo, ownerRepo } = build();
    estateRepo.seed(
      makeEstate({
        id: 2,
        registeredOn: new Date().toISOString().slice(0, 10),
      }),
    );
    ownerRepo.seed(makeOwner({ id: 2 }));

    const [row] = await service.directory(1);
    expect(row.lifetimeDeliveredKg).toBe(0);
    expect(row.lifetimeEarnedRs).toBe(0);
    expect(row.outstandingRs).toBe(0);
    expect(row.hasOutstanding).toBe(false);
    expect(row.lastPaymentRs).toBeNull();
    expect(row.tenureMonths).toBe(0);
  });

  it("does not bleed one estate's figures into another's", async () => {
    const { service, estateRepo, ownerRepo, collectionRepo, chargeRepo } =
      build();
    estateRepo.seed(
      makeEstate({ id: 1, ownerId: 1, name: 'Green Valley Estate' }),
    );
    estateRepo.seed(
      makeEstate({ id: 2, ownerId: 2, name: 'Silver Peak Estate' }),
    );
    ownerRepo.seed(makeOwner({ id: 1, name: 'K. Perera' }));
    ownerRepo.seed(makeOwner({ id: 2, name: 'M. Silva' }));
    collectionRepo.seed(
      makeCollection({
        id: 'A',
        estateId: 1,
        status: 'confirmed',
        weightKg: '100.00',
      }),
    );
    collectionRepo.seed(
      makeCollection({
        id: 'B',
        estateId: 2,
        status: 'confirmed',
        weightKg: '250.00',
      }),
    );
    chargeRepo.seed(
      makeCharge({
        id: 1,
        estateId: 1,
        totalCharge: '1000.00',
        settlementId: null,
      }),
    );

    const rows = await service.directory(1);
    const gv = rows.find((r) => r.estateName === 'Green Valley Estate')!;
    const sp = rows.find((r) => r.estateName === 'Silver Peak Estate')!;
    expect(gv.lifetimeDeliveredKg).toBe(100);
    expect(gv.outstandingRs).toBe(1000);
    expect(sp.lifetimeDeliveredKg).toBe(250);
    expect(sp.outstandingRs).toBe(0);
    expect(gv.ownerName).toBe('K. Perera');
    expect(sp.ownerName).toBe('M. Silva');
  });
});

describe('EstateLifetimeService — one factory’s figures only (F6)', () => {
  /** The same estate worked with factory 1 and, earlier, factory 2. */
  function twoFactories() {
    const b = build();
    b.estateRepo.seed(makeEstate());
    b.ownerRepo.seed(makeOwner());
    b.collectionRepo.seed(
      makeCollection({
        id: 'OWN',
        weightKg: '100.00',
        collectionDate: localToday(),
      }),
    );
    b.collectionRepo.seed(
      makeCollection({
        id: 'OTHER',
        weightKg: '900.00',
        factoryId: 2,
        collectionDate: localToday(),
      }),
    );
    b.settlementRepo.seed(makeSettlement({ id: 'S-OWN' }));
    b.settlementRepo.seed(
      makeSettlement({ id: 'S-OTHER', factoryId: 2, superKg: '9000.00' }),
    );
    b.advanceRepo.seed(makeAdvance({ id: 'EADV-OWN', amount: '1000.00' }));
    b.advanceRepo.seed(
      makeAdvance({ id: 'EADV-OTHER', amount: '70000.00', factoryId: 2 }),
    );
    b.chargeRepo.seed(makeCharge({ id: 1, totalCharge: '100.00' }));
    b.chargeRepo.seed(
      makeCharge({ id: 2, totalCharge: '5000.00', factoryId: 2 }),
    );
    b.requestRepo.seed(makeRequest({ id: 1 }));
    b.requestRepo.seed(makeRequest({ id: 2, factoryId: 2 }));
    b.auditRepo.seed(makeAudit({ id: 'AUD-OWN' }));
    b.auditRepo.seed(
      makeAudit({
        id: 'AUD-OTHER',
        action: 'Other factory note',
        factoryId: 2,
      }),
    );
    b.documentRepo.seed({
      id: 1,
      estateId: 1,
      name: 'Own copy',
      uploadedOn: '2021-03-01',
    });
    b.documentRepo.seed({
      id: 2,
      estateId: 1,
      name: 'Other factory copy',
      uploadedOn: '2021-03-01',
      factoryId: 2,
    });
    return b;
  }
  function localToday(): string {
    return new Date().toISOString().slice(0, 10);
  }

  it('lifetime: deliveries, earnings, advances, fertilizer and orders of factory 1 only', async () => {
    const { service } = twoFactories();
    const r = await service.lifetime('EST-0001', 1);
    expect(r.lifetime.deliveredKg).toBe(100);
    expect(r.lifetime.advancesRs).toBe(1000);
    expect(r.lifetime.fertilizerRs).toBe(100);
    expect(r.lifetime.fertilizerOrders).toBe(1);
    expect(r.outstanding.advancesRs).toBe(1000);
    const other = await service.lifetime('EST-0001', 2);
    expect(other.lifetime.deliveredKg).toBe(900);
    expect(other.lifetime.advancesRs).toBe(70000);
  });

  it('timeline: no delivery, settlement, advance, charge or audit entry of factory 2', async () => {
    const { service } = twoFactories();
    const { entries } = await service.timeline('EST-0001', 1, { limit: 100 });
    const ids = entries.map((e) => e.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'col-OWN',
        'set-S-OWN',
        'adv-EADV-OWN',
        'fert-1',
        'aud-AUD-OWN',
      ]),
    );
    for (const id of [
      'col-OTHER',
      'set-S-OTHER',
      'adv-EADV-OTHER',
      'fert-2',
      'aud-AUD-OTHER',
    ]) {
      expect(ids).not.toContain(id);
    }
  });

  it('the tabs list factory 1’s rows only', async () => {
    const { service } = twoFactories();
    const all = { from: '2000-01-01' };
    const ids = async <T extends { id: string }>(p: Promise<{ rows: T[] }>) =>
      (await p).rows.map((r) => r.id);
    expect(await ids(service.deliveries('EST-0001', 1, all))).toEqual(['OWN']);
    expect(await ids(service.payments('EST-0001', 1, all))).toEqual(['S-OWN']);
    expect(await ids(service.advancesFor('EST-0001', 1, all))).toEqual([
      'EADV-OWN',
    ]);
    expect(await ids(service.fertilizerFor('EST-0001', 1, all))).toEqual([
      'FC-0001',
    ]);
  });

  it('directory: factory 1’s figures and documents only', async () => {
    const { service } = twoFactories();
    const [row] = await service.directory(1);
    expect(row.lifetimeDeliveredKg).toBe(100);
    expect(row.fertilizerOutstandingRs).toBe(100);
    expect(row.advanceOutstandingRs).toBe(1000);
    expect(row.documentCount).toBe(1);
  });

  it('analytics: the factory average is factory 1’s deliveries over factory 1’s suppliers', async () => {
    const { service, membershipRepo, estateRepo, collectionRepo } =
      twoFactories();
    estateRepo.seed(makeEstate({ id: 2, name: 'Second Estate' }));
    collectionRepo.seed(
      makeCollection({
        id: 'OWN-2',
        estateId: 2,
        weightKg: '300.00',
        collectionDate: localToday(),
      }),
    );
    membershipRepo.seed({
      id: 1,
      estateId: 1,
      status: 'approved',
    } as EstateMembershipEntity);
    membershipRepo.seed({
      id: 2,
      estateId: 2,
      status: 'approved',
    } as EstateMembershipEntity);
    // a supplier of factory 2 only: not one of factory 1's estates
    membershipRepo.seed({
      id: 3,
      estateId: 3,
      status: 'approved',
      factoryId: 2,
    } as EstateMembershipEntity);
    const a = await service.analytics('EST-0001', 1);
    // (100 + 300) kg over 2 suppliers over 6 months; factory 2's 900 kg not counted
    expect(a.factoryAvgMonthlyKg).toBeCloseTo(400 / 2 / 6, 1);
  });

  it('analytics: the % compares the two figures shown — last 6 months, both sides; lifetime apart (#288, #10)', async () => {
    const { service, membershipRepo, estateRepo, collectionRepo } =
      twoFactories();
    estateRepo.seed(makeEstate({ id: 2, name: 'Second Estate' }));
    collectionRepo.seed(
      makeCollection({
        id: 'OWN-2',
        estateId: 2,
        weightKg: '300.00',
        collectionDate: localToday(),
      }),
    );
    // a big delivery years ago: in the lifetime average, not in the last 6 months
    collectionRepo.seed(
      makeCollection({
        id: 'OLD-1',
        estateId: 1,
        weightKg: '5000.00',
        collectionDate: '2020-03-10',
      }),
    );
    for (const id of [1, 2]) {
      membershipRepo.seed({
        id,
        estateId: id,
        status: 'approved',
      } as EstateMembershipEntity);
    }
    const a = await service.analytics('EST-0001', 1);
    expect(a.last6MonthlyKg).toBeCloseTo(100 / 6, 1);
    expect(a.factoryAvgMonthlyKg).toBeCloseTo(400 / 2 / 6, 1);
    // the % is exactly these two shown figures, so the card can't contradict itself
    expect(a.deliveredVsAvgPct).toBeCloseTo(
      ((a.last6MonthlyKg - a.factoryAvgMonthlyKg) / a.factoryAvgMonthlyKg) *
        100,
      0,
    );
    // lifetime: (5000 + 100) kg over the 2 months with deliveries — shown on its own
    expect(a.avgMonthlyKg).toBeCloseTo(5100 / 2, 1);
  });
});
