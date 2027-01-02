import {
  isManagedByPlatform,
  PLATFORM_MANAGED_KEYS,
} from '../admin/factory-settings';
import type { FactoryStatus } from '../users/factory.entity';
import { NIC_PATTERN, normNic, PHONE_PATTERN } from './identity-rules';
import { type StartingRates, startingRatesProblem } from './factory-defaults';

/**
 * Pure rules for the platform script (Multi-Factory-Addendum §2, §6 step 2): argument parsing,
 * validation and guards. No database here, so all of it is unit-tested.
 */

export const USAGE = `Platform jobs — server only (docs/specs/Multi-Factory-Addendum.md §2).
Run by hand in the backend container, never from CI:

  docker exec -it -e BREAK_GLASS=1 <backend-container> npm run platform -- <command> …

Each write asks you to re-type what it acts on, and is audited as "Platform script".

  add-factory --name "<factory>" --area "<area>" --phone <0XXXXXXXXX> --email <address>
      --admin-name "<name>" --admin-phone <0XXXXXXXXX> --admin-nic <NIC> [--rates '<json>']
    Adds a factory (inactive, not accepting new suppliers) and its first Administrator login,
    with the default permissions, expense categories, holiday types, weekly holiday and
    settings. Money rates start as "not set" unless --rates gives the real ones (saved dated
    today; its staff can't sign in to enter them while the factory is inactive):
      {"leafPrice":{"superRate":185,"normalRate":95},
       "transport":{"basis":"fixed_month","rate":1000},
       "itemPrices":[{"item":"Urea Fertilizer","unit":"kg","pricePerUnit":150},
                     {"item":"Rice","kind":"Beneficiary"}],
       "rolePay":[{"role":"Driver","dayRate":2500,"dayOtRate":300,"nightRate":0,"nightOtRate":0}]}
    Each itemPrices entry also adds the item to the factory's list (Fertilizer → Items).
    "kind" is Fertilizer or Beneficiary; left out, it is Fertilizer. A Beneficiary item may
    leave out the price: it is given free ("No charge"). A Fertilizer item needs a price above
    0. The same name twice, or as both kinds (capitals and spaces ignored), stops the job and
    nothing is created.
    The Administrator's temporary password is printed once.

  set-factory-status <factoryId> active|inactive
    An inactive factory's staff and agents can't sign in. While data isolation between
    factories isn't built, a second factory can't be made active.

  release-identity (--phone <number> | --nic <NIC>) --reason "<why>" [--apply]
    Frees a phone number / NIC held by an estate-owner login, so the real person can register.
    Without --apply it only shows what would change.

  settings
    Shows the platform settings in use (they apply to every factory; a factory's Administrator
    sees them read-only).

  set-setting security <field>=<number> [<field>=<number> …] --reason "<why>"
    Changes the session & security settings for every factory: portalIdleMinutes (5–240),
    agentSessionDays (7–90), tempPasswordHours (1–168). Shows the old and new values and asks
    you to re-type the setting name.`;

export class PlatformUsageError extends Error {}

/** `--rates` JSON: only the known kinds, each checked (a rate of 0 is refused, never saved). */
function parseRates(raw: string): StartingRates {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    throw new PlatformUsageError('--rates must be JSON (see --help).');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    throw new PlatformUsageError('--rates must be a JSON object (see --help).');
  }
  const known = ['leafPrice', 'transport', 'itemPrices', 'rolePay'];
  const extra = Object.keys(v).filter((k) => !known.includes(k));
  if (extra.length) {
    throw new PlatformUsageError(
      `--rates has no "${extra[0]}" (only ${known.join(', ')}).`,
    );
  }
  const r = v as StartingRates;
  if (
    (r.itemPrices !== undefined && !Array.isArray(r.itemPrices)) ||
    (r.rolePay !== undefined && !Array.isArray(r.rolePay))
  ) {
    throw new PlatformUsageError('itemPrices and rolePay must be lists.');
  }
  const problem = startingRatesProblem(r);
  if (problem) throw new PlatformUsageError(problem);
  return r;
}

export type PlatformCommand =
  | { kind: 'help' }
  | {
      kind: 'add-factory';
      name: string;
      area: string;
      phone: string;
      email: string;
      adminName: string;
      adminPhone: string;
      adminNic: string;
      /** real starting rates, when the operator has them; otherwise "not set" */
      rates?: StartingRates;
    }
  | { kind: 'set-factory-status'; factoryId: number; status: FactoryStatus }
  | {
      kind: 'release-identity';
      by: 'phone' | 'nic';
      value: string;
      reason: string;
      apply: boolean;
    }
  | { kind: 'settings' }
  | {
      kind: 'set-setting';
      key: (typeof PLATFORM_MANAGED_KEYS)[number];
      /** field → whole number; checked against the stored value by the job */
      patch: Record<string, number>;
      reason: string;
    };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `--key value` pairs and bare `--flags`; anything else is positional. */
function split(args: string[]) {
  const opts = new Map<string, string>();
  const flags = new Set<string>();
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) {
      positional.push(a);
      continue;
    }
    const key = a.slice(2);
    if (key === 'apply' || key === 'help') {
      flags.add(key);
      continue;
    }
    const value = args[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new PlatformUsageError(`--${key} needs a value.`);
    }
    if (opts.has(key)) throw new PlatformUsageError(`--${key} is given twice.`);
    opts.set(key, value);
    i++;
  }
  return { opts, flags, positional };
}

function text(
  opts: Map<string, string>,
  key: string,
  max: number,
  label: string,
): string {
  const v = (opts.get(key) ?? '').trim();
  if (!v) throw new PlatformUsageError(`${label} is required (--${key}).`);
  if (v.length > max) {
    throw new PlatformUsageError(`${label} can be at most ${max} characters.`);
  }
  return v;
}

function only(opts: Map<string, string>, allowed: string[]) {
  const extra = [...opts.keys()].filter((k) => !allowed.includes(k));
  if (extra.length) {
    throw new PlatformUsageError(`Unknown option: --${extra[0]}.`);
  }
}

export function parseCommand(argv: string[]): PlatformCommand {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help') {
    return { kind: 'help' };
  }
  const { opts, flags, positional } = split(rest);
  if (flags.has('help')) return { kind: 'help' };

  switch (command) {
    case 'add-factory': {
      only(opts, [
        'name',
        'area',
        'phone',
        'email',
        'admin-name',
        'admin-phone',
        'admin-nic',
        'rates',
      ]);
      if (positional.length || flags.has('apply')) {
        throw new PlatformUsageError('add-factory takes only --options.');
      }
      const phone = text(opts, 'phone', 15, 'The factory phone');
      const adminPhone = text(
        opts,
        'admin-phone',
        15,
        "The Administrator's phone",
      );
      const email = text(opts, 'email', 120, 'The factory email').toLowerCase();
      const adminNic = normNic(
        text(opts, 'admin-nic', 12, "The Administrator's NIC"),
      );
      if (!PHONE_PATTERN.test(phone) || !PHONE_PATTERN.test(adminPhone)) {
        throw new PlatformUsageError(
          'Phone numbers must look like 0771234567 or +94771234567.',
        );
      }
      if (!EMAIL_PATTERN.test(email)) {
        throw new PlatformUsageError('The factory email is not valid.');
      }
      if (!NIC_PATTERN.test(adminNic)) {
        throw new PlatformUsageError(
          "The Administrator's NIC must be 9 digits + V/X, or 12 digits.",
        );
      }
      return {
        kind: 'add-factory',
        name: text(opts, 'name', 100, 'The factory name'),
        area: text(opts, 'area', 100, 'The area'),
        phone,
        email,
        adminName: text(opts, 'admin-name', 100, "The Administrator's name"),
        adminPhone,
        adminNic,
        ...(opts.has('rates') ? { rates: parseRates(opts.get('rates')!) } : {}),
      };
    }

    case 'set-factory-status': {
      only(opts, []);
      const [id, status, ...more] = positional;
      if (more.length || flags.has('apply')) {
        throw new PlatformUsageError(
          'Usage: set-factory-status <factoryId> active|inactive',
        );
      }
      const factoryId = Number(id);
      if (!Number.isSafeInteger(factoryId) || factoryId < 1) {
        throw new PlatformUsageError(
          'The factory id must be a positive number.',
        );
      }
      if (status !== 'active' && status !== 'inactive') {
        throw new PlatformUsageError('The status must be active or inactive.');
      }
      return { kind: 'set-factory-status', factoryId, status };
    }

    case 'release-identity': {
      only(opts, ['phone', 'nic', 'reason']);
      if (positional.length) {
        throw new PlatformUsageError('release-identity takes only --options.');
      }
      const phone = opts.get('phone')?.trim();
      const nic = opts.get('nic')?.trim();
      if (!!phone === !!nic) {
        throw new PlatformUsageError('Give exactly one of --phone or --nic.');
      }
      const reason = text(opts, 'reason', 500, 'A reason');
      if (phone && !PHONE_PATTERN.test(phone.replace(/[\s-]/g, ''))) {
        throw new PlatformUsageError(
          'The phone number must look like 0771234567 or +94771234567.',
        );
      }
      if (nic && !NIC_PATTERN.test(normNic(nic))) {
        throw new PlatformUsageError(
          'The NIC must be 9 digits + V/X, or 12 digits.',
        );
      }
      return {
        kind: 'release-identity',
        by: phone ? 'phone' : 'nic',
        value: phone ?? normNic(nic!),
        reason,
        apply: flags.has('apply'),
      };
    }

    case 'settings': {
      only(opts, []);
      if (positional.length || flags.has('apply')) {
        throw new PlatformUsageError('settings takes no arguments.');
      }
      return { kind: 'settings' };
    }

    case 'set-setting': {
      only(opts, ['reason']);
      if (flags.has('apply')) {
        throw new PlatformUsageError('set-setting has no --apply.');
      }
      const [key, ...pairs] = positional;
      if (!key || !isManagedByPlatform(key)) {
        throw new PlatformUsageError(
          `Only these settings are the platform's: ${PLATFORM_MANAGED_KEYS.join(', ')}.`,
        );
      }
      if (pairs.length === 0) {
        throw new PlatformUsageError(
          'Give at least one field=number, e.g. portalIdleMinutes=30.',
        );
      }
      const patch: Record<string, number> = {};
      for (const pair of pairs) {
        const m = /^([A-Za-z]+)=(\d{1,6})$/.exec(pair);
        if (!m) {
          throw new PlatformUsageError(
            `"${pair}" must look like field=number, e.g. portalIdleMinutes=30.`,
          );
        }
        if (Object.hasOwn(patch, m[1])) {
          throw new PlatformUsageError(`${m[1]} is given twice.`);
        }
        patch[m[1]] = Number(m[2]);
      }
      return {
        kind: 'set-setting',
        key: key as (typeof PLATFORM_MANAGED_KEYS)[number],
        patch,
        reason: text(opts, 'reason', 500, 'A reason'),
      };
    }

    default:
      throw new PlatformUsageError(`Unknown command: ${command}.`);
  }
}

/**
 * Until per-factory data isolation is built (Multi-Factory-Addendum §6 steps 5–7), a second
 * active factory's staff would see the first factory's owners, settlements and payroll. So only
 * one factory may be active at a time. Remove this guard in step 7.
 */
export function activationRefusal(
  factoryId: number,
  next: FactoryStatus,
  factories: { id: number; status: FactoryStatus }[],
): string | null {
  const target = factories.find((f) => f.id === factoryId);
  if (!target) return `There is no factory #${factoryId}.`;
  if (target.status === next)
    return `Factory #${factoryId} is already ${next}.`;
  if (next === 'active') {
    const other = factories.find(
      (f) => f.id !== factoryId && f.status === 'active',
    );
    if (other) {
      return `Factory #${other.id} is already active. Data isolation between factories isn't built yet (Multi-Factory-Addendum §6 steps 5–7), so only one factory can be active.`;
    }
  }
  return null;
}
