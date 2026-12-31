import type { PermissionLevel } from '@/types'

/*
  Data-driven permission checks (visual-foundations open-item #11). Real checks read the signed-in
  user's map rather than hardcoding `if (role === 'Officer')`.

  The ONLY source is the server: login and `/auth/me` attach the role's map from the factory's own
  `role_permissions` rows onto `User.permissions`, and `AuthContext.level()` reads it (a missing key
  is None, as on the server). The default matrix exists once, in the backend
  (`backend/src/auth/default-permissions.ts`): what a new factory gets, what `seed.ts` writes and
  what Restore defaults uses. The portal keeps no copy (#190).
*/

const LEVEL_RANK: Record<PermissionLevel, number> = {
  none: 0,
  view: 1,
  edit: 2,
  approve: 3,
}

/** True when `have` meets or exceeds `required`. */
export function meets(have: PermissionLevel, required: PermissionLevel): boolean {
  return LEVEL_RANK[have] >= LEVEL_RANK[required]
}
