import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { actorFactoryId } from '../auth/session-check';
import { Factory } from '../users/factory.entity';
import type { Actor } from './admin.service';

export interface FactoryIntake {
  factoryId: number;
  name: string;
  acceptingNewSuppliers: boolean;
}

/**
 * Factory Setup's "Accepting new suppliers" switch (Multi-Factory-Addendum §3): when it's off, the
 * factory still shows in the owners' directory but a request to join is refused. The factory's
 * Administrator sets it, for their own factory only; every change is audited.
 */
@Injectable()
export class FactoryIntakeService {
  constructor(
    @InjectRepository(Factory)
    private readonly factories: Repository<Factory>,
    private readonly audit: AuditService,
  ) {}

  async get(actor: Actor): Promise<FactoryIntake> {
    return toIntake(await this.mine(actor));
  }

  async set(actor: Actor, accepting: boolean): Promise<FactoryIntake> {
    if (actor.role !== 'Administrator') {
      throw new ForbiddenException(
        'Only an Administrator can change administration settings.',
      );
    }
    const factory = await this.mine(actor);
    if (factory.acceptingNewSuppliers === accepting) return toIntake(factory);
    const before = factory.acceptingNewSuppliers;
    factory.acceptingNewSuppliers = accepting;
    await this.factories.save(factory);
    await this.audit.record(actor, {
      action: accepting
        ? 'Started accepting new suppliers'
        : 'Stopped accepting new suppliers',
      module: 'Administration',
      record: factory.name,
      recordHref: '/admin/factory-setup',
      before: { acceptingNewSuppliers: before },
      after: { acceptingNewSuppliers: accepting },
    });
    return toIntake(factory);
  }

  private async mine(actor: Actor): Promise<Factory> {
    const factory = await this.factories.findOne({
      where: { id: actorFactoryId(actor) },
    });
    if (!factory) throw new NotFoundException('No such factory.');
    return factory;
  }
}

function toIntake(f: Factory): FactoryIntake {
  return {
    factoryId: f.id,
    name: f.name,
    acceptingNewSuppliers: f.acceptingNewSuppliers,
  };
}
