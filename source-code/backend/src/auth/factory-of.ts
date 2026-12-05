import type { Repository } from 'typeorm';
import type { FactoryEmployee } from '../users/factory-employee.entity';
import type { PortalFactory } from './session-check';

/**
 * The factory a factory-side login belongs to (portal staff and collection agents alike):
 * `factory_employees.factory_id` and that factory's status. Read from the database on every
 * request; a token never names a factory.
 */
export async function factoryOf(
  profiles: Repository<FactoryEmployee>,
  userId: number,
): Promise<PortalFactory | null> {
  const profile = await profiles.findOne({
    where: { user_id: userId },
    relations: { factory: true },
  });
  return profile?.factory
    ? { id: profile.factory.id, status: profile.factory.status }
    : null;
}
