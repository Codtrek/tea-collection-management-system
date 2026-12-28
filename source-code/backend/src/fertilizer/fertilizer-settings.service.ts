import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { FactorySettingEntity } from '../admin/factory-setting.entity';
import { readFactorySetting } from '../admin/factory-settings';

export interface FertilizerSettings {
  /** an approval above this many kg also needs a Factory Manager */
  managerApprovalAboveKg: number;
  /** failed attempts before a request goes to Needs review */
  maxDeliveryAttempts: number;
  /** live stock expiring within this many days is "Expiring soon" (FERT-01, batches, requests, alerts) */
  expiringSoonDays: number;
}

export const DEFAULT_FERTILIZER_SETTINGS: FertilizerSettings = {
  managerApprovalAboveKg: 500,
  maxDeliveryAttempts: 3,
  expiringSoonDays: 30,
};

/** Reads the factory's own `fertilizer` setting (`factory_settings`, M2), falling back per field — same pattern as CollectionSettingsService. */
@Injectable()
export class FertilizerSettingsService {
  constructor(
    @InjectRepository(FactorySettingEntity)
    private readonly repo: Repository<FactorySettingEntity>,
  ) {}

  async get(factoryId: number | null | undefined): Promise<FertilizerSettings> {
    const stored = await readFactorySetting(this.repo, factoryId, 'fertilizer');
    const v = (stored ?? {}) as Partial<
      Record<keyof FertilizerSettings, unknown>
    >;
    const d = DEFAULT_FERTILIZER_SETTINGS;
    const num = (x: unknown, ok: (n: number) => boolean, fallback: number) =>
      typeof x === 'number' && Number.isFinite(x) && ok(x) ? x : fallback;
    return {
      managerApprovalAboveKg: num(
        v.managerApprovalAboveKg,
        (n) => n > 0,
        d.managerApprovalAboveKg,
      ),
      maxDeliveryAttempts: num(
        v.maxDeliveryAttempts,
        (n) => Number.isInteger(n) && n >= 1,
        d.maxDeliveryAttempts,
      ),
      expiringSoonDays: num(
        v.expiringSoonDays,
        (n) => Number.isInteger(n) && n >= 1,
        d.expiringSoonDays,
      ),
    };
  }
}
