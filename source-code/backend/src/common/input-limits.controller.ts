import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { PortalPrincipal } from '../auth/jwt-payload.interface';
import { PortalOnly } from '../auth/permissions';
import { actorFactoryId } from '../auth/session-check';
import { Scope } from '../auth/factory-scope';
import { PayrollSettingsService } from '../employees/payroll-settings.service';
import { EstateAdvanceSettingsService } from '../estates/estate-advance-settings.service';
import { INPUT_LIMITS, type InputLimits } from './input-limits';

export interface InputLimitsView extends InputLimits {
  /** the advance limits as they apply to this factory: the lower of System Settings and the hard limit */
  effective: { salaryAdvanceRs: number; estateAdvanceRs: number };
}

/**
 * The portal's forms read their limits here, so each number lives once (`input-limits.ts`).
 * Any signed-in portal user may read it: the numbers aren't secret, and every form needs them.
 */
@UseGuards(JwtAuthGuard)
@Scope('factory', 'settings')
@Controller('settings')
export class InputLimitsController {
  constructor(
    private readonly payroll: PayrollSettingsService,
    private readonly estateAdvances: EstateAdvanceSettingsService,
  ) {}

  @PortalOnly()
  @Get('input-limits')
  async limits(
    @Req() req: Request & { user: PortalPrincipal },
  ): Promise<InputLimitsView> {
    const factoryId = actorFactoryId(req.user);
    const [payroll, estate] = await Promise.all([
      this.payroll.get(factoryId),
      this.estateAdvances.get(factoryId),
    ]);
    return {
      ...INPUT_LIMITS,
      effective: {
        salaryAdvanceRs: Math.min(
          payroll.advanceMaxAmount,
          INPUT_LIMITS.advanceRs,
        ),
        estateAdvanceRs: Math.min(estate.maxAmount, INPUT_LIMITS.advanceRs),
      },
    };
  }
}
