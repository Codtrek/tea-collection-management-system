import type { MovePreview } from './types'

export type PreviewState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; preview: MovePreview }

/** Confirm stays off until the preview is in and nothing blocks the move. (Why: asked once, on Review.) */
export function moveConfirmState(state: PreviewState): { disabled: boolean; why: string | null } {
  if (state.kind === 'loading') return { disabled: true, why: 'Checking what moves with the estate…' }
  if (state.kind === 'error') return { disabled: true, why: state.message }
  const blocked = state.preview.estates.find((e) => e.blocked)?.blocked
  if (blocked) return { disabled: true, why: blocked }
  return { disabled: false, why: null }
}
