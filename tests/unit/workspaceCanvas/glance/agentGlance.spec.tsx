import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindAgentAttentionPort } from '../../../../src/app/renderer/appStatePort/agentAttentionPort'
import {
  observeTerminalScreen,
  TERMINAL_SCREEN_DIGEST_INTERVAL_MS,
} from '../../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalScreenDigest'
import {
  pickGlanceLines,
  useSessionGlance,
  type GlanceRoom,
} from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/agentGlance'
import { useAgentReplyStore } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/sessionGlanceStore'
import type { TerminalNodeData } from '../../../../src/contexts/workspace/presentation/renderer/types'
import type { AgentRunSnapshot } from '../../../../src/shared/contracts/dto/agentRunState'
import type { TerminalSessionStateEvent } from '../../../../src/shared/contracts/dto'
import { fakeTerminalScreen } from '../../../support/fakeTerminalScreen'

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

describe('the screen of a session', () => {
  const READING: GlanceRoom = { lines: 24, reply: false }
  const TERMINAL = { kind: 'terminal', sessionId: 's1', status: 'running' } as TerminalNodeData
  const cleanups: (() => void)[] = []
  const observe = (nodeId: string) => {
    const terminal = fakeTerminalScreen([], 12)
    cleanups.push(observeTerminalScreen(nodeId, terminal))
    return (rows: readonly string[]) =>
      act(() => {
        terminal.print(rows)
        vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
      })
  }
  let print: ReturnType<typeof observe>

  beforeEach(() => {
    vi.useFakeTimers()
    print = observe('n1')
  })
  afterEach(() => {
    cleanups.splice(0).forEach(cleanup => cleanup())
    vi.useRealTimers()
  })

  it('tells the model of an agent also after its header has scrolled away', () => {
    const data = agent('running', {
      agent: { provider: 'claude-code', prompt: 'Fix the flicker', model: null },
    } as unknown as Partial<TerminalNodeData>)
    const { rerender } = render(<Glance data={data} room={READING} />)
    print(['Claude Code v2.1.31', 'Opus 4.6 · Claude Max', '~/dev/lumen'])
    expect(shown().facts).toEqual({
      model: 'Opus 4.6',
      mission: 'Fix the flicker',
      tokens: null,
      contextLeft: null,
    })
    print([
      '❯ Now the export',
      '✻ Weaving… (3s · ↓ 312 tokens · esc to interrupt)',
      '────────',
      '❯',
      '────────',
    ])
    expect(shown().facts).toMatchObject({
      model: 'Opus 4.6',
      mission: 'Now the export',
      tokens: '312',
    })
    // Another session in the same window starts from nothing.
    rerender(<Glance data={{ ...data, sessionId: 's2' }} room={READING} />)
    const nothing = {
      lines: [],
      activity: { plan: null, actions: [], said: [], asked: null },
      facts: { model: null, mission: 'Fix the flicker', tokens: null, contextLeft: null },
    }
    expect(shown()).toMatchObject(nothing)
    print(['⏺ Hello.'])
    expect(shown()).toMatchObject({ lines: ['Hello.'], facts: nothing.facts })
  })

  it('keeps two agents apart that ran in the same shell', () => {
    const shell = (startedAtMs: number) =>
      agent('running', {
        kind: 'terminal',
        agent: null,
        agentOverlay: { provider: 'claude-code', status: 'running', startedAtMs },
      } as unknown as Partial<TerminalNodeData>)
    const { rerender } = render(<Glance data={shell(1)} room={READING} />)
    print(['Claude Code v2.1.31', 'Opus 4.6 · Claude Max', '~/dev/lumen'])
    expect(shown().facts.model).toBe('Opus 4.6')
    rerender(<Glance data={shell(2)} room={READING} />)
    print(['>_ OpenAI Codex (v0.98.0)', 'model:     loading   /model to change'])
    expect(shown().facts.model).toBeNull()
  })

  it('tells the result of a plain terminal, and nothing about an agent', () => {
    render(<Glance data={TERMINAL} room={READING} />)
    expect(shown()).toMatchObject({ stat: null, facts: null, activity: null })
    print([' Test Files  12 passed (12)', '      Tests  128 passed (128)'])
    expect(shown().stat).toEqual({ kind: 'tests', text: '128 passed', tone: 'good' })
  })

  it('a printing terminal renders only the card that shows it, once per reading', () => {
    const renders: Record<string, number> = { n1: 0, n2: 0 }
    const Card = ({ id }: { id: string }) => {
      useSessionGlance(id, TERMINAL, READING)
      renders[id]! += 1
      return null
    }
    render([<Card key="n1" id="n1" />, <Card key="n2" id="n2" />])
    observe('n2')(['$ pnpm dev'])
    const before = { ...renders }
    for (let row = 0; row < 40; row += 1) {
      print([`line ${row}`])
    }
    expect(renders).toEqual({ n1: before.n1! + 40, n2: before.n2 })
    // What it prints again is no news.
    print(['line 39'])
    expect(renders.n1).toBe(before.n1! + 40)
  })

  it('knows how an agent was started without reading its screen', () => {
    const data = agent('running', {
      agent: { provider: 'codex', prompt: 'Fix it', model: 'gpt-5.6-codex' },
    } as unknown as Partial<TerminalNodeData>)
    render(<Glance data={data} room={{ lines: 0, reply: false }} />)
    print(['› Now the export', '• Looking at it', '', '› '])
    expect(shown()).toMatchObject({
      activity: null,
      stat: null,
      facts: { model: 'GPT-5.6 Codex', mission: 'Fix it' },
    })
  })
})

describe('pickGlanceLines', () => {
  it('leaves out the row that only counts what is not shown', () => {
    expect(
      pickGlanceLines({ lines: ['a', '  b', '  … +12 lines'], isFullScreen: false }, 2),
    ).toEqual(['a', '  b'])
  })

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
