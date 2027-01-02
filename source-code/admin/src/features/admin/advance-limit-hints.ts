/*
  Bug hunt #288, #22: the advance limits are stored only by a Save on System Settings (no seed,
  migration or factory default sets them), so the server can tell which figures are still the
  built-in placeholders. The hint shows only for those; once saved, a figure is the factory's own.
*/
export type AdvanceLimitKey = 'salaryAmount' | 'salaryPct' | 'estateAmount'

export const PLACEHOLDER_HINT = 'Placeholder — confirm with the factory.'

/** The hint for one advance limit: shown until a Save on this page has stored that figure. */
export function advanceLimitHint(settings: Record<string, unknown> | undefined, key: AdvanceLimitKey): string | undefined {
  const confirmed = settings?.advanceLimitsConfirmed as Partial<Record<AdvanceLimitKey, unknown>> | undefined
  return confirmed?.[key] === true ? undefined : PLACEHOLDER_HINT
}
