import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { factoryManagerIds, writeOnce } from '../inbox/portal-inbox';
import { FertilizerBatchEntity } from './fertilizer-batch.entity';
import { FertilizerPositionService } from './fertilizer-position.service';
import { expiryNotices } from './expiry-notice-rules';

/**
 * #175 — tells each factory's Managers, in the portal inbox, about fertilizer and beneficiary
 * batches close to expiry (`expiry-notice-rules.ts`: Fertilizer → Alerts' own rule, one notice
 * per batch per Manager, never repeated). Runs from `ExpiryNoticeTasks`; safe to run again or on
 * several servers, since every row is written at most once per dedupe key.
 */
@Injectable()
export class ExpiryNoticeService {
  constructor(
    @InjectRepository(FertilizerBatchEntity)
    private readonly batches: Repository<FertilizerBatchEntity>,
    private readonly positions: FertilizerPositionService,
  ) {}

  /** Writes the notices still owed; returns how many it wrote. */
  async sweep(now: Date = new Date()): Promise<number> {
    const m = this.batches.manager;
    const factories = await m.query<{ id: number }[]>(
      `SELECT id FROM factories WHERE status = 'active' ORDER BY id`,
    );
    let sent = 0;
    for (const { id: factoryId } of factories) {
      const managerIds = await factoryManagerIds(m, factoryId);
      if (managerIds.length === 0) continue;
      // the same snapshot Fertilizer → Alerts reads: this factory's batches, today, its window
      const snap = await this.positions.snapshot(factoryId, now);
      const notices = expiryNotices({
        factoryId,
        today: snap.today,
        windowDays: snap.windowDays,
        batches: snap.batches,
        managerIds,
      });
      for (const n of notices) {
        sent += await writeOnce(
          m,
          n.userId,
          n.factoryId,
          {
            type: 'fertilizer_update',
            title: n.title,
            body: n.body,
            refType: 'fertilizer_batch',
            refKey: n.refKey,
          },
          n.dedupeKey,
        );
      }
    }
    return sent;
  }
}
