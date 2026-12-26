import { Info } from 'lucide-react'

/** Shown wherever a file is made or downloaded: a file is only a list for the bank. */
export function PaysNobodyNotice() {
  return (
    <p className="mb-4 flex items-start gap-2 rounded-[var(--radius-md)] border border-border bg-surface px-4 py-3 text-sm text-text" role="note">
      <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <span>
        <strong className="font-semibold">Creating this file does not pay anyone or mark anything as paid.</strong> Upload it to
        your bank.
      </span>
    </p>
  )
}
