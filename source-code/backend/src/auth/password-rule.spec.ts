import { PASSWORD_RULE_TEXT, passwordRuleError } from './password-rule';

describe('passwordRuleError — 8 to 72 characters, a letter and a number', () => {
  it.each([
    ['too short', 'abc1234'],
    ['no number', 'abcdefghij'],
    ['no letter', '1234567890'],
    ['only symbols and spaces', '!!!!    ####'],
    ['over 72 bytes', 'a1' + 'x'.repeat(71)],
    ['over 72 bytes in a non-Latin script', 'a1' + 'අ'.repeat(24)],
  ])('refuses %s', (_label, pw) => {
    expect(passwordRuleError(pw)).toBe(PASSWORD_RULE_TEXT);
  });

  it.each([
    ['exactly 8, letter + number', 'abcdefg1'],
    ['exactly 72 bytes', 'a1' + 'x'.repeat(70)],
    ['a Sinhala letter counts as a letter', 'අආඇඈඉඊ12'],
    ['symbols are allowed', 'Tea-leaf 2026!'],
  ])('accepts %s', (_label, pw) => {
    expect(passwordRuleError(pw)).toBeNull();
  });
});
