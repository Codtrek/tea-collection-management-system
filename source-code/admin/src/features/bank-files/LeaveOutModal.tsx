import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import { formatCurrency } from '@/lib/format'
import { leaveOut } from '@/services/bank-files'
import { LEAVE_OUT_OPTIONS } from './bank-file-view'
import type { LeaveOutReason, PayeeType, PreviewPayment } from './types'

/** Leave one payment out of this and every later file, until someone puts it back. Mounted only while open. */
export function LeaveOutModal({ type, payment, onClose }: { type: PayeeType; payment: PreviewPayment; onClose: () => void }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [reason, setReason] = useState<LeaveOutReason | ''>('')
  const [note, setNote] = useState('')
  const needsNote = reason === 'other'

  const save = useMutation({
    mutationFn: () => leaveOut({ type, id: payment.id, reason: reason as LeaveOutReason, note: note.trim() || undefined }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['bank-files', 'preview'] })
      toast(`${payment.payeeName} left out`)
      onClose()
    },
  })

  return (
    <LightConfirmModal
      open
      onClose={onClose}
      onConfirm={() => save.mutate()}
      title={`Leave out ${payment.payeeName}?`}
      message={`${formatCurrency(payment.amount)} for ${payment.description}. It stays out of every later file too, until someone puts it back.`}
      confirmLabel="Leave out"
      loading={save.isPending}
      confirmDisabled={!reason || (needsNote && !note.trim())}
    >
      <div className="flex flex-col gap-3">
        <Select
          label="Reason"
          placeholder="Choose a reason"
          value={reason}
          onChange={(e) => setReason(e.target.value as LeaveOutReason | '')}
          options={LEAVE_OUT_OPTIONS}
        />
        <Textarea
          label={needsNote ? 'Note (required)' : 'Note (optional)'}
          hint="Shown in the left-out list and the audit log. Don’t write an account number."
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          rows={2}
        />
        {save.isError && (
          <p role="alert" className="text-sm text-danger-fg">
            {save.error.message}
          </p>
        )}
      </div>
    </LightConfirmModal>
  )
}
