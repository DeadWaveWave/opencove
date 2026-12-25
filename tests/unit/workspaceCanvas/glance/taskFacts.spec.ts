import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useTaskFacts } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/taskFacts'
import type {
  TaskNodeData,
  TerminalNodeData,
} from '../../../../src/contexts/workspace/presentation/renderer/types'
import type { TerminalSessionStateEvent } from '../../../../src/shared/contracts/dto'

let emitState: (event: TerminalSessionStateEvent) => void = () => undefined

const task = (over: Partial<TaskNodeData> = {}): Pick<TerminalNodeData, 'task'> => ({
  task: {
    status: 'doing',
    priority: 'high',
    tags: ['terminal', '0.8'],
    linkedAgentNodeId: 'a1',
    ...over,
  } as TaskNodeData,
})

const agent = (status: string) =>
  ({
    kind: 'agent',
    sessionId: 's1',
    status: 'running',
    endedAt: null,
    agent: { provider: 'codex' },
    agentRuntimeObservation: {
      status,
      source: 'codex_hook',
      hookInstallState: 'installed',
      degraded: false,
    },
  }) as unknown as TerminalNodeData

const waitingSince = (sessionId: string, lastTransitionAt: number) =>
  emitState({
    sessionId,
    state: 'working',
    agentRunState: {
      sessionId,
      nodeId: 'a1',
      provider: 'codex',
      state: 'waiting',
      blockedReason: null,
      turn: null,
      lastTransitionAt,
      source: 'codex_hook',
      quality: 'authoritative',
      turnOutcome: null,
      lastEndedTurn: null,
    } as TerminalSessionStateEvent['agentRunState'],
  })

beforeEach(() => {
  Object.assign(window, {
    opencoveApi: {
      pty: {
        onData: () => () => undefined,
        onExit: () => () => undefined,
        onState: (listener: typeof emitState) => {
          emitState = listener
          return () => undefined
        },
      },
    },
  })
})

describe('useTaskFacts', () => {
  it('says what the document says, and what the agent on it does since when', () => {
    const data = task()
    const working = agent('waiting')
    let renders = 0
    const { result } = renderHook(() => {
      renders += 1
      return useTaskFacts(data, working)
    })
    expect(result.current).toEqual({
      status: 'doing',
      priority: 'high',
      tags: ['terminal', '0.8'],
      agent: { id: 'a1', provider: 'codex', state: 'waiting', since: null },
    })
    act(() => waitingSince('s1', 700))
    expect(result.current.agent).toEqual({
      id: 'a1',
      provider: 'codex',
      state: 'waiting',
      since: 700,
    })
    // What happens in another session is nothing to this card.
    const before = { facts: result.current, renders }
    act(() => waitingSince('s2', 900))
    expect(renders).toBe(before.renders)
    expect(result.current).toBe(before.facts)
  })

  it('names nobody for a task without an agent, and for an agent whose window is gone', () => {
    const unlinked = renderHook(() => useTaskFacts(task({ linkedAgentNodeId: null }), undefined))
    expect(unlinked.result.current.agent).toBeNull()
    const gone = renderHook(() => useTaskFacts(task(), undefined))
    expect(gone.result.current.agent).toBeNull()
  })

  it('makes nothing up for a task window without a task', () => {
    const { result } = renderHook(() => useTaskFacts({ task: null }, undefined))
    expect(result.current).toEqual({ status: 'todo', priority: null, tags: [], agent: null })
  })
})
