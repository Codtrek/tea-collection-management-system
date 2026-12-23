import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type EntityManager, type Repository } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { EstateOwnerEntity } from '../../estates/estate-owner.entity';
import { RouteEntity } from '../../estates/route.entity';
import { AgentSelfService } from '../../dispatch/agent-self.service';
import { localDate } from '../../dispatch/dispatch-map';
import { RouteResolverService } from '../../dispatch/route-resolver.service';
import { CollectionRequestEntity } from './tea-collection-request.entity';
import {
  CollectionRequestAssignmentEntity,
  type CollectionRequestAssignmentStatus,
} from './tea-collection-request-assignment.entity';
import { TeaCollectionEvidenceEntity } from './tea-collection-evidence.entity';
import { TeaCollectionVerificationEntity } from './tea-collection-verification.entity';
import type { CollectCollectionRequestDto } from './dto/collect-collection-request.dto';

const ACTIVE_ASSIGNMENT_STATUSES: CollectionRequestAssignmentStatus[] = [
  'accepted',
  'collected',
  'delivered',
];

export interface PendingCollectionRequest {
  id: number;
  requestId: number;
  estateId: number;
  name: string;
  estateName: string;
  owner: string;
  phone: string | null;
  location: string;
  address: string | null;
  factoryId: number;
  factoryName: string | null;
  estimatedWeight: number;
  estimatedWeightKg: string | null;
  notes: string | null;
  requestDate: string;
  createdAt: string;
  status:
    | 'pending'
    | 'accepted'
    | 'rejected'
    | 'collected'
    | 'delivered'
    | 'cancelled';
  acceptedAt?: string;
  rejectedAt?: string;
  rejectionReason?: string | null;
  collectedAt?: string;
  collectedWeightKg?: string;
  deliveredAt?: string;
  receivedWeightKg?: string;
  cancelledAt?: string;
  cancellationReason?: string | null;
}

@Injectable()
export class CollectionRequestAgentService {
  constructor(
    @InjectRepository(CollectionRequestEntity)
    private readonly requests: Repository<CollectionRequestEntity>,
    @InjectRepository(CollectionRequestAssignmentEntity)
    private readonly assignments: Repository<CollectionRequestAssignmentEntity>,
    @InjectRepository(RouteEntity)
    private readonly routes: Repository<RouteEntity>,
    @InjectRepository(EstateOwnerEntity)
    private readonly owners: Repository<EstateOwnerEntity>,
    private readonly agents: AgentSelfService,
    private readonly routeResolver: RouteResolverService,
    private readonly audit: AuditService,
  ) {}

  async listPending(
    userId: number,
    now: Date = new Date(),
  ): Promise<PendingCollectionRequest[]> {
    const agent = await this.agents.me(userId);
    const routes = await this.routes.find({
      where: { factoryId: agent.factoryId, status: 'active' },
    });
    if (routes.length === 0) return [];

    const routeIds = routes.map((route) => route.id);
    const date = localDate(now);
    const responsibleAgents = await this.routeResolver.getAgentsForRoutes(
      routeIds,
      date,
    );
    const eligibleRouteIds = routeIds.filter(
      (routeId) => responsibleAgents.get(routeId)?.agentId === agent.agentId,
    );
    if (eligibleRouteIds.length === 0) return [];

    const requests = await this.requests.find({
      where: {
        status: 'open',
        factoryId: agent.factoryId,
        estate: { status: 'active', routeId: In(eligibleRouteIds) },
      },
      relations: { estate: true, factory: true },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    if (requests.length === 0) return [];

    const requestIds = requests.map((request) => request.id);
    const [assignments, owners] = await Promise.all([
      this.assignments.find({ where: { requestId: In(requestIds) } }),
      this.owners.find({
        where: {
          id: In([
            ...new Set(requests.map((request) => request.estate.ownerId)),
          ]),
        },
      }),
    ]);

    const unavailableRequestIds = new Set(
      assignments
        .filter(
          (assignment) =>
            ACTIVE_ASSIGNMENT_STATUSES.includes(assignment.status) ||
            (assignment.status === 'rejected' &&
              assignment.agentId === agent.agentId),
        )
        .map((assignment) => assignment.requestId),
    );
    const ownerById = new Map(owners.map((owner) => [owner.id, owner]));

    return requests
      .filter((request) => !unavailableRequestIds.has(request.id))
      .map((request) => {
        const owner = ownerById.get(request.estate.ownerId);
        const createdAt = request.createdAt.toISOString();
        return {
          id: request.id,
          requestId: request.id,
          estateId: request.estateId,
          name: request.estate.name,
          estateName: request.estate.name,
          owner: owner?.name ?? 'Estate Owner',
          phone: owner?.contact ?? null,
          location: request.estate.location,
          address: request.estate.address,
          factoryId: request.factoryId!,
          factoryName: request.factory?.name ?? null,
          estimatedWeight: request.teaWeightKg
            ? Number(request.teaWeightKg)
            : 0,
          estimatedWeightKg: request.teaWeightKg,
          notes: request.notes,
          requestDate: createdAt,
          createdAt,
          status: 'pending' as const,
        };
      });
  }

  /** Pending requests plus this agent's persisted decision and cancellation history. */
  async listForAgent(userId: number, now: Date = new Date()) {
    const agent = await this.agents.me(userId);
    const [pending, decisions] = await Promise.all([
      this.listPending(userId, now),
      this.assignments.find({
        where: {
          agentId: agent.agentId,
          status: In([
            'accepted',
            'rejected',
            'collected',
            'delivered',
            'cancelled',
          ]),
        },
        relations: { request: { estate: true, factory: true } },
        order: { createdAt: 'ASC', id: 'ASC' },
      }),
    ]);

    const decisionRows = decisions.filter(
      (assignment) =>
        assignment.status !== 'cancelled' &&
        assignment.request.factoryId === agent.factoryId &&
        assignment.request.estate.status === 'active',
    );
    const cancelledRows = decisions.filter(
      (assignment) =>
        assignment.status === 'cancelled' &&
        assignment.request.status === 'cancelled' &&
        assignment.request.factoryId === agent.factoryId,
    );
    const owners = await this.owners.find({
      where: {
        id: In([
          ...new Set([
            ...decisionRows.map(
              (assignment) => assignment.request.estate.ownerId,
            ),
            ...cancelledRows.map(
              (assignment) => assignment.request.estate.ownerId,
            ),
          ]),
        ]),
      },
    });
    const ownerById = new Map(owners.map((owner) => [owner.id, owner]));

    const decidedRequests = decisionRows.map((assignment) => {
      const request = assignment.request;
      const owner = ownerById.get(request.estate.ownerId);
      const createdAt = request.createdAt.toISOString();
      return {
        id: request.id,
        requestId: request.id,
        estateId: request.estateId,
        name: request.estate.name,
        estateName: request.estate.name,
        owner: owner?.name ?? 'Estate Owner',
        phone: owner?.contact ?? null,
        location: request.estate.location,
        address: request.estate.address,
        factoryId: request.factoryId!,
        factoryName: request.factory?.name ?? null,
        estimatedWeight: request.teaWeightKg ? Number(request.teaWeightKg) : 0,
        estimatedWeightKg: request.teaWeightKg,
        notes: request.notes,
        requestDate: createdAt,
        createdAt,
        status: assignment.status,
        ...(assignment.acceptedAt
          ? { acceptedAt: assignment.acceptedAt.toISOString() }
          : {}),
        ...(assignment.rejectedAt
          ? { rejectedAt: assignment.rejectedAt.toISOString() }
          : {}),
        rejectionReason: assignment.rejectionReason,
        ...(assignment.collectedAt
          ? { collectedAt: assignment.collectedAt.toISOString() }
          : {}),
        ...(assignment.collectedWeightKg
          ? { collectedWeightKg: assignment.collectedWeightKg }
          : {}),
        ...(assignment.deliveredAt
          ? { deliveredAt: assignment.deliveredAt.toISOString() }
          : {}),
        ...(assignment.receivedWeightKg
          ? { receivedWeightKg: assignment.receivedWeightKg }
          : {}),
      };
    });

    const cancelledRequests = cancelledRows.map((assignment) => {
      const request = assignment.request;
      const owner = ownerById.get(request.estate.ownerId);
      const createdAt = request.createdAt.toISOString();
      return {
        id: request.id,
        requestId: request.id,
        estateId: request.estateId,
        name: request.estate.name,
        estateName: request.estate.name,
        owner: owner?.name ?? 'Estate Owner',
        phone: owner?.contact ?? null,
        location: request.estate.location,
        address: request.estate.address,
        factoryId: request.factoryId!,
        factoryName: request.factory?.name ?? null,
        estimatedWeight: request.teaWeightKg ? Number(request.teaWeightKg) : 0,
        estimatedWeightKg: request.teaWeightKg,
        notes: request.notes,
        requestDate: createdAt,
        createdAt,
        status: 'cancelled' as const,
        cancelledAt: request.cancelledAt?.toISOString(),
        cancellationReason: request.cancellationReason,
      };
    });

    return [...pending, ...decidedRequests, ...cancelledRequests];
  }

  async accept(userId: number, requestId: number, now: Date = new Date()) {
    const agent = await this.agents.me(userId);
    const assignment = await this.requests.manager.transaction(
      async (manager) => {
        const request = await this.lockRequest(manager, requestId);
        this.assertOpen(request);
        await this.assertResponsibleAgent(request, agent, now);
        await this.assertNoPriorRejectionOrActiveAssignment(
          manager,
          requestId,
          agent.agentId,
        );

        const assignmentRepository = manager.getRepository(
          CollectionRequestAssignmentEntity,
        );
        const acceptedAssignment = assignmentRepository.create({
          requestId,
          agentId: agent.agentId,
          status: 'accepted',
          acceptedAt: now,
          rejectedAt: null,
        });
        const savedAssignment =
          await assignmentRepository.save(acceptedAssignment);

        request.status = 'accepted';
        await manager.getRepository(CollectionRequestEntity).save(request);
        return savedAssignment;
      },
    );

    await this.audit.record(
      { name: agent.name, role: 'Officer', sub: userId },
      {
        action: 'Accepted collection request',
        module: 'Collection',
        record: String(requestId),
      },
    );

    return {
      requestId,
      assignmentId: assignment.id,
      requestStatus: 'accepted' as const,
      assignmentStatus: 'accepted' as const,
      acceptedAt: assignment.acceptedAt?.toISOString() ?? now.toISOString(),
    };
  }

  async reject(
    userId: number,
    requestId: number,
    reason: string,
    now: Date = new Date(),
  ) {
    if (typeof reason !== 'string') {
      throw new BadRequestException('A rejection reason is required.');
    }
    const rejectionReason = reason.trim();
    if (!rejectionReason) {
      throw new BadRequestException('A rejection reason is required.');
    }

    const agent = await this.agents.me(userId);
    const assignment = await this.requests.manager.transaction(
      async (manager) => {
        const request = await this.lockRequest(manager, requestId);
        this.assertOpen(request);
        await this.assertResponsibleAgent(request, agent, now);
        await this.assertNoPriorRejectionOrActiveAssignment(
          manager,
          requestId,
          agent.agentId,
        );

        const assignmentRepository = manager.getRepository(
          CollectionRequestAssignmentEntity,
        );
        return assignmentRepository.save(
          assignmentRepository.create({
            requestId,
            agentId: agent.agentId,
            status: 'rejected',
            acceptedAt: null,
            rejectedAt: now,
            rejectionReason,
          }),
        );
      },
    );

    await this.audit.record(
      { name: agent.name, role: 'Officer', sub: userId },
      {
        action: 'Rejected collection request',
        module: 'Collection',
        record: String(requestId),
      },
    );

    return {
      requestId,
      assignmentId: assignment.id,
      requestStatus: 'open' as const,
      assignmentStatus: 'rejected' as const,
      rejectedAt: assignment.rejectedAt?.toISOString() ?? now.toISOString(),
      rejectionReason,
    };
  }

  async collect(
    userId: number,
    requestId: number,
    input: CollectCollectionRequestDto,
    now: Date = new Date(),
  ) {
    const weightKg = input.weightKg;
    if (
      !Number.isFinite(weightKg) ||
      weightKg < 0.01 ||
      weightKg > 99999999.99 ||
      Number(weightKg.toFixed(2)) !== weightKg
    ) {
      throw new BadRequestException(
        'Collected weight must be a positive number with at most two decimal places.',
      );
    }
    if (input.ownerConfirmed !== true) {
      throw new BadRequestException(
        'The estate must confirm the collected weight on this device.',
      );
    }
    if (
      typeof input.photoUri !== 'string' ||
      !input.photoUri.trim() ||
      input.photoUri.length > 2048
    ) {
      throw new BadRequestException(
        'A tea-weight photo is required to record this collection.',
      );
    }

    const agent = await this.agents.me(userId);
    const result = await this.requests.manager.transaction(async (manager) => {
      const request = await this.lockRequest(manager, requestId);
      if (
        request.factoryId !== agent.factoryId ||
        request.estate.status !== 'active'
      ) {
        throw new NotFoundException('Collection request not found.');
      }

      const assignments = manager.getRepository(
        CollectionRequestAssignmentEntity,
      );
      const assignment = await assignments.findOne({
        where: { requestId, agentId: agent.agentId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!assignment) {
        throw new NotFoundException(
          'This collection request is not assigned to you.',
        );
      }

      if (request.status === 'collected' && assignment.status === 'collected') {
        return { assignment, alreadyCollected: true };
      }
      if (request.status !== 'accepted' || assignment.status !== 'accepted') {
        throw new ConflictException(
          'Only an accepted collection request can be recorded as collected.',
        );
      }

      assignment.status = 'collected';
      assignment.collectedAt = now;
      assignment.collectedWeightKg = weightKg.toFixed(2);
      const savedAssignment = await assignments.save(assignment);

      request.status = 'collected';
      await manager.getRepository(CollectionRequestEntity).save(request);
      await manager.getRepository(TeaCollectionVerificationEntity).save({
        assignmentId: savedAssignment.id,
        verificationStage: 'collection',
        verificationMethod: 'in_app',
        verifiedByUserId: request.requestedByUserId,
        verifiedWeightKg: weightKg.toFixed(2),
        verifiedAt: now,
      });
      await manager.getRepository(TeaCollectionEvidenceEntity).save({
        assignmentId: savedAssignment.id,
        uploadedByUserId: userId,
        evidenceType: 'agent_collection_photo',
        filePath: input.photoUri.trim(),
      });

      return { assignment: savedAssignment, alreadyCollected: false };
    });

    if (!result.alreadyCollected) {
      await this.audit.record(
        { name: agent.name, role: 'Officer', sub: userId },
        {
          action: 'Recorded tea collection',
          module: 'Collection',
          record: String(requestId),
          details: `${result.assignment.collectedWeightKg} kg`,
        },
      );
    }

    return {
      requestId,
      assignmentId: result.assignment.id,
      requestStatus: 'collected' as const,
      assignmentStatus: 'collected' as const,
      collectedAt:
        result.assignment.collectedAt?.toISOString() ?? now.toISOString(),
      collectedWeightKg: result.assignment.collectedWeightKg,
    };
  }

  async cancel(
    userId: number,
    requestId: number,
    reason: string,
    now: Date = new Date(),
  ) {
    if (typeof reason !== 'string' || !reason.trim()) {
      throw new BadRequestException('A cancellation reason is required.');
    }
    const cancellationReason = reason.trim();
    if (cancellationReason.length > 1000) {
      throw new BadRequestException(
        'The cancellation reason must be 1000 characters or fewer.',
      );
    }

    const agent = await this.agents.me(userId);
    const result = await this.requests.manager.transaction(async (manager) => {
      const request = await this.lockRequest(manager, requestId);
      if (
        request.factoryId !== agent.factoryId ||
        request.estate.status !== 'active'
      ) {
        throw new NotFoundException('Collection request not found.');
      }

      const assignments = manager.getRepository(
        CollectionRequestAssignmentEntity,
      );
      const assignment = await assignments.findOne({
        where: { requestId, agentId: agent.agentId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!assignment) {
        throw new NotFoundException(
          'This collection request is not assigned to you.',
        );
      }
      if (request.status === 'cancelled' && assignment.status === 'cancelled') {
        return { assignment, alreadyCancelled: true };
      }
      if (request.status !== 'accepted' || assignment.status !== 'accepted') {
        throw new ConflictException(
          'Only an accepted collection request can be cancelled.',
        );
      }

      assignment.status = 'cancelled';
      assignment.cancelledAt = now;
      assignment.cancellationReason = cancellationReason;
      const savedAssignment = await assignments.save(assignment);

      request.status = 'cancelled';
      request.cancelledAt = now;
      request.cancellationReason = cancellationReason;
      request.cancelledByUserId = userId;
      await manager.getRepository(CollectionRequestEntity).save(request);

      return { assignment: savedAssignment, alreadyCancelled: false };
    });

    if (!result.alreadyCancelled) {
      await this.audit.record(
        { name: agent.name, role: 'Officer', sub: userId },
        {
          action: 'Cancelled accepted collection request',
          module: 'Collection',
          record: String(requestId),
          details: cancellationReason,
        },
      );
    }

    return {
      requestId,
      assignmentId: result.assignment.id,
      requestStatus: 'cancelled' as const,
      assignmentStatus: 'cancelled' as const,
      cancelledAt:
        result.assignment.cancelledAt?.toISOString() ?? now.toISOString(),
      cancellationReason: result.assignment.cancellationReason,
    };
  }

  private async lockRequest(
    manager: EntityManager,
    requestId: number,
  ): Promise<CollectionRequestEntity> {
    const request = await manager
      .getRepository(CollectionRequestEntity)
      .findOne({
        where: { id: requestId },
        relations: { estate: true },
        lock: { mode: 'pessimistic_write' },
      });
    if (!request || request.factoryId === null) {
      throw new NotFoundException('Collection request not found.');
    }
    return request;
  }

  private assertOpen(request: CollectionRequestEntity): void {
    if (request.status !== 'open') {
      throw new ConflictException(
        'This collection request is no longer pending.',
      );
    }
  }

  private async assertResponsibleAgent(
    request: CollectionRequestEntity,
    agent: Awaited<ReturnType<AgentSelfService['me']>>,
    now: Date,
  ): Promise<void> {
    if (
      request.factoryId !== agent.factoryId ||
      request.estate.status !== 'active' ||
      request.estate.routeId === null
    ) {
      throw new NotFoundException('Collection request not found.');
    }

    const route = await this.routes.findOne({
      where: {
        id: request.estate.routeId,
        factoryId: agent.factoryId,
        status: 'active',
      },
    });
    if (!route) {
      throw new NotFoundException('Collection request not found.');
    }

    const responsibleAgent = await this.routeResolver.getAgentForRoute(
      route.id,
      localDate(now),
    );
    if (responsibleAgent?.agentId !== agent.agentId) {
      throw new NotFoundException('Collection request not found.');
    }
  }

  private async assertNoPriorRejectionOrActiveAssignment(
    manager: EntityManager,
    requestId: number,
    agentId: number,
  ): Promise<void> {
    const repository = manager.getRepository(CollectionRequestAssignmentEntity);
    const priorRejection = await repository.findOne({
      where: { requestId, agentId, status: 'rejected' },
    });
    if (priorRejection) {
      throw new ConflictException(
        'You have already rejected this collection request.',
      );
    }

    const activeAssignment = await repository.findOne({
      where: {
        requestId,
        status: In(ACTIVE_ASSIGNMENT_STATUSES),
      },
    });
    if (activeAssignment) {
      throw new ConflictException(
        'This collection request has already been accepted.',
      );
    }
  }
}
