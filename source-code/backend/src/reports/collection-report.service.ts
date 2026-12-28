import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, Repository } from 'typeorm';
import { CollectionRecordEntity } from '../collections/collection-record.entity';
import { CollectionSettingsService } from '../collections/collection-settings.service';
import { localDate } from '../dispatch/dispatch-map';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { EstateEntity } from '../estates/estate.entity';
import {
  buildCollectionReport,
  monthOf,
  resolvePeriod,
  toFact,
  type CollectionReport,
  type DateRange,
  type Grade,
  type GroupBy,
  type PeriodInput,
} from './collection-report-rules';

export interface CollectionReportQuery extends PeriodInput {
  routeId?: number;
  agentId?: number;
  estateId?: number;
  grade?: Grade;
  includeDemo?: boolean;
  groupBy?: GroupBy;
}

const GROUPS: GroupBy[] = ['estate', 'route', 'agent', 'day'];

/**
 * RPT-01 — loads the deliveries a report needs (the period, the previous period and the same
 * period last year) and hands them to `buildCollectionReport`, which owns every rule. The page,
 * its totals and the CSV export all read this one response.
 *
 * Every figure is one factory's: its deliveries, and the estates it works with (an approved or
 * suspended supplier link) for "N of M active estates" and the estate picker.
 */
@Injectable()
export class CollectionReportService {
  constructor(
    @InjectRepository(CollectionRecordEntity)
    private readonly records: Repository<CollectionRecordEntity>,
    @InjectRepository(EstateEntity)
    private readonly estates: Repository<EstateEntity>,
    private readonly settings: CollectionSettingsService,
    @InjectRepository(EstateMembershipEntity)
    private readonly memberships: Repository<EstateMembershipEntity>,
  ) {}

  async report(
    q: CollectionReportQuery,
    factoryId: number,
    now: Date = new Date(),
  ): Promise<CollectionReport> {
    const today = localDate(now);
    const period = resolvePeriod(q, today);
    const [
      demo,
      current,
      previous,
      lastYear,
      estates,
      cfg,
      monthsWithData,
      picks,
    ] = await Promise.all([
      this.demoIds(),
      this.load(period, factoryId),
      this.load(period.previous, factoryId),
      this.load(period.lastYear, factoryId),
      this.linkedEstates(factoryId),
      this.settings.get(factoryId),
      this.monthsWithData(factoryId),
      this.pickers(factoryId),
    ]);
    const facts = (rows: CollectionRecordEntity[]) =>
      rows.map((r) => toFact(r, demo.records.has(r.id)));
    return buildCollectionReport({
      today,
      period,
      groupBy: q.groupBy && GROUPS.includes(q.groupBy) ? q.groupBy : 'estate',
      filters: {
        routeId: q.routeId,
        agentId: q.agentId,
        estateId: q.estateId,
        grade: q.grade,
        includeDemo: q.includeDemo !== false,
      },
      tolerancePct: cfg.mismatchTolerancePct,
      current: facts(current),
      previous: facts(previous),
      lastYear: facts(lastYear),
      activeEstates: estates
        .filter((e) => e.status === 'active')
        .map((e) => ({
          id: e.id,
          name: e.name,
          routeId: e.routeId,
          routeName: e.routeName,
          demo: demo.estates.has(e.id),
        })),
      monthsWithData: monthsWithData.filter((m) => m <= monthOf(today)),
      options: {
        ...picks,
        estates: estates.map((e) => ({
          id: e.id,
          name: e.name,
          routeName: e.routeName,
          demo: demo.estates.has(e.id),
        })),
      },
    });
  }

  /** One factory's deliveries dated in the range (with grade lines). Shared with the Leaf Purchase report. */
  load(r: DateRange, factoryId: number): Promise<CollectionRecordEntity[]> {
    return this.records.find({
      where: { collectionDate: Between(r.from, r.to), factoryId },
    });
  }

  /** The estates a factory works with (approved or suspended link), by name. */
  async linkedEstates(factoryId: number): Promise<EstateEntity[]> {
    const links = await this.memberships.find({
      where: { factoryId, status: In(['approved', 'suspended']) },
    });
    if (links.length === 0) return [];
    return this.estates.find({
      where: { id: In(links.map((l) => l.estateId)) },
      order: { name: 'ASC' },
    });
  }

  /** Routes and agents that have delivered this factory's leaf — the filter pickers (latest name wins). */
  async pickers(factoryId: number): Promise<{
    routes: { id: number; name: string }[];
    agents: { id: number; name: string }[];
  }> {
    const pick = (col: 'route' | 'agent') =>
      this.records.manager.query<{ id: number; name: string }[]>(
        `SELECT id, name FROM (
           SELECT DISTINCT ON (${col}_id) ${col}_id AS id, ${col}_name AS name
             FROM tea_collection_records
            WHERE ${col}_id IS NOT NULL AND status IN ('collected', 'confirmed')
              AND factory_id = $1
            ORDER BY ${col}_id, collection_date DESC
         ) x ORDER BY name`,
        [factoryId],
      );
    const [routes, agents] = await Promise.all([pick('route'), pick('agent')]);
    return { routes, agents };
  }

  /** Months that have any of this factory's delivered leaf, newest first — the month picker's options. */
  async monthsWithData(factoryId: number): Promise<string[]> {
    const rows = await this.records.manager.query<{ month: string }[]>(
      `SELECT DISTINCT to_char(collection_date, 'YYYY-MM') AS month
         FROM tea_collection_records
        WHERE status IN ('collected', 'confirmed') AND factory_id = $1
        ORDER BY 1 DESC`,
      [factoryId],
    );
    return rows.map((r) => r.month);
  }

  /**
   * Rows the local demo seed created (its `demo_seed_rows` registry). The table only exists where
   * the demo seed has run, so elsewhere nothing is demo.
   */
  async demoIds(): Promise<{
    records: Set<string>;
    estates: Set<number>;
  }> {
    const empty = { records: new Set<string>(), estates: new Set<number>() };
    const [{ t }] = await this.records.manager.query<{ t: string | null }[]>(
      `SELECT to_regclass('public.demo_seed_rows') AS t`,
    );
    if (!t) return empty;
    const rows = await this.records.manager.query<
      { table_name: string; id: string }[]
    >(
      `SELECT table_name, row_key->>'id' AS id
         FROM demo_seed_rows
        WHERE table_name IN ('tea_collection_records', 'estates')`,
    );
    for (const r of rows) {
      if (r.table_name === 'estates') empty.estates.add(Number(r.id));
      else empty.records.add(r.id);
    }
    return empty;
  }
}
