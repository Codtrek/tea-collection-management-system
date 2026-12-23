/**
 * The server's advance-limit verdict (backend advances/advance-limits.ts). The forms and the
 * detail page show it as the server words it; the portal never works a limit out.
 */
export type AdvanceLimitRule = 'inactive' | 'one_open' | 'cap'

export interface AdvanceLimitVerdict {
  ok: boolean
  /** the most that may be requested / issued now; null when a rule refuses before the cap */
  limitRs: number | null
  /** "You can request up to Rs. 32,500: …"; null when refused */
  limitText: string | null
  refusal: { rule: AdvanceLimitRule; message: string } | null
}

/** Estate advances: the issuer may not be the estate's owner (same login, or the same NIC). */
export interface SelfIssueCheck {
  blocked: boolean
  reason: string | null
  /** false when a NIC is missing — the server notes it on the audit row */
  identityChecked: boolean
}

/** What the form shows under the amount: the refusal if there is one, else the limit. */
export function limitLine(v: AdvanceLimitVerdict | undefined): { text: string; refused: boolean } | null {
  if (!v) return null
  if (v.refusal) return { text: v.refusal.message, refused: true }
  return v.limitText ? { text: v.limitText, refused: false } : null
}
