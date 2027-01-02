/**
 * What every factory starts with (F8a): its own permissions, expense categories, holiday types,
 * weekly holiday rules and non-money settings, the same defaults the database used to ship with.
 *
 * Money rates (leaf price, transport rate, fertilizer item prices, role pay rates) are never
 * defaulted: a new factory has none ("not set") until someone enters the real figures, and
 * anything that needs a missing rate is refused ("Set the leaf price first"). They are never 0,
 * never a placeholder and never another factory's. The add-factory job may be given the real
 * rates; they are then saved dated the day the factory is added.
 *
 * Plain SQL inside the caller's transaction (the platform job, the seeds). Every insert is
 * ON CONFLICT DO NOTHING, so running it twice changes nothing and never overwrites a factory's
 * own choices.
 */
import { DEFAULT_PERMISSIONS } from '../auth/default-permissions';
import { formatGradeRateId } from '../admin/admin-map';
import { GRADE_RATE_ID_LOCK } from '../common/money-locks';
import { EMPLOYEE_ROLES } from '../employees/employee-roles';
import type { Queryable } from '../scripts/admin-recover';

export const DEFAULT_EXPENSE_CATEGORIES: readonly string[] = [
  'Firewood / dryer fuel',
  'Electricity',
  'Water',
  'Vehicle fuel',
  'Vehicle repairs',
  'Machinery maintenance',
  'Packaging',
  'Office & admin',
  'Miscellaneous',
];

export const DEFAULT_HOLIDAY_TYPES = [
  { type: 'poya', label: 'Poya day', paid: true, workAllowed: true },
  { type: 'public', label: 'Public holiday', paid: true, workAllowed: true },
  { type: 'weekly', label: 'Weekly holiday', paid: false, workAllowed: true },
  {
    type: 'closure',
    label: 'Factory closure',
    paid: false,
    workAllowed: false,
  },
] as const;

/** Sunday off for the factory floor and the office, from the start of time. */
export const DEFAULT_WEEKLY_RULES = [
  { category: 'office', weekdays: [0] },
  { category: 'factory', weekdays: [0] },
] as const;

/** The non-money settings every factory starts with (money rates are never defaulted). */
export const DEFAULT_FACTORY_SETTINGS: Readonly<Record<string, unknown>> = {
  attendance: { editWindowDays: 3 },
  estateAdvances: {
    netWarnPct: 50,
    deductionOrder: ['transport', 'fertilizer', 'advances'],
    deductionCapPct: 50,
    maxInstallmentMonths: 6,
  },
  estateMemberships: { reapplyWaitDays: 14 },
  expenses: { editWindowDays: 7 },
  fertilizer: { maxDeliveryAttempts: 3, managerApprovalAboveKg: 500 },
};

/** Real starting rates for a new factory, as the operator gives them to the add-factory job. */
export interface StartingRates {
  leafPrice?: { superRate: number; normalRate: number };
  transport?: {
    basis: 'per_km' | 'per_kg' | 'fixed_month';
    rate: number;
    minimumCharge?: number;
  };
  /**
   * The factory's first items (#192), each with its starting price. `kind` is Fertilizer when
   * left out (older input keeps working). A Beneficiary item may have no price: it is given free
   * ("No charge"). A Fertilizer item always needs one.
   */
  itemPrices?: {
    item: string;
    kind?: 'Fertilizer' | 'Beneficiary';
    /** required with a price */
    unit?: 'kg' | 'bag';
    pricePerUnit?: number;
    bagSizeKg?: number;
  }[];
  rolePay?: {
    role: string;
    dayRate: number;
    dayOtRate: number;
    nightRate: number;
    nightOtRate: number;
  }[];
}

export interface ProvisionResult {
  permissions: number;
  expenseCategories: number;
  holidayTypes: number;
  weeklyRules: number;
  settings: number;
  /** money rows written from the given rates (0 when none were given) */
  rates: number;
  /** items written from the given item prices (#192; 0 when none were given) */
  items: number;
}

/** The kind of a starting item: Fertilizer unless the input says otherwise. */
export const startingItemKind = (p: { kind?: string }) =>
  p.kind ?? 'Fertilizer';

/** A starting item given with no price: allowed for a Beneficiary item only ("No charge"). */
export const hasNoPrice = (p: { pricePerUnit?: number | null }) =>
  p.pricePerUnit === undefined || p.pricePerUnit === null;

/** Rs per kg for a price per unit, rounded like Item Prices (`perKg` in item-price.service). */
const perKg = (unit: 'kg' | 'bag', price: number, bagKg: number | null) =>
  Math.round((unit === 'bag' ? price / Number(bagKg) : price) * 100) / 100;

const positive = (n: unknown) =>
  typeof n === 'number' && Number.isFinite(n) && n > 0;
const nonNegative = (n: unknown) =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0;

/**
 * Checks given rates before anything is written. Returns the first problem in words, or null.
 * A rate of 0 is refused: a price that isn't known yet is left out, never entered as 0.
 */
export function startingRatesProblem(r: StartingRates): string | null {
  if (r.leafPrice) {
    if (!positive(r.leafPrice.superRate) || !positive(r.leafPrice.normalRate)) {
      return 'The leaf price needs a super and a normal rate above 0.';
    }
  }
  if (r.transport) {
    if (!['per_km', 'per_kg', 'fixed_month'].includes(r.transport.basis)) {
      return 'The transport basis must be per_km, per_kg or fixed_month.';
    }
    if (!positive(r.transport.rate)) {
      return 'The transport rate must be above 0.';
    }
    if (
      r.transport.minimumCharge !== undefined &&
      !nonNegative(r.transport.minimumCharge)
    ) {
      return 'The transport minimum charge can’t be negative.';
    }
  }
  // #192: each entry is also the factory's item; names are compared ignoring capitals and spaces
  const kinds = new Map<string, string>();
  for (const p of r.itemPrices ?? []) {
    const item = typeof p.item === 'string' ? p.item.trim() : '';
    if (!item) return 'Every item needs its name.';
    if (item.length > 100)
      return `The item name ${item} is over 100 characters.`;
    if (
      p.kind !== undefined &&
      p.kind !== 'Fertilizer' &&
      p.kind !== 'Beneficiary'
    ) {
      return `The kind for ${item} must be Fertilizer or Beneficiary.`;
    }
    const kind = startingItemKind(p);
    const earlier = kinds.get(item.toLowerCase());
    if (earlier !== undefined) {
      return earlier === kind
        ? `${item} is given twice.`
        : `${item} is given twice, as ${earlier} and as ${kind}. An item has one kind.`;
    }
    kinds.set(item.toLowerCase(), kind);
    if (hasNoPrice(p)) {
      if (kind !== 'Beneficiary') {
        return `${item} needs a price above 0. Only a Beneficiary item may have no price ("No charge").`;
      }
      if (p.unit !== undefined && p.unit !== 'kg' && p.unit !== 'bag') {
        return `The unit for ${item} must be kg or bag.`;
      }
      continue;
    }
    if (p.unit !== 'kg' && p.unit !== 'bag') {
      return `The unit for ${item} must be kg or bag.`;
    }
    if (p.unit === 'bag' && !positive(p.bagSizeKg)) {
      return `Give the bag size in kg for ${item}.`;
    }
    if (!positive(p.pricePerUnit)) {
      return `The price for ${item} must be above 0.`;
    }
  }
  const roles = new Set<string>();
  for (const p of r.rolePay ?? []) {
    if (!EMPLOYEE_ROLES.includes(p.role)) {
      return `"${p.role}" isn't a job title (${EMPLOYEE_ROLES.join(', ')}).`;
    }
    if (roles.has(p.role)) return `${p.role} is given twice.`;
    roles.add(p.role);
    if (!positive(p.dayRate))
      return `The day rate for ${p.role} must be above 0.`;
    if (![p.dayOtRate, p.nightRate, p.nightOtRate].every(nonNegative)) {
      return `The rates for ${p.role} can’t be negative.`;
    }
  }
  return null;
}

/** Number of rows an INSERT … RETURNING 1 wrote. */
async function count(
  db: Queryable,
  sql: string,
  params: unknown[],
): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `WITH w AS (${sql} RETURNING 1) SELECT count(*)::text AS n FROM w`,
    params,
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Gives `factoryId` the default set, plus `rates` when given (dated `date`, YYYY-MM-DD). Must run
 * inside the caller's transaction. Never writes a money row unless a rate was given.
 */
export async function provisionFactory(
  db: Queryable,
  factoryId: number,
  opts: { date: string; by: string; rates?: StartingRates },
): Promise<ProvisionResult> {
  if (opts.rates) {
    const problem = startingRatesProblem(opts.rates);
    if (problem) throw new Error(problem);
  }
  const out: ProvisionResult = {
    permissions: 0,
    expenseCategories: 0,
    holidayTypes: 0,
    weeklyRules: 0,
    settings: 0,
    rates: 0,
    items: 0,
  };

  for (const [role, modules] of Object.entries(DEFAULT_PERMISSIONS)) {
    for (const [module, level] of Object.entries(modules)) {
      out.permissions += await count(
        db,
        `INSERT INTO role_permissions (factory_id, role, module, level) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [factoryId, role, module, level],
      );
    }
  }

  for (const [i, name] of DEFAULT_EXPENSE_CATEGORIES.entries()) {
    out.expenseCategories += await count(
      db,
      `INSERT INTO expense_categories (factory_id, name, active, sort_order, updated_by)
       VALUES ($1, $2, true, $3, $4) ON CONFLICT DO NOTHING`,
      [factoryId, name, i + 1, opts.by],
    );
  }

  for (const t of DEFAULT_HOLIDAY_TYPES) {
    out.holidayTypes += await count(
      db,
      `INSERT INTO holiday_types (factory_id, type, label, paid, work_allowed, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
      [factoryId, t.type, t.label, t.paid, t.workAllowed, opts.by],
    );
  }

  for (const w of DEFAULT_WEEKLY_RULES) {
    // a factory that already has a rule for the category keeps its own
    out.weeklyRules += await count(
      db,
      `INSERT INTO weekly_holiday_rules (factory_id, category, weekdays, half_day_weekday, effective_from, created_by)
       SELECT $1::int, $2::varchar, $3::int[], NULL, DATE '2000-01-01', $4::varchar
        WHERE NOT EXISTS (SELECT 1 FROM weekly_holiday_rules
                           WHERE factory_id = $1::int AND category = $2::varchar)`,
      [factoryId, w.category, [...w.weekdays], opts.by],
    );
  }

  for (const [key, value] of Object.entries(DEFAULT_FACTORY_SETTINGS)) {
    out.settings += await count(
      db,
      `INSERT INTO factory_settings (factory_id, key, value, updated_by)
       VALUES ($1, $2, $3::jsonb, $4) ON CONFLICT DO NOTHING`,
      [factoryId, key, JSON.stringify(value), opts.by],
    );
  }
  // the factory's own name and contacts, as registered (bank details are entered in Factory Setup)
  out.settings += await count(
    db,
    `INSERT INTO factory_settings (factory_id, key, value, updated_by)
     SELECT id, 'factoryProfile',
            jsonb_build_object('name', name, 'address', coalesce(location, ''),
                               'contact', coalesce(contact_phone, ''),
                               'email', coalesce(contact_email, '')),
            $2
       FROM factories WHERE id = $1
     ON CONFLICT DO NOTHING`,
    [factoryId, opts.by],
  );

  if (opts.rates) {
    out.items = await saveItems(db, factoryId, opts);
    out.rates = await saveRates(db, factoryId, opts);
  }
  return out;
}

/**
 * #192: one active item for each given item price, before its price (a price names an item).
 * A Beneficiary item's category follows the SupplyItems migration: Rice for "Rice", else Other.
 */
async function saveItems(
  db: Queryable,
  factoryId: number,
  opts: { by: string; rates?: StartingRates },
): Promise<number> {
  let n = 0;
  for (const p of opts.rates?.itemPrices ?? []) {
    const name = p.item.trim();
    const kind = startingItemKind(p);
    n += await count(
      db,
      `INSERT INTO supply_items (factory_id, name, kind, category, unit, active, created_by)
       VALUES ($1, $2, $3, $4, $5, true, $6)`,
      [
        factoryId,
        name,
        kind,
        kind === 'Beneficiary'
          ? name.toLowerCase() === 'rice'
            ? 'Rice'
            : 'Other'
          : null,
        p.unit === 'bag' ? 'bags' : 'kg',
        opts.by,
      ],
    );
  }
  return n;
}

/** The given starting rates, each one version dated the day the factory is added. */
async function saveRates(
  db: Queryable,
  factoryId: number,
  opts: { date: string; by: string; rates?: StartingRates },
): Promise<number> {
  const r = opts.rates!;
  const reason = 'Starting rate given when the factory was added';
  let n = 0;
  if (r.leafPrice) {
    // one GR- numbering for every factory (the same lock as Factory Setup)
    await db.query('SELECT pg_advisory_xact_lock($1)', [GRADE_RATE_ID_LOCK]);
    const { rows } = await db.query<{ seq: number }>(
      `SELECT coalesce(max(substring(id from '-([0-9]+)$')::int), 0) + 1 AS seq FROM grade_rates`,
    );
    n += await count(
      db,
      `INSERT INTO grade_rates (id, factory_id, super_rate, normal_rate, effective_date, set_by, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        formatGradeRateId(Number(opts.date.slice(0, 4)), Number(rows[0].seq)),
        factoryId,
        r.leafPrice.superRate,
        r.leafPrice.normalRate,
        opts.date,
        opts.by,
        reason,
      ],
    );
  }
  if (r.transport) {
    n += await count(
      db,
      `INSERT INTO transport_rates (factory_id, effective_date, basis, rate, minimum_charge, basis_confirmed, reason, set_by)
       VALUES ($1, $2, $3, $4, $5, true, $6, $7)`,
      [
        factoryId,
        opts.date,
        r.transport.basis,
        r.transport.rate,
        r.transport.minimumCharge ?? 0,
        reason,
        opts.by,
      ],
    );
  }
  for (const p of r.itemPrices ?? []) {
    // a Beneficiary item with no price is given free ("No charge"): no price row
    if (hasNoPrice(p)) continue;
    const unit = p.unit!;
    const price = p.pricePerUnit!;
    const bag = unit === 'bag' ? p.bagSizeKg! : null;
    n += await count(
      db,
      `INSERT INTO fertilizer_item_prices (factory_id, item, unit, bag_size_kg, price_per_unit, rate_per_kg, effective_date, set_by, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        factoryId,
        p.item.trim(),
        unit,
        bag,
        price,
        perKg(unit, price, bag),
        opts.date,
        opts.by,
        reason,
      ],
    );
  }
  for (const p of r.rolePay ?? []) {
    // source 'migration' = the rates on record when this factory's pay history starts
    n += await count(
      db,
      `INSERT INTO pay_rates (factory_id, scope, role, effective_date, day_rate, day_ot_rate, night_rate, night_ot_rate, reason, set_by, source)
       VALUES ($1, 'role', $2, $3, $4, $5, $6, $7, $8, $9, 'migration')`,
      [
        factoryId,
        p.role,
        opts.date,
        p.dayRate,
        p.dayOtRate,
        p.nightRate,
        p.nightOtRate,
        reason,
        opts.by,
      ],
    );
  }
  return n;
}
