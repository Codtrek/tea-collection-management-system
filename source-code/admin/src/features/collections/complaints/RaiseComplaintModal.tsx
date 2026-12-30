import { useState } from 'react'
import { Scale } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Textarea'

const MIN = 3

interface Props {
  open: boolean
  deliveryId: string
  sending: boolean
  onClose: () => void
  onSubmit: (description: string) => void
}

/*
  A person raises a weight complaint on one delivery (#208). Only for a weight problem: wet leaf
  or quality is not a weight complaint and is not saved as one. The button is off while sending,
  and the server returns the delivery's open complaint instead of making a second one.
*/
export function RaiseComplaintModal({ open, deliveryId, sending, onClose, onSubmit }: Props) {
  const [text, setText] = useState('')
  const ready = text.trim().length >= MIN && !sending
  const close = () => {
    setText('')
    onClose()
  }
  return (
    <Modal
      open={open}
      onClose={close}
      title="Weight complaint"
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={sending}>
            Cancel
          </Button>
          <Button onClick={() => onSubmit(text.trim())} disabled={!ready} loading={sending}>
            Raise weight complaint
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-2.5 rounded-[var(--radius-md)] bg-surface-sunken p-3.5 text-sm text-text">
          <Scale className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
          <p>
            Only for a problem with the <strong>weight</strong> of delivery <span className="id">{deliveryId}</span>. Wet leaf or
            poor quality is not a weight complaint: don’t raise it here.
          </p>
        </div>
        <Textarea
          label="What is wrong with the weight? (required)"
          rows={3}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. The owner’s scale read 152 kg at pickup; the agent recorded 145 kg."
        />
      </div>
    </Modal>
  )
}
