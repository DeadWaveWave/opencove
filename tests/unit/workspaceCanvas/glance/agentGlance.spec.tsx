import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindAgentAttentionPort } from '../../../../src/app/renderer/appStatePort/agentAttentionPort'
import {
  pickGlanceLines,
  useSessionGlance,
  type GlanceRoom,
} from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/agentGlance'
import { useAgentReplyStore } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/sessionGlanceStore'
import type { TerminalNodeData } from '../../../../src/contexts/workspace/presentation/renderer/types'
import type { AgentRunSnapshot } from '../../../../src/shared/contracts/dto/agentRunState'
import type { TerminalSessionStateEvent } from '../../../../src/shared/contracts/dto'

let emitState: (event: TerminalSessionStateEvent) => void = () => undefined
const readLastMessage = vi.fn(async () => ({ message: '**Done.** All green.' }))

function run(over: Partial<AgentRunSnapshot>): TerminalSessionStateEvent {
  const snapshot = {
    sessionId: 's1',
    nodeId: 'n1',
    provider: 'claude-code',
    state: 'idle',
    blockedReason: null,
    turn: null,
    lastTransitionAt: 1,
    source: 'claude_hook',
    quality: 'authoritative',
    turnOutcome: null,
    lastEndedTurn: null,
    ...over,
  } satisfies AgentRunSnapshot
  return { sessionId: 's1', state: 'working', agentRunState: snapshot }
}

function agent(status: string, over: Partial<TerminalNodeData> = {}): TerminalNodeData {
  return {
    kind: 'agent',
    sessionId: 's1',
    status: 'running',
    startedAt: '2026-01-01T00:00:00.000Z',
    endedAt: null,
    agent: { provider: 'claude-code', executionDirectory: '/repo', resumeSessionId: null },
    agentRuntimeObservation: {
      status,
      source: 'claude_hook',
      hookInstallState: 'installed',
      degraded: false,
    },
    ...over,
  } as unknown as TerminalNodeData
}

function Glance({ data, room }: { data: TerminalNodeData; room?: GlanceRoom }) {
  const glance = useSessionGlance('n1', data, room ?? { lines: 0, reply: true })
  return <output>{JSON.stringify(glance)}</output>
}
const shown = () => JSON.parse(screen.getByRole('status').textContent ?? '{}')

beforeEach(() => {
  readLastMessage.mockReset()
  useAgentReplyStore.setState({ replies: {} })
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
      agent: { readLastMessage },
    },
  })
})
afterEach(() => vi.restoreAllMocks())

describe('useSessionGlance', () => {
  it('tells how long a turn runs only when its start was reported', () => {
    render(<Glance data={agent('running')} />)
    expect(shown()).toMatchObject({ state: 'working', since: null })
    act(() =>
      emitState(run({ state: 'working', turn: { id: 't1', startedAt: 500, start: 'observed' } })),
    )
    expect(shown()).toMatchObject({ state: 'working', since: 500, reply: null })
    expect(readLastMessage).not.toHaveBeenCalled()
  })

  it('shows the question it waits with', () => {
    render(<Glance data={agent('waiting')} />)
    act(() =>
      emitState(
        run({
          state: 'waiting',
          blockedReason: 'question',
          lastTransitionAt: 700,
          blockedSummary: {
            kind: 'question',
            questions: [{ question: 'A or B?', options: ['A', 'B'] }],
          },
        }),
      ),
    )
    expect(shown()).toMatchObject({
      state: 'waiting',
      since: 700,
      need: { reason: 'question', text: 'A or B?', options: ['A', 'B'] },
    })
  })

  it('reads the reply once per ended turn, and is finished until you went there', async () => {
    let notifications = [{ nodeId: 'n1' }]
    const listeners = new Set<() => void>()
    bindAgentAttentionPort({
      getState: () => ({ notifications, acknowledgeNode: () => undefined }),
      subscribe: listener => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    })
    const { rerender } = render(<Glance data={agent('standby')} />)
    const ended = { id: 't1', outcome: 'completed' as const, endedAt: 900 }
    act(() => emitState(run({ lastEndedTurn: ended })))
    await waitFor(() => expect(shown().reply).toBe('Done. All green.'))
    expect(shown()).toMatchObject({ state: 'finished', since: 900 })

    rerender(<Glance data={agent('standby', { title: 'renamed' })} />)
    act(() => emitState(run({ lastEndedTurn: ended, lastTransitionAt: 2 })))
    expect(readLastMessage).toHaveBeenCalledTimes(1)

    notifications = []
    act(() => listeners.forEach(listener => listener()))
    expect(shown()).toMatchObject({ state: 'idle', reply: 'Done. All green.' })

    act(() => emitState(run({ lastEndedTurn: { ...ended, id: 't2', endedAt: 950 } })))
    await waitFor(() => expect(readLastMessage).toHaveBeenCalledTimes(2))
  })

  it('says what the turn ended with, not what the session file still ends with', async () => {
    readLastMessage.mockResolvedValue({ message: 'The reply before this one.' })
    const invoke = vi.fn(async () => ({ message: '**All** green.' }))
    Object.assign(window.opencoveApi, { controlSurface: { invoke } })
    render(<Glance data={agent('standby')} />)
    act(() => emitState(run({ lastEndedTurn: { id: 't2', outcome: 'completed', endedAt: 900 } })))
    await waitFor(() => expect(shown().reply).toBe('All green.'))
    expect(invoke.mock.calls).toEqual([
      [{ kind: 'query', id: 'agent.finalMessage', payload: { nodeId: 'n1', turnId: 't2' } }],
    ])
    expect(readLastMessage).not.toHaveBeenCalled()
  })

  it('says nothing for a turn that ended without a reply', async () => {
    readLastMessage.mockResolvedValue({ message: 'The reply before this one.' })
    const invoke = vi.fn(async () => ({ message: '' }))
    Object.assign(window.opencoveApi, { controlSurface: { invoke } })
    render(<Glance data={agent('standby')} />)
    act(() => emitState(run({ lastEndedTurn: { id: 't2', outcome: 'completed', endedAt: 900 } })))
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
    await act(async () => undefined)
    expect(shown().reply).toBeNull()
    expect(readLastMessage).not.toHaveBeenCalled()
  })

  it('reads no file for a card without room for a reply', () => {
    render(<Glance data={agent('standby')} room={{ lines: 0, reply: false }} />)
    act(() => emitState(run({ lastEndedTurn: { id: 't1', outcome: 'completed', endedAt: 900 } })))
    expect(readLastMessage).not.toHaveBeenCalled()
  })
})

describe('pickGlanceLines', () => {
  it('takes the newest lines without their shared indent', () => {
    expect(pickGlanceLines({ lines: ['a', '  b', '    c'], isFullScreen: false }, 2)).toEqual([
      'b',
      '  c',
    ])
  })

  it('takes the top of a full-screen program', () => {
    expect(pickGlanceLines({ lines: ['CPU', 'MEM', 'keys'], isFullScreen: true }, 2)).toEqual([
      'CPU',
      'MEM',
    ])
  })
})
