import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import { currentMonth, monthOptionsFor, periodOf } from '@/lib/month'
import { setStartMonth } from '@/services/bank-files'
import { isEarlier, startMonthWarning } from './bank-file-view'

/** Set or move the first month bank payment files can be made for. Mounted only while open. */
export function StartMonthModal({ current, onClose }: { current: string | null; onClose: () => void }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const thisMonth = currentMonth()
  const [month, setMonth] = useState(current ?? thisMonth)
  const [reason, setReason] = useState('')
  const earlier = isEarlier(month, current)
  const warning = startMonthWarning(month, current, thisMonth)

  const save = useMutation({
    mutationFn: () => setStartMonth({ startMonth: month, reason: earlier ? reason.trim() : undefined }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['bank-files'] })
      toast(`Bank payment files start from ${periodOf(month)}`)
      onClose()
    },
  })

  return (
    <LightConfirmModal
      open
      onClose={onClose}
      onConfirm={() => save.mutate()}
      title={current ? 'Change the start month' : 'Set the start month'}
      message="No bank payment file can be made for a month before this one. Choose the first month you will pay with a file."
      confirmLabel="Save"
      loading={save.isPending}
      confirmDisabled={month === current || (earlier && !reason.trim())}
    >
      <div className="flex flex-col gap-3">
        <Select label="Start month" value={month} onChange={(e) => setMonth(e.target.value)} options={monthOptionsFor(thisMonth, current ? [current] : [])} />
        {warning && (
          <p role="alert" className="rounded-[var(--radius-sm)] bg-warning-bg px-3 py-2 text-sm text-warning-fg">
            {warning}
          </p>
        )}
        {earlier && (
          <Textarea label="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} />
        )}
        {save.isError && (
          <p role="alert" className="text-sm text-danger-fg">
            {save.error.message}
          </p>
        )}
      </div>
    </LightConfirmModal>
  )
}
