import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, In, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { actorFactoryId } from '../auth/session-check';
import type { AppRole } from '../auth/role-map';
import { DispatchAccessService } from '../dispatch/dispatch-access.service';
import { localDate } from '../dispatch/dispatch-map';
import { parseEstateId } from '../estates/estate-map';
import { EstateMembershipEntity } from '../estates/estate-membership.entity';
import { CreateBatchDto } from './dto/create-batch.dto';
import { RecordMovementDto } from './dto/record-movement.dto';
import { batchDatesError, movementInputError } from './stock-input-rules';
import { WriteOffDto } from './dto/write-off.dto';
import { FertilizerAllocationEntity } from './fertilizer-allocation.entity';
import { FertilizerBatchEntity } from './fertilizer-batch.entity';
import { FertilizerChargeEntity } from './fertilizer-charge.entity';
import {
  formatBatchId,
  formatMovementId,
  formatRequestId,
  parseBatchId,
  REGISTERED_BATCH_NOTE,
  type PublicBatch,
  type PublicExpiryAlertBatch,
  type PublicExpiryAlerts,
  type PublicItemPosition,
  type PublicMovement,
} from './fertilizer-map';
import { FertilizerRequestEntity } from './fertilizer-request.entity';
import {
  batchCover,
  expiryBucketOf,
  FertilizerPositionService,
  USE_FIRST_DAYS,
  type StockSnapshot,
} from './fertilizer-position.service';
import { isLive, round2 } from './fertilizer-stock-ledger.service';
import { StockMovementEntity } from './stock-movement.entity';
import { SupplyItemEntity } from './supply-item.entity';
import { findActiveItem } from './supply-item-rules';

export interface Actor {
  name: string;
  role: AppRole;
  /** the portal user's factory, from the session check (never from the token) */
  factoryId?: number;
}

@Injectable()
export class FertilizerService {
  constructor(
    @InjectRepository(FertilizerBatchEntity)
    private readonly batchRepo: Repository<FertilizerBatchEntity>,
    @InjectRepository(StockMovementEntity)
    private readonly movementRepo: Repository<StockMovementEntity>,
    @InjectRepository(FertilizerRequestEntity)
    private readonly requestRepo: Repository<FertilizerRequestEntity>,
    @InjectRepository(FertilizerChargeEntity)
    private readonly chargeRepo: Repository<FertilizerChargeEntity>,
    @InjectRepository(FertilizerAllocationEntity)
    private readonly allocationRepo: Repository<FertilizerAllocationEntity>,
    @InjectRepository(EstateMembershipEntity)
    private readonly membershipRepo: Repository<EstateMembershipEntity>,
    private readonly access: DispatchAccessService,
    private readonly audit: AuditService,
    private readonly stock: FertilizerPositionService,
    @InjectRepository(SupplyItemEntity)
    private readonly supplyItems: Repository<SupplyItemEntity>,
  ) {}

  // ── Batches ──────────────────────────────────────────────────────

  async listBatches(factoryId: number): Promise<PublicBatch[]> {
    const [batches, snap] = await Promise.all([
      this.batchRepo.find({ where: { factoryId }, order: { item: 'ASC' } }),
      this.stock.snapshot(factoryId),
    ]);
    return batches.map((b) => this.toPublicBatch(b, snap));
  }

  async getBatch(id: string, factoryId: number): Promise<PublicBatch> {
    const batch = await this.findBatch(id, factoryId);
    return this.toPublicBatch(batch, await this.stock.snapshot(factoryId));
  }

  /** FERT-01/03 — direct registration; also reached implicitly via an Incoming movement with no `batchId`. */
  async createBatch(dto: CreateBatchDto, actor: Actor): Promise<PublicBatch> {
    await this.assertCanWrite(actor);
    const dates = batchDatesError(dto.receivedDate, dto.expiryDate);
    if (dates) throw new BadRequestException(dates);
    const factoryId = actorFactoryId(actor);
    // The batch and its receipt are one record of stock coming in: the Incoming movement keeps
    // the starting kg, which the batch itself (current kg only) can't. No unit cost: this form
    // never asks for one, so finance and price costs treat it as stock with no cost on record.
    const batch = await this.batchRepo.manager.transaction(async (em) => {
      const saved = await this.saveNewBatch(dto, actor, factoryId, em);
      const movements = em.getRepository(StockMovementEntity);
      await movements.save(
        movements.create({
          batchId: saved.id,
          type: 'Incoming',
          quantityKg: String(dto.quantityKg),
          movementDate: dto.receivedDate,
          destination: null,
          linkedRequestId: null,
          supplier: dto.supplier ?? null,
          unitCost: null,
          notes: REGISTERED_BATCH_NOTE,
          recordedBy: actor.name,
          factoryId,
        }),
      );
      return saved;
    });
    await this.audit.record(actor, {
      action: 'Registered fertilizer batch',
      module: 'Fertilizer',
      record: formatBatchId(batch.id),
      recordHref: `/fertilizer/${formatBatchId(batch.id)}`,
      details: `${dto.item} — ${dto.quantityKg} kg`,
    });
    return this.toPublicBatch(batch, await this.stock.snapshot(factoryId));
  }

  /**
   * Expiry Alerts — three non-overlapping buckets on the factory calendar (expired with stock
   * left, live within 7 days, live within the expiring-soon window), each batch with what's
   * still allocated on it and, while usable, how many open requests it could fully cover.
   */
  async expiryAlerts(
    factoryId: number,
    now: Date = new Date(),
  ): Promise<PublicExpiryAlerts> {
    const snap = await this.stock.snapshot(factoryId, now);
    const createdAt = new Map(snap.requests.map((r) => [r.id, r.createdAt]));
    const summary: PublicExpiryAlerts['summary'] = {
      expired: { count: 0, kg: 0 },
      soon: { count: 0, kg: 0 },
      later: { count: 0, kg: 0 },
    };
    const rows: PublicExpiryAlertBatch[] = [];
    for (const b of [...snap.batches].sort(
      (x, y) => x.expiryDate.localeCompare(y.expiryDate) || x.id - y.id,
    )) {
      const bucket = expiryBucketOf(b, snap.today, snap.windowDays);
      if (!bucket) continue;
      summary[bucket].count += 1;
      summary[bucket].kg = round2(summary[bucket].kg + Number(b.quantityKg));
      rows.push({
        ...this.toPublicBatch(b, snap),
        bucket,
        allocatedTo: snap.active
          .filter((a) => a.batchId === b.id)
          .map((a) => ({
            requestId: formatRequestId(
              a.requestId,
              createdAt.get(a.requestId) ?? new Date(0),
            ),
            kg: Number(a.qtyKg),
          })),
        cover:
          bucket === 'expired'
            ? null
            : batchCover(
                Number(b.quantityKg),
                this.stock.openDemand(b.item, snap),
              ),
      });
    }
    return {
      today: snap.today,
      soonDays: USE_FIRST_DAYS,
      windowDays: snap.windowDays,
      summary,
      batches: rows,
    };
  }

  /**
   * Expiry Alerts / FERT-03 — take stock off the books that never went to anyone (expired,
   * damaged, other). Writes a Write-off movement and lowers the batch, so the batch drops out
   * of Expired and FERT-01's "kg expired" falls by the same amount. Stock still promised to a
   * request can't be written off: an expired batch with active allocations is refused until
   * those requests are moved to live stock; on a live batch only the free kg may go.
   */
  async writeOffBatch(
    id: string,
    dto: WriteOffDto,
    actor: Actor,
    now: Date = new Date(),
  ): Promise<PublicBatch> {
    await this.assertCanWrite(actor);
    const factoryId = actorFactoryId(actor);
    const batchId = parseBatchId(id);
    const today = localDate(now);
    const result = await this.batchRepo.manager.transaction(async (em) => {
      const batchRepo = em.getRepository(FertilizerBatchEntity);
      // another factory's batch is 404, like a missing one
      const [batch] = Number.isNaN(batchId)
        ? []
        : await batchRepo.find({
            where: { id: batchId, factoryId },
            lock: { mode: 'pessimistic_write' },
          });
      if (!batch) throw new NotFoundException(`No fertilizer batch "${id}".`);
      const remaining = Number(batch.quantityKg);
      if (remaining <= 0) {
        throw new ConflictException(`${id} has no stock left to write off.`);
      }
      const qty = round2(dto.quantityKg ?? remaining);
      if (qty > remaining) {
        throw new ConflictException(
          `Only ${remaining} kg is left in ${id} — write off at most that.`,
        );
      }
      const active = await em
        .getRepository(FertilizerAllocationEntity)
        .find({ where: { batchId: batch.id, state: 'active' } });
      const committed = round2(
        active.reduce((sum, a) => sum + Number(a.qtyKg), 0),
      );
      if (!isLive(batch, today) && active.length > 0) {
        const requests = await em
          .getRepository(FertilizerRequestEntity)
          .find({ where: { factoryId } });
        const list = active.map((a) => {
          const r = requests.find((x) => x.id === a.requestId);
          return {
            id: r ? formatRequestId(r.id, r.createdAt) : String(a.requestId),
            kg: Number(a.qtyKg),
          };
        });
        throw new ConflictException({
          message: `${committed} kg of ${id} is still allocated to ${list
            .map((r) => r.id)
            .join(
              ', ',
            )}. Move ${list.length === 1 ? 'that request' : 'those requests'} to live stock first.`,
          requests: list,
        });
      }
      if (qty > round2(remaining - committed)) {
        throw new ConflictException(
          `Only ${round2(remaining - committed)} kg of ${id} is free — the rest is committed to approved requests.`,
        );
      }
      batch.quantityKg = String(round2(remaining - qty));
      batch.lastUpdatedBy = actor.name;
      batch.lastUpdatedOn = now;
      await batchRepo.save(batch);
      const movementRepo = em.getRepository(StockMovementEntity);
      await movementRepo.save(
        movementRepo.create({
          batchId: batch.id,
          type: 'Write-off',
          writeOffReason: dto.reason,
          quantityKg: String(qty),
          movementDate: today,
          destination: null,
          estateId: null,
          linkedRequestId: null,
          supplier: null,
          notes: dto.note?.trim() || null,
          recordedBy: actor.name,
        }),
      );
      return { batch, qty };
    });
    await this.audit.record(actor, {
      action: 'Wrote off fertilizer batch stock',
      module: 'Fertilizer',
      record: formatBatchId(result.batch.id),
      recordHref: `/fertilizer/${formatBatchId(result.batch.id)}`,
      details: `${result.batch.item} — ${result.qty} kg (${dto.reason})${dto.note ? `: ${dto.note.trim()}` : ''}`,
    });
    return this.toPublicBatch(
      result.batch,
      await this.stock.snapshot(factoryId, now),
    );
  }

  // ── Positions (FERT-01 — the single source of stock arithmetic) ────

  /** Stock figures and status come from the one stock-position service (FERT-01, cards, alerts, requests). */
  listPositions(
    factoryId: number,
    now: Date = new Date(),
  ): Promise<PublicItemPosition[]> {
    return this.stock.listPositions(factoryId, now);
  }

  // ── Movements ────────────────────────────────────────────────────

  async listMovements(factoryId: number): Promise<PublicMovement[]> {
    const movements = await this.movementRepo.find({
      where: { factoryId },
      order: { createdAt: 'DESC' },
    });
    const requests = await this.requestRepo.find({ where: { factoryId } });
    return movements.map((m) =>
      this.toPublicMovement(
        m,
        m.linkedRequestId
          ? requests.find((r) => r.id === m.linkedRequestId)
          : undefined,
      ),
    );
  }

  /**
   * FERT-02/03 — Incoming restocks an existing batch or creates a new one
   * (no `batchId`); Outgoing must target an existing batch and is ad-hoc
   * only — a request's fertilizer leaves through its delivery handover
   * (Fertilizer-Delivery-Addendum §5). Needs `fertilizer: edit`.
   */
  async recordMovement(
    dto: RecordMovementDto,
    actor: Actor,
  ): Promise<PublicMovement> {
    await this.assertCanWrite(actor);
    const wrong = movementInputError(dto);
    if (wrong) throw new BadRequestException(wrong);

    // One transaction per movement, and the batch row is locked before its kg is read: two
    // movements on one batch at the same moment wait for each other, so the second sees what
    // the first took (or added) — a stock-out can't take kg that is already gone, and two
    // top-ups can't overwrite each other.
    const movement = await this.batchRepo.manager.transaction((em) =>
      dto.type === 'Incoming'
        ? this.recordIncoming(dto, actor, em)
        : this.recordOutgoing(dto, actor, em),
    );
    await this.audit.record(actor, {
      action: `Logged ${dto.type.toLowerCase()} stock movement`,
      module: 'Fertilizer',
      record: movement.id,
      recordHref: '/fertilizer',
      details: `${dto.item ? `${dto.item} — ` : ''}${dto.quantityKg} kg${dto.type === 'Incoming' && dto.unitCost ? ` × Rs. ${dto.unitCost}/kg` : ''}`,
    });
    return movement;
  }

  private async recordIncoming(
    dto: RecordMovementDto,
    actor: Actor,
    em: EntityManager,
  ): Promise<PublicMovement> {
    let batch: FertilizerBatchEntity;
    // What the factory paid — the Expense report's fertilizer stock purchases. Required from
    // 2026-11-15 on; older stock-ins have no cost and are reported as such.
    if (!dto.unitCost || dto.unitCost <= 0) {
      throw new BadRequestException(
        'Enter the unit cost (Rs per kg) paid for this stock.',
      );
    }

    const factoryId = actorFactoryId(actor);
    if (dto.batchId) {
      batch = await this.findBatch(dto.batchId, factoryId, em);
      if (batch.discarded) {
        throw new ConflictException(
          `Batch "${dto.batchId}" is discarded and cannot be restocked.`,
        );
      }
      batch.quantityKg = String(Number(batch.quantityKg) + dto.quantityKg);
      batch.lastUpdatedBy = actor.name;
      batch.lastUpdatedOn = new Date();
      batch = await em.getRepository(FertilizerBatchEntity).save(batch);
    } else {
      if (!dto.item || !dto.expiryDate) {
        throw new ConflictException(
          'A new batch needs at least an item and an expiry date.',
        );
      }
      batch = await this.saveNewBatch(
        {
          item: dto.item,
          category: dto.category ?? 'Fertilizer',
          quantityKg: dto.quantityKg,
          unit: dto.unit ?? 'kg',
          receivedDate: dto.date,
          expiryDate: dto.expiryDate,
          supplier: dto.supplier,
          lotNumber: dto.lotNumber,
        },
        actor,
        factoryId,
        em,
      );
    }

    const movements = em.getRepository(StockMovementEntity);
    const movement = movements.create({
      batchId: batch.id,
      type: 'Incoming',
      quantityKg: String(dto.quantityKg),
      movementDate: dto.date,
      destination: null,
      linkedRequestId: null,
      supplier: dto.supplier ?? null,
      unitCost: String(dto.unitCost),
      notes: dto.notes ?? null,
      recordedBy: actor.name,
    });
    return this.toPublicMovement(await movements.save(movement));
  }

  private async recordOutgoing(
    dto: RecordMovementDto,
    actor: Actor,
    em: EntityManager,
  ): Promise<PublicMovement> {
    if (!dto.batchId) {
      throw new ConflictException(
        'Outgoing movements must come from an existing batch.',
      );
    }
    if (!dto.destination) {
      throw new ConflictException(
        'Destination is required for an Outgoing movement.',
      );
    }

    const factoryId = actorFactoryId(actor);
    const batch = await this.findBatch(dto.batchId, factoryId, em);
    // Expired or discarded stock never leaves the factory — it is written off instead.
    if (!isLive(batch, localDate(new Date()))) {
      throw new ConflictException(
        `${dto.batchId} has expired${batch.discarded ? ' or been discarded' : ''} — it can't be dispatched. Write it off from Expiry Alerts instead.`,
      );
    }
    if (dto.quantityKg > Number(batch.quantityKg)) {
      throw new ConflictException(
        `Cannot exceed available stock (${batch.quantityKg} kg).`,
      );
    }

    // Request-linked stock leaves only through the delivery flow (handover), which keeps the
    // FEFO commitment and the request in step. FERT-02 Outgoing is ad-hoc dispatch only.
    if (dto.linkedRequest) {
      throw new ConflictException(
        'Fertilizer for a request goes out through its delivery (Record handover on the request), not a stock movement.',
      );
    }
    // Ad-hoc stock may not dip into what's committed to approved requests.
    const committedHere = (
      await em.getRepository(FertilizerAllocationEntity).find({
        where: { batchId: batch.id, state: 'active' },
      })
    ).reduce((sum, a) => sum + Number(a.qtyKg), 0);
    if (dto.quantityKg > Number(batch.quantityKg) - committedHere) {
      throw new ConflictException(
        `Only ${round2(Number(batch.quantityKg) - committedHere)} kg of this batch is free — the rest is committed to approved requests.`,
      );
    }

    // Structured estate link (Estate Owner Lifetime History slice) —
    // `destination` above stays a free-text label; this is what billing/the
    // lifetime timeline actually reads.
    const estateDbId = dto.estateId ? parseEstateId(dto.estateId) : null;
    // Only an estate that supplies this factory may be billed for its stock (checked before
    // anything is written).
    if (
      estateDbId !== null &&
      !(await em.getRepository(EstateMembershipEntity).findOne({
        where: {
          estateId: estateDbId,
          factoryId,
          status: In(['approved', 'suspended']),
        },
      }))
    ) {
      throw new NotFoundException(`No estate "${dto.estateId}".`);
    }

    batch.quantityKg = String(Number(batch.quantityKg) - dto.quantityKg);
    batch.lastUpdatedBy = actor.name;
    batch.lastUpdatedOn = new Date();
    await em.getRepository(FertilizerBatchEntity).save(batch);

    const movements = em.getRepository(StockMovementEntity);
    const movement = movements.create({
      batchId: batch.id,
      type: 'Outgoing',
      quantityKg: String(dto.quantityKg),
      movementDate: dto.date,
      destination: dto.destination,
      estateId: estateDbId,
      linkedRequestId: null,
      supplier: null,
      notes: dto.notes ?? null,
      recordedBy: actor.name,
    });
    const savedMovement = await movements.save(movement);

    // A rate is optional — not every dispatch is billed (e.g. free
    // replacement stock). No rate → no charge row, no crash.
    if (dto.ratePerKg) {
      const charges = em.getRepository(FertilizerChargeEntity);
      const charge = charges.create({
        stockMovementId: savedMovement.id,
        estateId: estateDbId,
        fertilizerRequestId: null,
        deliveryId: null,
        paymentMethod: null,
        ratePerKg: String(dto.ratePerKg),
        quantityKg: String(dto.quantityKg),
        totalCharge: String(dto.ratePerKg * dto.quantityKg),
        settlementId: null,
      });
      await charges.save(charge);
    }

    return this.toPublicMovement(savedMovement);
  }

  // ── Shared helpers ───────────────────────────────────────────────

  private async saveNewBatch(
    dto: CreateBatchDto,
    actor: Actor,
    factoryId: number,
    em?: EntityManager,
  ): Promise<FertilizerBatchEntity> {
    const repo = em ? em.getRepository(FertilizerBatchEntity) : this.batchRepo;
    // #192: a new batch names an active item of this factory; the item gives the exact name and
    // the category (Fertilizer or Beneficiary), so a typed category can't disagree with it.
    const found = await findActiveItem(
      em ? em.getRepository(SupplyItemEntity) : this.supplyItems,
      factoryId,
      dto.item,
    );
    if ('problem' in found) throw new BadRequestException(found.problem);
    const batch = repo.create({
      factoryId,
      item: found.item.name,
      category: found.item.kind,
      quantityKg: String(dto.quantityKg),
      unit: dto.unit,
      receivedDate: dto.receivedDate,
      expiryDate: dto.expiryDate,
      location: dto.location ?? null,
      supplier: dto.supplier ?? null,
      lotNumber: dto.lotNumber ?? null,
      qualityNotes: dto.qualityNotes ?? null,
      discarded: false,
      lastUpdatedBy: actor.name,
      lastUpdatedOn: new Date(),
    });
    return repo.save(batch);
  }

  /** The batch, only if it is this factory's: another factory's is 404, like a missing one. */
  private async findBatch(
    formattedId: string,
    factoryId: number,
    /** inside a movement's transaction: the batch row is also locked (FOR UPDATE) */
    em?: EntityManager,
  ): Promise<FertilizerBatchEntity> {
    const id = parseBatchId(formattedId);
    const batch = Number.isNaN(id)
      ? null
      : em
        ? await em.getRepository(FertilizerBatchEntity).findOne({
            where: { id, factoryId },
            lock: { mode: 'pessimistic_write' },
          })
        : await this.batchRepo.findOne({ where: { id, factoryId } });
    if (!batch) {
      throw new NotFoundException(`No fertilizer batch "${formattedId}".`);
    }
    return batch;
  }

  /** Data-driven (`role_permissions`): writes need `fertilizer: edit`. */
  private async assertCanWrite(actor: Actor): Promise<void> {
    await this.access.require(
      actor,
      'edit',
      'change fertilizer stock',
      'fertilizer',
    );
  }

  private toPublicBatch(
    entity: FertilizerBatchEntity,
    snap: StockSnapshot,
  ): PublicBatch {
    return {
      ...this.stock.batchView(entity, snap),
      id: formatBatchId(entity.id),
      item: entity.item,
      category: entity.category,
      quantityKg: Number(entity.quantityKg),
      unit: entity.unit,
      receivedDate: entity.receivedDate,
      expiryDate: entity.expiryDate,
      location: entity.location ?? '',
      supplier: entity.supplier ?? '',
      lotNumber: entity.lotNumber ?? '',
      qualityNotes: entity.qualityNotes ?? undefined,
      discarded: entity.discarded || undefined,
      lastUpdatedBy: entity.lastUpdatedBy ?? undefined,
      lastUpdatedOn: entity.lastUpdatedOn
        ? entity.lastUpdatedOn.toISOString()
        : undefined,
    };
  }

  private toPublicMovement(
    entity: StockMovementEntity,
    linkedRequest?: FertilizerRequestEntity,
  ): PublicMovement {
    return {
      id: formatMovementId(entity.id),
      batchId: formatBatchId(entity.batchId),
      type: entity.type,
      quantityKg: Number(entity.quantityKg),
      date: entity.movementDate,
      destination: entity.destination ?? undefined,
      linkedRequest: linkedRequest
        ? formatRequestId(linkedRequest.id, linkedRequest.createdAt)
        : undefined,
      supplier: entity.supplier ?? undefined,
      unitCost:
        entity.unitCost === null || entity.unitCost === undefined
          ? undefined
          : Number(entity.unitCost),
      writeOffReason: entity.writeOffReason ?? undefined,
      notes: entity.notes ?? undefined,
      recordedBy: entity.recordedBy ?? 'Unknown',
    };
  }
}
