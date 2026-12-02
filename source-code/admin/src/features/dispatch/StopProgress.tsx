/** Stops done / total with a bar. The bar never stands alone: the figures sit above it. */
export function StopProgress({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0
  return (
    <div className="w-28">
      <p className="tabular text-sm text-text">
        {done}/{total} stops
      </p>
      <div
        role="progressbar"
        aria-label="Stops done"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-chart-track"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}
