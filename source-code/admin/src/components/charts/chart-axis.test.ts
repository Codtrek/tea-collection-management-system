import { describe, expect, it } from 'vitest'
import { formatCompact } from '@/lib/format'
import { axisWidth } from './chart-axis'

const CHAR_PX = 7.5 // 12px tabular digits

describe('a chart axis wide enough for its labels (bug hunt #288, #11)', () => {
  it.each([22_500, 30_000, 897_000, 1_250_000])('revenue up to %d: every tick label fits', (max) => {
    const width = axisWidth(max, formatCompact)
    for (const t of [0, max * 0.25, max * 0.5, max * 0.75, max]) {
      expect(width).toBeGreaterThanOrEqual(formatCompact(t).length * CHAR_PX)
    }
  })

  it('the estate analytics revenue chart uses those ticks', async () => {
    const src = (await import('@/features/estates/EstateAnalyticsPage.tsx?raw')).default
    expect(src).toMatch(/yTickFormat=\{formatCompact\}/)
  })
})
