import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { FactorySettingEntity } from '../admin/factory-setting.entity';
import { readFactorySetting } from '../admin/factory-settings';

export interface DispatchSettings {
  /** minutes a cover request waits for an answer before it expires */
  coverRequestTimeoutMin: number;
  /** 'HH:MM' factory-local; an agent with no shift start after this raises an alert */
  shiftStartTime: string;
}

export const DEFAULT_DISPATCH_SETTINGS: DispatchSettings = {
  coverRequestTimeoutMin: 15,
  shiftStartTime: '06:00',
};

@Injectable()
export class DispatchSettingsService {
  constructor(
    @InjectRepository(FactorySettingEntity)
    private readonly repo: Repository<FactorySettingEntity>,
  ) {}

  /** The factory's coordinates from Factory Setup (null until both are entered). */
  async factoryLocation(
    factoryId: number | null | undefined,
  ): Promise<{ lat: number; lng: number } | null> {
    const stored = await readFactorySetting(
      this.repo,
      factoryId,
      'factoryProfile',
    );
    const v = (stored ?? {}) as { lat?: unknown; lng?: unknown };
    return typeof v.lat === 'number' && typeof v.lng === 'number'
      ? { lat: v.lat, lng: v.lng }
      : null;
  }

  /** Reads the factory's own `dispatch` setting (`factory_settings`, M2), falling back per-field to the defaults. */
  async get(factoryId: number | null | undefined): Promise<DispatchSettings> {
    const stored = await readFactorySetting(this.repo, factoryId, 'dispatch');
    const v = (stored ?? {}) as Partial<DispatchSettings>;
    const timeout = Number(v.coverRequestTimeoutMin);
    return {
      coverRequestTimeoutMin:
        Number.isFinite(timeout) && timeout > 0
          ? timeout
          : DEFAULT_DISPATCH_SETTINGS.coverRequestTimeoutMin,
      shiftStartTime:
        typeof v.shiftStartTime === 'string' &&
        /^\d{2}:\d{2}$/.test(v.shiftStartTime)
          ? v.shiftStartTime
          : DEFAULT_DISPATCH_SETTINGS.shiftStartTime,
    };
  }
}
