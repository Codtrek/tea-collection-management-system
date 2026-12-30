import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Flag } from 'lucide-react'
import { StatusBadge } from '@/components/ui/StatusBadge'
import * as complaintsService from '@/services/complaints'
import { STATUS_LABEL, STATUS_TONE, isComplaintId } from './complaint-view'

/*
  The delivery page's banner (#208): the weight complaint on this delivery, its status, and a
  link to it.
*/
export function ComplaintBanner({ complaintId, note }: { complaintId: string; note: string }) {
  const linked = isComplaintId(complaintId)
  const { data } = useQuery({
    queryKey: ['complaint', complaintId],
    queryFn: () => complaintsService.get(complaintId),
    enabled: linked,
  })
  const resolved = data?.status === 'resolved'
  return (
    <div
      className={
        resolved
          ? 'mt-4 flex items-start gap-2.5 rounded-[var(--radius-md)] border border-border bg-surface-sunken p-3.5'
          : 'mt-4 flex items-start gap-2.5 rounded-[var(--radius-md)] border border-danger-fg/20 bg-danger-bg/60 p-3.5'
      }
    >
      <Flag className={resolved ? 'mt-0.5 size-4 shrink-0 text-text-muted' : 'mt-0.5 size-4 shrink-0 text-danger-fg'} aria-hidden />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text">
        <strong className={resolved ? 'text-text' : 'text-danger-fg'}>Weight complaint</strong>
        {data && <StatusBadge tone={STATUS_TONE[data.status]}>{STATUS_LABEL[data.status]}</StatusBadge>}
        <span className="min-w-0">— {note}</span>
        {linked ? (
          <Link
            to={`/collections/complaints/${complaintId}`}
            className="id font-medium text-primary underline-offset-2 hover:underline"
          >
            Open {complaintId}
          </Link>
        ) : (
          <span className="id text-text-muted">{complaintId}</span>
        )}
      </div>
    </div>
  )
}
