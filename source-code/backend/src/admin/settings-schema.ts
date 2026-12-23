import {
  SECURITY_RANGES,
  SECURITY_SETTINGS_KEY,
  inSecurityRange,
  type SecuritySettings,
} from '../auth/security-settings';

/**
 * What `PUT /admin/settings` may write (System Settings Part 2). Before this, any key took any
 * JSON. Now only the keys the System Settings page edits are accepted, each field is checked,
 * and a key's value is a PATCH merged into what is stored, so a save never drops a field another
 * screen set. Other keys (dispatch, fertilizer, holidays…) are changed on their own screens or
 * are platform settings; factory details have their own audited endpoint.
 */
export const WRITABLE_SETTING_KEYS = [
  SECURITY_SETTINGS_KEY,
  'payroll',
  'estateAdvances',
  'expenses',
  'notifications',
  'defaultChannel',
] as const;
export type WritableSettingKey = (typeof WRITABLE_SETTING_KEYS)[number];

/**
 * Controls that did nothing and were removed (Part 2): "Session timeout" (replaced by
 * `security.portalIdleMinutes`) and "Password policy" (a real policy is a later item). Their old
 * rows are left in the table, untouched; they are no longer read back or accepted.
 */
export const RETIRED_SETTING_KEYS = ['sessionTimeout', 'passwordPolicy'];

export const SETTING_LABELS: Record<WritableSettingKey, string> = {
  security: 'Session & security',
  payroll: 'Payroll rules',
  estateAdvances: 'Estate owner advances',
  expenses: 'Daily expense entries',
  notifications: 'Notifications',
  defaultChannel: 'Default delivery channel',
};

type Check = (v: unknown) => string | null;

const intIn =
  (min: number, max: number, what: string): Check =>
  (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
      ? null
      : `${what} must be a whole number from ${min} to ${max}.`;

const positiveOrBlank =
  (what: string): Check =>
  (v) =>
    v === null || (typeof v === 'number' && Number.isFinite(v) && v > 0)
      ? null
      : `${what} must be an amount above 0, or left blank.`;

/** An amount in rupees, above 0 (paisa allowed) and at most `max`. */
const amountUpTo =
  (max: number, what: string): Check =>
  (v) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= max
      ? null
      : `${what} must be an amount from Rs. 1 to Rs. ${max.toLocaleString('en-US')}.`;

const SECURITY_LABELS: Record<keyof SecuritySettings, string> = {
  portalIdleMinutes: 'Sign out after inactivity (minutes)',
  agentSessionDays: 'Agent app: stay signed in for (days)',
  tempPasswordHours: 'Temporary passwords expire after (hours)',
};

const securityChecks = Object.fromEntries(
  (Object.keys(SECURITY_RANGES) as (keyof SecuritySettings)[]).map((f) => [
    f,
    (v: unknown) =>
      inSecurityRange(f, v)
        ? null
        : `${SECURITY_LABELS[f]} must be a whole number from ${SECURITY_RANGES[f][0]} to ${SECURITY_RANGES[f][1]}.`,
  ]),
) as Record<string, Check>;

/** Per key: the fields a patch may set, and the check for each. */
const FIELD_CHECKS: Record<
  Exclude<WritableSettingKey, 'defaultChannel' | 'notifications'>,
  Record<string, Check>
> = {
  security: securityChecks,
  payroll: {
    standardHoursPerDay: (v) =>
      typeof v === 'number' && v > 0 && v <= 24
        ? null
        : 'Standard hours per day must be above 0 and at most 24.',
    minimumDailyPay: (v) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) {
        return 'Minimum daily pay must give a factory and an office amount (or blank).';
      }
      const m = v as Record<string, unknown>;
      const extra = Object.keys(m).filter(
        (k) => k !== 'factory' && k !== 'office',
      );
      if (extra.length) return `Minimum daily pay has no "${extra[0]}".`;
      return (
        positiveOrBlank('Minimum daily pay, factory')(m.factory ?? null) ??
        positiveOrBlank('Minimum daily pay, office')(m.office ?? null)
      );
    },
    advanceDeductionCapPct: intIn(1, 100, 'The advance deduction cap (%)'),
    maxInstallmentMonths: intIn(1, 24, 'The longest repayment plan (months)'),
    // advance limits (Part 2 PR 2) — placeholder figures until the factory confirms them
    advanceMaxAmount: amountUpTo(
      10_000_000,
      'The salary advance maximum amount',
    ),
    advanceMaxPctOfGross: intIn(
      1,
      100,
      'The salary advance maximum (% of last processed gross)',
    ),
  },
  // only the issuing limit is edited here; the deduction cap, order and warning keep their
  // stored values (a patch may repeat them unchanged)
  estateAdvances: {
    maxAmount: amountUpTo(10_000_000, 'The estate advance maximum amount'),
  },
  expenses: {
    editWindowDays: intIn(0, 31, 'The expense edit window (days)'),
  },
};

const CHANNELS = ['in-app', 'in-app-email'];

export type PatchResult =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

/** Same JSON whatever the key order, so an unchanged save is recognised as unchanged. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/**
 * Checks one key's patch and merges it into the stored value. A field the patch repeats
 * UNCHANGED from what is stored is always accepted, so the page can send back the whole object
 * it was given (including fields it doesn't edit).
 */
export function applySettingPatch(
  key: string,
  patch: unknown,
  stored: unknown,
): PatchResult {
  if (RETIRED_SETTING_KEYS.includes(key)) {
    return { ok: false, error: `"${key}" is no longer a setting.` };
  }
  if (!(WRITABLE_SETTING_KEYS as readonly string[]).includes(key)) {
    return {
      ok: false,
      error: `"${key}" can't be changed on System Settings.`,
    };
  }
  if (key === 'defaultChannel') {
    return typeof patch === 'string' && CHANNELS.includes(patch)
      ? { ok: true, value: patch }
      : { ok: false, error: 'Choose a delivery channel from the list.' };
  }
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, error: `${label(key)}: expected a group of values.` };
  }
  const p = patch as Record<string, unknown>;
  const base =
    stored && typeof stored === 'object' && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};

  if (key === 'notifications') {
    for (const [k, v] of Object.entries(p)) {
      if (!/^[a-z][a-z-]{0,39}$/.test(k) || typeof v !== 'boolean') {
        return { ok: false, error: `Notifications: "${k}" must be on or off.` };
      }
    }
    return { ok: true, value: { ...base, ...p } };
  }

  const checks = FIELD_CHECKS[key as keyof typeof FIELD_CHECKS];
  for (const [field, v] of Object.entries(p)) {
    const check = checks[field];
    if (!check) {
      if (stableJson(base[field]) === stableJson(v)) continue;
      return { ok: false, error: `${label(key)} has no setting "${field}".` };
    }
    const error = check(v);
    if (error) return { ok: false, error };
  }
  return { ok: true, value: { ...base, ...p } };
}

function label(key: string): string {
  return SETTING_LABELS[key as WritableSettingKey] ?? key;
}

/** The fields whose value differs (for the audit row's details). */
export function changedFields(before: unknown, after: unknown): string[] {
  const b = (before && typeof before === 'object' ? before : {}) as Record<
    string,
    unknown
  >;
  const a = (after && typeof after === 'object' ? after : {}) as Record<
    string,
    unknown
  >;
  return [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (k) => stableJson(b[k]) !== stableJson(a[k]),
  );
}
