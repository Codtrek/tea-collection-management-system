import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import type { AppRole } from '../auth/role-map';
import { AuditLogEntity } from './audit-log.entity';
import {
  formatAuditId,
  type AuditModuleName,
  type PublicAuditEntry,
} from './audit-map';

/** Who performed the action. `sub` (users.id) is optional — name/role suffice. */
export interface AuditActor {
  name: string;
  /** 'System' for automatic events with no acting user (e.g. a login lockout). */
  role: AppRole | 'System';
  sub?: number | null;
}

/** The actor for automatic events (no user row). */
export const SYSTEM_ACTOR: AuditActor = {
  name: 'System',
  role: 'System',
  sub: null,
};

export interface AuditRecordInput {
  action: string;
  module: AuditModuleName;
  record?: string;
  recordHref?: string;
  details?: string;
  /** Structured before → after (user / role / permission changes). */
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  reason?: string;
  /**
   * The factory the entry belongs to, for an actor with no factory login (an estate owner deciding
   * on a request to that factory). Staff entries get theirs from the login, so leave it out.
   */
  factoryId?: number;
}

export interface AuditListFilters {
  /** whose log: only the rows of actions taken by this factory's staff */
  factoryId: number;
  module?: string;
  user?: string;
  search?: string;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    @InjectRepository(AuditLogEntity)
    private readonly auditRepo: Repository<AuditLogEntity>,
  ) {}

  /**
   * Best-effort — an audit write must NEVER break or roll back the business
   * mutation that triggered it. Any failure is logged and swallowed, so
   * callers can `await this.audit.record(...)` after a successful save without
   * guarding it themselves.
   *
   * Pass the caller's transaction `manager` to write the entry inside it: a
   * decision that rolls back then takes its audit entry with it. The insert
   * runs in a savepoint (a nested `manager.transaction`), so a failed audit
   * write rolls back only itself and the decision still commits.
   *
   * Money decisions use `recordOrThrow` instead.
   */
  async record(
    actor: AuditActor,
    input: AuditRecordInput,
    manager?: EntityManager,
  ): Promise<void> {
    try {
      await this.write(actor, input, manager);
    } catch (err) {
      this.logger.error(
        `Failed to record audit entry (${input.module}: ${input.action}): ${String(err)}`,
      );
    }
  }

  /**
   * Fail-closed: for money decisions (pay changes, advances and their reschedules and
   * repayments, payroll, settlements, fertilizer approvals). No money action commits without
   * its audit row: write it as the LAST step inside the decision's transaction, through that
   * transaction's `manager`; if the write fails, this throws and the whole transaction (money
   * rows and inbox items included) rolls back.
   *
   * Each insert still runs in its own savepoint, so an id collision can be retried without
   * aborting the caller's transaction; only a final failure reaches the caller.
   */
  async recordOrThrow(
    actor: AuditActor,
    input: AuditRecordInput,
    manager: EntityManager,
  ): Promise<void> {
    try {
      await this.write(actor, input, manager);
    } catch (err) {
      this.logger.error(
        `Audit entry failed, so the decision is cancelled (${input.module}: ${input.action}): ${String(err)}`,
      );
      throw err;
    }
  }

  private async write(
    actor: AuditActor,
    input: AuditRecordInput,
    manager?: EntityManager,
  ): Promise<void> {
    // Inside a transaction every statement here gets its own savepoint, so a failure aborts
    // only that statement, never the caller's transaction.
    const inTx = <T>(run: (repo: Repository<AuditLogEntity>) => Promise<T>) =>
      manager
        ? manager.transaction((m) => run(m.getRepository(AuditLogEntity)))
        : run(this.auditRepo);
    // `count()+1` can collide when two writes race (or a row was removed): retry on the PK.
    let seq = (await inTx((r) => r.count())) + 1;
    for (let attempt = 0; ; attempt++) {
      const entity = this.auditRepo.create({
        id: formatAuditId(seq),
        userId: actor.sub ?? null,
        userName: actor.name,
        role: actor.role,
        action: input.action,
        module: input.module,
        record: input.record ?? null,
        recordHref: input.recordHref ?? null,
        details: input.details ?? null,
        before: input.before ?? null,
        after: input.after ?? null,
        reason: input.reason ?? null,
        ...(input.factoryId !== undefined
          ? { factoryId: input.factoryId }
          : {}),
      });
      try {
        // jsonb columns: TypeORM's deep-partial type can't express `Record<string, unknown>`
        await inTx((r) =>
          r.insert(entity as QueryDeepPartialEntity<AuditLogEntity>),
        );
        return;
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code !== '23505' || attempt >= 4) throw err;
        seq += 1 + attempt;
      }
    }
  }

  /** ADM-04 — one factory's log, newest first, optionally filtered. Small table; filtered in memory. */
  async list(filters: AuditListFilters): Promise<PublicAuditEntry[]> {
    const rows = await this.auditRepo.find({
      where: { factoryId: filters.factoryId },
      order: { createdAt: 'DESC' },
    });
    const q = filters.search?.toLowerCase().trim();
    return rows
      .filter((r) => !filters.module || r.module === filters.module)
      .filter((r) => !filters.user || r.userName === filters.user)
      .filter((r) => {
        if (!q) return true;
        return (
          r.action.toLowerCase().includes(q) ||
          (r.record ?? '').toLowerCase().includes(q) ||
          (r.details ?? '').toLowerCase().includes(q)
        );
      })
      .map((r) => this.toPublic(r));
  }

  /** Every entry that links to one record page (e.g. `/routes/7`), newest first. */
  async forRecord(recordHref: string): Promise<PublicAuditEntry[]> {
    const rows = await this.auditRepo.find({
      where: { recordHref },
      order: { createdAt: 'DESC' },
    });
    return rows.map((r) => this.toPublic(r));
  }

  /** One action's entries on several record pages (e.g. every route an agent held). */
  async forRecords(
    recordHrefs: string[],
    action: string,
  ): Promise<PublicAuditEntry[]> {
    if (recordHrefs.length === 0) return [];
    const rows = await this.auditRepo.find({
      where: { recordHref: In(recordHrefs), action },
      order: { createdAt: 'DESC' },
    });
    return rows.map((r) => this.toPublic(r));
  }

  private toPublic(row: AuditLogEntity): PublicAuditEntry {
    return {
      id: row.id,
      timestamp: row.createdAt.toISOString(),
      user: row.userName,
      role: row.role,
      action: row.action,
      module: row.module,
      record: row.record ?? undefined,
      recordHref: row.recordHref ?? undefined,
      details: row.details ?? undefined,
      before: row.before ?? undefined,
      after: row.after ?? undefined,
      reason: row.reason ?? undefined,
    };
  }
}
