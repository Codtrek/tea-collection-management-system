import type { MovePreview } from './types'

export type PreviewState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; preview: MovePreview }

/** Confirm stays off until the preview is in, nothing blocks the move, and a reason is given. */
export function moveConfirmState(state: PreviewState, reason: string): { disabled: boolean; why: string | null } {
  if (state.kind === 'loading') return { disabled: true, why: 'Checking what moves with the estate…' }
  if (state.kind === 'error') return { disabled: true, why: state.message }
  const blocked = state.preview.estates.find((e) => e.blocked)?.blocked
  if (blocked) return { disabled: true, why: blocked }
  if (!reason.trim()) return { disabled: true, why: 'Give a reason for moving the estate.' }
  return { disabled: false, why: null }
}
