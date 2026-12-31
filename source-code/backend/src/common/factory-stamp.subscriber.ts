import { Injectable, Logger } from '@nestjs/common';
import {
  DataSource,
  type EntitySubscriberInterface,
  type InsertEvent,
} from 'typeorm';
import { currentFactoryScope } from '../auth/factory-scope';

type Row = Record<string, unknown>;
/** Where a row's factory can be read from: one id on the row, and the query it goes into. */
type Link = [property: string, sql: string];

const ROUTE: Link = ['routeId', 'SELECT factory_id FROM routes WHERE id = $1'];
const agent = (property: string): Link => [
  property,
  'SELECT factory_id FROM collection_agents WHERE id = $1',
];
/** A staff or agent login. */
const staff = (property: string): Link => [
  property,
  'SELECT factory_id FROM factory_employees WHERE user_id = $1',
];
const parent = (property: string, table: string): Link => [
  property,
  `SELECT factory_id FROM ${table} WHERE id = $1`,
];
/** The factory that approved the estate; for an estate that left, only if it had just one. */
const ESTATE: Link = [
  'estateId',
  `SELECT coalesce(max(factory_id) FILTER (WHERE status = 'approved'),
                   CASE WHEN count(DISTINCT factory_id) = 1 THEN min(factory_id) END) AS factory_id
     FROM estate_factory_memberships
    WHERE estate_id = $1 AND status IN ('approved', 'suspended', 'left')`,
];

interface StampRule {
  /** Tried in order; the first one that names a factory wins. */
  links: Link[];
  /** Rows every factory shares: never stamped. */
  shared?: (row: Row) => boolean;
  /** An empty factory is normal here, so it isn't logged. */
  mayBeEmpty?: true;
}

/**
 * How each factory-side table gets its factory: from the row it hangs on, else from the
 * signed-in portal user or agent. The same links as migration `FactoryOnEveryRecord`, plus the
 * tables made later with a required `factory_id`.
 */
export const FACTORY_STAMP_RULES: Readonly<Record<string, StampRule>> = {
  tea_collection_records: { links: [ROUTE, agent('agentId'), ESTATE] },
  settlements: { links: [ROUTE, ESTATE] },
  estate_advances: { links: [ESTATE] },
  // an estate being registered has no factory until one approves it
  estate_documents: { links: [ESTATE], mayBeEmpty: true },
  fertilizer_requests: { links: [ROUTE, ESTATE] },
  fertilizer_deliveries: {
    links: [parent('requestId', 'fertilizer_requests'), ROUTE, ESTATE],
  },
  fertilizer_charges: {
    links: [
      parent('fertilizerRequestId', 'fertilizer_requests'),
      parent('deliveryId', 'fertilizer_deliveries'),
      parent('stockMovementId', 'stock_movements'),
      ESTATE,
    ],
  },
  fertilizer_payments: {
    links: [parent('requestId', 'fertilizer_requests'), ESTATE],
  },
  stock_movements: {
    links: [
      parent('linkedRequestId', 'fertilizer_requests'),
      parent('batchId', 'fertilizer_batches'),
      ESTATE,
    ],
  },
  fertilizer_batches: { links: [] },
  employees: { links: [staff('userId')] },
  salary_advances: { links: [parent('employeeId', 'employees')] },
  employee_attendance: { links: [parent('employeeId', 'employees')] },
  payroll_runs: { links: [parent('employeeId', 'employees')] },
  // a role rate belongs to the factory that set it (M2); the services also set it themselves
  pay_rates: { links: [parent('employeeId', 'employees')] },
  pay_adjustments: { links: [staff('requestedByUserId')] },
  expense_entries: { links: [staff('createdByUserId')] },
  complaints: {
    links: [
      parent('collectionRecordId', 'tea_collection_records'),
      parent('fertilizerRequestId', 'fertilizer_requests'),
    ],
  },
  grade_correction_requests: {
    links: [parent('deliveryId', 'tea_collection_records')],
  },
  agent_day_status: { links: [agent('agentId')] },
  holiday_requests: { links: [staff('requestedByUserId')] },
  holidays: {
    links: [staff('createdByUserId')],
    shared: (r) => r.type !== 'closure',
  },
  // empty = a platform or system action
  audit_logs: { links: [staff('userId')], mayBeEmpty: true },
  // bank payment files (migration BankPaymentFiles): the service always sets the factory
  bank_payment_files: { links: [staff('createdByUserId')] },
  bank_payment_file_lines: {
    links: [parent('fileId', 'bank_payment_files')],
  },
  bank_payment_choices: {
    links: [
      parent('settlementId', 'settlements'),
      parent('payrollRunId', 'payroll_runs'),
    ],
  },
  bank_file_settings: { links: [staff('setByUserId')] },
};

/** At most one warning per table in this window. */
const WARN_EVERY_MS = 60_000;

/**
 * Multi-factory separation, step 1: every new factory-side record gets its `factory_id` here,
 * whichever service creates it, inside the same transaction. A value the caller already set is
 * kept. The factory never comes from the request: it is read from the parent row, or from the
 * caller's own login (`FactoryScopeInterceptor`).
 *
 * It never refuses a record. One that can't be stamped is saved without a factory and logged
 * (table name only); the later migration that makes the column required counts them.
 *
 * Raw SQL inserts don't pass through here: name `factory_id` in them.
 */
@Injectable()
export class FactoryStampSubscriber implements EntitySubscriberInterface {
  private readonly logger = new Logger('FactoryStamp');
  private readonly lastWarning = new Map<string, number>();

  constructor(dataSource: DataSource) {
    dataSource.subscribers.push(this);
  }

  async beforeInsert(event: InsertEvent<Row>): Promise<void> {
    const table = event.metadata.tableName;
    const rule = Object.hasOwn(FACTORY_STAMP_RULES, table)
      ? FACTORY_STAMP_RULES[table]
      : undefined;
    const row = event.entity;
    if (!rule || !row || typeof row.factoryId === 'number') return;
    if (rule.shared?.(row)) return;

    for (const [property, sql] of rule.links) {
      const id = row[property];
      if (id === null || id === undefined) continue;
      const found = (await event.queryRunner.query(sql, [id])) as {
        factory_id: number | null;
      }[];
      if (typeof found[0]?.factory_id === 'number') {
        row.factoryId = found[0].factory_id;
        return;
      }
    }

    const ctx = currentFactoryScope();
    if (
      ctx?.actorFactoryId !== undefined &&
      (ctx.kind === 'factory' || ctx.kind === 'agent')
    ) {
      row.factoryId = ctx.actorFactoryId;
      return;
    }
    if (!rule.mayBeEmpty) this.warn(table);
  }

  private warn(table: string): void {
    const now = Date.now();
    if (now - (this.lastWarning.get(table) ?? 0) < WARN_EVERY_MS) return;
    this.lastWarning.set(table, now);
    this.logger.warn(`A new ${table} row has no factory.`);
  }
}
