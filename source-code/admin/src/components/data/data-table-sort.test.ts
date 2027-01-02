import { describe, expect, it } from 'vitest'
import { sortStep } from './table-sort'

describe('a click on a sortable header (bug hunt #288, #4)', () => {
  const off = { key: '', direction: null }
  it('cycles asc → desc → off', () => {
    const mode = { serverSort: false, serverPage: false }
    expect(sortStep(off, 'net', mode).next).toEqual({ key: 'net', direction: 'asc' })
    expect(sortStep({ key: 'net', direction: 'asc' }, 'net', mode).next).toEqual({ key: 'net', direction: 'desc' })
    expect(sortStep({ key: 'net', direction: 'desc' }, 'net', mode).next).toEqual(off)
    expect(sortStep({ key: 'net', direction: 'asc' }, 'gross', mode).next).toEqual({ key: 'gross', direction: 'asc' })
  })

  it('server sort + server pages: only the sort handler runs (it goes to page 1 itself)', () => {
    // calling the page handler too wrote the old sort back into the URL, so nothing happened
    expect(sortStep(off, 'net', { serverSort: true, serverPage: true })).toMatchObject({
      resetLocalPage: false,
      callPageChange: false,
    })
  })

  it('server sort + local pages: the local page goes back to 1', () => {
    expect(sortStep(off, 'net', { serverSort: true, serverPage: false })).toMatchObject({
      resetLocalPage: true,
      callPageChange: false,
    })
  })

  it('local sort: back to the first page as before', () => {
    expect(sortStep(off, 'net', { serverSort: false, serverPage: true })).toMatchObject({ callPageChange: true })
    expect(sortStep(off, 'net', { serverSort: false, serverPage: false })).toMatchObject({ callPageChange: true })
  })
})
