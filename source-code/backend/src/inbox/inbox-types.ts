/**
 * The portal inbox's event types (System Settings Part 2, PR 3). The inbox reads, and the 90-day
 * clean-up deletes, only these types, and only rows with a factory (`factory_id`), which only
 * factory-portal users' rows have. 'complaint' is also the owner app's type for a resolved weight
 * complaint: that row has no factory, so the recipient, never the text, tells the two apart.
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
  // a new weight complaint, to the factory's Managers (#208)
  'complaint',
  // a fertilizer or beneficiary batch close to expiry, to the factory's Managers (#175). The owner
  // app also writes this type, always without a factory, so the inbox never shows or purges those.
  'fertilizer_update',
  // a delivery's grading is final, to the factory's Officers (#175). The owner's own notice of the
  // same type is always written without a factory, so the inbox never shows or purges it.
  'delivery_graded',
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
  'complaint',
  'fertilizer_batch',
] as const;

export type PortalInboxRef = (typeof PORTAL_INBOX_REFS)[number];

/** Inbox items older than this are deleted by the daily clean-up (Q3 = 90 days). */
export const INBOX_RETENTION_DAYS = 90;
