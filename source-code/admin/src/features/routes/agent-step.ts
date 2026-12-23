import { weekdayClash, type Clash } from './route-logic'
import type { EditorAgent } from './types'

export interface AgentChoice {
  /** the route's primary now (or from tomorrow), if any */
  currentId: number | null
  /** picked in the step; null = keep as it is */
  pickedId: number | null
  reason: string
}

/** Why the agent step can't move on yet (a clash, or a replacement without a reason), else null. */
export function agentStepIssue(
  agents: EditorAgent[],
  routeId: number,
  days: number[],
  c: AgentChoice,
): { clash: Clash | null; problem: string | null; replacing: boolean } {
  const changing = c.pickedId !== null && c.pickedId !== c.currentId
  const replacing = changing && c.currentId !== null
  const clash = changing ? weekdayClash(agents.find((a) => a.agentId === c.pickedId), routeId, days) : null
  const problem = clash ? clash.message : replacing && !c.reason.trim() ? 'Give a reason for replacing the route’s agent.' : null
  return { clash, problem, replacing }
}
