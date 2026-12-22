/** "Route 7, 14 stops, ~380 kg expected" */
export function coverSummary(
  routeName: string,
  stops: number,
  expectedKg: number,
): string {
  const kg =
    expectedKg > 0
      ? `~${Math.round(expectedKg)} kg expected`
      : 'no recent load history';
  return `${routeName}, ${stops} stop${stops === 1 ? '' : 's'}, ${kg}`;
}
