import { describe, expect, it, vi } from 'vitest'
import type { TerminalSessionStateEvent } from '../../../src/shared/contracts/dto'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import { FakeTerminalProcessEngine } from '../../support/FakeTerminalProcessEngine'

describe('Pty runtime provider watchers', () => {
  it('discovers an OpenCode session and maps busy to standby through the provider API', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    vi.setSystemTime(new Date('2026-03-15T08:00:00.000Z'))

    const send = vi.fn()
    const content = {
      isDestroyed: () => false,
      getType: () => 'window',
      send,
      once: vi.fn(),
    }

    const processEngine = new FakeTerminalProcessEngine()

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: 'ses_opencode_1',
              directory: '/tmp/workspace',
              time: { created: Date.now() },
            },
          ]),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ses_opencode_1: { type: 'busy' } }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ses_opencode_1: { type: 'busy' } }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }))

    vi.stubGlobal('fetch', fetchMock)

    vi.doMock('electron', () => ({
      app: {
        getPath: vi.fn(() => '/tmp/opencove-test-userdata'),
      },
      utilityProcess: {
        fork: vi.fn(),
      },
      webContents: {
        getAllWebContents: () => [content],
        fromId: () => content,
      },
    }))

    vi.doMock('../../../src/contexts/agent/infrastructure/cli/AgentSessionLocator', () => ({
      locateAgentResumeSessionId: vi.fn().mockResolvedValue(null),
    }))

    const { createPtyRuntime } =
      await import('../../../src/contexts/terminal/presentation/main-ipc/runtime')

    const runtime = createPtyRuntime({
      processEngine,
      ...(await import('../../../src/app/main/terminal/ptyRuntimePorts')).createPtyRuntimePorts(),
    })
    const observations: TerminalSessionStateEvent[] = []
    runtime.onState?.(event => observations.push(event))

    runtime.startSessionStateWatcher({
      sessionId: 'session-1',
      provider: 'opencode',
      cwd: '/tmp/workspace',
      launchMode: 'new',
      resumeSessionId: null,
      startedAtMs: Date.now(),
      opencodeBaseUrl: 'http://127.0.0.1:43123',
    })

    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(500)
    await vi.advanceTimersByTimeAsync(500)
    await vi.advanceTimersByTimeAsync(500)
    await vi.advanceTimersByTimeAsync(0)

    expect(
      send.mock.calls.some(
        ([channel, payload]) =>
          channel === IPC_CHANNELS.ptySessionMetadata &&
          payload.sessionId === 'session-1' &&
          payload.resumeSessionId === 'ses_opencode_1',
      ),
    ).toBe(true)
    expect(observations).toEqual([
      {
        sessionId: 'session-1',
        agentProvider: 'opencode',
        state: 'working',
        source: 'session_file',
        hookEventName: 'busy',
      },
      {
        sessionId: 'session-1',
        agentProvider: 'opencode',
        state: 'standby',
        source: 'session_file',
        hookEventName: 'task_complete',
      },
    ])
    expect(send.mock.calls.filter(([channel]) => channel === IPC_CHANNELS.ptyState)).toEqual([])

    runtime.dispose()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
})
