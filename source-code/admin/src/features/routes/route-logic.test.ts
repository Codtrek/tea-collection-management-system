import { describe, expect, it } from 'vitest'
import { diffStops, formatDays, moveDown, moveStop, moveUp, normaliseCode, validateDetails, weekdayClash } from './route-logic'
import type { EditorAgent } from './types'

describe('stop order', () => {
  it('moves a stop to another place and keeps the rest in order', () => {
    expect(moveStop(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveStop(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
  })
  it('up and down stop at the ends', () => {
    expect(moveUp(['a', 'b', 'c'], 1)).toEqual(['b', 'a', 'c'])
    expect(moveDown(['a', 'b', 'c'], 1)).toEqual(['a', 'c', 'b'])
    const list = ['a', 'b']
    expect(moveUp(list, 0)).toBe(list)
    expect(moveDown(list, 1)).toBe(list)
  })
  it('diffStops tells added, removed and reordered apart', () => {
    expect(diffStops([1, 2, 3], [1, 2, 3])).toMatchObject({ changed: false })
    expect(diffStops([1, 2, 3], [3, 1, 2])).toMatchObject({ reordered: true, added: [], changed: true })
    expect(diffStops([1, 2], [1, 9, 2])).toMatchObject({ reordered: false, added: [9], changed: true })
    expect(diffStops([1, 2, 3], [1, 3])).toMatchObject({ removed: [2], reordered: false })
  })
})

describe('weekday clash', () => {
  const agent: EditorAgent = {
    agentId: 4,
    employeeId: 'EMP-0004',
    name: 'N. Perera',
    routes: [
      { id: 2, code: 'R2', name: 'Route 2', weekdays: [1, 5], startsLater: false },
      { id: 3, code: 'R3', name: 'Route 3', weekdays: [3], startsLater: true },
    ],
  }
  it('names each clashing route and the shared days', () => {
    const c = weekdayClash(agent, 7, [1, 3, 5])
    expect(c?.routes.map((r) => r.id)).toEqual([2, 3])
    expect(c?.message).toBe(
      'N. Perera already runs Route 2 (R2) on Monday and Friday and Route 3 (R3) on Wednesday. An agent can run only one route a day: change this route\'s days or pick another agent.',
    )
  })
  it('no clash on other days, on the route itself, or with no agent', () => {
    expect(weekdayClash(agent, 7, [2, 4])).toBeNull()
    expect(weekdayClash(agent, 2, [1])).toBeNull()
    expect(weekdayClash(undefined, 7, [1])).toBeNull()
    expect(weekdayClash(agent, 7, [])).toBeNull()
  })
})

describe('details form', () => {
  const ok = { name: 'Hill Side', code: 'hs 1', area: '', weekdays: [1, 4] }
  it('accepts a good draft and normalises the code like the server', () => {
    expect(validateDetails(ok, { codeRequired: true })).toEqual({})
    expect(normaliseCode(' hs 1 ')).toBe('HS-1')
  })
  it('needs a name; a code is optional on a new route only', () => {
    expect(validateDetails({ ...ok, name: '  ' }, { codeRequired: false }).name).toBe('Give the route a name.')
    expect(validateDetails({ ...ok, code: '' }, { codeRequired: false })).toEqual({})
    expect(validateDetails({ ...ok, code: '' }, { codeRequired: true }).code).toBe('Give the route a code.')
  })
  it('refuses a bad code or a long name', () => {
    expect(validateDetails({ ...ok, code: 'R_1!' }, { codeRequired: true }).code).toBe('A code is 1–20 letters, digits or dashes.')
    expect(validateDetails({ ...ok, code: 'X'.repeat(21) }, { codeRequired: true }).code).toBeDefined()
    expect(validateDetails({ ...ok, name: 'n'.repeat(101) }, { codeRequired: true }).name).toBeDefined()
  })
  it('formats days Monday first', () => {
    expect(formatDays([5, 1, 3])).toBe('Mon, Wed, Fri')
    expect(formatDays([0, 1, 2, 3, 4, 5, 6])).toBe('Every day')
    expect(formatDays([])).toBe('No days set')
    expect(formatDays([0, 6])).toBe('Sat, Sun')
  })
})
