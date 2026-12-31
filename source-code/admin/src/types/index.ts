/* Shared domain + auth types for the Harboost portal. */

export type Role = 'Administrator' | 'Officer' | 'Manager'

/** Modules that permissions gate against (mirrors the IA §3 groups). */
export type ModuleKey =
  | 'dashboard'
  | 'collection'
  | 'fertilizer'
  | 'estateOwners'
  | 'estateAdvances'
  | 'estateMemberships'
  | 'holidayCalendar'
  | 'holidayStatutory'
  | 'payroll'
  | 'advances'
  | 'employees'
  | 'attendance'
  | 'performance'
  | 'reports'
  | 'expenses'
  | 'itemPrices'
  | 'payRates'
  | 'bankFiles'
  | 'bankFilesCancel'
  | 'dispatch'
  | 'routes'
  | 'grading'
  | 'gradingApproval'
  | 'fertilizerApproval'
  | 'fertilizerManagerApproval'
  | 'administration'

/** Ordered so that a higher level implies the lower ones. */
export type PermissionLevel = 'none' | 'view' | 'edit' | 'approve'

export interface User {
  id: string
  name: string
  role: Role
  /** users.phone — the DB's login identifier (rural mobile users, not email). */
  phone: string
  factory: string
  /**
   * Server-driven permission map for this user's role (from the factory's `role_permissions`,
   * ADM-02) — the only source; `can()`/`level()` read a missing key as None. Missing or empty
   * means it didn't load: AppShell then shows "permissions couldn't be loaded", never an empty menu.
   */
  permissions?: Record<ModuleKey, PermissionLevel>
  /** a temporary password is in use: the portal sends the user to change it before anything else */
  mustChangePassword?: boolean
  /** the live idle limit (System Settings → Session & security); the portal warns 2 minutes before */
  idleMinutes?: number
  /** GET /auth/me only (Profile): the login's contact email, or null */
  email?: string | null
  /** GET /auth/me only (Profile): the HR record's NIC, or null */
  nic?: string | null
}

export type NotificationTone = 'success' | 'warning' | 'danger' | 'info'

export interface AppNotification {
  id: string
  tone: NotificationTone
  title: string
  time: string // ISO
  read: boolean
  /** notification type per master §15, used for filtering */
  type: string
  /** route to navigate to on click */
  href?: string
}
