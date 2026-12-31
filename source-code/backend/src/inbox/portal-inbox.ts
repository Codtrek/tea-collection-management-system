import type { EntityManager } from 'typeorm';
import { RolePermissionEntity } from '../admin/role-permission.entity';
import type { ModuleKey, PermissionLevel } from '../admin/admin-map';
import { levelAtLeast } from '../auth/permissions';
import { actorFactoryId } from '../auth/session-check';
import { toAppRole } from '../auth/role-map';
import { NotificationEntity } from '../dispatch/notification.entity';
import { FactoryEmployee } from '../users/factory-employee.entity';
import { User, type DbRole } from '../users/user.entity';
import type { PortalInboxRef, PortalInboxType } from './inbox-types';

/**
 * Writes portal inbox items. Every function takes the EntityManager of the decision's own
 * transaction, so an item exists exactly when its decision committed: a decision that rolls
 * back never leaves one, and an item that can't be written rolls the decision back with it.
 *
 * Who gets one is decided here, never by role name:
 * - `toRequester`: the person who asked (by users.id; a NULL id — an old request — gets none),
 *   only when they work at the same factory as the person who acted;
 * - `toHolders`: everyone in the acting person's factory whose role has `module` at `level` or
 *   above in `role_permissions`.
 * Both skip the person who acted, users who aren't active, and users with no factory-portal
 * login in a factory. Nobody at another factory ever gets an item: the factory is the acting
 * person's (from the session check), and every decision has already loaded its record with that
 * factory.
 */

export interface InboxItem {
  type: PortalInboxType;
  title: string;
  body: string;
  refType: PortalInboxRef;
  refKey: string;
}

/** Who acted: their users.id, and their factory (from the session check). */
export interface InboxActor {
  sub?: number | null;
  factoryId: number;
}

/** The acting person for an inbox write; a login with no factory is refused (403). */
export function inboxActor(actor: {
  sub?: number | null;
  factoryId?: number;
}): InboxActor {
  return { sub: actor.sub, factoryId: actorFactoryId(actor) };
}

const PORTAL_DB_ROLES: DbRole[] = [
  'factory_admin',
  'factory_officer',
  'factory_manager',
];

/** An active factory-portal user's factory; null for anyone else. */
async function portalFactoryOf(
  m: EntityManager,
  userId: number,
): Promise<number | null> {
  const user = await m.getRepository(User).findOne({ where: { id: userId } });
  if (!user || user.status !== 'active') return null;
  if (!PORTAL_DB_ROLES.includes(user.role)) return null;
  const profile = await m
    .getRepository(FactoryEmployee)
    .findOne({ where: { user_id: userId } });
  return profile?.factory_id ?? null;
}

async function write(
  m: EntityManager,
  userId: number,
  factoryId: number,
  item: InboxItem,
): Promise<void> {
  const repo = m.getRepository(NotificationEntity);
  await repo.save(
    repo.create({
      userId,
      factoryId,
      type: item.type,
      title: item.title.slice(0, 150),
      body: item.body,
      isRead: false,
      readAt: null,
      referenceType: item.refType,
      referenceKey: item.refKey.slice(0, 50),
      referenceId: null,
      dedupeKey: null,
    }),
  );
}

/** The decision on something a person asked for, to that person. */
export async function toRequester(
  m: EntityManager,
  actor: InboxActor,
  requesterUserId: number | null | undefined,
  item: InboxItem,
): Promise<number> {
  if (!requesterUserId || requesterUserId === actor.sub) return 0;
  const factoryId = await portalFactoryOf(m, requesterUserId);
  // someone who now works at another factory (or at none) is not told about this one's decision
  if (factoryId === null || factoryId !== actor.factoryId) return 0;
  await write(m, requesterUserId, factoryId, item);
  return 1;
}

/** Active portal users of one factory whose role has `module` at `level` or above. */
export async function holderIds(
  m: EntityManager,
  factoryId: number,
  need: { module: ModuleKey; level: Exclude<PermissionLevel, 'none'> },
): Promise<number[]> {
  const grants = await m
    .getRepository(RolePermissionEntity)
    // the factory's own matrix (M2): a role's grant in another factory doesn't count here
    .find({ where: { factoryId, module: need.module } });
  const roles = new Set(
    grants.filter((g) => levelAtLeast(g.level, need.level)).map((g) => g.role),
  );
  if (roles.size === 0) return [];

  const staff = await m
    .getRepository(FactoryEmployee)
    .find({ where: { factory_id: factoryId } });
  const ids: number[] = [];
  for (const s of staff) {
    const user = await m
      .getRepository(User)
      .findOne({ where: { id: s.user_id } });
    if (!user || user.status !== 'active') continue;
    if (!PORTAL_DB_ROLES.includes(user.role)) continue;
    if (roles.has(toAppRole(user.role))) ids.push(user.id);
  }
  return ids;
}

/** An event, to everyone in the actor's factory who holds `module` at `level` or above. */
export async function toHolders(
  m: EntityManager,
  actor: InboxActor,
  need: { module: ModuleKey; level: Exclude<PermissionLevel, 'none'> },
  item: InboxItem,
): Promise<number> {
  const factoryId = actor.factoryId;
  let sent = 0;
  for (const userId of await holderIds(m, factoryId, need)) {
    if (userId === actor.sub) continue;
    await write(m, userId, factoryId, item);
    sent += 1;
  }
  return sent;
}

/** The active staff of one factory with one portal role (users.id). */
export async function factoryStaffIds(
  m: EntityManager,
  factoryId: number,
  role: 'factory_manager' | 'factory_officer' | 'factory_admin',
): Promise<number[]> {
  const staff = await m
    .getRepository(FactoryEmployee)
    .find({ where: { factory_id: factoryId } });
  const ids: number[] = [];
  for (const s of staff) {
    const user = await m
      .getRepository(User)
      .findOne({ where: { id: s.user_id } });
    if (!user || user.status !== 'active' || user.role !== role) continue;
    ids.push(user.id);
  }
  return ids;
}

/** The active Managers of one factory (users.id), as `toFactoryManagers` and the expiry notices use. */
export const factoryManagerIds = (m: EntityManager, factoryId: number) =>
  factoryStaffIds(m, factoryId, 'factory_manager');

/** An event, to the active Managers of the actor's factory, never to the person who acted. */
export async function toFactoryManagers(
  m: EntityManager,
  actor: InboxActor,
  item: InboxItem,
): Promise<number> {
  let sent = 0;
  for (const userId of await factoryManagerIds(m, actor.factoryId)) {
    if (userId === actor.sub) continue;
    await write(m, userId, actor.factoryId, item);
    sent += 1;
  }
  return sent;
}

/**
 * A notice nobody acted on (a scheduled check), written at most once per `dedupeKey`: a second
 * write with the same key — a rerun, or another server running the same check — does nothing.
 * Returns 1 when it wrote the row, 0 when one was already there.
 */
export async function writeOnce(
  m: EntityManager,
  userId: number,
  factoryId: number,
  item: InboxItem,
  dedupeKey: string,
): Promise<number> {
  const rows = await m.query<{ id: number }[]>(
    `INSERT INTO notifications
       (user_id, factory_id, type, title, body, is_read, reference_type, reference_key, dedupe_key)
     VALUES ($1, $2, $3, $4, $5, false, $6, $7, $8)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
     RETURNING id`,
    [
      userId,
      factoryId,
      item.type,
      item.title.slice(0, 150),
      item.body,
      item.refType,
      item.refKey.slice(0, 50),
      dedupeKey.slice(0, 80),
    ],
  );
  return rows.length;
}
