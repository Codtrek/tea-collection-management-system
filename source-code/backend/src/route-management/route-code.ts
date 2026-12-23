/**
 * Route codes (Routes-Addendum): unique per factory, upper-case letters, digits and dashes, at most
 * 20 characters (`routes_code_format_check`).
 */
export const ROUTE_CODE_PATTERN = /^[A-Z0-9-]{1,20}$/;

/** What a typed code is stored as: trimmed, upper-case, inner spaces as dashes. */
export function normaliseRouteCode(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, '-');
}

/**
 * The code migration 38000 gives an existing route, and the seeds give theirs: "R" + the first
 * number in the name ("Route 2" → "R2"), else "R" + the id. Keep in step with the migration.
 */
export function defaultRouteCode(name: string | null, id?: number): string {
  const digits = /[0-9]+/.exec(name ?? '')?.[0]?.slice(0, 8);
  return `R${digits ?? id ?? ''}`;
}

/**
 * The code a new route is offered: "R" + one more than the highest "R<n>" the factory has ever
 * used (archived routes count, so a code never names two routes over time). Codes in any other
 * form are ignored. The route's name plays no part. Always editable by the user.
 */
export function nextRouteCode(codes: readonly string[]): string {
  const taken = new Set(codes);
  let n =
    Math.max(
      0,
      ...codes
        .map((c) => /^R(\d{1,8})$/.exec(c)?.[1])
        .map((d) => (d ? Number(d) : 0)),
    ) + 1;
  while (taken.has(`R${n}`)) n++;
  return `R${n}`;
}
