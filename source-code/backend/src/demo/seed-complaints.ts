import type { Client } from 'pg';
import { toAppRole } from '../auth/role-map';
import {
  COMPLAINT_ACTIONS,
  complaintCode,
  complaintHref,
} from '../collections/complaint-map';
import type { DbRole } from '../users/user.entity';

/**
 * Local seeds only: a weight complaint on a seeded delivery, with the audit rows its page reads
 * as history, and the delivery's banner pointing at it. Re-running finds the delivery's
 * complaint again instead of adding a second one.
 */
export interface ComplaintSeed {
  deliveryId: string;
  description: string;
  /** who raised it (users.id): a person from the portal, or grading (the person who graded) */
  raisedBy: { userId: number; byGrading?: boolean };
  raisedAt: string;
  steps?: {
    kind: 'acknowledged' | 'resolved';
    userId: number;
    at: string;
    note?: string;
  }[];
}

/** Inserts one row and returns its key; `seed:demo` passes its own, which records the row. */
export type InsertRow = (
  table: string,
  row: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

const plainInsert =
  (db: Client): InsertRow =>
  async (table, row) => {
    const cols = Object.keys(row);
    const res = await db.query(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      cols.map((c) => row[c]),
    );
    return res.rows[0] as Record<string, unknown>;
  };

async function person(db: Client, userId: number) {
  const { rows } = await db.query<{ id: number; name: string; role: DbRole }>(
    `SELECT id, name, role FROM users WHERE id = $1`,
    [userId],
  );
  if (!rows[0])
    throw new Error('A complaint names a user the seed has not made.');
  return rows[0];
}

/** Audit ids are 'AUD-00001'…: the next free number. */
async function nextAuditId(db: Client): Promise<string> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT coalesce(max(substring(id FROM 5)::int), 0) + 1 AS n
       FROM audit_logs WHERE id ~ '^AUD-[0-9]+$'`,
  );
  return `AUD-${String(rows[0].n).padStart(5, '0')}`;
}

/** The complaint's id, or null when the delivery isn't seeded. */
export async function seedComplaint(
  db: Client,
  factoryId: number,
  s: ComplaintSeed,
  insertRow: InsertRow = plainInsert(db),
): Promise<number | null> {
  const record = await db.query<{ id: string }>(
    `SELECT id FROM tea_collection_records WHERE id = $1`,
    [s.deliveryId],
  );
  if (!record.rows[0]) return null;

  const audit = async (
    userId: number,
    at: string,
    complaintId: number,
    action: string,
    extra: { details?: string; reason?: string },
  ) => {
    const who = await person(db, userId);
    await insertRow('audit_logs', {
      id: await nextAuditId(db),
      created_at: at,
      user_id: who.id,
      user_name: who.name,
      role: toAppRole(who.role),
      action,
      module: 'Collection',
      record: complaintCode(complaintId),
      record_href: complaintHref(complaintId),
      details: extra.details ?? null,
      reason: extra.reason ?? null,
      factory_id: factoryId,
    });
  };

  const existing = await db.query<{ id: number; description: string }>(
    `SELECT id, description FROM complaints
      WHERE collection_record_id = $1 AND type = 'weight_mismatch'
      ORDER BY id LIMIT 1`,
    [s.deliveryId],
  );
  let id = existing.rows[0]?.id;
  if (id === undefined) {
    const status = s.steps?.[s.steps.length - 1]?.kind ?? 'open';
    const inserted = await insertRow('complaints', {
      type: 'weight_mismatch',
      raised_by_user_id: s.raisedBy.userId,
      collection_record_id: s.deliveryId,
      description: s.description,
      status,
      created_at: s.raisedAt,
      factory_id: factoryId,
    });
    id = Number(inserted.id);
    await audit(
      s.raisedBy.userId,
      s.raisedAt,
      id,
      s.raisedBy.byGrading
        ? COMPLAINT_ACTIONS.raisedBySystem
        : COMPLAINT_ACTIONS.raisedByPerson,
      { details: `Delivery ${s.deliveryId}: ${s.description}` },
    );
    for (const step of s.steps ?? []) {
      await audit(
        step.userId,
        step.at,
        id,
        step.kind === 'resolved'
          ? COMPLAINT_ACTIONS.resolved
          : COMPLAINT_ACTIONS.acknowledged,
        step.kind === 'resolved' ? { reason: step.note } : {},
      );
    }
  }
  // the delivery's banner points at its complaint
  await db.query(
    `UPDATE tea_collection_records SET mismatch = $2::jsonb WHERE id = $1`,
    [
      s.deliveryId,
      JSON.stringify({
        complaintId: complaintCode(id),
        note: existing.rows[0]?.description ?? s.description,
      }),
    ],
  );
  return id;
}

/** users.id of a seeded staff login, by phone or by role (the oldest one). */
export async function staffId(
  db: Client,
  by: { phone: string } | { role: DbRole },
): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    'phone' in by
      ? `SELECT id FROM users WHERE phone = $1`
      : `SELECT id FROM users WHERE role = $1 ORDER BY id LIMIT 1`,
    ['phone' in by ? by.phone : by.role],
  );
  if (!rows[0])
    throw new Error('A complaint names a user the seed has not made.');
  return rows[0].id;
}
