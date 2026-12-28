import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { AppRole } from '../../auth/role-map';
import { EstateMembershipEntity } from '../../estates/estate-membership.entity';
import { EstateOwnerEntity } from '../../estates/estate-owner.entity';
import { EstateEntity } from '../../estates/estate.entity';
import { EstateManager } from '../../users/estate-manager.entity';
import { EstateEmployee } from '../../users/estate-employee.entity';
import { User } from '../../users/user.entity';
import { RouteResolverService } from '../../dispatch/route-resolver.service';
import { localDate } from '../../dispatch/dispatch-map';
import type { CollectionRequestDto } from './dto/create-collection-request.dto';
import type { PatchCollectionRequestDto } from './dto/patch-collection-request.dto';
import { CollectionRequestEntity } from './tea-collection-request.entity';
import { CollectionRequestAssignmentEntity } from './tea-collection-request-assignment.entity';

@Injectable()
export class CollectionRequestService {
  constructor(
    @InjectRepository(CollectionRequestEntity)
    private readonly requests: Repository<CollectionRequestEntity>,
    @InjectRepository(EstateEntity)
    private readonly estates: Repository<EstateEntity>,
    @InjectRepository(EstateMembershipEntity)
    private readonly memberships: Repository<EstateMembershipEntity>,
    private readonly routeResolver: RouteResolverService,
  ) {}

  async listOwnerEstates(userId: number, role: AppRole) {
    if (role !== 'Estate Owner') {
      throw new ForbiddenException('Only estate owners can view this list.');
    }
    const { entities: estates, raw } = await this.estates
      .createQueryBuilder('estate')
      .select([
        'estate.id',
        'estate.name',
        'estate.location',
        'estate.areaAcres',
        'estate.ytdDeliveriesKg',
      ])
      .innerJoin(EstateOwnerEntity, 'owner', 'owner.id = estate.ownerId')
      .leftJoin(
        EstateManager,
        'assignedManager',
        'assignedManager.id = estate.managerId',
      )
      .leftJoin(
        EstateEmployee,
        'managerEmployee',
        'managerEmployee.id = assignedManager.employee_id',
      )
      .leftJoin(User, 'managerUser', 'managerUser.id = managerEmployee.user_id')
      .addSelect('estate.id', 'owner_estate_id')
      .addSelect("NULLIF(TRIM(managerEmployee.name), '')", 'manager_name')
      .addSelect('managerUser.phone', 'manager_phone')
      .addSelect('managerEmployee.nic', 'manager_nic')
      .where('owner.userId = :userId', { userId })
      .orderBy('estate.name', 'ASC')
      .addOrderBy('estate.id', 'ASC')
      .getRawAndEntities<{
        owner_estate_id: number;
        manager_name: string | null;
        manager_phone: string | null;
        manager_nic: string | null;
      }>();
    const managerDetails = new Map(
      raw.map((row) => [
        Number(row.owner_estate_id),
        {
          managerName: row.manager_name,
          managerPhone: row.manager_phone,
          managerNic: row.manager_nic,
        },
      ]),
    );
    const linked = await this.approvedEstateIds(estates.map((e) => e.id));
    // `linked`: a factory has taken the estate on, so it can request collection
    return estates.map((e) => ({
      ...e,
      ...(managerDetails.get(e.id) ?? {
        managerName: null,
        managerPhone: null,
        managerNic: null,
      }),
      linked: linked.has(e.id),
    }));
  }

  private async approvedEstateIds(ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const rows = await this.memberships.find({
      where: { estateId: In(ids), status: 'approved' },
    });
    return new Set(rows.map((r) => r.estateId));
  }

  async listForOwner(userId: number, role: AppRole) {
    if (role !== 'Estate Owner') {
      throw new ForbiddenException('Only estate owners can view this list.');
    }

    const { raw, entities } = await this.requests
      .createQueryBuilder('request')
      .innerJoin('request.estate', 'estate')
      .addSelect(['estate.id', 'estate.name'])
      .leftJoin('request.factory', 'factory')
      .addSelect(['factory.id', 'factory.name'])
      .leftJoin('request.requestedBy', 'requester')
      .leftJoin(
        EstateOwnerEntity,
        'requestOwner',
        "requestOwner.userId = requester.id AND requester.role = 'estate_owner'",
      )
      .leftJoin(
        EstateEmployee,
        'requestEmployee',
        "requestEmployee.user_id = requester.id AND requester.role = 'estate_manager'",
      )
      .addSelect(
        "COALESCE(NULLIF(TRIM(requestOwner.name), ''), NULLIF(TRIM(requestEmployee.name), ''), requester.name)",
        'requester_name',
      )
      .innerJoin(EstateOwnerEntity, 'owner', 'owner.id = estate.ownerId')
      .where('owner.userId = :userId', { userId })
      .orderBy('request.createdAt', 'DESC')
      .addOrderBy('request.id', 'DESC')
      .getRawAndEntities<{
        request_id: number;
        requester_name: string | null;
      }>();
    const names = new Map(
      raw.map((row) => [row.request_id, row.requester_name]),
    );
    return entities.map((request) => {
      const name = names.get(request.id);
      return { ...request, requestedBy: name ? { name } : null };
    });
  }

  async getOne(id: number, userId: number, role: AppRole) {
    const query = this.requests
      .createQueryBuilder('request')
      .innerJoin('request.estate', 'estate')
      .leftJoin('request.factory', 'factory')
      .addSelect(['factory.id', 'factory.name'])
      .where('request.id = :id', { id });

    if (role === 'Estate Owner') {
      query
        .innerJoin(EstateOwnerEntity, 'owner', 'owner.id = estate.ownerId')
        .andWhere('owner.userId = :userId', { userId });
    } else if (role === 'Estate Manager') {
      query
        .innerJoin(EstateManager, 'manager', 'manager.estate_id = estate.id')
        .innerJoin('manager.employee', 'employee')
        .andWhere('employee.user_id = :userId', { userId })
        .andWhere('employee.is_active = true')
        .andWhere(
          '(estate.managerId IS NULL OR estate.managerId = manager.id)',
        );
    } else {
      throw new ForbiddenException(
        'Only estate owners and managers can view this request.',
      );
    }

    const request = await query.getOne();
    if (!request) throw new NotFoundException('Collection request not found.');
    return request;
  }

  private ownedEstateIds(userId: number) {
    return this.estates
      .createQueryBuilder('estate')
      .select('estate.id')
      .innerJoin(EstateOwnerEntity, 'owner', 'owner.id = estate.ownerId')
      .where('owner.userId = :userId', { userId });
  }

  async updatePending(
    id: number,
    dto: PatchCollectionRequestDto,
    userId: number,
    role: AppRole,
  ) {
    if (role !== 'Estate Owner') {
      throw new ForbiddenException(
        'Only estate owners can edit collection requests.',
      );
    }
    if (
      dto.estateId === undefined &&
      dto.notes === undefined &&
      dto.teaWeightKg === undefined
    ) {
      throw new BadRequestException('Provide estateId, notes or teaWeightKg.');
    }

    const changes: Partial<
      Pick<
        CollectionRequestEntity,
        'estateId' | 'factoryId' | 'notes' | 'teaWeightKg'
      >
    > = {};
    if (dto.teaWeightKg !== undefined)
      changes.teaWeightKg = dto.teaWeightKg.toFixed(2);
    if (dto.notes !== undefined) changes.notes = dto.notes?.trim() || null;
    if (dto.estateId !== undefined) {
      // moving the request to another estate moves it to that estate's factory
      const owned = await this.ownedEstateIds(userId)
        .andWhere('estate.id = :destination', { destination: dto.estateId })
        .getExists();
      if (!owned) {
        throw new NotFoundException(
          'The pending request or selected estate is unavailable.',
        );
      }
      changes.estateId = dto.estateId;
      changes.factoryId = await this.collectingFactory(dto.estateId);
    }

    const estates = this.ownedEstateIds(userId);
    const update = this.requests
      .createQueryBuilder()
      .update()
      .set(changes)
      .where('id = :id AND status = :status', { id, status: 'open' })
      .andWhere(
        `estate_id IN (${estates.getQuery()})`,
        estates.getParameters(),
      );
    if (dto.estateId !== undefined) {
      update.andWhere(`:destination IN (${estates.getQuery()})`, {
        destination: dto.estateId,
      });
    }
    const result = await update.execute();
    if (!result.affected) {
      throw new NotFoundException(
        'The pending request or selected estate is unavailable.',
      );
    }
    return { id };
  }

  async cancelPending(
    id: number,
    reason: string,
    userId: number,
    role: AppRole,
    now: Date = new Date(),
  ) {
    if (role !== 'Estate Owner') {
      throw new ForbiddenException(
        'Only estate owners can cancel collection requests.',
      );
    }
    if (typeof reason !== 'string' || !reason.trim()) {
      throw new BadRequestException('A cancellation reason is required.');
    }
    const cancellationReason = reason.trim();
    if (cancellationReason.length > 1000) {
      throw new BadRequestException(
        'The cancellation reason must be 1000 characters or fewer.',
      );
    }

    await this.getOne(id, userId, role);
    await this.requests.manager.transaction(async (manager) => {
      const requestRepository = manager.getRepository(CollectionRequestEntity);
      const request = await requestRepository.findOne({
        where: { id },
        relations: { estate: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!request) {
        throw new NotFoundException('Collection request not found.');
      }
      if (request.status !== 'open') {
        throw new ConflictException(
          'Only pending collection requests can be cancelled.',
        );
      }

      const routeId = request.estate.routeId;
      const responsible =
        routeId === null
          ? null
          : await this.routeResolver.getAgentForRoute(routeId, localDate(now));
      if (responsible) {
        await manager.getRepository(CollectionRequestAssignmentEntity).save({
          requestId: request.id,
          agentId: responsible.agentId,
          status: 'cancelled',
          acceptedAt: null,
          rejectedAt: null,
          cancelledAt: now,
          cancellationReason,
        });
      }

      request.status = 'cancelled';
      request.cancelledAt = now;
      request.cancellationReason = cancellationReason;
      request.cancelledByUserId = userId;
      await requestRepository.save(request);
    });

    return {
      id,
      status: 'cancelled' as const,
      cancelledAt: now.toISOString(),
      cancellationReason,
      cancelledByUserId: userId,
    };
  }

  async create(
    dto: CollectionRequestDto,
    userId: number,
    role: AppRole,
  ): Promise<CollectionRequestEntity> {
    const estate = this.estates.createQueryBuilder('estate');

    if (role === 'Estate Owner') {
      estate
        .innerJoin(EstateOwnerEntity, 'owner', 'owner.id = estate.ownerId')
        .andWhere('owner.userId = :userId', { userId });
    } else if (role === 'Estate Manager') {
      estate
        .innerJoin(EstateManager, 'manager', 'manager.estate_id = estate.id')
        .innerJoin('manager.employee', 'employee')
        .andWhere('employee.user_id = :userId', { userId })
        .andWhere('employee.is_active = true')
        .andWhere(
          '(estate.managerId IS NULL OR estate.managerId = manager.id)',
        );
    } else {
      throw new ForbiddenException(
        'Only estate owners and managers can request collection.',
      );
    }

    const hasAccess = await estate
      .andWhere('estate.id = :estateId', { estateId: dto.estateId })
      .getExists();
    if (!hasAccess) {
      throw new ForbiddenException(
        'You cannot request collection for this estate.',
      );
    }
    const factoryId = await this.collectingFactory(dto.estateId, dto.factoryId);

    return this.requests.save({
      estateId: dto.estateId,
      factoryId,
      requestedByUserId: userId,
      teaWeightKg:
        dto.teaWeightKg === undefined ? null : dto.teaWeightKg.toFixed(2),
      notes: dto.notes?.trim() || null,
      status: 'open',
    });
  }

  /**
   * Multi-Factory-Addendum §4: only an approved link gives a factory to collect for. With one
   * approved factory it is that one; with several, the caller must choose one of them.
   */
  private async collectingFactory(
    estateId: number,
    requested?: number,
  ): Promise<number> {
    const links = await this.memberships.find({
      where: { estateId, status: 'approved' },
    });
    if (links.length === 0) {
      throw new ConflictException(
        "This estate isn't linked to a factory yet. Ask a factory to take it first.",
      );
    }
    if (requested !== undefined) {
      if (!links.some((l) => l.factoryId === requested)) {
        throw new ConflictException("This estate doesn't supply that factory.");
      }
      return requested;
    }
    if (links.length > 1) {
      throw new BadRequestException('Choose which factory should collect.');
    }
    return links[0].factoryId;
  }
}
