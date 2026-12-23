import { moveStop } from './route-logic'

/*
  The stop list's moves: drag and drop, up/down buttons and the keyboard all end here, and each
  returns the sentence the screen reader hears (an aria-live region reads it out).
*/

export interface StopMove<T> {
  list: T[]
  /** where the moved stop is now (0-based) */
  index: number
  announce: string
}

const sentence = (name: string, index: number, total: number) => `${name} moved to stop ${index + 1} of ${total}.`

/** Move the stop at `from` to `to`; null when nothing moves. */
export function applyMove<T extends { name: string }>(list: T[], from: number, to: number): StopMove<T> | null {
  if (from === to || from < 0 || from >= list.length || to < 0 || to >= list.length) return null
  const next = moveStop(list, from, to)
  return { list: next, index: to, announce: sentence(list[from].name, to, list.length) }
}

/** Keys on a stop's drag handle: ↑ ↓ one place, Home / End to the first or last stop. */
export function applyKey<T extends { name: string }>(list: T[], index: number, key: string): StopMove<T> | null {
  const to =
    key === 'ArrowUp' ? index - 1 : key === 'ArrowDown' ? index + 1 : key === 'Home' ? 0 : key === 'End' ? list.length - 1 : null
  return to === null ? null : applyMove(list, index, to)
}
