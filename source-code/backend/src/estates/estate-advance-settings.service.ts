import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { FactorySettingEntity } from '../admin/factory-setting.entity';
import { readFactorySetting } from '../admin/factory-settings';
import { INPUT_LIMITS } from '../common/input-limits';

/** What a settlement deducts, in this order, until its money runs out (§4). */
export type SettlementDeductionStep = 'transport' | 'fertilizer' | 'advances';

export interface EstateAdvanceSettings {
  /**
   * The most a settlement's advance installments may take, as a % of its gross. 50 is a
   * placeholder default — NOT a confirmed rule; the factory must confirm the figure.
   */
  deductionCapPct: number;
  /** the longest a repayment plan may run, in settlement periods */
  maxInstallmentMonths: number;
  /**
   * ISSUING limit (advances/advance-limits.ts): the most one estate advance may be. Rs. 100,000
   * is a PLACEHOLDER until the factory confirms it.
   */
  maxAmount: number;
  /** warn (never block) when an installment is above this % of the 3-period average net */
  netWarnPct: number;
  deductionOrder: SettlementDeductionStep[];
}

export const DEFAULT_ESTATE_ADVANCE_SETTINGS: EstateAdvanceSettings = {
  deductionCapPct: 50,
  maxInstallmentMonths: 6,
  maxAmount: 100_000,
  netWarnPct: 50,
  // agreed 2026-11-01: transport first, then fertilizer the owner chose to deduct, then advances
  deductionOrder: ['transport', 'fertilizer', 'advances'],
};

const STEPS: SettlementDeductionStep[] = [
  'transport',
  'fertilizer',
  'advances',
];

/** Reads the factory's own `estateAdvances` setting (`factory_settings`, M2), falling back per field — the PayrollSettingsService pattern. */
@Injectable()
export class EstateAdvanceSettingsService {
  constructor(
    @InjectRepository(FactorySettingEntity)
    private readonly repo: Repository<FactorySettingEntity>,
  ) {}

  async get(
    factoryId: number | null | undefined,
  ): Promise<EstateAdvanceSettings> {
    const stored = await readFactorySetting(
      this.repo,
      factoryId,
      'estateAdvances',
    );
    return readEstateAdvanceSettings(stored);
  }
}

export function readEstateAdvanceSettings(
  value: unknown,
): EstateAdvanceSettings {
  const v = (value ?? {}) as Partial<
    Record<keyof EstateAdvanceSettings, unknown>
  >;
  const d = DEFAULT_ESTATE_ADVANCE_SETTINGS;
  const num = (x: unknown, ok: (n: number) => boolean, fallback: number) =>
    typeof x === 'number' && Number.isFinite(x) && ok(x) ? x : fallback;
  const order = v.deductionOrder;
  const validOrder =
    Array.isArray(order) &&
    order.length === STEPS.length &&
    STEPS.every((s) => order.includes(s));
  return {
    deductionCapPct: num(
      v.deductionCapPct,
      (n) => n > 0 && n <= 100,
      d.deductionCapPct,
    ),
    maxInstallmentMonths: num(
      v.maxInstallmentMonths,
      (n) => Number.isInteger(n) && n >= 1 && n <= 60,
      d.maxInstallmentMonths,
    ),
    maxAmount: num(
      v.maxAmount,
      (n) => n > 0 && n <= INPUT_LIMITS.advanceRs,
      d.maxAmount,
    ),
    netWarnPct: num(v.netWarnPct, (n) => n > 0 && n <= 100, d.netWarnPct),
    deductionOrder: validOrder
      ? (order as SettlementDeductionStep[])
      : d.deductionOrder,
  };
}
