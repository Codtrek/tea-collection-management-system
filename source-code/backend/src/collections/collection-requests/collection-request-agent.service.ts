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
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  acceptedAt?: string;
  rejectedAt?: string;
  rejectionReason?: string | null;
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
          status: In(['accepted', 'rejected', 'cancelled']),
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
        status: assignment.status as 'accepted' | 'rejected',
        ...(assignment.acceptedAt
          ? { acceptedAt: assignment.acceptedAt.toISOString() }
          : {}),
        ...(assignment.rejectedAt
          ? { rejectedAt: assignment.rejectedAt.toISOString() }
          : {}),
        rejectionReason: assignment.rejectionReason,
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
        const request = await this.lockRequest(
          manager,
          requestId,
          agent.factoryId,
        );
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
        const request = await this.lockRequest(
          manager,
          requestId,
          agent.factoryId,
        );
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

  /**
   * The request, locked, **in the agent's factory**. Another factory's request is 404 here,
   * before any state check, so its status (open, accepted, …) is never revealed.
   */
  private async lockRequest(
    manager: EntityManager,
    requestId: number,
    factoryId: number,
  ): Promise<CollectionRequestEntity> {
    const request = await manager
      .getRepository(CollectionRequestEntity)
      .findOne({
        where: { id: requestId },
        relations: { estate: true },
        lock: { mode: 'pessimistic_write' },
      });
    if (!request || request.factoryId !== factoryId) {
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
