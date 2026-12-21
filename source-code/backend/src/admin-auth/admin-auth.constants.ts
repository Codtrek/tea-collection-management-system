export const ADMIN_AUTH_COOKIE = 'harboost_admin_session';
export const ADMIN_AUTH_AUDIENCE = 'harboost-admin-portal';
export const ADMIN_SESSION_SCOPE = 'ADMIN_SESSION' as const;
export const PASSWORD_CHANGE_ONLY_SCOPE = 'PASSWORD_CHANGE_ONLY' as const;

export const ADMIN_ROLES = ['SUPER_ADMIN', 'PLATFORM_ADMIN'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];
export type AdminTokenScope =
  | typeof ADMIN_SESSION_SCOPE
  | typeof PASSWORD_CHANGE_ONLY_SCOPE;
