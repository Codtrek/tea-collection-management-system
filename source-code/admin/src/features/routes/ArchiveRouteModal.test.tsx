import { describe, expect, it } from 'vitest'
import { ApiError } from '@/lib/api'
import { archiveBlockersOf } from './archive'
import { ArchiveBlockers } from './ArchiveRouteModal'
import { textOf } from './test-render'

const blocked = new ApiError(409, "Route 3 can't be archived yet.", 'ROUTE_ARCHIVE_BLOCKED', undefined, {
  code: 'ROUTE_ARCHIVE_BLOCKED',
  message: "Route 3 can't be archived yet.",
  blockers: [
    '4 estates are still on this route. Move them to another route first.',
    '1 fertilizer request on this route is not delivered yet.',
  ],
})

describe('archive blockers', () => {
  it('reads the blockers the server listed, and nothing else', () => {
    expect(archiveBlockersOf(blocked)).toEqual([
      '4 estates are still on this route. Move them to another route first.',
      '1 fertilizer request on this route is not delivered yet.',
    ])
    expect(archiveBlockersOf(new ApiError(409, 'Route 3 is already archived.'))).toBeNull()
    expect(archiveBlockersOf(new Error('x'))).toBeNull()
  })

  it('lists every blocker', () => {
    const text = textOf(<ArchiveBlockers routeName="Route 3" blockers={archiveBlockersOf(blocked)!} />)
    expect(text).toContain("Route 3 can't be archived yet:".replace("'", '’'))
    expect(text).toContain('4 estates are still on this route.')
    expect(text).toContain('1 fertilizer request on this route is not delivered yet.')
  })
})
