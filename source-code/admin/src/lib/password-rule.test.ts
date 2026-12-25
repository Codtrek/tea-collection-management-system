import { describe, expect, it } from 'vitest'
import { PASSWORD_RULE_TEXT, passwordRuleError } from './password-rule'

describe('passwordRuleError (same rule as the server)', () => {
  it.each(['abc1234', 'abcdefghij', '1234567890', 'a1' + 'x'.repeat(71)])('refuses %s', (pw) => {
    expect(passwordRuleError(pw)).toBe(PASSWORD_RULE_TEXT)
  })
  it.each(['abcdefg1', 'Tea-leaf 2026!', 'අආඇඈඉඊ12', 'a1' + 'x'.repeat(70)])('accepts %s', (pw) => {
    expect(passwordRuleError(pw)).toBeNull()
  })
})
