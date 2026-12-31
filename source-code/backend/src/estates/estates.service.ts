import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, Repository } from 'typeorm';
import { lockPeople } from '../common/money-locks';
import {
  advanceLimitError,
  estateAdvanceLimit,
  estateSelfIssueCheck,
  rs,
  selfIssueError,
  type AdvanceLimitVerdict,
  type SelfIssueCheck,
} from '../advances/advance-limits';
import { AuditService } from '../audit/audit.service';
import { remainingOf as estateRemainingOf } from './estate-advance-balance';
import { actorFactoryId } from '../auth/session-check';
import { EstateMembershipService } from './estate-membership.service';
import type { RegisterOwnedEstateDto } from './dto/register-owned-estate.dto';
import { TransportStatusService } from './transport-status.service';
import type { AppRole } from '../auth/role-map';
import { UsersService } from '../users/users.service';
import { CollectionRecordEntity } from '../collections/collection-record.entity';
import { SettlementAdjustmentEntity } from '../collections/settlement-adjustment.entity';
import { keyToLabel } from '../reports/reports-map';
import {
  addMonths,
  monthsForInstallment,
  planError,
  planText,
} from '../advances/installments';
import { localDate } from '../dispatch/dispatch-map';
import { EstateAdvanceSettingsService } from './estate-advance-settings.service';
import { EstateAdvanceRecoveryEntity } from './estate-advance-recovery.entity';
import { EstateAdvanceEntity } from './estate-advance.entity';
import { EstateDocumentEntity } from './estate-document.entity';
import { visibleDocuments } from './estate-documents';
import {
  formatEstateId,
  parseEstateId,
  toAppAdvanceStatus,
  toAppEstateStatus,
  type PublicAdvance,
  type PublicEstate,
  type PublicSettlement,
  settlementGross,
  settlementToPublic,
} from './estate-map';
import { EstateOwnerEntity } from './estate-owner.entity';
import { EstateEntity } from './estate.entity';
import { CreateEstateDto } from './dto/create-estate.dto';
import { IssueAdvanceDto } from './dto/issue-advance.dto';
import { UpdateEstateDto } from './dto/update-estate.dto';
import { RouteEntity } from './route.entity';
import { pinChangeDetail, pinLabel, requestedPin } from './estate-location';
import { nextStopOrder } from '../route-management/route-stops';
import { SettlementEntity } from './settlement.entity';
import {
  transportLines,
  type TransportSettlementFacts,
} from './settlement-transport';
import { type PublicTransportLine } from '../admin/transport-rules';

/** The transport line a generated settlement carries in its own columns. */
function generatedTransportLine(s: SettlementEntity): PublicTransportLine {
  return {
    status: s.transportStatus ?? 'not_configured',
    charge: Number(s.transportCharge ?? 0),
    carriedIn: Number(s.transportCarriedIn ?? 0),
    taken: Number(s.transportCost),
    carriedOut: Number(s.transportCarriedOut ?? 0),
    versionId: s.transportVersionId,
    versionMonth:
      (s.calculation as { transport?: { versionMonth?: string | null } })
        ?.transport?.versionMonth ?? null,
    frozen: s.status === 'processed',
  };
}

export interface Actor {
  name: string;
  role: AppRole;
  /** users.id — for the no-self-approval check on reschedules */
  sub?: number;
  /** the portal user's NIC (factory_employees), for the no-self-issue check */
  nic?: string | null;
  /** the portal user's factory, from the session check (never from the token) */
  factoryId?: number;
}

@Injectable()
export class EstatesService {
  constructor(
    @InjectRepository(EstateEntity)
    private readonly estateRepo: Repository<EstateEntity>,
    @InjectRepository(EstateOwnerEntity)
    private readonly ownerRepo: Repository<EstateOwnerEntity>,
    @InjectRepository(EstateDocumentEntity)
    private readonly documentRepo: Repository<EstateDocumentEntity>,
    @InjectRepository(EstateAdvanceEntity)
    private readonly advanceRepo: Repository<EstateAdvanceEntity>,
    @InjectRepository(SettlementEntity)
    private readonly settlementRepo: Repository<SettlementEntity>,
    @InjectRepository(RouteEntity)
    private readonly routeRepo: Repository<RouteEntity>,
    @InjectRepository(CollectionRecordEntity)
    private readonly collectionRepo: Repository<CollectionRecordEntity>,
    @InjectRepository(SettlementAdjustmentEntity)
    private readonly adjustmentRepo: Repository<SettlementAdjustmentEntity>,
    @InjectRepository(EstateAdvanceRecoveryEntity)
    private readonly recoveryRepo: Repository<EstateAdvanceRecoveryEntity>,
    private readonly usersService: UsersService,
    private readonly audit: AuditService,
    private readonly advanceSettings: EstateAdvanceSettingsService,
    private readonly transport: TransportStatusService,
    private readonly memberships: EstateMembershipService,
  ) {}

  /** Every estate, with the documents the caller's factory may see (`visibleDocuments`). */
  async findAll(factoryId: number): Promise<PublicEstate[]> {
    const estates = await this.estateRepo.find({ order: { name: 'ASC' } });
    return this.toPublicMany(estates, factoryId);
  }

  async findById(id: string, factoryId: number): Promise<PublicEstate> {
    const estate = await this.findEntity(id);
    return this.toPublicOne(estate, factoryId);
  }

  /**
   * EST-02 — Administrator only. Route is system-assigned, never submitted by the caller: one of
   * the Administrator's OWN factory's routes, and the estate is an approved supplier of that factory
   * at once (Multi-Factory-Addendum §4: the factory registering it has taken it on).
   */
  async create(dto: CreateEstateDto, actor: Actor): Promise<PublicEstate> {
    const factoryId = actorFactoryId(actor);
    // checked before anything is written
    const pin = requestedPin(dto) ?? { lat: null, lng: null };
    const ownerUser = await this.usersService.createUser(
      dto.contact,
      'estate_owner',
      dto.ownerName,
    );
    let owner = await this.ownerRepo.findOne({
      where: { userId: ownerUser.id },
    });
    if (owner) {
      owner.name = dto.ownerName;
      owner.nic = dto.nic;
      owner.contact = dto.contact;
      owner.email = dto.email ?? null;
    } else {
      owner = this.ownerRepo.create({
        userId: ownerUser.id,
        name: dto.ownerName,
        nic: dto.nic,
        contact: dto.contact,
        email: dto.email ?? null,
      });
    }
    owner = await this.ownerRepo.save(owner);

    const route = await this.assignRoute(factoryId);
    const now = new Date();

    const estate = this.estateRepo.create({
      ownerId: owner.id,
      name: dto.estateName,
      location: dto.location,
      address: dto.address,
      lat: pin.lat,
      lng: pin.lng,
      routeId: route.id,
      routeName: route.name,
      routeStopOrder: await nextStopOrder(this.estateRepo, route.id),
      selfDelivery: dto.selfDelivery,
      status: 'active',
      ytdDeliveriesKg: '0',
      bankName: dto.bank || null,
      bankBranch: dto.branch || null,
      bankAccount: dto.account || null,
      paymentMethod: dto.paymentMethod ?? 'bank',
      lastUpdatedBy: actor.name,
      lastUpdatedOn: now,
    });

    const saved = await this.estateRepo.save(estate);
    const supplierNo = await this.memberships.linkOnRegistration(
      saved,
      factoryId,
      actor,
      now,
    );
    await this.audit.record(actor, {
      action: 'Registered estate',
      module: 'Estate Owner',
      record: formatEstateId(saved.id),
      recordHref: `/estates/${formatEstateId(saved.id)}`,
      details: `${dto.estateName} — ${dto.ownerName} · supplier ${supplierNo}${pinLabel(pin) ? ' · map location set' : ''}`,
    });
    return this.toPublicOne(saved, actorFactoryId(actor));
  }

  /** EST-04 — same fields as EST-02. Route stays read-only regardless of what's sent (it changes on the Routes page). */
  async update(
    id: string,
    dto: UpdateEstateDto,
    actor: Actor,
  ): Promise<PublicEstate> {
    const estate = await this.findEntity(id);
    // checked before anything is written; neither value sent keeps the saved pin
    const before = { lat: estate.lat, lng: estate.lng };
    const pin = requestedPin(dto) ?? before;

    const owner = await this.ownerRepo.findOne({
      where: { id: estate.ownerId },
    });
    if (owner) {
      owner.name = dto.ownerName;
      owner.nic = dto.nic;
      owner.contact = dto.contact;
      owner.email = dto.email ?? null;
      await this.ownerRepo.save(owner);
    }

    estate.name = dto.estateName;
    estate.location = dto.location;
    estate.address = dto.address;
    estate.lat = pin.lat;
    estate.lng = pin.lng;
    estate.selfDelivery = dto.selfDelivery;
    estate.bankName = dto.bank || null;
    estate.bankBranch = dto.branch || null;
    estate.bankAccount = dto.account || null;
    estate.paymentMethod = dto.paymentMethod ?? estate.paymentMethod;
    estate.lastUpdatedBy = actor.name;
    estate.lastUpdatedOn = new Date();

    const saved = await this.estateRepo.save(estate);
    const pinDetail = pinChangeDetail(before, pin);
    await this.audit.record(actor, {
      action: 'Updated estate details',
      module: 'Estate Owner',
      record: formatEstateId(saved.id),
      recordHref: `/estates/${formatEstateId(saved.id)}`,
      ...(pinDetail ? { details: pinDetail } : {}),
    });
    return this.toPublicOne(saved, actorFactoryId(actor));
  }

  /**
   * Administrator only (portal: `estateOwners: 'approve'`). The estate's approved link with the
   * Administrator's factory becomes suspended (Multi-Factory-Addendum §4).
   */
  async deactivate(id: string, actor: Actor): Promise<PublicEstate> {
    const factoryId = actorFactoryId(actor);
    const estate = await this.findEntity(id);
    const now = new Date();
    estate.status = 'inactive';
    estate.lastUpdatedBy = actor.name;
    estate.lastUpdatedOn = now;
    const saved = await this.estateRepo.save(estate);
    // its link with this factory is suspended: listed, but no collections or new requests
    const suspended = await this.memberships.suspendForInactiveEstate(
      saved.id,
      factoryId,
      actor,
      now,
    );
    await this.audit.record(actor, {
      action: 'Deactivated estate',
      module: 'Estate Owner',
      record: formatEstateId(saved.id),
      recordHref: `/estates/${formatEstateId(saved.id)}`,
      ...(suspended ? { details: 'Supplier link suspended' } : {}),
    });
    return this.toPublicOne(saved, actorFactoryId(actor));
  }

  /**
   * EST-06 — money moves immediately; deducted by settlements per the repayment plan
   * (Estate-Owner-Advances-Addendum §4): one deduction (default) or one installment a period,
   * from `startMonth` (default: next calendar month). Never to an inactive estate.
   */
  /**
   * Issuing an estate advance IS the decision (there is no approval step), so this is the whole
   * check, with today's numbers: nobody issues to an estate they own, then Active, one open
   * advance per estate and the maximum (advances/advance-limits.ts). The issue form shows the same
   * answer before submitting (GET /estates/:id/advance-context).
   *
   * Only the caller's factory's advances count towards the limit: an advance another factory
   * gave the same estate is that factory's money and is recovered from its own settlements.
   * The issue passes its transaction's `m` so the advances are read under the estate's lock.
   */
  async advanceIssueCheck(
    formattedId: string,
    actor: Actor,
    amountRs?: number,
    m?: EntityManager,
  ): Promise<{
    estate: EstateEntity;
    limit: AdvanceLimitVerdict;
    selfIssue: SelfIssueCheck;
  }> {
    const factoryId = actorFactoryId(actor);
    const estate = await this.findEntity(formattedId, m);
    const advanceRepo = m
      ? m.getRepository(EstateAdvanceEntity)
      : this.advanceRepo;
    const recoveryRepo = m
      ? m.getRepository(EstateAdvanceRecoveryEntity)
      : this.recoveryRepo;
    const [owner, advances, recoveries, settings] = await Promise.all([
      this.ownerRepo.findOne({ where: { id: estate.ownerId } }),
      advanceRepo.find({ where: { estateId: estate.id, factoryId } }),
      recoveryRepo.find(),
      this.advanceSettings.get(factoryId),
    ]);
    const open = advances
      .filter((a) => a.estateId === estate.id && a.factoryId === factoryId)
      .sort((a, b) => b.dateIssued.localeCompare(a.dateIssued))
      .map((a) => ({
        id: a.id,
        pending: false,
        remainingRs: estateRemainingOf(a, recoveries),
      }))
      .filter((a) => a.remainingRs > 0);
    return {
      estate,
      limit: estateAdvanceLimit(
        {
          estateName: estate.name,
          active: estate.status === 'active',
          open,
          amountRs,
        },
        settings,
      ),
      selfIssue: estateSelfIssueCheck(
        { userId: owner?.userId ?? null, nic: owner?.nic ?? null },
        actor,
      ),
    };
  }

  async issueAdvance(
    dto: IssueAdvanceDto,
    actor: Actor,
  ): Promise<PublicAdvance> {
    // only to an estate this factory works with: any other is 404, the same as a missing one,
    // before anything is read for the limit or written
    const factoryId = actorFactoryId(actor);
    const linked = await this.memberships.linkedEstateIds(factoryId);
    if (!linked.has(parseEstateId(dto.estateId))) {
      throw new NotFoundException(`No estate "${dto.estateId}".`);
    }
    // One transaction, the estate's lock first (common/money-locks.ts): two issues at the same
    // moment wait for each other, so the second sees the first's advance when it checks the
    // limit. The audit row is the last write; if it fails, nothing is issued.
    const saved = await this.advanceRepo.manager.transaction(async (m) => {
      await lockPeople(m, { estateIds: [parseEstateId(dto.estateId)] });
      const { estate, limit, selfIssue } = await this.advanceIssueCheck(
        dto.estateId,
        actor,
        dto.amount,
        m,
      );
      if (selfIssue.blocked) throw selfIssueError();
      if (!limit.ok) throw advanceLimitError(limit);
      const { maxInstallmentMonths } =
        await this.advanceSettings.get(factoryId);
      const installment = dto.installmentAmount ?? dto.amount;
      const error = planError(dto.amount, installment, maxInstallmentMonths);
      if (error) throw new BadRequestException(error);
      const thisMonth = localDate(new Date()).slice(0, 7);
      const startKey = dto.startMonth ?? addMonths(thisMonth, 1);
      if (startKey < thisMonth) {
        throw new BadRequestException(
          'The repayment can’t start in a month that has already passed.',
        );
      }
      const plan = {
        installment,
        months: monthsForInstallment(dto.amount, installment),
        startPeriod: keyToLabel(startKey),
      };

      const advanceRepo = m.getRepository(EstateAdvanceEntity);
      const row = await advanceRepo.save(
        advanceRepo.create({
          id: this.generateAdvanceId(),
          factoryId,
          estateId: estate.id,
          estateName: estate.name,
          amount: String(dto.amount),
          reason: dto.reason,
          dateIssued: new Date().toISOString().slice(0, 10),
          issuedBy: actor.name,
          status: 'pending_deduction',
          installmentAmount: String(plan.installment),
          installmentMonths: plan.months,
          startPeriod: plan.startPeriod,
        }),
      );
      await this.audit.recordOrThrow(
        actor,
        {
          action: `Issued advance Rs. ${dto.amount}`,
          module: 'Estate Owner',
          record: row.id,
          recordHref: `/estates/${formatEstateId(estate.id)}`,
          details: [
            `${estate.name} — ${dto.reason} — ${planText(plan)}`,
            `within the limit ${rs(limit.limitRs ?? 0)}`,
            ...(selfIssue.identityChecked
              ? []
              : ['identity check by NIC couldn’t run (a NIC is missing)']),
          ].join(' — '),
        },
        m,
      );
      return row;
    });
    return this.toPublicAdvance(saved);
  }

  /** One factory's settlements: its rows, the corrections on its deliveries, its delivery counts. */
  async listSettlements(factoryId: number): Promise<PublicSettlement[]> {
    const settlements = await this.settlementRepo.find({
      where: { factoryId },
      order: { period: 'DESC' },
    });
    const deliveries = await this.collectionRepo.find({
      where: { status: 'confirmed', factoryId },
    });
    const ownDeliveries = new Set(deliveries.map((d) => d.id));
    // A pending settlement previews the corrections it WILL carry; a processed one shows
    // what it carried (stored on the row).
    const pending = (await this.adjustmentRepo.find()).filter(
      (a) => a.status === 'pending' && ownDeliveries.has(a.deliveryId),
    );
    const adjustmentOf = (s: SettlementEntity) =>
      s.status === 'pending'
        ? pending
            .filter((a) => a.estateId === s.estateId)
            .reduce((sum, a) => sum + Number(a.amountRs), 0)
        : Number(s.adjustmentAmount ?? 0);
    // Administration-Addendum §4: a pending settlement's transport is worked out live from the
    // version covering its month; a processed one shows what was frozen.
    const missingBank = new Set(
      settlements.filter((s) => s.missingBank).map((s) => s.id),
    );
    const generated = new Set(
      settlements.filter((s) => s.calculation != null).map((s) => s.id),
    );
    const lines = transportLines(
      settlements.map((s) => this.transportFacts(s, adjustmentOf(s))),
      await this.transport.versions(factoryId),
      await this.deliveryCounter(deliveries),
      (s) =>
        s.status === 'pending' &&
        !missingBank.has(s.id) &&
        !generated.has(s.id),
    );
    return settlements.map((s) => {
      const out = settlementToPublic(s);
      // a generated settlement carries its own calculation (Settlement-Addendum)
      if (s.calculation != null) {
        out.transport = generatedTransportLine(s);
        return out;
      }
      if (s.status === 'legacy') return out;
      const line = lines.get(s.id) ?? null;
      out.transport = line;
      if (s.status === 'pending') {
        out.adjustment = adjustmentOf(s);
        if (line) out.transportCost = line.taken;
      }
      return out;
    });
  }

  /** The settlement facts the transport walk needs. */
  private transportFacts(
    s: SettlementEntity,
    adjustment: number,
  ): TransportSettlementFacts {
    return {
      id: s.id,
      estateId: s.estateId,
      period: s.period,
      status: s.status,
      selfDelivery: s.selfDelivery,
      gross: settlementGross(s),
      adjustment,
      others: Number(s.fertilizerDeduction) + Number(s.advanceDeduction),
      transportStatus: s.transportStatus ?? null,
      transportCharge: s.transportCharge ?? null,
      transportVersionId: s.transportVersionId ?? null,
      transportCarriedIn: s.transportCarriedIn ?? 0,
      transportCarriedOut: s.transportCarriedOut ?? 0,
      transportCost: s.transportCost,
    };
  }

  /** Confirmed deliveries per (estate, 'YYYY-MM') — the ones a settlement pays for. */
  private async deliveryCounter(
    deliveries?: CollectionRecordEntity[],
  ): Promise<(estateId: number, month: string) => number> {
    const rows =
      deliveries ??
      (await this.collectionRepo.find({ where: { status: 'confirmed' } }));
    const counts = new Map<string, number>();
    for (const d of rows) {
      if (d.estateId == null) continue;
      const k = `${d.estateId}|${String(d.collectionDate).slice(0, 7)}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return (estateId, month) => counts.get(`${estateId}|${month}`) ?? 0;
  }

  private async findEntity(
    formattedId: string,
    m?: EntityManager,
  ): Promise<EstateEntity> {
    const id = parseEstateId(formattedId);
    const repo = m ? m.getRepository(EstateEntity) : this.estateRepo;
    const estate = Number.isNaN(id)
      ? null
      : await repo.findOne({ where: { id } });
    if (!estate) {
      throw new NotFoundException(`No estate "${formattedId}".`);
    }
    return estate;
  }

  /**
   * The owner app's "add estate". No route and no factory: the estate gets a route only when a
   * factory approves its request to join (Multi-Factory-Addendum §4).
   */
  async registerForOwner(userId: number, dto: RegisterOwnedEstateDto) {
    const owner = await this.ownerRepo.findOneBy({ userId });
    if (!owner) throw new NotFoundException('Estate owner profile not found.');
    const saved = await this.estateRepo.save(
      this.estateRepo.create({
        ownerId: owner.id,
        name: dto.name.trim(),
        address: dto.address.trim(),
        location: dto.address.trim(),
        areaAcres: String(dto.areaAcres),
        routeId: null,
        routeName: null,
        paymentMethod: 'cash',
        lastUpdatedBy: owner.name,
        lastUpdatedOn: new Date(),
      }),
    );
    return { id: saved.id, name: saved.name, location: saved.location };
  }

  /**
   * System route assignment (EST-02: "auto-assigned by the system", never
   * manually picked). No geo data exists to route by location yet, so this
   * picks the least-loaded route of the given factory - deterministic and keeps routes balanced.
   */
  private async assignRoute(factoryId: number): Promise<RouteEntity> {
    // Archived routes take no new estates (Routes-Addendum).
    const routes = (await this.routeRepo.find({ where: { factoryId } })).filter(
      (r) => r.status !== 'archived',
    );
    if (routes.length === 0) {
      throw new NotFoundException(
        'No collection routes are configured — cannot register an estate yet.',
      );
    }
    const estates = await this.estateRepo.find();
    const counts = new Map<number, number>();
    for (const e of estates) {
      if (e.routeId !== null) {
        counts.set(e.routeId, (counts.get(e.routeId) ?? 0) + 1);
      }
    }
    return routes.reduce((least, r) =>
      (counts.get(r.id) ?? 0) < (counts.get(least.id) ?? 0) ? r : least,
    );
  }

  private async toPublicMany(
    estates: EstateEntity[],
    factoryId: number,
  ): Promise<PublicEstate[]> {
    const owners = await this.ownerRepo.find();
    const documents = visibleDocuments(
      await this.documentRepo.find(),
      factoryId,
    );
    return estates.map((e) =>
      this.toPublic(
        e,
        owners.find((o) => o.id === e.ownerId),
        documents.filter((d) => d.estateId === e.id),
      ),
    );
  }

  private async toPublicOne(
    estate: EstateEntity,
    factoryId: number,
  ): Promise<PublicEstate> {
    const owners = await this.ownerRepo.find();
    const documents = visibleDocuments(
      await this.documentRepo.find({ where: { estateId: estate.id } }),
      factoryId,
    );
    return this.toPublic(
      estate,
      owners.find((o) => o.id === estate.ownerId),
      documents.filter((d) => d.estateId === estate.id),
    );
  }

  private toPublic(
    estate: EstateEntity,
    owner: EstateOwnerEntity | undefined,
    documents: EstateDocumentEntity[],
  ): PublicEstate {
    return {
      id: formatEstateId(estate.id),
      estateName: estate.name,
      ownerName: owner?.name ?? 'Unknown',
      nic: owner?.nic ?? '',
      contact: owner?.contact ?? '',
      email: owner?.email ?? undefined,
      location: estate.location,
      address: estate.address ?? '',
      route: estate.routeName ?? '',
      routeId: estate.routeId,
      lat: estate.lat !== null ? Number(estate.lat) : null,
      lng: estate.lng !== null ? Number(estate.lng) : null,
      selfDelivery: estate.selfDelivery,
      status: toAppEstateStatus(estate.status),
      ytdDeliveriesKg: Number(estate.ytdDeliveriesKg),
      bank: {
        bank: estate.bankName ?? '',
        branch: estate.bankBranch ?? '',
        account: estate.bankAccount ?? '',
      },
      paymentMethod: estate.paymentMethod ?? 'bank',
      documents: documents.map((d) => ({
        name: d.name,
        uploadedOn: d.uploadedOn,
      })),
      lastUpdatedBy: estate.lastUpdatedBy ?? undefined,
      lastUpdatedOn: estate.lastUpdatedOn
        ? estate.lastUpdatedOn.toISOString()
        : undefined,
    };
  }

  toPublicAdvance(entity: EstateAdvanceEntity): PublicAdvance {
    return {
      id: entity.id,
      estateId: formatEstateId(entity.estateId),
      estateName: entity.estateName,
      amount: Number(entity.amount),
      reason: entity.reason,
      dateIssued: entity.dateIssued,
      issuedBy: entity.issuedBy,
      status: toAppAdvanceStatus(entity.status),
    };
  }

  /** e.g. 'EADV-2026-4821' — business key in the fixture's style, not a DB serial. */
  private generateAdvanceId(): string {
    const year = new Date().getFullYear();
    const suffix =
      `${Date.now()}`.slice(-4) + String(Math.floor(Math.random() * 10));
    return `EADV-${year}-${suffix}`;
  }
}
