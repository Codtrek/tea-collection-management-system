import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Archive, Ban } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import { ApiError } from '@/lib/api'
import { archiveRoute } from '@/services/routes'
import { archiveBlockersOf } from './archive'

/** What still needs the route, as the server listed it (the modal's body when archiving is refused). */
export function ArchiveBlockers({ routeName, blockers }: { routeName: string; blockers: string[] }) {
  return (
    <div role="alert" className="rounded-[var(--radius-md)] bg-danger-bg px-3 py-2 text-sm text-danger-fg">
      <p className="flex items-center gap-2 font-medium">
        <Ban className="size-4 shrink-0" aria-hidden /> {routeName} can’t be archived yet:
      </p>
      <ul className="mt-1 list-disc pl-6">
        {blockers.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
    </div>
  )
}

/*
  Archive a route (Routes-Addendum §5). A reason is required. The server decides what blocks it
  (estates still on it, undelivered fertilizer, collection today, waiting collections, a
  scheduled change) and the modal lists exactly that; nothing is guessed here.
*/
export function ArchiveRouteModal({ routeId, routeName, onClose }: { routeId: number; routeName: string; onClose: () => void }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [reason, setReason] = useState('')
  const archive = useMutation({
    mutationFn: () => archiveRoute(routeId, reason.trim()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['routes'] })
      toast(`${routeName} archived.`)
      onClose()
    },
  })
  const blockers = archive.isError ? archiveBlockersOf(archive.error) : null
  const otherError = archive.isError && blockers === null
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={`Archive ${routeName}?`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={archive.isPending}>
            {blockers ? 'Close' : 'Cancel'}
          </Button>
          <Button onClick={() => archive.mutate()} loading={archive.isPending} disabled={!reason.trim() || blockers !== null}>
            <Archive className="size-4" /> Archive route
          </Button>
        </>
      }
    >
      {blockers ? (
        <ArchiveBlockers routeName={routeName} blockers={blockers} />
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          <p>
            An archived route takes no stops and no agent, and is left out of the membership route list. Its history stays.
            You can restore it later. Its agent is released.
          </p>
          <Textarea
            label="Reason"
            required
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Merged into Route 2"
          />
          {otherError && (
            <p role="alert" className="rounded-[var(--radius-md)] bg-danger-bg px-3 py-2 text-danger-fg">
              {archive.error instanceof ApiError ? archive.error.message : 'The route could not be archived.'}
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}
