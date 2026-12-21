import { describe, expect, it } from 'vitest'
import { agentStepIssue } from './agent-step'
import { AgentStep, type AgentStepProps } from './AgentStep'
import { textOf } from './test-render'
import type { EditorAgent } from './types'

const agents: EditorAgent[] = [
  { agentId: 1, employeeId: 'EMP-0001', name: 'R. Senanayake', routes: [{ id: 7, code: 'HS', name: 'Hill Side', weekdays: [1, 4], startsLater: false }] },
  { agentId: 4, employeeId: 'EMP-0004', name: 'N. Perera', routes: [{ id: 2, code: 'R2', name: 'Route 2', weekdays: [1, 5], startsLater: false }] },
  { agentId: 5, employeeId: 'EMP-0005', name: 'D. Silva', routes: [] },
]
const current = { agentId: 1, employeeId: 'EMP-0001', name: 'R. Senanayake', since: '2026-01-01', startsLater: false }

const props = (over: Partial<AgentStepProps> = {}): AgentStepProps => ({
  agents,
  isPending: false,
  isError: false,
  onRetry: () => {},
  routeId: 7,
  days: [1, 4],
  current,
  choice: { currentId: 1, pickedId: null, reason: '' },
  onChange: () => {},
  ...over,
})

describe('agent step', () => {
  it('shows the clash before saving: the other route, the shared day', () => {
    const issue = agentStepIssue(agents, 7, [1, 4], { currentId: 1, pickedId: 4, reason: 'Moved' })
    expect(issue.clash?.message).toContain('N. Perera already runs Route 2 (R2) on Monday')
    expect(issue.problem).toBe(issue.clash?.message)
    const text = textOf(<AgentStep {...props({ choice: { currentId: 1, pickedId: 4, reason: 'Moved' } })} />)
    expect(text).toContain('N. Perera already runs Route 2 (R2) on Monday.')
  })

  it('replacing the agent needs a reason; keeping or a first agent does not', () => {
    expect(agentStepIssue(agents, 7, [1, 4], { currentId: 1, pickedId: 5, reason: '' })).toMatchObject({
      replacing: true,
      problem: 'Give a reason for replacing the route’s agent.',
    })
    expect(agentStepIssue(agents, 7, [1, 4], { currentId: 1, pickedId: 5, reason: 'Leave' }).problem).toBeNull()
    expect(agentStepIssue(agents, 7, [1, 4], { currentId: 1, pickedId: null, reason: '' }).problem).toBeNull()
    expect(agentStepIssue(agents, 7, [1, 4], { currentId: null, pickedId: 5, reason: '' })).toMatchObject({ replacing: false, problem: null })
    expect(textOf(<AgentStep {...props({ choice: { currentId: 1, pickedId: 5, reason: '' } })} />)).toContain('Reason for replacing the agent')
    expect(textOf(<AgentStep {...props()} />)).not.toContain('Reason for replacing the agent')
  })

  it('the route itself never clashes with its own days', () => {
    expect(agentStepIssue(agents, 7, [1, 4], { currentId: null, pickedId: 1, reason: '' }).clash).toBeNull()
  })

  it('loading, error and no-agents states', () => {
    expect(textOf(<AgentStep {...props({ agents: undefined, isPending: true })} />)).toContain('Loading the agents')
    expect(textOf(<AgentStep {...props({ agents: undefined, isError: true })} />)).toContain("Couldn't load the agents")
    expect(textOf(<AgentStep {...props({ agents: [] })} />)).toContain('no active Tea Collecting Agents')
  })
})
