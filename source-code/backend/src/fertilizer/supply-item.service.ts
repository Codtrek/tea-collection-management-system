import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { actorFactoryId } from '../auth/session-check';
import { DispatchAccessService } from '../dispatch/dispatch-access.service';
import type {
  CreateSupplyItemDto,
  UpdateSupplyItemDto,
} from './dto/supply-item.dto';
import { FertilizerBatchEntity } from './fertilizer-batch.entity';
import { FertilizerItemPriceEntity } from './fertilizer-item-price.entity';
import { TRANSITIONS } from './fertilizer-flow';
import type { FlowActor } from './fertilizer-journal';
import { FertilizerRequestEntity } from './fertilizer-request.entity';
import { SupplyItemEntity } from './supply-item.entity';
import {
  categoryFor,
  itemKey,
  toPublicSupplyItem,
  type PublicSupplyItem,
} from './supply-item-rules';

const ITEMS_HREF = '/fertilizer/items';

/** GET /fertilizer/items/:id/open-requests — see `openRequests`. */
export interface OpenItemRequests {
  item: string;
  waiting: number;
  inProgress: number;
}

/** Postgres unique violation: two people adding the same name at the same moment. */
const isUniqueViolation = (err: unknown) =>
  (err as { code?: string; driverError?: { code?: string } })?.code ===
    '23505' ||
  (err as { driverError?: { code?: string } })?.driverError?.code === '23505';

/**
 * #192 — Fertilizer → Items: the factory's own list of fertilizer and beneficiary items.
 * Reading needs `fertilizer` (or `itemPrices`, for the price page); changing needs `fertilizer:
 * edit`, like registering a batch. Items are never deleted. Once a batch, price or request uses
 * an item, its name and kind are fixed (old rows keep the old name, so history stays true).
 */
@Injectable()
export class SupplyItemService {
  constructor(
    @InjectRepository(SupplyItemEntity)
    private readonly items: Repository<SupplyItemEntity>,
    @InjectRepository(FertilizerBatchEntity)
    private readonly batches: Repository<FertilizerBatchEntity>,
    @InjectRepository(FertilizerItemPriceEntity)
    private readonly prices: Repository<FertilizerItemPriceEntity>,
    @InjectRepository(FertilizerRequestEntity)
    private readonly requests: Repository<FertilizerRequestEntity>,
    private readonly access: DispatchAccessService,
    private readonly audit: AuditService,
  ) {}

  /** The factory's items, active first, then by name. */
  async list(factoryId: number): Promise<PublicSupplyItem[]> {
    const rows = await this.items.find({ where: { factoryId } });
    return [...rows]
      .sort(
        (a, b) =>
          Number(b.active) - Number(a.active) || a.name.localeCompare(b.name),
      )
      .map(toPublicSupplyItem);
  }

  async create(
    dto: CreateSupplyItemDto,
    actor: FlowActor,
  ): Promise<PublicSupplyItem> {
    await this.assertCanEdit(actor);
    const factoryId = actorFactoryId(actor);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Name the item.');
    const cat = categoryFor(dto.kind, dto.category);
    if ('problem' in cat) throw new BadRequestException(cat.problem);
    await this.assertNameFree(factoryId, name);
    let saved: SupplyItemEntity;
    try {
      saved = await this.items.save(
        this.items.create({
          factoryId,
          name,
          kind: dto.kind,
          category: cat.category,
          description: dto.description?.trim() || null,
          unit: dto.unit,
          active: true,
          createdBy: actor.name,
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw this.duplicate(name);
      throw err;
    }
    await this.audit.record(actor as never, {
      action: 'Added supply item',
      module: 'Fertilizer',
      record: name,
      recordHref: ITEMS_HREF,
      details: `${name}: ${describe(saved)}`,
    });
    return toPublicSupplyItem(saved);
  }

  async update(
    id: number,
    dto: UpdateSupplyItemDto,
    actor: FlowActor,
  ): Promise<PublicSupplyItem> {
    await this.assertCanEdit(actor);
    const factoryId = actorFactoryId(actor);
    // another factory's item is 404, the same as a missing one
    const item = await this.items.findOne({ where: { id, factoryId } });
    if (!item) throw new NotFoundException(`Item ${id} not found.`);
    const before = { ...item };

    const name = dto.name === undefined ? item.name : dto.name.trim();
    if (!name) throw new BadRequestException('Name the item.');
    const kind = dto.kind ?? item.kind;
    const renamed = name !== item.name;
    const kindChanged = kind !== item.kind;
    if (renamed || kindChanged) {
      const used = await this.usedBy(factoryId, item.name);
      if (used) {
        throw new ConflictException(
          renamed
            ? `${item.name} is already used by ${used}, so it can't be renamed. Deactivate it and add a new item instead.`
            : `${item.name} is already used by ${used}, so its kind can't change.`,
        );
      }
    }
    if (renamed && itemKey(name) !== itemKey(item.name)) {
      await this.assertNameFree(factoryId, name);
    }
    // a kind change re-checks the category; otherwise only a category that was sent is checked
    const cat = categoryFor(
      kind,
      dto.category !== undefined || kindChanged
        ? (dto.category ?? null)
        : item.category,
    );
    if ('problem' in cat) throw new BadRequestException(cat.problem);

    item.name = name;
    item.kind = kind;
    item.category = cat.category;
    if (dto.description !== undefined) {
      item.description = dto.description?.trim() || null;
    }
    if (dto.unit !== undefined) item.unit = dto.unit;
    if (dto.active !== undefined) item.active = dto.active;

    const changes = changeText(before, item);
    if (!changes) return toPublicSupplyItem(item);
    let saved: SupplyItemEntity;
    try {
      saved = await this.items.save(item);
    } catch (err) {
      if (isUniqueViolation(err)) throw this.duplicate(name);
      throw err;
    }
    await this.audit.record(actor as never, {
      action:
        dto.active === false && before.active
          ? 'Deactivated supply item'
          : dto.active === true && !before.active
            ? 'Reactivated supply item'
            : 'Changed supply item',
      module: 'Fertilizer',
      record: saved.name,
      recordHref: ITEMS_HREF,
      details: changes,
    });
    return toPublicSupplyItem(saved);
  }

  /**
   * #192 PR 2 — the item's open requests, shown before someone deactivates it. `waiting` still
   * needs a decision (it can't be approved while the item is inactive, only rejected);
   * `inProgress` was approved and still goes out at its approved price. Closed requests (no next
   * step: delivered, rejected, cancelled) don't count. Nothing is blocked here.
   */
  async openRequests(id: number, actor: FlowActor): Promise<OpenItemRequests> {
    await this.assertCanEdit(actor);
    const factoryId = actorFactoryId(actor);
    const item = await this.items.findOne({ where: { id, factoryId } });
    if (!item) throw new NotFoundException(`Item ${id} not found.`);
    const key = itemKey(item.name);
    const rows = (await this.requests.find({ where: { factoryId } })).filter(
      (r) => itemKey(r.item) === key,
    );
    return {
      item: item.name,
      waiting: rows.filter((r) => r.status === 'Requested').length,
      inProgress: rows.filter(
        (r) => r.status !== 'Requested' && TRANSITIONS[r.status].length > 0,
      ).length,
    };
  }

  private async assertCanEdit(actor: FlowActor): Promise<void> {
    await this.access.require(actor, 'edit', 'change items', 'fertilizer');
  }

  private async assertNameFree(factoryId: number, name: string) {
    const rows = await this.items.find({ where: { factoryId } });
    if (rows.some((r) => itemKey(r.name) === itemKey(name))) {
      throw this.duplicate(name);
    }
  }

  private duplicate(name: string) {
    return new ConflictException(
      `There is already an item called ${name} (names are compared ignoring capitals and spaces).`,
    );
  }

  /** What already uses the name in this factory, in words, or null when nothing does. */
  private async usedBy(
    factoryId: number,
    name: string,
  ): Promise<string | null> {
    const [batch, price, request] = await Promise.all([
      this.batches.findOne({ where: { factoryId, item: name } }),
      this.prices.findOne({ where: { factoryId, item: name } }),
      this.requests.findOne({ where: { factoryId, item: name } }),
    ]);
    const what = [
      batch ? 'a stock batch' : '',
      price ? 'a price' : '',
      request ? 'a request' : '',
    ].filter(Boolean);
    return what.length ? what.join(', ') : null;
  }
}

function describe(i: SupplyItemEntity): string {
  return [
    i.kind,
    i.category ? `category ${i.category}` : '',
    `unit ${i.unit}`,
    i.description ? `"${i.description}"` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

/** "field before → after" for each field that changed, or '' when nothing did. */
function changeText(a: SupplyItemEntity, b: SupplyItemEntity): string {
  const show = (v: string | null | undefined) =>
    v === null || v === undefined || v === '' ? '(none)' : v;
  const fields: [string, string | null, string | null][] = [
    ['name', a.name, b.name],
    ['kind', a.kind, b.kind],
    ['category', a.category, b.category],
    ['description', a.description, b.description],
    ['unit', a.unit, b.unit],
    ['active', a.active ? 'yes' : 'no', b.active ? 'yes' : 'no'],
  ];
  return fields
    .filter(([, x, y]) => show(x) !== show(y))
    .map(([f, x, y]) => `${f}: ${show(x)} → ${show(y)}`)
    .join('; ');
}
