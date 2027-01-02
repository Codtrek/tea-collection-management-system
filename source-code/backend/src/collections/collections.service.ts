import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { freeBusinessId } from '../common/business-id';
import { pastDateError } from '../common/input-rules';
import { Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { AppRole } from '../auth/role-map';
import { actorFactoryId } from '../auth/session-check';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { CollectionRecordEntity } from './collection-record.entity';
import { AgentDirectoryService } from '../dispatch/agent-directory.service';
import { DispatchNotifier } from '../dispatch/dispatch-notifier.service';
import { RouteResolverService } from '../dispatch/route-resolver.service';
import { EstateEntity } from '../estates/estate.entity';
import { formatEstateId } from '../estates/estate-map';
import {
  gradingState,
  toAppStatus,
  weightSummary,
  type DbStatus,
  type PublicCollection,
} from './collection-map';
import { CreateExceptionDto } from './dto/create-exception.dto';
import { UpdateCollectionDto } from './dto/update-collection.dto';

export interface Actor {
  name: string;
  role: AppRole;
  /** users.id — attributes a mismatch complaint / audit row to a person */
  sub?: number | null;
  /** The signed-in user's factory, from the session (never the request): every read and write is limited to it. */
  factoryId?: number;
}

/** Statuses where the agent is still "whoever the route resolves to" — not yet stamped. */
const NOT_YET_COLLECTED = new Set<DbStatus>([
  'submitted',
  'approved',
  'agent_assigned',
  'pending_agent_confirmation',
]);

@Injectable()
export class CollectionsService {
  constructor(
    @InjectRepository(CollectionRecordEntity)
    private readonly repo: Repository<CollectionRecordEntity>,
    private readonly audit: AuditService,
    private readonly resolver: RouteResolverService,
    private readonly directory: AgentDirectoryService,
    private readonly notifier: DispatchNotifier,
    @InjectRepository(EstateEntity)
    private readonly estateRepo: Repository<EstateEntity>,
    @InjectRepository(EstateMembershipEntity)
    private readonly links: Repository<EstateMembershipEntity>,
  ) {}

  /** This factory's records only. */
  async findAll(factoryId: number): Promise<PublicCollection[]> {
    const records = await this.repo.find({
      where: { factoryId },
      order: { collectionDate: 'DESC' },
    });
    const agents = await this.resolvedAgents(records);
    return records.map((r) => this.toPublic(r, agents));
  }

  async findById(id: string, factoryId: number): Promise<PublicCollection> {
    const record = await this.findEntity(id, factoryId);
    return this.toPublic(record, await this.resolvedAgents([record]));
  }

  /**
   * For records not yet collected, the agent shown is whoever the ROUTE resolves to for
   * that date (cover wins) — resolved at read time, so a cover starting or ending moves
   * the request with no rewrite. Once collected, the stamped agent is the truth.
   */
  private async resolvedAgents(
    records: CollectionRecordEntity[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const pairs = new Map<string, { routeId: number; date: string }>();
    for (const r of records) {
      if (
        r.routeId !== null &&
        NOT_YET_COLLECTED.has(r.status) &&
        r.agentName !== 'Self-delivered'
      ) {
        pairs.set(`${r.routeId}|${r.collectionDate}`, {
          routeId: r.routeId,
          date: r.collectionDate,
        });
      }
    }
    if (pairs.size === 0) return out;
    const names = await this.directory.names();
    for (const [key, { routeId, date }] of pairs) {
      const res = await this.resolver.getAgentForRoute(routeId, date);
      const name = res ? names.get(res.agentId) : undefined;
      if (name) out.set(key, name);
    }
    return out;
  }

  /** COL-04. Confirmed records are locked (§7.1) — grading changes go through the OPEN window or a correction request. */
  async update(
    id: string,
    dto: UpdateCollectionDto,
    actor: Actor,
  ): Promise<PublicCollection> {
    const record = await this.findEntity(id, actorFactoryId(actor));

    if (record.status === 'confirmed') {
      throw new ConflictException(
        'This record is confirmed and locked. To change the graded weights, request a correction instead of editing it directly.',
      );
    }

    // a changed date must be one that could have happened; an unchanged old one still saves
    if (dto.date !== record.collectionDate) {
      const wrongDate = pastDateError(dto.date, 'Date');
      if (wrongDate) throw new BadRequestException(wrongDate);
    }
    record.weightKg = String(dto.weightKg);
    record.collectionDate = dto.date;
    record.lastUpdatedBy = actor.name;
    record.lastUpdatedOn = new Date();

    const saved = await this.repo.save(record);
    await this.audit.record(actor, {
      action: 'Edited collection record',
      module: 'Collection',
      record: saved.id,
      recordHref: `/collections/${saved.id}`,
    });
    return this.toPublic(saved);
  }

  /**
   * COL-02 — provisional exception entry, estate-first. Never sets an authoritative
   * weight (§7.1): the agent confirms actual weight on mobile. The caller picks only the
   * estate; the route comes from the estate and today's agent from the route resolver
   * (a cover agent when one is active), who is then notified.
   *
   * Only for an estate this factory works with: an estate with no approved link to the caller's
   * factory is answered as unknown (404). The route is the one this factory gave the estate.
   */
  async createException(
    dto: CreateExceptionDto,
    actor: Actor,
  ): Promise<PublicCollection> {
    const factoryId = actorFactoryId(actor);
    const link = await this.links.findOne({
      where: { estateId: dto.estateId, factoryId, status: 'approved' },
    });
    const estate = link
      ? await this.estateRepo.findOne({ where: { id: dto.estateId } })
      : null;
    if (!link || !estate) {
      throw new NotFoundException(`No estate ${dto.estateId}.`);
    }
    if (estate.status !== 'active') {
      throw new BadRequestException(
        `${estate.name} is inactive — exception entries are only for active estates.`,
      );
    }
    const routeId = link.routeId;
    if (routeId === null) {
      throw new BadRequestException(
        `${estate.name} has no route assigned yet.`,
      );
    }
    const routeName =
      routeId === estate.routeId && estate.routeName
        ? estate.routeName
        : `Route ${routeId}`;

    const resolved = estate.selfDelivery
      ? null
      : await this.resolver.getAgentForRoute(routeId, dto.date);
    const agentName = estate.selfDelivery
      ? 'Self-delivered'
      : resolved
        ? ((await this.directory.names()).get(resolved.agentId) ?? 'Unassigned')
        : 'Unassigned';

    const now = new Date();
    const record = this.repo.create({
      estateId: estate.id,
      estateRef: formatEstateId(estate.id),
      estateName: estate.name,
      routeId,
      routeName,
      factoryId,
      weightKg: String(dto.reportedWeight),
      status: 'pending_agent_confirmation',
      collectionDate: dto.date,
      // agent_id is stamped when the agent actually collects; until then the route decides
      agentId: null,
      agentName,
      photos: [],
      gradeLines: [],
      timeline: [
        {
          status: 'Pending Agent Confirmation',
          timestamp: now.toISOString(),
          by: actor.name,
        },
      ],
      provisional: { reportedBy: actor.name, reason: dto.reason },
      mismatch: null,
      lastUpdatedBy: actor.name,
      lastUpdatedOn: now,
    });

    // the reference is picked and the row saved under one lock (common/business-id.ts)
    const saved = await this.repo.manager.transaction(async (m) => {
      record.id = await freeBusinessId(
        m,
        CollectionRecordEntity,
        this.idPrefix(estate.name, dto.date),
      );
      return m.getRepository(CollectionRecordEntity).save(record);
    });
    await this.audit.record(actor, {
      action: 'Logged provisional collection entry',
      module: 'Collection',
      record: saved.id,
      recordHref: `/collections/${saved.id}`,
      details: `${estate.name} — ${dto.reason}${resolved?.covering ? ' (routed to cover agent)' : ''}`,
    });

    if (resolved) {
      await this.notifier.notifyAgent(resolved.agentId, {
        type: 'exception_request',
        title: `Confirm a pickup: ${estate.name}`,
        body: `${actor.name} logged ~${dto.reportedWeight} kg for ${estate.name} on ${dto.date}. Please confirm the actual weight.`,
        referenceType: 'tea_collection_records',
      });
    }
    return this.toPublic(
      saved,
      new Map([[`${saved.routeId}|${saved.collectionDate}`, agentName]]),
    );
  }

  /** The record in this factory, or 404: another factory's record answers like a missing one. */
  private async findEntity(
    id: string,
    factoryId: number,
  ): Promise<CollectionRecordEntity> {
    const record = await this.repo.findOne({ where: { id, factoryId } });
    if (!record) {
      throw new NotFoundException(`No collection record "${id}".`);
    }
    return record;
  }

  private toPublic(
    entity: CollectionRecordEntity,
    resolvedAgents: Map<string, string> = new Map(),
  ): PublicCollection {
    const resolved =
      entity.routeId !== null && NOT_YET_COLLECTED.has(entity.status)
        ? resolvedAgents.get(`${entity.routeId}|${entity.collectionDate}`)
        : undefined;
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
      agent: resolved ?? entity.agentName,
      photos: entity.photos ?? [],
      timeline: entity.timeline ?? [],
      mismatch: entity.mismatch ?? undefined,
      provisional: entity.provisional ?? undefined,
      lastUpdatedBy: entity.lastUpdatedBy ?? undefined,
      lastUpdatedOn: entity.lastUpdatedOn
        ? entity.lastUpdatedOn.toISOString()
        : undefined,
      gradingState: gradingState(entity) ?? undefined,
      lockedAt: entity.lockedAt ? entity.lockedAt.toISOString() : undefined,
      settlementId: entity.settlementId ?? undefined,
    };
  }

  /**
   * e.g. 'GV-2026' for 'GV-2026-04821': the estate's initials and the collection year.
   * The same rule as the portal's avatar initials (admin lib/format.ts): bracketed parts
   * such as "(demo)" are left out and only letters and digits count, in any script
   * (Sinhala and Tamil too). A name with none of them gets 'EXC'. Existing ids are
   * never rewritten: records are looked up by the exact stored id.
   */
  private idPrefix(estateName: string, date: string): string {
    const initials = estateName
      .replace(/\([^)]*\)/g, ' ')
      .split(/\s+/)
      .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
      .filter(Boolean)
      // first code point, so a character outside the BMP is never cut in half
      .map((w) => Array.from(w)[0])
      .join('')
      .toUpperCase();
    const prefix = Array.from(initials).slice(0, 3).join('') || 'EXC';
    const year = date.slice(0, 4) || String(new Date().getFullYear());
    return `${prefix}-${year}`;
  }
}
