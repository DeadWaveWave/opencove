import { describe, expect, it } from 'vitest'
import { resolveUnfinishedAgentRun, type RuntimeStatusNodeData } from './workspaceNodeRuntimeStatus'

const agent = (
  status: string | null,
  observed?: string,
  overrides: Partial<RuntimeStatusNodeData> = {},
): RuntimeStatusNodeData => ({
  kind: 'agent',
  status,
  agentRuntimeObservation: observed ? { status: observed } : null,
  ...overrides,
})

describe('the unfinished run a window holds', () => {
  it.each([
    ['works, launched without a prompt', agent('standby', 'running'), 'running'],
    ['waits, launched with a prompt', agent('running', 'waiting'), 'waiting'],
    ['is idle, launched with a prompt', agent('running', 'standby'), null],
    ['has no observation yet, launched with a prompt', agent('running'), 'running'],
    ['has no observation yet, launched without a prompt', agent('standby'), null],
    ['was seen to exit', agent('running', 'exited'), null],
    ['ended with a stale observation', agent('exited', 'running'), null],
    ['failed to launch', agent('failed', 'running'), null],
    ['is being restored', agent('restoring'), null],
  ])('an agent window that %s', (_case, data, expected) => {
    expect(resolveUnfinishedAgentRun(data)).toBe(expected)
  })

  it('counts a terminal only while an agent runs in it', () => {
    const terminal = (agentOverlay: RuntimeStatusNodeData['agentOverlay'], observed?: string) =>
      agent(null, observed, { kind: 'terminal', agentOverlay })

    expect(resolveUnfinishedAgentRun(terminal({ status: 'running' }))).toBe('running')
    expect(resolveUnfinishedAgentRun(terminal({ status: 'waiting' }, 'waiting'))).toBe('waiting')
    expect(resolveUnfinishedAgentRun(terminal({ status: 'standby' }))).toBeNull()
    expect(
      resolveUnfinishedAgentRun(terminal({ status: 'running', activity: { phase: 'exited' } })),
    ).toBeNull()
    expect(resolveUnfinishedAgentRun(terminal(null))).toBeNull()
  })

  it('never counts a window without an agent', () => {
    for (const kind of ['terminal', 'note', 'task', 'website', 'document'] as const) {
      expect(resolveUnfinishedAgentRun(agent('running', undefined, { kind }))).toBeNull()
    }
  })
})
