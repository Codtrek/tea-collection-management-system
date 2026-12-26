/**
 * The portal inbox's event types (System Settings Part 2, PR 3). They are written only for
 * factory-portal users and never for agents or estate owners, so the type alone tells a portal
 * inbox row from the agent app's and the owner app's rows in the same `notifications` table:
 * the inbox reads, and the 90-day clean-up deletes, only these types.
 *
 * Nothing the dashboard's "Needs your action" queue already shows becomes an inbox item: the
 * queue is open work right now, the inbox is what happened to you (Administration-Addendum §11).
 */
export const PORTAL_INBOX_TYPES = [
  'advance_decided',
  'advance_reschedule_decided',
  'estate_advance_reschedule_decided',
  'pay_change_decided',
  'holiday_request_decided',
  'holiday_changed',
  'payroll_processed',
  'settlement_processed',
  'grade_correction_decided',
  'bank_file_cancel_requested',
  'bank_file_cancel_decided',
] as const;

export type PortalInboxType = (typeof PORTAL_INBOX_TYPES)[number];

export const isPortalInboxType = (type: string): type is PortalInboxType =>
  (PORTAL_INBOX_TYPES as readonly string[]).includes(type);

/** What an inbox row points at; the portal maps it to a page (`inbox-links.ts` on the portal). */
export const PORTAL_INBOX_REFS = [
  'salary_advance',
  'estate_advance',
  'pay_change',
  'holidays',
  'payroll_period',
  'settlement_month',
  'delivery',
  'bank_file',
] as const;

export type PortalInboxRef = (typeof PORTAL_INBOX_REFS)[number];

/** Inbox items older than this are deleted by the daily clean-up (Q3 = 90 days). */
export const INBOX_RETENTION_DAYS = 90;
