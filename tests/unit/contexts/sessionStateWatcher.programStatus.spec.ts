import { describe, expect, it, vi } from 'vitest'
import type { TerminalSessionStateEvent } from '../../../src/shared/contracts/dto'
import { createAgentSessionObservation } from '../../../src/contexts/agent/infrastructure/watchers/createAgentSessionObservation'

// No shipped provider is observed through OSC 7501 yet, so route Kimi through it here to pin the
// controller wiring (output fan-out, version fence, dispose) independently of any provider.
vi.mock(
  '../../../src/contexts/terminal/presentation/main-ipc/sessionStateWatcherProvider',
  async original => ({
    ...(await original<object>()),
    resolveSessionStateObservationKind: (provider: string) =>
      provider === 'kimi' ? 'program-status' : 'none',
    resolveProgramStatusApp: (provider: string) => (provider === 'kimi' ? 'probe' : null),
  }),
)

const { createSessionStateWatcherController } =
  await import('../../../src/contexts/terminal/presentation/main-ipc/sessionStateWatcher')

const osc = (body: string) => `\u001b]7501;${body}\u0007`

function createHarness() {
  const states: TerminalSessionStateEvent[] = []
  const issues: string[] = []
  const controller = createSessionStateWatcherController({
    sessionObservation: createAgentSessionObservation(),
    sendToAllWindows: () => undefined,
    reportIssue: issue => issues.push(issue),
    onState: event => states.push(event),
    onMetadata: () => undefined,
  })
  return { controller, states, issues }
}

function start(controller: ReturnType<typeof createHarness>['controller'], sessionId: string) {
  controller.start({
    sessionId,
    provider: 'kimi',
    cwd: '/workspace',
    launchMode: 'new',
    resumeSessionId: null,
    startedAtMs: Date.now(),
  })
}

describe('session state watcher program-status pipeline', () => {
  it('turns OSC 7501 reports in PTY output into session_file states', () => {
    const harness = createHarness()
    start(harness.controller, 'terminal-a')

    harness.controller.noteOutput('terminal-a', osc('state=working:app=probe'))
    harness.controller.noteOutput('terminal-a', osc('state=blocked:kind=permission:app=probe'))
    harness.controller.noteOutput('terminal-b', osc('state=done:app=probe'))

    expect(harness.states).toEqual([
      { sessionId: 'terminal-a', state: 'working', agentProvider: 'kimi', source: 'session_file' },
      { sessionId: 'terminal-a', state: 'waiting', agentProvider: 'kimi', source: 'session_file' },
    ])
    expect(harness.issues).toEqual([])
  })

  it('stops observing a disposed session', () => {
    const harness = createHarness()
    start(harness.controller, 'terminal-a')
    harness.controller.disposeSession('terminal-a')

    harness.controller.noteOutput('terminal-a', osc('state=working:app=probe'))

    expect(harness.states).toEqual([])
  })
})
