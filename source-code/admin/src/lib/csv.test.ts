import { describe, expect, it } from 'vitest'
import { toCsv } from './csv'

describe('CSV export keeps references as they are', () => {
  it('old references with a bracket, and Sinhala or Tamil ones, come out unchanged', () => {
    const rows = [{ id: 'AE(-2026-12345' }, { id: 'හව-2026-04821' }, { id: 'நத-2026-00017' }, { id: 'GV-2026-0421' }]
    const csv = toCsv([{ header: 'Reference', value: (r: { id: string }) => r.id }], rows)
    expect(csv.split('\r\n')).toEqual(['Reference', 'AE(-2026-12345', 'හව-2026-04821', 'நத-2026-00017', 'GV-2026-0421'])
  })
})
