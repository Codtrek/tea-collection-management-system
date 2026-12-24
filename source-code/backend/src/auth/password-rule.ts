/**
 * The one password rule for portal users choosing their own password: on Profile and at the
 * first sign-in after a temporary password (`AuthService.changePortalPassword`). Existing
 * passwords keep working until they are changed. The portal shows the same text under the field
 * (`admin/src/lib/password-rule.ts`); the server is what decides.
 */
export const PASSWORD_RULE_TEXT =
  'Use 8 to 72 characters, with at least one letter and one number.';

/** bcrypt reads at most 72 bytes; anything longer would be silently cut. */
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_MIN_CHARS = 8;

/** The rule text when the password breaks the rule, otherwise null. */
export function passwordRuleError(password: string): string | null {
  if (
    Array.from(password).length < PASSWORD_MIN_CHARS ||
    Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES ||
    !/\p{L}/u.test(password) ||
    !/\p{N}/u.test(password)
  ) {
    return PASSWORD_RULE_TEXT;
  }
  return null;
}
