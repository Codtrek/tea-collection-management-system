import { AlertTriangle, Loader2 } from 'lucide-react'
import { Combobox } from '@/components/ui/Combobox'
import { Textarea } from '@/components/ui/Textarea'
import { ErrorState } from '@/components/data/ErrorState'
import { formatDate } from '@/lib/format'
import { agentStepIssue, type AgentChoice } from './agent-step'
import { formatDays } from './route-logic'
import type { EditorAgent, RouteAgent } from './types'

export interface AgentStepProps {
  agents: EditorAgent[] | undefined
  isPending: boolean
  isError: boolean
  onRetry: () => void
  routeId: number
  /** this route's collection days in the draft */
  days: number[]
  current: RouteAgent | null
  choice: AgentChoice
  onChange: (patch: Partial<AgentChoice>) => void
}

const routesOf = (a: EditorAgent, routeId: number) => {
  const other = a.routes.filter((r) => r.id !== routeId)
  return other.length === 0
    ? 'No other routes'
    : other.map((r) => `${r.code} ${formatDays(r.weekdays)}${r.startsLater ? ' (from tomorrow)' : ''}`).join(' · ')
}

/**
 * Step 3: the route's primary agent. Each agent shows his other routes and their days, and a
 * clash with this route's days shows here, before anything is saved.
 */
export function AgentStep({ agents, isPending, isError, onRetry, routeId, days, current, choice, onChange }: AgentStepProps) {
  if (isPending) {
    return (
      <div className="flex items-center gap-2 py-10 text-sm text-text-muted" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Loading the agents…
      </div>
    )
  }
  if (isError || !agents) {
    return <ErrorState title="Couldn't load the agents" description="Something went wrong fetching the tea collecting agents." onRetry={onRetry} />
  }
  const { clash, replacing } = agentStepIssue(agents, routeId, days, choice)
  const shownId = choice.pickedId ?? choice.currentId
  return (
    <div className="grid max-w-2xl gap-4">
      <p className="text-sm text-text">
        {current ? (
          <>
            Now: <span className="font-medium text-text-heading">{current.name}</span> ({current.employeeId}), since {formatDate(current.since)}.
          </>
        ) : (
          'This route has no agent yet.'
        )}
      </p>
      {agents.length === 0 ? (
        <p className="rounded-[var(--radius-md)] border border-dashed border-border px-4 py-6 text-center text-sm text-text-muted">
          There are no active Tea Collecting Agents in this factory yet. Register one under Employees first.
        </p>
      ) : (
        <Combobox
          label="Primary agent"
          items={agents}
          value={shownId === null ? '' : String(shownId)}
          onChange={(key) => onChange({ pickedId: key ? Number(key) : null })}
          getKey={(a) => String(a.agentId)}
          getLabel={(a) => a.name}
          getMeta={(a) => `${a.employeeId} · ${routesOf(a, routeId)}`}
          noun="agents"
          placeholder="Search by name or employee number"
        />
      )}
      {clash && (
        <div role="alert" className="flex gap-2 rounded-[var(--radius-md)] bg-danger-bg px-3 py-2 text-sm text-danger-fg">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{clash.message}</span>
        </div>
      )}
      {replacing && (
        <Textarea
          label="Reason for replacing the agent"
          required
          value={choice.reason}
          maxLength={500}
          onChange={(e) => onChange({ reason: e.target.value })}
          placeholder="e.g. Moved to the new Hill Side route"
          hint={`${current?.name ?? 'The current agent'} stops being this route’s agent. Their history keeps the dates.`}
        />
      )}
    </div>
  )
}
