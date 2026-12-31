import { describe, expect, it } from 'vitest'
import { advanceLimitHint, PLACEHOLDER_HINT } from './advance-limit-hints'
import pageSource from './SystemSettingsPage.tsx?raw'

describe('advance-limit placeholder hints (#288 #22)', () => {
  it('shows the hint only for figures the factory has not saved yet', () => {
    const settings = { advanceLimitsConfirmed: { salaryAmount: true, salaryPct: false } }
    expect(advanceLimitHint(settings, 'salaryAmount')).toBeUndefined()
    expect(advanceLimitHint(settings, 'salaryPct')).toBe(PLACEHOLDER_HINT)
    expect(advanceLimitHint(settings, 'estateAmount')).toBe(PLACEHOLDER_HINT)
  })

  it('treats missing information as a placeholder (older server, still loading)', () => {
    expect(advanceLimitHint(undefined, 'salaryAmount')).toBe(PLACEHOLDER_HINT)
    expect(advanceLimitHint({}, 'estateAmount')).toBe(PLACEHOLDER_HINT)
  })

  it('System Settings uses the rule for all three limits, never a fixed hint', () => {
    expect(pageSource).not.toContain('hint="Placeholder')
    for (const key of ['salaryAmount', 'salaryPct', 'estateAmount']) {
      expect(pageSource).toContain(`advanceLimitHint(settings, '${key}')`)
    }
  })
})
