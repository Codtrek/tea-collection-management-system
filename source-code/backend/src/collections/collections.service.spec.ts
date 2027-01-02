import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { AgentDirectoryService } from '../dispatch/agent-directory.service';
import type { DispatchNotifier } from '../dispatch/dispatch-notifier.service';
import type { RouteResolverService } from '../dispatch/route-resolver.service';
import type { EstateMembershipEntity } from '../estates/estate-membership.entity';
import type { EstateEntity } from '../estates/estate.entity';
import { gradedTotalKg, weightSummary } from './collection-map';
import { attachSerialTx } from '../testing/tx-fakes';
import { CollectionRecordEntity } from './collection-record.entity';
import { type Actor, CollectionsService } from './collections.service';
import type { DeliveryGradeLineEntity } from './delivery-grade-line.entity';
import { CreateExceptionDto } from './dto/create-exception.dto';
import { UpdateCollectionDto } from './dto/update-collection.dto';

function makeRecord(
  overrides: Partial<CollectionRecordEntity> = {},
): CollectionRecordEntity {
  return {
    id: 'GV-2026-0001',
    estateId: null,
    estateRef: null,
    estateName: 'Green Valley Estate',
    routeId: null,
    routeName: 'Route 3',
    weightKg: '150.00',
    gradeLines: [],
    status: 'collected',
    collectionDate: '2026-07-20',
    agentId: null,
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Collected',
        timestamp: '2026-07-20T08:00:00.000Z',
        by: 'R. Senanayake',
      },
    ],
    provisional: null,
    mismatch: null,
    gradedAt: null,
    lockedAt: null,
    finalizedAt: null,
    settlementId: null,
    lastUpdatedBy: null,
    lastUpdatedOn: null,
    createdAt: new Date('2026-07-20T00:00:00.000Z'),
    factoryId: 1,
    ...overrides,
  };
}

function line(
  grade: 'super' | 'normal',
  weightKg: string,
): DeliveryGradeLineEntity {
  return { grade, weightKg } as DeliveryGradeLineEntity;
}

function makeEstate(overrides: Partial<EstateEntity> = {}): EstateEntity {
  return {
    id: 1,
    ownerId: 1,
    name: 'Green Valley Estate',
    location: 'Nuwara Eliya',
    address: null,
    routeId: 5,
    routeName: 'Route 3',
    selfDelivery: false,
    status: 'active',
    ytdDeliveriesKg: '0.00',
    bankName: null,
    bankBranch: null,
    bankAccount: null,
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

/** Minimal in-memory stand-in for the TypeORM Repository surface the service uses. */
class FakeRepository<T extends { id: string | number }> {
  readonly store = new Map<string | number, T>();
  private nextId = 1;

  seed(record: T): void {
    this.store.set(record.id, record);
  }

  private matches(row: T, where: Partial<T> = {}): boolean {
    return (Object.entries(where) as [keyof T, unknown][]).every(
      ([k, v]) => row[k] === v,
    );
  }

  find(opts: { where?: Partial<T> } = {}): Promise<T[]> {
    return Promise.resolve(
      [...this.store.values()].filter((r) => this.matches(r, opts.where)),
    );
  }

  findOne({ where }: { where: Partial<T> }): Promise<T | null> {
    return Promise.resolve(
      [...this.store.values()].find((r) => this.matches(r, where)) ?? null,
    );
  }

  create(partial: Partial<T>): T {
    return partial as T;
  }

  save(record: T): Promise<T> {
    if (record.id === undefined) {
      (record as { id: number }).id = this.nextId++;
    }
    this.store.set(record.id, record);
    return Promise.resolve(record);
  }
}

describe('CollectionsService', () => {
  let repo: FakeRepository<CollectionRecordEntity>;
  let estates: FakeRepository<EstateEntity>;
  let links: FakeRepository<EstateMembershipEntity>;
  let resolver: { getAgentForRoute: jest.Mock };
  let notifier: { notifyAgent: jest.Mock };
  let service: CollectionsService;

  const officer: Actor = {
    name: 'S. Fernando',
    role: 'Officer',
    sub: 7,
    factoryId: 1,
  };
  /** An officer of another factory. */
  const otherOfficer: Actor = { ...officer, sub: 70, factoryId: 2 };
  /** Factory 1 works with estate 1, on route 5. */
  const link = (
    overrides: Partial<EstateMembershipEntity> = {},
  ): EstateMembershipEntity =>
    ({
      id: 1,
      estateId: 1,
      factoryId: 1,
      status: 'approved',
      routeId: 5,
      ...overrides,
    }) as EstateMembershipEntity;

  beforeEach(() => {
    repo = new FakeRepository<CollectionRecordEntity>();
    attachSerialTx([[CollectionRecordEntity, repo]]);
    estates = new FakeRepository<EstateEntity>();
    links = new FakeRepository<EstateMembershipEntity>();
    links.seed(link());
    resolver = { getAgentForRoute: jest.fn().mockResolvedValue(null) };
    notifier = { notifyAgent: jest.fn().mockResolvedValue(undefined) };
    service = new CollectionsService(
      repo as unknown as Repository<CollectionRecordEntity>,
      {
        record: jest.fn().mockResolvedValue(undefined),
      } as unknown as import('../audit/audit.service').AuditService,
      resolver as unknown as RouteResolverService,
      {
        names: jest.fn().mockResolvedValue(
          new Map([
            [1, 'R. Senanayake'],
            [2, 'W. Gunaratne'],
          ]),
        ),
      } as unknown as AgentDirectoryService,
      notifier as unknown as DispatchNotifier,
      estates as unknown as Repository<EstateEntity>,
      links as unknown as Repository<EstateMembershipEntity>,
    );
  });

  describe('update — lock rule (§7.1)', () => {
    it('rejects edits to a Confirmed record', async () => {
      repo.seed(makeRecord({ status: 'confirmed' }));
      const dto: UpdateCollectionDto = { weightKg: 200, date: '2026-07-21' };
      await expect(
        service.update('GV-2026-0001', dto, officer),
      ).rejects.toThrow(ConflictException);
    });

    it('allows edits to a non-Confirmed record', async () => {
      repo.seed(makeRecord({ status: 'collected' }));
      const dto: UpdateCollectionDto = { weightKg: 200, date: '2026-07-21' };
      const result = await service.update('GV-2026-0001', dto, officer);
      expect(result.weightKg).toBe(200);
      expect(result.status).toBe('Collected');
      expect(result.lastUpdatedBy).toBe(officer.name);
    });

    it('edits the ESTATE weight only — grade lines are untouched', async () => {
      repo.seed(
        makeRecord({
          status: 'collected',
          gradeLines: [line('super', '150.00')],
        }),
      );
      const result = await service.update(
        'GV-2026-0001',
        { weightKg: 160, date: '2026-07-21' },
        officer,
      );
      expect(result.estateWeightKg).toBe(160);
      expect(result.gradeLines).toEqual([{ grade: 'Super', weightKg: 150 }]);
    });
  });

  describe('createException — estate-first provisional record (§7.1)', () => {
    const dto: CreateExceptionDto = {
      estateId: 1,
      reportedWeight: 175,
      date: '2026-07-21',
      reason: 'Phone-arranged pickup — owner called the factory directly.',
    };

    it('derives route + today’s agent from the estate and notifies that agent', async () => {
      estates.seed(makeEstate());
      resolver.getAgentForRoute.mockResolvedValue({
        agentId: 1,
        assignmentId: 10,
        type: 'PERMANENT',
        covering: false,
      });

      const result = await service.createException(dto, officer);

      expect(resolver.getAgentForRoute).toHaveBeenCalledWith(5, '2026-07-21');
      expect(result.status).toBe('Pending Agent Confirmation');
      expect(result.graded).toBe(false);
      expect(result.gradeLines).toEqual([]);
      expect(result.weightKg).toBe(175);
      expect(result.route).toBe('Route 3');
      expect(result.agent).toBe('R. Senanayake');
      expect(result.estateId).toBe('EST-0001');
      expect(result.provisional).toEqual({
        reportedBy: officer.name,
        reason: dto.reason,
      });
      expect(notifier.notifyAgent).toHaveBeenCalledWith(1, expect.anything());
    });

    it('two entries for one estate in the same millisecond get different references; both are saved', async () => {
      // the old reference came from the clock's last 4 digits + 1 random digit: frozen here, the
      // second entry used to get the first one's reference and overwrite it
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_767_312_000_123);
      const rnd = jest.spyOn(Math, 'random').mockReturnValue(0.5);
      try {
        estates.seed(makeEstate());
        resolver.getAgentForRoute.mockResolvedValue(null);
        const a = await service.createException(dto, officer);
        const b = await service.createException(dto, officer);
        expect(a.id).not.toBe(b.id);
        const ids = (await repo.find()).map((r) => r.id);
        expect(ids.sort()).toEqual([a.id, b.id].sort());
        for (const id of ids) expect(id).toMatch(/^[A-Z]{1,3}-2026-\d{5}$/);
      } finally {
        now.mockRestore();
        rnd.mockRestore();
      }
    });

    it.each([
      // bracketed parts are left out; only letters and digits count (the portal's avatar rule)
      ['Ambewela Estate (demo)', /^AE-2026-\d{5}$/],
      ['St. John’s - Hill Estate', /^SJH-2026-\d{5}$/],
      ['Great Western Tea Estate Division 2', /^GWT-2026-\d{5}$/],
      ['no. 7 estate', /^N7E-2026-\d{5}$/],
      // Sinhala and Tamil names keep their own letters
      ['හපුතලේ වත්ත', /^හව-2026-\d{5}$/],
      ['நுவரெலியா தோட்டம்', /^நத-2026-\d{5}$/],
      // nothing usable: a fixed prefix, never an empty one or a stray symbol
      ['(demo) !!! — ...', /^EXC-2026-\d{5}$/],
      ['   ', /^EXC-2026-\d{5}$/],
    ])('reference for “%s” matches %s', async (name, shape) => {
      estates.seed(makeEstate({ name }));
      const result = await service.createException(dto, officer);
      expect(result.id).toMatch(shape);
      // the column is varchar(20)
      expect(Array.from(result.id).length).toBeLessThanOrEqual(20);
    });

    it('routes to the COVER agent when a cover is active', async () => {
      estates.seed(makeEstate());
      resolver.getAgentForRoute.mockResolvedValue({
        agentId: 2,
        assignmentId: 11,
        type: 'COVER',
        covering: true,
      });
      const result = await service.createException(dto, officer);
      expect(result.agent).toBe('W. Gunaratne');
      expect(notifier.notifyAgent).toHaveBeenCalledWith(2, expect.anything());
    });

    it('still logs the entry as Unassigned when nobody covers the route', async () => {
      estates.seed(makeEstate());
      const result = await service.createException(dto, officer);
      expect(result.agent).toBe('Unassigned');
      expect(notifier.notifyAgent).not.toHaveBeenCalled();
    });

    it('rejects an unknown or inactive estate and one with no route', async () => {
      await expect(service.createException(dto, officer)).rejects.toThrow(
        NotFoundException,
      );
      estates.seed(makeEstate({ status: 'inactive' }));
      await expect(service.createException(dto, officer)).rejects.toThrow(
        BadRequestException,
      );
      estates.seed(makeEstate({ status: 'active' }));
      links.seed(link({ routeId: null }));
      await expect(service.createException(dto, officer)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('read-time agent resolution', () => {
    it('shows the route’s CURRENT agent on uncollected records, the stamped agent once collected', async () => {
      resolver.getAgentForRoute.mockResolvedValue({
        agentId: 2,
        assignmentId: 11,
        type: 'COVER',
        covering: true,
      });
      repo.seed(
        makeRecord({
          id: 'P-1',
          routeId: 5,
          status: 'approved',
          agentName: 'R. Senanayake',
        }),
      );
      repo.seed(
        makeRecord({
          id: 'C-1',
          routeId: 5,
          status: 'collected',
          agentName: 'R. Senanayake',
        }),
      );
      const all = await service.findAll(1);
      expect(all.find((r) => r.id === 'P-1')?.agent).toBe('W. Gunaratne');
      expect(all.find((r) => r.id === 'C-1')?.agent).toBe('R. Senanayake');
    });

    it('leaves self-delivered records alone', async () => {
      resolver.getAgentForRoute.mockResolvedValue({
        agentId: 2,
        assignmentId: 11,
        type: 'COVER',
        covering: true,
      });
      repo.seed(
        makeRecord({
          id: 'S-1',
          routeId: 5,
          status: 'approved',
          agentName: 'Self-delivered',
        }),
      );
      expect((await service.findById('S-1', 1)).agent).toBe('Self-delivered');
    });
  });

  describe('grade lines — total = Σ lines (grading itself lives in grading.service.spec.ts)', () => {
    it('is Ungraded (estate weight shown) until lines exist', async () => {
      repo.seed(makeRecord({ status: 'collected', weightKg: '150.00' }));
      const r = await service.findById('GV-2026-0001', 1);
      expect(r.graded).toBe(false);
      expect(r.weightKg).toBe(150);
      expect(r.estateWeightKg).toBe(150);
      expect(r.gradingState).toBeUndefined();
    });

    it('weightSummary / gradedTotalKg are the single source of the total', () => {
      const rec = makeRecord({
        weightKg: '999.00',
        gradeLines: [line('super', '32.00'), line('normal', '12.50')],
      });
      expect(gradedTotalKg(rec)).toBe(44.5);
      expect(weightSummary(rec).weightKg).toBe(44.5);
      expect(weightSummary(rec).estateWeightKg).toBe(999);
      expect(weightSummary(makeRecord({ weightKg: '80.00' })).weightKg).toBe(
        80,
      );
    });
  });

  describe('grading state is surfaced on every record', () => {
    it('open inside the window, locked after it, settled once paid; legacy confirmed rows are locked', async () => {
      const future = new Date(Date.now() + 10 * 60_000);
      const past = new Date(Date.now() - 10 * 60_000);
      repo.seed(makeRecord({ id: 'O', status: 'confirmed', lockedAt: future }));
      repo.seed(makeRecord({ id: 'L', status: 'confirmed', lockedAt: past }));
      repo.seed(
        makeRecord({
          id: 'S',
          status: 'confirmed',
          lockedAt: past,
          settlementId: 'SET-1',
        }),
      );
      repo.seed(makeRecord({ id: 'G', status: 'confirmed', lockedAt: null }));
      const all = await service.findAll(1);
      const state = (id: string) => all.find((r) => r.id === id)?.gradingState;
      expect(state('O')).toBe('open');
      expect(state('L')).toBe('locked');
      expect(state('S')).toBe('settled');
      expect(state('G')).toBe('locked');
      expect(all.find((r) => r.id === 'S')?.settlementId).toBe('SET-1');
    });
  });

  describe('references made before the letters-and-digits rule', () => {
    it.each([
      'AE(-2026-12345',
      'GV-2026-0421',
      'EADV(-2026-0001',
      'හ(-2026-04821',
    ])('“%s” still opens as it is', async (id) => {
      repo.seed(makeRecord({ id }));
      expect((await service.findById(id, 1)).id).toBe(id);
      expect((await service.findAll(1)).map((r) => r.id)).toContain(id);
    });
  });

  describe('not found', () => {
    it('rejects an unknown id', async () => {
      await expect(service.findById('NOPE', 1)).rejects.toThrow();
    });
  });

  describe('another factory (F2)', () => {
    beforeEach(() => {
      repo.seed(makeRecord({ id: 'A-1', factoryId: 1 }));
      repo.seed(makeRecord({ id: 'B-1', factoryId: 2 }));
    });

    it('lists only the caller’s factory', async () => {
      expect((await service.findAll(1)).map((r) => r.id)).toEqual(['A-1']);
      expect((await service.findAll(2)).map((r) => r.id)).toEqual(['B-1']);
    });

    it('answers another factory’s record with 404, like a missing one', async () => {
      await expect(service.findById('A-1', 2)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('refuses to edit another factory’s record (404) and writes nothing', async () => {
      await expect(
        service.update(
          'A-1',
          { weightKg: 999, date: '2026-07-21' },
          otherOfficer,
        ),
      ).rejects.toThrow(NotFoundException);
      expect(repo.store.get('A-1')?.weightKg).toBe('150.00');
    });

    it('refuses an exception entry for an estate the factory has no approved link with (404)', async () => {
      estates.seed(makeEstate());
      const dto: CreateExceptionDto = {
        estateId: 1,
        reportedWeight: 175,
        date: '2026-07-21',
        reason: 'Phone-arranged pickup.',
      };
      await expect(service.createException(dto, otherOfficer)).rejects.toThrow(
        NotFoundException,
      );
      links.seed(link({ id: 2, factoryId: 2, status: 'suspended' }));
      await expect(service.createException(dto, otherOfficer)).rejects.toThrow(
        NotFoundException,
      );
      expect(repo.store.size).toBe(2);
      expect(notifier.notifyAgent).not.toHaveBeenCalled();
    });

    it('stamps a new exception entry with the caller’s factory and that factory’s route', async () => {
      estates.seed(makeEstate({ routeId: 5 }));
      links.seed(link({ id: 2, factoryId: 2, routeId: 9 }));
      const result = await service.createException(
        {
          estateId: 1,
          reportedWeight: 175,
          date: '2026-07-21',
          reason: 'Phone-arranged pickup.',
        },
        otherOfficer,
      );
      const saved = repo.store.get(result.id);
      expect(saved?.factoryId).toBe(2);
      expect(saved?.routeId).toBe(9);
      expect(saved?.routeName).toBe('Route 9');
      expect(resolver.getAgentForRoute).toHaveBeenCalledWith(9, '2026-07-21');
    });

    it('refuses a login with no factory (403)', async () => {
      await expect(
        service.update(
          'A-1',
          { weightKg: 1, date: '2026-07-21' },
          { name: 'x', role: 'Officer', sub: 1 },
        ),
      ).rejects.toThrow("Your login isn't linked to a factory.");
    });
  });
});
