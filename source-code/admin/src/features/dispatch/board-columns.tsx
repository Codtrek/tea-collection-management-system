import { StatusBadge } from '@/components/ui/StatusBadge'
import type { Column } from '@/components/data/DataTable'
import { formatWeight } from '@/lib/format'
import { FreshnessCell } from './FreshnessCell'
import { StopProgress } from './StopProgress'
import { BOARD_STATUS_TONE, otherRoutesNote } from './status'
import type { BoardAgent } from './types'

/*
  Agent list columns for COL-05 (Dispatch-Map addendum): agent, the day's route (and any cover),
  status, stops done / total (tea pickups and fertilizer deliveries), kg collected so far (estate
  weight), and how old the last GPS fix is. The small-screen cards reuse these renderers.
*/
export function agentColumns(): Column<BoardAgent>[] {
  return [
    {
      key: 'name',
      header: 'Agent',
      sortable: true,
      sortValue: (a) => a.name,
      minWidth: 160,
      render: (a) => (
        <div>
          <p className="font-medium text-text">{a.name}</p>
          <p className="text-xs text-text-muted">{a.employeeId}</p>
        </div>
      ),
    },
    {
      key: 'route',
      header: 'Today’s route',
      minWidth: 190,
      // Line 1: what the agent runs on the board's date. Line 2: the routes he holds that don't
      // run that day (Route-Schedule-Addendum §5). "Not scheduled" itself lives only in Status.
      render: (a) => {
        const note = otherRoutesNote(a)
        return (
          <div className="flex flex-col items-start gap-1">
            {a.scheduledRoutes.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {a.scheduledRoutes.map((r) =>
                  r.covering ? (
                    <StatusBadge key={r.routeId} tone="warning">
                      Covering {r.name}
                    </StatusBadge>
                  ) : (
                    <StatusBadge key={r.routeId} tone="approved">
                      {r.name}
                    </StatusBadge>
                  ),
                )}
              </div>
            )}
            {note && <span className="text-xs text-text-muted">{note}</span>}
          </div>
        )
      },
    },
    {
      key: 'status',
      header: 'Status',
      minWidth: 130,
      render: (a) => <StatusBadge tone={BOARD_STATUS_TONE[a.status]}>{a.onLeave ? 'On leave' : a.status}</StatusBadge>,
    },
    {
      key: 'progress',
      header: 'Progress',
      sortable: true,
      sortValue: (a) => (a.stopsTotal > 0 ? a.stopsDone / a.stopsTotal : -1),
      minWidth: 130,
      render: (a) => <StopProgress done={a.stopsDone} total={a.stopsTotal} />,
    },
    {
      key: 'kg',
      header: 'Collected so far',
      align: 'right',
      sortable: true,
      sortValue: (a) => a.kgCollected,
      minWidth: 110,
      render: (a) => <span className="tabular whitespace-nowrap">{formatWeight(a.kgCollected)}</span>,
    },
    {
      key: 'lastSeen',
      header: 'Last GPS',
      minWidth: 130,
      render: (a) => <FreshnessCell agent={a} />,
    },
  ]
}
