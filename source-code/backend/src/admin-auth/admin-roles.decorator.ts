import { SetMetadata } from '@nestjs/common';
import type { AdminRole } from './admin-auth.constants';

export const ADMIN_ROLES_METADATA = 'admin-auth:roles';

export const AdminRoles = (...roles: AdminRole[]) =>
  SetMetadata(ADMIN_ROLES_METADATA, roles);
