// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalSessionStateEvent } from '../../../src/shared/contracts/dto'
import { useAgentStandbyNotificationWatcher } from '../../../src/app/renderer/shell/hooks/useAgentStandbyNotificationWatcher'

const harness = vi.hoisted(() => ({
  kind: 'agent' as 'agent' | 'terminal',
  status: 'running' as 'running' | 'restoring',
  overlay: 'active' as 'active' | 'exited' | 'none',
  onState: null as ((event: TerminalSessionStateEvent) => void) | null,
}))

vi.mock('../../../src/app/renderer/shell/store/useAppStore', () => ({
  useAppStore: {
    getState: () => ({
      workspaces: [
        {
          id: 'workspace',
          name: 'Workspace',
          path: '/workspace',
          nodes: [
            {
              id: 'node',
              data: {
                kind: harness.kind,
                sessionId: 'pty',
                title: 'Codex',
                status: harness.kind === 'agent' ? harness.status : null,
                agent: null,
                agentOverlay:
                  harness.kind === 'terminal' && harness.overlay !== 'none'
                    ? {
                        provider: 'codex',
                        status: 'running',
                        startedAtMs: 1,
                        activity: { phase: harness.overlay },
                      }
                    : null,
                terminalAgentBinding: {
                  provider: 'codex',
                  resumeSessionId: 'old-session',
                  resumeSessionIdVerified: true,
                },
              },
            },
          ],
        },
      ],
    }),
  },
}))
vi.mock('../../../src/app/renderer/shell/utils/ptyEventHub', () => ({
  getPtyEventHub: () => ({
    onExit: () => () => {},
    onState: (listener: (event: TerminalSessionStateEvent) => void) => {
      harness.onState = listener
      return () => {
        harness.onState = null
      }
    },
  }),
}))

function decided(
  state: 'working' | 'standby',
  ended?: string,
  at = Date.now(),
): TerminalSessionStateEvent {
  return {
    sessionId: 'pty',
    state,
    observedAtMs: at,
    agentRunState: {
      sessionId: 'pty',
      nodeId: 'node',
      provider: 'codex',
      state: state === 'standby' ? 'idle' : 'working',
      source: 'codex_hook',
      quality: 'authoritative',
      blockedReason: null,
      turn: null,
      turnOutcome: ended ? 'completed' : null,
      lastTransitionAt: at,
      lastEndedTurn: ended ? { id: ended, outcome: 'completed', endedAt: at } : null,
    },
  }
}

afterEach(cleanup)
beforeEach(() => {
  harness.overlay = 'active'
  harness.status = 'running'
})

describe('Agent completion notification entry points', () => {
  it.each(['agent', 'terminal'] as const)(
    'notifies when a live %s Agent completes a turn',
    kind => {
      harness.kind = kind
      const onAgentEnteredStandby = vi.fn()
      renderHook(() =>
        useAgentStandbyNotificationWatcher({
          onAgentEnteredStandby,
          onAgentEnteredWorking: vi.fn(),
        }),
      )
      act(() => {
        harness.onState?.(decided('working'))
        harness.onState?.(decided('standby', 'first'))
      })
      expect(onAgentEnteredStandby).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          sessionId: 'pty',
          nodeId: 'node',
          title: 'Codex',
        }),
      )
      act(() => harness.onState?.(decided('standby', 'first')))
      expect(onAgentEnteredStandby).toHaveBeenCalledTimes(1)
      act(() => {
        harness.onState?.(decided('working'))
        harness.onState?.(decided('standby', 'second'))
      })
      expect(onAgentEnteredStandby).toHaveBeenCalledTimes(2)
    },
  )

  it.each(['none', 'exited'] as const)(
    'ignores %s terminal overlays even with a retained binding',
    overlay => {
      harness.kind = 'terminal'
      harness.overlay = overlay
      const onAgentEnteredStandby = vi.fn()
      renderHook(() =>
        useAgentStandbyNotificationWatcher({
          onAgentEnteredStandby,
          onAgentEnteredWorking: vi.fn(),
        }),
      )
      act(() => {
        harness.onState?.(decided('working'))
        harness.onState?.(decided('standby', 'second'))
      })
      expect(onAgentEnteredStandby).not.toHaveBeenCalled()
    },
  )

  it('uses a Worker completion identity when the working event preceded subscription', () => {
    harness.kind = 'terminal'
    const onAgentEnteredStandby = vi.fn()
    renderHook(() =>
      useAgentStandbyNotificationWatcher({ onAgentEnteredStandby, onAgentEnteredWorking: vi.fn() }),
    )
    act(() => harness.onState?.(decided('standby', 'second')))
    expect(onAgentEnteredStandby).toHaveBeenCalledOnce()
  })
})

// An idle baseline carries no task completion, regardless of the persisted UI label.
it('does not infer a completion when the first decided state after unknown is idle', () => {
  harness.kind = 'agent'
  const onAgentEnteredStandby = vi.fn()
  const onAgentEnteredWorking = vi.fn()
  renderHook(() =>
    useAgentStandbyNotificationWatcher({ onAgentEnteredStandby, onAgentEnteredWorking }),
  )
  const snapshot = {
    sessionId: 'pty',
    nodeId: 'node',
    provider: 'codex' as const,
    state: 'unknown' as const,
    blockedReason: null,
    turn: null,
    turnOutcome: null,
    lastTransitionAt: 1,
    source: null,
    quality: 'degraded' as const,
  }
  act(() => {
    harness.onState?.({ sessionId: 'pty', state: 'working', agentRunState: snapshot })
    harness.onState?.({
      sessionId: 'pty',
      state: 'standby',
      agentRunState: { ...snapshot, state: 'idle', quality: 'inferred', source: 'session_file' },
    })
  })
  expect(onAgentEnteredWorking).not.toHaveBeenCalled()
  expect(onAgentEnteredStandby).not.toHaveBeenCalled()
})

describe('Agents already waiting at startup', () => {
  it('are a baseline when their wait began before the watcher listened', () => {
    harness.kind = 'agent'
    const onAgentEnteredStandby = vi.fn()
    renderHook(() =>
      useAgentStandbyNotificationWatcher({ onAgentEnteredStandby, onAgentEnteredWorking: vi.fn() }),
    )
    act(() => harness.onState?.(decided('standby', 'old', Date.now() - 60_000)))
    expect(onAgentEnteredStandby).not.toHaveBeenCalled()

    act(() => {
      harness.onState?.(decided('working'))
      harness.onState?.(decided('standby', 'fresh'))
    })
    expect(onAgentEnteredStandby).toHaveBeenCalledOnce()
  })

  it('are a baseline while they are being restored', () => {
    harness.kind = 'agent'
    harness.status = 'restoring'
    const onAgentEnteredStandby = vi.fn()
    renderHook(() =>
      useAgentStandbyNotificationWatcher({ onAgentEnteredStandby, onAgentEnteredWorking: vi.fn() }),
    )
    act(() => harness.onState?.(decided('standby')))
    expect(onAgentEnteredStandby).not.toHaveBeenCalled()
  })

  it('still announce a wait that began after the watcher listened', () => {
    harness.kind = 'agent'
    const onAgentEnteredStandby = vi.fn()
    renderHook(() =>
      useAgentStandbyNotificationWatcher({ onAgentEnteredStandby, onAgentEnteredWorking: vi.fn() }),
    )
    act(() => harness.onState?.(decided('standby', 'fresh')))
    expect(onAgentEnteredStandby).toHaveBeenCalledOnce()
  })
})
