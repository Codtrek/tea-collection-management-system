import { describe, expect, it } from 'vitest'
import { ApiError, retryAfterSeconds } from './api'
import { nextHydrationStep } from './session-retry'

describe('retryAfterSeconds', () => {
  it('reads the throttler headers and takes the longest', () => {
    expect(retryAfterSeconds(new Headers({ 'Retry-After-medium': '60' }))).toBe(60)
    expect(retryAfterSeconds(new Headers({ 'Retry-After-short': '7', 'Retry-After-medium': '42' }))).toBe(42)
    expect(retryAfterSeconds(new Headers({ 'Retry-After': '3' }))).toBe(3)
  })
  it('is undefined without a usable header', () => {
    expect(retryAfterSeconds(new Headers())).toBeUndefined()
    expect(retryAfterSeconds(new Headers({ 'Retry-After-medium': 'soon' }))).toBeUndefined()
    expect(retryAfterSeconds(new Headers({ 'Content-Type': 'application/json' }))).toBeUndefined()
  })
})

describe('nextHydrationStep (session restore after a failure)', () => {
  const busy = (retryAfter?: number) => new ApiError(429, 'Try again shortly', undefined, retryAfter)

  it('a 429 waits as long as the server asks, however many times, and never gives up', () => {
    expect(nextHydrationStep(busy(60), 0)).toEqual({ kind: 'busy', waitMs: 60_000 })
    expect(nextHydrationStep(busy(60), 99)).toEqual({ kind: 'busy', waitMs: 60_000 })
  })
  it('a 429 without Retry-After waits 5 s; the wait is kept between 1 s and 2 min', () => {
    expect(nextHydrationStep(busy(), 0)).toEqual({ kind: 'busy', waitMs: 5_000 })
    expect(nextHydrationStep(busy(0), 0)).toEqual({ kind: 'busy', waitMs: 1_000 })
    expect(nextHydrationStep(busy(600), 0)).toEqual({ kind: 'busy', waitMs: 120_000 })
  })
  it('network errors and 5xx retry three times, then give up', () => {
    expect(nextHydrationStep(new ApiError(0, 'down'), 0)).toEqual({ kind: 'retry', waitMs: 1_500 })
    expect(nextHydrationStep(new ApiError(503, 'x'), 2)).toEqual({ kind: 'retry', waitMs: 4_500 })
    expect(nextHydrationStep(new ApiError(503, 'x'), 3)).toEqual({ kind: 'give-up' })
  })
  it('a 401 (and anything else) gives up at once — AuthContext signs out only on 401', () => {
    expect(nextHydrationStep(new ApiError(401, 'ended'), 0)).toEqual({ kind: 'give-up' })
    expect(nextHydrationStep(new Error('boom'), 0)).toEqual({ kind: 'give-up' })
  })
})
