import { describe, expect, it } from 'vitest'
import {
  complaintParams,
  complaintQuery,
  historyBy,
  historyLabel,
  isComplaintId,
  readComplaintFilters,
  signedKg,
} from './complaint-view'

const read = (qs: string) => readComplaintFilters(new URLSearchParams(qs))

describe('weight complaint filters in the URL', () => {
  it('"Not resolved" is the default; the dashboard link opens it', () => {
    expect(read('')).toEqual({ status: 'unresolved', estateId: '', from: '', to: '' })
    expect(read('status=unresolved').status).toBe('unresolved')
    expect(complaintParams(read('status=unresolved')).toString()).toBe('')
  })

  it('round-trips status, estate and dates; junk is ignored', () => {
    const qs = 'status=resolved&estateId=3&from=2026-12-01&to=2026-12-30'
    expect(complaintParams(read(qs)).toString()).toBe(qs)
    expect(read('status=deleted&estateId=EST-3&from=1/12/2026')).toEqual({
      status: 'unresolved',
      estateId: '',
      from: '',
      to: '',
    })
  })

  it('asks the server for the same filters; "All" sends no status', () => {
    expect(complaintQuery(read('estateId=3&from=2026-12-01'))).toEqual({
      status: 'unresolved',
      estateId: '3',
      from: '2026-12-01',
      to: undefined,
    })
    expect(complaintQuery(read('status=all')).status).toBeUndefined()
  })
})

describe('history and figures', () => {
  const at = '2026-12-30T05:00:00.000Z'
  it('says whether grading or a person raised it, and who', () => {
    const system = { at, kind: 'raised-system' as const, by: 'S. Fernando', role: 'Officer', note: null }
    const person = { at, kind: 'raised-person' as const, by: 'S. Fernando', role: 'Officer', note: null }
    expect([historyLabel(system), historyBy(system)]).toEqual(['Raised by grading', "from S. Fernando (Officer)'s grading"])
    expect([historyLabel(person), historyBy(person)]).toEqual(['Raised', 'by S. Fernando (Officer)'])
    expect(historyLabel({ ...person, kind: 'closed-regrade' })).toBe('Closed by regrading')
  })

  it('signs the difference as factory minus estate', () => {
    expect(signedKg(-12.5)).toBe('−12.5 kg')
    expect(signedKg(2)).toBe('+2 kg')
    expect(signedKg(0)).toBe('0 kg')
  })

  it('links only real complaint ids', () => {
    expect(isComplaintId('C-12')).toBe(true)
    expect(isComplaintId('unfiled')).toBe(false)
    expect(isComplaintId('CMP-2026-0009')).toBe(false)
  })
})
