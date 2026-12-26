/**
 * The portal password rule, shown under the field and checked early so the user doesn't wait
 * for a round trip. The server checks the same rule (`backend/src/auth/password-rule.ts`) and
 * its answer is what counts.
 */
export const PASSWORD_RULE_TEXT = 'Use 8 to 72 characters, with at least one letter and one number.'

/** The rule text when the password breaks the rule, otherwise null. */
export function passwordRuleError(password: string): string | null {
  if (
    Array.from(password).length < 8 ||
    new TextEncoder().encode(password).length > 72 ||
    !/\p{L}/u.test(password) ||
    !/\p{N}/u.test(password)
  ) {
    return PASSWORD_RULE_TEXT
  }
  return null
}
