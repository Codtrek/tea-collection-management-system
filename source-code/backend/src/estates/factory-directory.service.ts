import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { GradeRateEntity } from '../admin/grade-rate.entity';
import { versionStatus } from '../admin/versioning';
import { localDate } from '../dispatch/dispatch-map';
import { Factory } from '../users/factory.entity';

/** One card of the owner app's factory directory (Multi-Factory-Addendum §3). */
export interface DirectoryFactory {
  id: number;
  name: string;
  /** `factories.location` */
  area: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  acceptingNewSuppliers: boolean;
  /** the grade rate in force today: Super, Normal and since when (nothing else) */
  rates: { super: number; normal: number; effectiveDate: string } | null;
}

/**
 * Signed-in estate owners only; ACTIVE factories only. A factory that isn't accepting new suppliers
 * is still listed (the app disables its request button).
 *
 * Grade rates have no `factory_id` yet (addendum §5, step 5): the rate in force today is the one
 * table's current version, which is right while only one factory can be active (step 2's guard).
 */
@Injectable()
export class FactoryDirectoryService {
  constructor(
    @InjectRepository(Factory)
    private readonly factories: Repository<Factory>,
    @InjectRepository(GradeRateEntity)
    private readonly gradeRates: Repository<GradeRateEntity>,
  ) {}

  async list(now = new Date()): Promise<DirectoryFactory[]> {
    const [factories, rates] = await Promise.all([
      this.factories.find({ where: { status: 'active' } }),
      this.gradeRates.find(),
    ]);
    const today = localDate(now);
    const current = rates.find(
      (r) => versionStatus(r, rates, today) === 'current',
    );
    return factories
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => ({
        id: f.id,
        name: f.name,
        area: f.location,
        contactPhone: f.contactPhone,
        contactEmail: f.contactEmail,
        acceptingNewSuppliers: f.acceptingNewSuppliers,
        rates: current
          ? {
              super: Number(current.superRate),
              normal: Number(current.normalRate),
              effectiveDate: current.effectiveDate,
            }
          : null,
      }));
  }
}
