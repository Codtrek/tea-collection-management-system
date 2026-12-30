import { CalendarDays, ClipboardCheck, Coins, Landmark, ReceiptText, Sprout, type LucideIcon } from 'lucide-react'
import type { InboxItem } from '@/services/inbox'
import { formatDateTime, formatRelative } from '@/lib/format'
import { cn } from '@/lib/cn'

/* What the item is about, shown as an icon next to the title (the title says the outcome in words). */
const iconFor: Record<string, LucideIcon> = {
  advance_decided: Coins,
  advance_reschedule_decided: Coins,
  estate_advance_reschedule_decided: Coins,
  pay_change_decided: Coins,
  holiday_request_decided: CalendarDays,
  holiday_changed: CalendarDays,
  payroll_processed: ReceiptText,
  settlement_processed: ReceiptText,
  bank_file_cancel_requested: Landmark,
  bank_file_cancel_decided: Landmark,
  grade_correction_decided: ClipboardCheck,
  // #175: a fertilizer or beneficiary batch close to expiry
  fertilizer_update: Sprout,
  // #175: a delivery's grading is final, to the Officers
  delivery_graded: ClipboardCheck,
}

/* Single NotificationCard shared by the header dropdown and the full page, so both stay identical. */
export function NotificationCard({
  n,
  onClick,
  showBody = false,
  linked,
}: {
  n: InboxItem
  onClick: () => void
  showBody?: boolean
  /** whether opening it goes somewhere (otherwise it only marks the item read) */
  linked: boolean
}) {
  const Icon = iconFor[n.type] ?? ClipboardCheck
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-hover"
      aria-label={`${n.title}${n.read ? '' : ', unread'}${linked ? '' : ' (no page to open)'}`}
    >
      <span
        className={cn(
          'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full',
          n.read ? 'bg-surface-hover text-text-muted' : 'bg-brand-soft text-primary',
        )}
      >
        <Icon className="size-4" strokeWidth={2} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-sm', n.read ? 'text-text-muted' : 'font-medium text-text')}>{n.title}</span>
        {showBody && n.body && <span className="mt-0.5 block text-[13px] text-text-muted">{n.body}</span>}
        <span className="mt-0.5 block text-xs text-text-muted">
          <time dateTime={n.createdAt} title={formatDateTime(n.createdAt)}>
            {formatRelative(n.createdAt)}
          </time>
        </span>
      </span>
      {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" aria-hidden="true" />}
    </button>
  )
}
