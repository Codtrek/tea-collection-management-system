/**
 * Y-axis width that fits the widest tick label (12px tabular digits ≈ 7.5px each), so labels never
 * clip. The top tick is the axis' rounded-up ceiling, not the data maximum (897,000 → 1,000,000),
 * so both are measured.
 */
export function axisWidth(max: number, fmt: (v: number) => string): number {
  const step = max > 0 ? 10 ** Math.floor(Math.log10(max)) : 1
  const ceiling = Math.ceil(max / step) * step
  // a lower tick can be wider than the top one ("800.0K" vs "1.2M"), so measure the in-between ticks too
  const ticks = [max, ceiling, ...[0.25, 0.5, 0.75].map((f) => ceiling * f)]
  const widest = Math.max(...ticks.map((t) => fmt(t).length))
  return Math.max(32, Math.ceil(widest * 7.5) + 12)
}
