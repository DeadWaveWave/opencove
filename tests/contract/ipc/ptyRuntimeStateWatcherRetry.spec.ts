import { describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import { FakeTerminalProcessEngine } from '../../support/FakeTerminalProcessEngine'

describe('Pty runtime session state watcher', () => {
  it('retries session state watcher discovery after user input', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const send = vi.fn()
    const content = {
      isDestroyed: () => false,
      getType: () => 'window',
      send,
      once: vi.fn(),
    }

    const locateAgentResumeSessionId = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('resume-1')

    const resolveSessionFilePath = vi.fn().mockResolvedValue('/tmp/rollout.jsonl')

    class MockSessionTurnStateWatcher {
      private readonly onState: (sessionId: string, state: 'working' | 'standby') => void

      public constructor(options: {
        onState: (sessionId: string, state: 'working' | 'standby') => void
      }) {
        this.onState = options.onState
      }

      public start(): void {
        this.onState('session-1', 'working')
      }

      public dispose(): void {}
    }

    const processEngine = new FakeTerminalProcessEngine()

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
      locateAgentResumeSessionId,
    }))

    vi.doMock('../../../src/contexts/agent/infrastructure/watchers/SessionFileResolver', () => ({
      resolveSessionFilePath,
    }))

    vi.doMock(
      '../../../src/contexts/agent/infrastructure/watchers/SessionTurnStateWatcher',
      () => ({
        SessionTurnStateWatcher: MockSessionTurnStateWatcher,
      }),
    )

    const { createPtyRuntime } =
      await import('../../../src/contexts/terminal/presentation/main-ipc/runtime')

    const runtime = createPtyRuntime({
      processEngine,
      ...(await import('../../../src/app/main/terminal/ptyRuntimePorts')).createPtyRuntimePorts(),
    })
    const stateListener = vi.fn()
    const unsubscribe = runtime.onState(stateListener)

    runtime.startSessionStateWatcher({
      sessionId: 'session-1',
      provider: 'codex',
      cwd: '/tmp',
      launchMode: 'new',
      resumeSessionId: null,
      startedAtMs: Date.now(),
    })

    await vi.advanceTimersByTimeAsync(0)

    expect(locateAgentResumeSessionId).toHaveBeenCalledTimes(1)
    expect(send.mock.calls.some(([channel]) => channel === IPC_CHANNELS.ptySessionMetadata)).toBe(
      false,
    )

    runtime.write('session-1', 'hello')
    await vi.advanceTimersByTimeAsync(0)

    expect(locateAgentResumeSessionId).toHaveBeenCalledTimes(2)
    expect(resolveSessionFilePath).toHaveBeenCalledTimes(1)
    expect(
      send.mock.calls.some(
        ([channel, payload]) =>
          channel === IPC_CHANNELS.ptySessionMetadata &&
          payload.sessionId === 'session-1' &&
          payload.resumeSessionId === 'resume-1',
      ),
    ).toBe(true)
    expect(stateListener).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'session-1',
        state: 'working',
        agentProvider: 'codex',
        source: 'session_file',
      }),
    )
    expect(send.mock.calls.some(([channel]) => channel === IPC_CHANNELS.ptyState)).toBe(false)
    unsubscribe()

    runtime.dispose()
    vi.useRealTimers()
  })
})
