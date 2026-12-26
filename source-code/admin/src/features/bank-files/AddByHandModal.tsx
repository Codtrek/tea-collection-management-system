import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import { formatCurrency } from '@/lib/format'
import { addByHand } from '@/services/bank-files'
import type { PayeeType, PreviewLeftOut } from './types'

/** Add an old payment whose method nobody recorded, after checking it wasn't already made. Mounted only while open. */
export function AddByHandModal({ type, payment, onClose }: { type: PayeeType; payment: PreviewLeftOut; onClose: () => void }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [reason, setReason] = useState('')

  const save = useMutation({
    mutationFn: () => addByHand({ type, id: payment.id, reason: reason.trim() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['bank-files', 'preview'] })
      toast(`${payment.payeeName} added`)
      onClose()
    },
  })

  return (
    <LightConfirmModal
      open
      onClose={onClose}
      onConfirm={() => save.mutate()}
      title={`Add ${payment.payeeName} by hand?`}
      message={`${payment.amount === null ? '' : `${formatCurrency(payment.amount)} for `}${payment.description}. Nobody recorded whether this was going to be paid in cash or by bank.`}
      confirmLabel="Add by hand"
      loading={save.isPending}
      confirmDisabled={!reason.trim()}
    >
      <div className="flex flex-col gap-3">
        <p role="alert" className="rounded-[var(--radius-sm)] bg-warning-bg px-3 py-2 text-sm text-warning-fg">
          This payment may already have been made, for example in cash. Check first: if it was, adding it pays this person twice.
        </p>
        <Textarea
          label="Reason (required)"
          hint="How you know it still has to be paid. Shown in the audit log. Don’t write an account number."
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={300}
          rows={3}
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
