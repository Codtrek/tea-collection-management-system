import type { EntityManager } from 'typeorm';
import { RolePermissionEntity } from '../admin/role-permission.entity';
import type { ModuleKey, PermissionLevel } from '../admin/admin-map';
import { levelAtLeast } from '../auth/permissions';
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
 * - `toRequester`: the person who asked (by users.id; a NULL id — an old request — gets none);
 * - `toHolders`: everyone in the factory whose role has `module` at `level` or above in
 *   `role_permissions`.
 * Both skip the person who acted, users who aren't active, and users with no factory-portal
 * login in a factory.
 */

export interface InboxItem {
  type: PortalInboxType;
  title: string;
  body: string;
  refType: PortalInboxRef;
  refKey: string;
}

/** Who acted: their users.id, and their factory when the request carried it. */
export interface InboxActor {
  sub?: number | null;
  factoryId?: number;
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
  if (factoryId === null) return 0;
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
    .find({ where: { module: need.module } });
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
  const factoryId =
    actor.factoryId ?? (actor.sub ? await portalFactoryOf(m, actor.sub) : null);
  if (factoryId === null || factoryId === undefined) return 0;
  let sent = 0;
  for (const userId of await holderIds(m, factoryId, need)) {
    if (userId === actor.sub) continue;
    await write(m, userId, factoryId, item);
    sent += 1;
  }
  return sent;
}
