import { Injectable, NotFoundException } from '@nestjs/common';
import { revenueTrendOf } from './estate-revenue-trend';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AuditLogEntity } from '../audit/audit-log.entity';
import { CollectionRecordEntity } from '../collections/collection-record.entity';
import {
  gradeKg,
  toAppStatus,
  weightSummary,
  type PublicCollection,
} from '../collections/collection-map';
import { FertilizerBatchEntity } from '../fertilizer/fertilizer-batch.entity';
import {
  estateAdvanceOutstanding,
  remainingOf,
} from './estate-advance-balance';
import { EstateAdvanceRecoveryEntity } from './estate-advance-recovery.entity';
import { fertilizerOutstanding } from '../fertilizer/fertilizer-balance';
import { FertilizerChargeEntity } from '../fertilizer/fertilizer-charge.entity';
import {
  formatBatchId,
  formatChargeId,
  formatRequestId,
} from '../fertilizer/fertilizer-map';
import { FertilizerPaymentEntity } from '../fertilizer/fertilizer-payment.entity';
import { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';
import { StockMovementEntity } from '../fertilizer/stock-movement.entity';
import { EstateAdvanceEntity } from './estate-advance.entity';
import {
  formatEstateId,
  parseEstateId,
  settlementGross,
  settlementNet,
  toAppAdvanceStatus,
  toAppEstateStatus,
  toAppSettlementStatus,
  type PublicAdvance,
  type PublicSettlement,
} from './estate-map';
import type {
  EstateAnalytics,
  EstateDirectoryRow,
  EstateFertilizerRecord,
  EstateLifetimeMetrics,
  PaginatedResult,
  TimelineEntry,
  TimelinePage,
} from './estate-lifetime-map';
import { EstateDocumentEntity } from './estate-document.entity';
import { EstateMembershipEntity } from './estate-membership.entity';
import { EstateEntity } from './estate.entity';
import { visibleDocuments } from './estate-documents';
import { EstateOwnerEntity } from './estate-owner.entity';
import { SettlementEntity } from './settlement.entity';
import { factorySees } from '../fertilizer/fertilizer-owner-step';

/** Mirrors `CollectionsService.toPublic` — kept local since that mapper is private to its own module. */
function toPublicCollection(entity: CollectionRecordEntity): PublicCollection {
  return {
    id: entity.id,
    estateId:
      entity.estateRef ??
      (entity.estateId !== null ? String(entity.estateId) : ''),
    estateName: entity.estateName,
    route: entity.routeName,
    ...weightSummary(entity),
    status: toAppStatus(entity.status),
    date: entity.collectionDate,
    agent: entity.agentName,
    photos: entity.photos ?? [],
    timeline: entity.timeline ?? [],
    mismatch: entity.mismatch ?? undefined,
    provisional: entity.provisional ?? undefined,
    lastUpdatedBy: entity.lastUpdatedBy ?? undefined,
    lastUpdatedOn: entity.lastUpdatedOn
      ? entity.lastUpdatedOn.toISOString()
      : undefined,
  };
}

/** Mirrors `EstatesService.toPublicSettlement`. */
function toPublicSettlement(entity: SettlementEntity): PublicSettlement {
  return {
    id: entity.id,
    estateId: formatEstateId(entity.estateId),
    estateName: entity.estateName,
    period: entity.period,
    superKg: Number(entity.superKg),
    normalKg: Number(entity.normalKg),
    superRate: Number(entity.superRate),
    normalRate: Number(entity.normalRate),
    transportCost: Number(entity.transportCost),
    fertilizerDeduction: Number(entity.fertilizerDeduction),
    advanceDeduction: Number(entity.advanceDeduction),
    adjustment: Number(entity.adjustmentAmount ?? 0),
    ...(entity.grossAmount != null
      ? { grossAmount: Number(entity.grossAmount) }
      : {}),
    status: toAppSettlementStatus(entity.status),
    selfDelivery: entity.selfDelivery,
    missingBank: entity.missingBank || undefined,
    processedBy: entity.processedBy ?? undefined,
    processedOn: entity.processedOn
      ? entity.processedOn.toISOString()
      : undefined,
  };
}

/** Mirrors `EstatesService.toPublicAdvance`. */
function toPublicAdvance(entity: EstateAdvanceEntity): PublicAdvance {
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

export interface DateRangeQuery {
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function inRange(date: string, from?: string, to?: string): boolean {
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

function monthsBetween(from: Date, to: Date): number {
  return Math.max(
    0,
    (to.getFullYear() - from.getFullYear()) * 12 +
      (to.getMonth() - from.getMonth()),
  );
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

@Injectable()
export class EstateLifetimeService {
  constructor(
    @InjectRepository(EstateEntity)
    private readonly estateRepo: Repository<EstateEntity>,
    @InjectRepository(EstateOwnerEntity)
    private readonly ownerRepo: Repository<EstateOwnerEntity>,
    @InjectRepository(EstateDocumentEntity)
    private readonly documentRepo: Repository<EstateDocumentEntity>,
    @InjectRepository(CollectionRecordEntity)
    private readonly collectionRepo: Repository<CollectionRecordEntity>,
    @InjectRepository(SettlementEntity)
    private readonly settlementRepo: Repository<SettlementEntity>,
    @InjectRepository(EstateAdvanceEntity)
    private readonly advanceRepo: Repository<EstateAdvanceEntity>,
    @InjectRepository(FertilizerRequestEntity)
    private readonly requestRepo: Repository<FertilizerRequestEntity>,
    @InjectRepository(FertilizerChargeEntity)
    private readonly chargeRepo: Repository<FertilizerChargeEntity>,
    // Read-only lookups for resolving a Fertilizer timeline entry's
    // `recordHref` — batchId comes from the dispatch's stock_movements row,
    // item name from the batch it drew from.
    @InjectRepository(StockMovementEntity)
    private readonly movementRepo: Repository<StockMovementEntity>,
    @InjectRepository(FertilizerBatchEntity)
    private readonly batchRepo: Repository<FertilizerBatchEntity>,
    @InjectRepository(AuditLogEntity)
    private readonly auditRepo: Repository<AuditLogEntity>,
    // Cash / bank fertilizer payments — part of the shared outstanding figure.
    @InjectRepository(FertilizerPaymentEntity)
    private readonly paymentRepo: Repository<FertilizerPaymentEntity>,
    // Estate advance repayments — the advance half of Outstanding (estate-advance-balance.ts).
    @InjectRepository(EstateAdvanceRecoveryEntity)
    private readonly recoveryRepo: Repository<EstateAdvanceRecoveryEntity>,
    // The factory's suppliers: the "factory average" divides by these, not every estate.
    @InjectRepository(EstateMembershipEntity)
    private readonly membershipRepo: Repository<EstateMembershipEntity>,
  ) {}

  // ── §3 — the shared lifetime selector ───────────────────────────
  // Every figure the portal's Lifetime Summary strip shows comes from here —
  // no component ever sums a table. Deliveries count Confirmed records only
  // (same rule RPT-01 uses); earnings count processed settlements only,
  // as gross revenue (same rule + figure RPT-02 uses as "totalRevenue").

  async lifetime(
    formattedId: string,
    factoryId: number,
  ): Promise<EstateLifetimeMetrics> {
    const estate = await this.findEstate(formattedId);
    const now = new Date();

    const [confirmed, processed, advances, requests, charges, payments] =
      await Promise.all([
        this.collectionRepo.find({
          where: { estateId: estate.id, status: 'confirmed', factoryId },
        }),
        this.settlementRepo.find({
          where: { estateId: estate.id, status: 'processed', factoryId },
        }),
        this.advanceRepo.find({ where: { estateId: estate.id, factoryId } }),
        // a request still waiting for the estate's owner isn't the factory's yet (#222)
        this.requestRepo
          .find({ where: { estateId: estate.id, factoryId } })
          .then((rs) => rs.filter(factorySees)),
        this.chargeRepo.find({ where: { estateId: estate.id, factoryId } }),
        this.paymentRepo.find({ where: { estateId: estate.id, factoryId } }),
      ]);

    const deliveredKg = confirmed.reduce(
      (s, c) => s + weightSummary(c).weightKg,
      0,
    );
    const superKg = confirmed.reduce((s, c) => s + gradeKg(c, 'super'), 0);
    const normalKg = deliveredKg - superKg;

    const earnedRs = processed.reduce((s, r) => s + settlementGross(r), 0);

    const fertilizerRs = charges.reduce((s, c) => s + Number(c.totalCharge), 0);
    const advancesRs = advances.reduce((s, a) => s + Number(a.amount), 0);
    // what's still owed on them — the shared estate-advance balance rule
    const advanceRecoveries = await this.recoveryRepo.find();
    const openAdvances = advances.filter(
      (a) => remainingOf(a, advanceRecoveries) > 0,
    );
    const advanceOwed = openAdvances.reduce(
      (s, a) => s + remainingOf(a, advanceRecoveries),
      0,
    );

    // The one fertilizer-balance rule (charges − settlement recoveries − cash/bank payments).
    const outstandingCharges = charges.filter((c) => !c.settlementId);
    const fertilizerUndeductedRs = fertilizerOutstanding(
      charges,
      payments,
    ).outstandingRs;

    const lastSettlement = [...processed].sort((a, b) =>
      (b.processedOn?.toISOString() ?? '').localeCompare(
        a.processedOn?.toISOString() ?? '',
      ),
    )[0];
    const lastSettlementRs = lastSettlement
      ? settlementNet(lastSettlement)
      : null;

    const { deliveredVsAvgPct, qualityVsAvgPct } =
      await this.compareToFactoryAverage(estate.id, factoryId);

    // Dispute rollup (addendum §11 item 33) — this codebase has no dispute
    // *resolution* tracking (`mismatch` is a flag with no resolved state, and
    // the unused `complaints` table was never modeled), so `resolved` is
    // honestly 0 rather than fabricated; every flagged record counts as open.
    const disputeCount = confirmed.filter((c) => c.mismatch !== null).length;

    const registeredOn = estate.registeredOn;

    return {
      memberSince: registeredOn,
      tenureMonths: monthsBetween(new Date(registeredOn), now),
      lifetime: {
        deliveredKg: round1(deliveredKg),
        earnedRs: Math.round(earnedRs),
        fertilizerRs: Math.round(fertilizerRs),
        fertilizerOrders: requests.length,
        gradeSuperPct:
          deliveredKg > 0 ? round1((superKg / deliveredKg) * 100) : 0,
        gradeNormalPct:
          deliveredKg > 0 ? round1((normalKg / deliveredKg) * 100) : 0,
        advancesRs: Math.round(advancesRs),
      },
      outstanding: {
        fertilizerUndeductedRs: Math.round(fertilizerUndeductedRs),
        undeductedDispatchCount: outstandingCharges.length,
        advancesRs: Math.round(advanceOwed),
        openAdvanceCount: openAdvances.length,
        lastSettlementRs:
          lastSettlementRs !== null ? Math.round(lastSettlementRs) : null,
        lastSettlementDate: lastSettlement?.processedOn
          ? lastSettlement.processedOn.toISOString()
          : null,
      },
      comparison: { deliveredVsAvgPct, qualityVsAvgPct },
      disputes: {
        total: disputeCount,
        resolved: 0,
        open: disputeCount,
      },
      // Route reassignment doesn't exist in this system — route is
      // system-assigned at registration and never edited (addendum §11 item
      // 34) — so there is exactly one entry, spanning the whole tenure.
      routeHistory: [
        {
          route: estate.routeName ?? 'Unassigned',
          from: registeredOn,
          to: null,
        },
      ],
    };
  }

  // ── §5 — EST-10 unified timeline ────────────────────────────────

  async timeline(
    formattedId: string,
    factoryId: number,
    filters: {
      type?: string;
      from?: string;
      to?: string;
      page?: number;
      limit?: number;
    },
  ): Promise<TimelinePage> {
    const estate = await this.findEstate(formattedId);
    const page = Math.max(0, filters.page ?? 0);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 25));

    const [
      collections,
      settlements,
      advances,
      chargesWithMovement,
      movements,
      requests,
      batches,
      auditEntries,
    ] = await Promise.all([
      this.collectionRepo.find({ where: { estateId: estate.id, factoryId } }),
      this.settlementRepo.find({ where: { estateId: estate.id, factoryId } }),
      this.advanceRepo.find({ where: { estateId: estate.id, factoryId } }),
      this.chargeRepo.find({ where: { estateId: estate.id, factoryId } }),
      // Same estate scope a charge's stock_movement carries — resolves a
      // Fertilizer entry's recordHref without querying per charge.
      this.movementRepo.find({ where: { estateId: estate.id, factoryId } }),
      // a request still waiting for the estate's owner isn't the factory's yet (#222)
      this.requestRepo
        .find({ where: { estateId: estate.id, factoryId } })
        .then((rs) => rs.filter(factorySees)),
      this.batchRepo.find({ where: { factoryId } }),
      this.auditRepo.find({ where: { module: 'Estate Owner', factoryId } }),
    ]);
    const movementById = new Map(movements.map((m) => [m.id, m]));
    const requestById = new Map(requests.map((r) => [r.id, r]));
    const batchById = new Map(batches.map((b) => [b.id, b]));
    const estateRecord = formatEstateId(estate.id);

    const entries: TimelineEntry[] = [];

    for (const c of collections) {
      entries.push({
        id: `col-${c.id}`,
        type: 'Delivery',
        date: new Date(c.collectionDate).toISOString(),
        description: `Delivery ${c.id} — ${weightSummary(c).weightKg} kg${
          weightSummary(c).graded
            ? ` ${weightSummary(c)
                .gradeLines.map((l) => l.grade)
                .join(' + ')}`
            : ' (Ungraded)'
        }`,
        recordHref: `/collections/${c.id}`,
      });
    }

    for (const s of settlements) {
      if (s.status !== 'processed') continue;
      const net = settlementNet(s);
      entries.push({
        id: `set-${s.id}`,
        type: 'Settlement',
        date: s.processedOn
          ? s.processedOn.toISOString()
          : s.createdAt.toISOString(),
        description: `Settlement processed — Rs. ${Math.round(net).toLocaleString()} net`,
        value: Math.round(net),
        recordHref: '/estates/settlements',
      });
    }

    for (const a of advances) {
      entries.push({
        id: `adv-${a.id}`,
        type: 'Advance',
        date: new Date(a.dateIssued).toISOString(),
        description: `Advance issued — Rs. ${Number(a.amount).toLocaleString()}`,
        value: Number(a.amount),
        recordHref: '/estates/advances',
      });
    }

    for (const c of chargesWithMovement) {
      // recordHref — was a hardcoded '/fertilizer' constant (the factory-wide
      // inventory list), then briefly pointed at the request/batch pages
      // (factory-side, and every one of an estate's ad-hoc historical
      // dispatches shares one placeholder batch, so all their links landed on
      // the *same* page). Points at this estate's own Fertilizer tab instead,
      // with the charge highlighted — `EstateDetailPage` reads `?record=` and
      // forces `showAll` so a multi-year-old charge is actually on screen
      // (the tab defaults to the last 90 days like the other paginated tabs).
      // A route-stop delivery (Fertilizer-Delivery-Addendum) has no stock movement of its
      // own — its item comes from the request.
      const movement =
        c.stockMovementId !== null
          ? movementById.get(c.stockMovementId)
          : undefined;
      const batch = movement ? batchById.get(movement.batchId) : undefined;
      const viaRequest = c.fertilizerRequestId
        ? requestById.get(c.fertilizerRequestId)
        : undefined;
      const itemLabel = batch
        ? `${batch.item} dispatched`
        : viaRequest
          ? `${viaRequest.item} delivered`
          : 'Dispatched';

      entries.push({
        id: `fert-${c.id}`,
        type: 'Fertilizer',
        date: c.calculatedAt.toISOString(),
        description: `${itemLabel} — ${Number(c.quantityKg)} kg — Rs. ${Math.round(Number(c.totalCharge)).toLocaleString()}${c.settlementId ? ' (deducted)' : ' (deducted at next settlement)'}`,
        value: Math.round(Number(c.totalCharge)),
        recordHref: `/estates/${estateRecord}?tab=fertilizer&record=${formatChargeId(c.id)}`,
      });
    }

    for (const log of auditEntries) {
      if (log.record !== estateRecord) continue;
      entries.push({
        id: `aud-${log.id}`,
        type: 'Account',
        date: log.createdAt.toISOString(),
        description: log.action + (log.details ? ` · ${log.details}` : ''),
        recordHref: '/estates',
      });
    }

    // Newest first, with Registration as the origin — always the final entry
    // of the very last page, never mixed into date-sort (it predates every
    // date-stamped record and is synthetic, not a stored row).
    entries.sort((a, b) => b.date.localeCompare(a.date));

    const filtered = entries.filter(
      (e) =>
        (!filters.type || e.type === filters.type) &&
        inRange(e.date, filters.from, filters.to),
    );

    const registrationEntry: TimelineEntry = {
      id: 'registered',
      type: 'Registered',
      date: new Date(estate.registeredOn).toISOString(),
      description: `Registered — ${MONTHS[new Date(estate.registeredOn).getMonth()]} ${new Date(estate.registeredOn).getFullYear()}`,
    };
    // Only surfaced when no type filter excludes it and it falls in range —
    // matches every other entry's filtering, and only appears once, on the
    // last page (it's the true end of the feed, not a repeatable event).
    const includeRegistration =
      (!filters.type || filters.type === 'Registered') &&
      inRange(registrationEntry.date, filters.from, filters.to);

    const total = filtered.length + (includeRegistration ? 1 : 0);
    const start = page * limit;
    const pageRows = filtered.slice(start, start + limit);
    const remainingAfterPage = filtered.length - (start + pageRows.length);
    if (
      includeRegistration &&
      remainingAfterPage <= 0 &&
      pageRows.length < limit
    ) {
      pageRows.push(registrationEntry);
    }

    return {
      entries: pageRows,
      page,
      limit,
      total,
      hasMore: start + pageRows.length < total,
    };
  }

  // ── §9 — EST-09 pre-scoped analytics ────────────────────────────

  async analytics(
    formattedId: string,
    factoryId: number,
  ): Promise<EstateAnalytics> {
    const estate = await this.findEstate(formattedId);
    const confirmed = await this.collectionRepo.find({
      where: { estateId: estate.id, status: 'confirmed', factoryId },
    });

    const byMonth = new Map<string, number>();
    for (const c of confirmed) {
      const key = c.collectionDate.slice(0, 7);
      byMonth.set(key, (byMonth.get(key) ?? 0) + Number(c.weightKg));
    }
    const processed = await this.settlementRepo.find({
      where: { estateId: estate.id, status: 'processed', factoryId },
    });
    const revenueByPeriod = new Map<string, number>();
    for (const s of processed) {
      const gross = settlementGross(s);
      revenueByPeriod.set(
        s.period,
        (revenueByPeriod.get(s.period) ?? 0) + gross,
      );
    }
    // in date order, labelled with the year (the labels used to be sorted as text)
    const revenueTrend = revenueTrendOf(revenueByPeriod);

    const superKg = confirmed.reduce((s, c) => s + gradeKg(c, 'super'), 0);
    const totalKg = confirmed.reduce(
      (s, c) => s + weightSummary(c).weightKg,
      0,
    );
    const superPct = totalKg > 0 ? Math.round((superKg / totalKg) * 100) : 0;

    const { deliveredVsAvgPct, ownLast6MonthlyKg } =
      await this.compareToFactoryAverage(estate.id, factoryId);
    const monthCount = Math.max(1, byMonth.size);
    const avgMonthlyKg = round1(totalKg / monthCount);
    const factoryAvg = await this.factoryAverages(factoryId);

    return {
      estateId: formatEstateId(estate.id),
      estateName: estate.name,
      revenueTrend,
      gradeSplit: { superPct },
      avgMonthlyKg,
      last6MonthlyKg: ownLast6MonthlyKg,
      factoryAvgMonthlyKg: factoryAvg.avgMonthlyKg,
      factoryAvgSuperPct: factoryAvg.avgSuperPct,
      deliveredVsAvgPct,
    };
  }

  // ── EST-01 amended — the roster-wide directory ──────────────────
  // One grouped pass over the same tables `lifetime()` reads per-estate, so
  // the directory's figures always agree with EST-03's for the same estate.
  // Deliberately a separate endpoint from `GET /estates` (which four other
  // screens use for lightweight id+name lookups) — this one does real
  // aggregation and shouldn't slow those down.

  async directory(factoryId: number): Promise<EstateDirectoryRow[]> {
    const [
      estates,
      owners,
      confirmed,
      processed,
      charges,
      documents,
      payments,
      advances,
      recoveries,
    ] = await Promise.all([
      this.estateRepo.find(),
      this.ownerRepo.find(),
      this.collectionRepo.find({ where: { status: 'confirmed', factoryId } }),
      this.settlementRepo.find({ where: { status: 'processed', factoryId } }),
      this.chargeRepo.find({ where: { factoryId } }),
      this.documentRepo.find(),
      this.paymentRepo.find({ where: { factoryId } }),
      this.advanceRepo.find({ where: { factoryId } }),
      this.recoveryRepo.find(),
    ]);
    const advanceOwed = estateAdvanceOutstanding(advances, recoveries);

    const now = new Date();
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - 5); // this month + 5 back = 6 months
    const trendMonths = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(cutoff);
      d.setMonth(d.getMonth() + i);
      return d.toISOString().slice(0, 7); // 'YYYY-MM'
    });

    return estates.map((estate) => {
      const owner = owners.find((o) => o.id === estate.ownerId);
      const ownDeliveries = confirmed.filter((c) => c.estateId === estate.id);
      const ownSettlements = processed.filter((s) => s.estateId === estate.id);
      const ownCharges = charges.filter((c) => c.estateId === estate.id);

      const deliveredKg = ownDeliveries.reduce(
        (s, c) => s + weightSummary(c).weightKg,
        0,
      );
      const superKg = ownDeliveries.reduce(
        (s, c) => s + gradeKg(c, 'super'),
        0,
      );

      const earnedRs = ownSettlements.reduce(
        (s, r) => s + settlementGross(r),
        0,
      );

      const fertilizerRs = fertilizerOutstanding(
        ownCharges,
        payments.filter((p) => p.estateId === estate.id),
      ).outstandingRs;
      const advanceRs = advanceOwed.get(estate.id) ?? 0;

      const lastDelivery = [...ownDeliveries].sort((a, b) =>
        b.collectionDate.localeCompare(a.collectionDate),
      )[0];

      const lastSettlement = [...ownSettlements].sort((a, b) =>
        (b.processedOn?.toISOString() ?? '').localeCompare(
          a.processedOn?.toISOString() ?? '',
        ),
      )[0];
      const lastPaymentRs = lastSettlement
        ? Math.round(settlementNet(lastSettlement))
        : null;

      const qualityTrend = trendMonths.map((month) => {
        const monthDeliveries = ownDeliveries.filter(
          (c) => c.collectionDate.slice(0, 7) === month,
        );
        const monthKg = monthDeliveries.reduce(
          (s, c) => s + weightSummary(c).weightKg,
          0,
        );
        const monthSuperKg = monthDeliveries.reduce(
          (s, c) => s + gradeKg(c, 'super'),
          0,
        );
        return {
          month,
          superPct: monthKg > 0 ? round1((monthSuperKg / monthKg) * 100) : 0,
        };
      });

      return {
        id: formatEstateId(estate.id),
        estateName: estate.name,
        ownerName: owner?.name ?? 'Unknown',
        route: estate.routeName ?? '',
        status: toAppEstateStatus(estate.status),
        registeredOn: estate.registeredOn,
        tenureMonths: monthsBetween(new Date(estate.registeredOn), now),
        ytdDeliveriesKg: Number(estate.ytdDeliveriesKg),
        lastDeliveryDate: lastDelivery?.collectionDate ?? null,
        lastPaymentRs,
        lastPaymentDate: lastSettlement?.processedOn
          ? lastSettlement.processedOn.toISOString()
          : null,
        outstandingRs: Math.round(fertilizerRs) + Math.round(advanceRs),
        fertilizerOutstandingRs: Math.round(fertilizerRs),
        advanceOutstandingRs: Math.round(advanceRs),
        hasOutstanding: fertilizerRs > 0 || advanceRs > 0,
        lifetimeEarnedRs: Math.round(earnedRs),
        lifetimeDeliveredKg: round1(deliveredKg),
        superPct: deliveredKg > 0 ? round1((superKg / deliveredKg) * 100) : 0,
        qualityTrend,
        documentCount: visibleDocuments(documents, factoryId).filter(
          (d) => d.estateId === estate.id,
        ).length,
      };
    });
  }

  // ── Per-estate paginated lists (§7) ─────────────────────────────
  // Default window: last 90 days, server-side page size 25 — a long-tenured
  // estate's tab must load one page, not its whole multi-year history.
  // Entities map to the same Public* shapes the existing global list
  // endpoints already return, so the frontend's types.ts needs no new shape.

  async deliveries(
    formattedId: string,
    factoryId: number,
    q: DateRangeQuery,
  ): Promise<PaginatedResult<PublicCollection>> {
    const estate = await this.findEstate(formattedId);
    const all = await this.collectionRepo.find({
      where: { estateId: estate.id, factoryId },
    });
    const paged = this.paginate(all, q, (r) => r.collectionDate);
    return { ...paged, rows: paged.rows.map((r) => toPublicCollection(r)) };
  }

  async payments(
    formattedId: string,
    factoryId: number,
    q: DateRangeQuery,
  ): Promise<PaginatedResult<PublicSettlement>> {
    const estate = await this.findEstate(formattedId);
    const all = await this.settlementRepo.find({
      where: { estateId: estate.id, factoryId },
    });
    const paged = this.paginate(all, q, (r) =>
      r.processedOn
        ? r.processedOn.toISOString().slice(0, 10)
        : r.createdAt.toISOString().slice(0, 10),
    );
    return { ...paged, rows: paged.rows.map((r) => toPublicSettlement(r)) };
  }

  async advancesFor(
    formattedId: string,
    factoryId: number,
    q: DateRangeQuery,
  ): Promise<PaginatedResult<PublicAdvance>> {
    const estate = await this.findEstate(formattedId);
    const all = await this.advanceRepo.find({
      where: { estateId: estate.id, factoryId },
    });
    const paged = this.paginate(all, q, (r) => r.dateIssued);
    return { ...paged, rows: paged.rows.map((r) => toPublicAdvance(r)) };
  }

  /**
   * EST-03 amended — the Fertilizer tab, the destination the timeline's
   * Fertilizer entries' `recordHref` now points at. Same joins `timeline()`
   * builds (movement → batch, charge → request), scoped to one estate.
   */
  async fertilizerFor(
    formattedId: string,
    factoryId: number,
    q: DateRangeQuery,
  ): Promise<PaginatedResult<EstateFertilizerRecord>> {
    const estate = await this.findEstate(formattedId);
    const [charges, movements, requests, batches] = await Promise.all([
      this.chargeRepo.find({ where: { estateId: estate.id, factoryId } }),
      this.movementRepo.find({ where: { estateId: estate.id, factoryId } }),
      // a request still waiting for the estate's owner isn't the factory's yet (#222)
      this.requestRepo
        .find({ where: { estateId: estate.id, factoryId } })
        .then((rs) => rs.filter(factorySees)),
      this.batchRepo.find({ where: { factoryId } }),
    ]);
    const movementById = new Map(movements.map((m) => [m.id, m]));
    const requestById = new Map(requests.map((r) => [r.id, r]));
    const batchById = new Map(batches.map((b) => [b.id, b]));

    const paged = this.paginate(charges, q, (c) =>
      c.calculatedAt.toISOString().slice(0, 10),
    );
    return {
      ...paged,
      rows: paged.rows.map((c) => {
        const movement =
          c.stockMovementId !== null
            ? movementById.get(c.stockMovementId)
            : undefined;
        const batch = movement ? batchById.get(movement.batchId) : undefined;
        const linkedRequest = c.fertilizerRequestId
          ? requestById.get(c.fertilizerRequestId)
          : undefined;
        return {
          id: formatChargeId(c.id),
          date: c.calculatedAt.toISOString(),
          item: batch?.item ?? linkedRequest?.item ?? 'Unknown',
          quantityKg: Number(c.quantityKg),
          ratePerKg: Number(c.ratePerKg),
          totalCharge: Number(c.totalCharge),
          settlementId: c.settlementId,
          requestId: linkedRequest
            ? formatRequestId(linkedRequest.id, linkedRequest.createdAt)
            : null,
          batchId: batch ? formatBatchId(batch.id) : null,
          lotNumber: batch?.lotNumber ?? null,
        };
      }),
    };
  }

  // ── helpers ─────────────────────────────────────────────────────

  private paginate<T>(
    rows: T[],
    q: DateRangeQuery,
    dateOf: (row: T) => string,
  ): PaginatedResult<T> {
    const page = Math.max(0, q.page ?? 0);
    const limit = Math.min(100, Math.max(1, q.limit ?? 25));

    // Default window: last 90 days, unless an explicit range is given.
    const defaultFrom = new Date();
    defaultFrom.setDate(defaultFrom.getDate() - 90);
    const from =
      q.from ?? (q.to ? undefined : defaultFrom.toISOString().slice(0, 10));

    const filtered = rows
      .filter((r) => inRange(dateOf(r), from, q.to))
      .sort((a, b) => dateOf(b).localeCompare(dateOf(a)));

    const start = page * limit;
    return {
      rows: filtered.slice(start, start + limit),
      page,
      limit,
      total: filtered.length,
      hasMore: start + limit < filtered.length,
    };
  }

  /**
   * Trailing 6-month factory-wide average (delivered kg/month, Super%) —
   * the baseline every estate's comparison figure is measured against.
   * Deliberately a recent window, not full lifetime: "how is this estate
   * doing lately vs the factory" is more useful than dragging in 2019 data
   * for every comparison.
   */
  private async factoryAverages(factoryId: number): Promise<{
    avgMonthlyKg: number;
    avgSuperPct: number;
  }> {
    const estates = await this.membershipRepo.find({
      where: { factoryId, status: In(['approved', 'suspended']) },
    });
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - 6);
    const cutoffStr = cutoff.toISOString().slice(0, 10);

    const all = await this.collectionRepo.find({
      where: { status: 'confirmed', factoryId },
    });
    const recent = all.filter((c) => c.collectionDate >= cutoffStr);
    const totalKg = recent.reduce((s, c) => s + weightSummary(c).weightKg, 0);
    const superKg = recent.reduce((s, c) => s + gradeKg(c, 'super'), 0);

    const estateCount = Math.max(1, estates.length);
    return {
      avgMonthlyKg: round1(totalKg / estateCount / 6),
      avgSuperPct: totalKg > 0 ? round1((superKg / totalKg) * 100) : 0,
    };
  }

  private async compareToFactoryAverage(
    estateId: number,
    factoryId: number,
  ): Promise<{
    deliveredVsAvgPct: number | null;
    qualityVsAvgPct: number | null;
    /** the estate's own figure that is compared: last 6 months ÷ 6 */
    ownLast6MonthlyKg: number;
  }> {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - 6);
    const cutoffStr = cutoff.toISOString().slice(0, 10);

    const own = await this.collectionRepo.find({
      where: { estateId, status: 'confirmed', factoryId },
    });
    const recentOwn = own.filter((c) => c.collectionDate >= cutoffStr);
    const ownRecentKg = recentOwn.reduce(
      (s, c) => s + weightSummary(c).weightKg,
      0,
    );
    const ownMonthlyKg = round1(ownRecentKg / 6);
    const ownSuperKg = recentOwn.reduce((s, c) => s + gradeKg(c, 'super'), 0);
    const ownSuperPct = recentOwn.length
      ? round1((ownSuperKg / ownRecentKg) * 100)
      : null;

    const factoryAvg = await this.factoryAverages(factoryId);

    const deliveredVsAvgPct =
      factoryAvg.avgMonthlyKg > 0
        ? round1(
            ((ownMonthlyKg - factoryAvg.avgMonthlyKg) /
              factoryAvg.avgMonthlyKg) *
              100,
          )
        : null;
    const qualityVsAvgPct =
      ownSuperPct !== null && factoryAvg.avgSuperPct > 0
        ? round1(
            ((ownSuperPct - factoryAvg.avgSuperPct) / factoryAvg.avgSuperPct) *
              100,
          )
        : null;

    return {
      deliveredVsAvgPct,
      qualityVsAvgPct,
      ownLast6MonthlyKg: ownMonthlyKg,
    };
  }

  private async findEstate(formattedId: string): Promise<EstateEntity> {
    const id = parseEstateId(formattedId);
    const estate = Number.isNaN(id)
      ? null
      : await this.estateRepo.findOne({ where: { id } });
    if (!estate) {
      throw new NotFoundException(`No estate "${formattedId}".`);
    }
    return estate;
  }
}
