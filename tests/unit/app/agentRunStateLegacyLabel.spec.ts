import { expect, it } from 'vitest'
import { AgentRunStateRegistry } from '../../../src/contexts/agent/application/AgentRunStateRegistry'
import { AgentRunStateRuntime } from '../../../src/contexts/agent/application/AgentRunStateRuntime'
import { connectAgentRunStateTransport } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamAgentRunState'
import type { TerminalSessionStateEvent } from '../../../src/shared/contracts/dto'

// A user whose Claude Code hook install failed has no hook authority: the Worker decides `unknown`
// and the label follows what the session file reports. The decided state does not move between
// "working" and "standby", so no state_changed event fires and the label never left Working (#795).
function fixture() {
  let now = 100
  const registry = new AgentRunStateRegistry({
    epoch: 'worker',
    now: () => now++,
    createTurnId: () => 'turn',
    schedule: () => () => {},
  })
  const runtime = new AgentRunStateRuntime(registry, () => now++)
  runtime.metadata({ sessionId: 's', resumeSessionId: null, agentProvider: 'claude-code' })
  const broadcasts: TerminalSessionStateEvent[] = []
  connectAgentRunStateTransport(
    runtime,
    () => ({ agentStateBySource: new Map() }) as never,
    event => broadcasts.push(event),
  )
  const observe = (state: 'working' | 'standby', hookInstallState: 'error' | 'installed') =>
    runtime.observe({
      sessionId: 's',
      state,
      source: 'session_file',
      hookInstallState,
      observedAtMs: now++,
    })
  return { runtime, broadcasts, observe }
}

it('delivers the standby label of a failed-install fallback after its working label', () => {
  const { runtime, broadcasts, observe } = fixture()
  observe('working', 'error')
  expect(broadcasts.at(-1)).toMatchObject({ state: 'working', observationUnavailable: false })
  observe('standby', 'error')
  expect(runtime.registry.get({ sessionId: 's' })?.state).toBe('unknown')
  expect(broadcasts.at(-1)).toMatchObject({ state: 'standby', observationUnavailable: false })
  runtime.dispose()
})

it('delivers each label change once, and nothing for a repeated report', () => {
  const { runtime, broadcasts, observe } = fixture()
  observe('working', 'error')
  observe('working', 'error')
  const afterWorking = broadcasts.length
  observe('standby', 'error')
  const afterStandby = broadcasts.length
  observe('standby', 'error')
  expect(afterStandby - afterWorking).toBe(1)
  expect(broadcasts).toHaveLength(afterStandby)
  runtime.dispose()
})

it('does not publish a second label for a change the decided state already published', () => {
  const { runtime, broadcasts, observe } = fixture()
  observe('working', 'installed')
  const before = broadcasts.length
  observe('standby', 'installed')
  expect(broadcasts.length - before).toBe(1)
  expect(broadcasts.at(-1)).toMatchObject({ state: 'standby' })
  runtime.dispose()
})

function twoListenerFixture() {
  let now = 100
  const registry = new AgentRunStateRegistry({
    epoch: 'worker',
    now: () => now++,
    createTurnId: () => 'turn',
    schedule: () => () => {},
  })
  const runtime = new AgentRunStateRuntime(registry, () => now++)
  const first: TerminalSessionStateEvent[] = []
  const second: TerminalSessionStateEvent[] = []
  // The app's order: the hub and the desktop sink subscribe before any session exists.
  const offFirst = runtime.subscribeProjections(event => first.push(event))
  runtime.subscribeProjections(event => second.push(event))
  runtime.metadata({ sessionId: 's', resumeSessionId: null, agentProvider: 'claude-code' })
  const observeFile = (state: 'working' | 'standby') =>
    runtime.observe({
      sessionId: 's',
      state,
      source: 'session_file',
      hookInstallState: 'error',
      observedAtMs: now++,
    })
  return { runtime, first, second, offFirst, observeFile }
}

it('delivers a failed-install label change to every subscriber', () => {
  const { runtime, first, second, observeFile } = twoListenerFixture()
  observeFile('working')
  observeFile('standby')
  expect(first.at(-1)).toMatchObject({ state: 'standby', observationUnavailable: false })
  expect(second.at(-1)).toMatchObject({ state: 'standby', observationUnavailable: false })
  runtime.dispose()
})

it('delivers nothing to a subscriber after it unsubscribes', () => {
  const { runtime, first, second, offFirst, observeFile } = twoListenerFixture()
  observeFile('working')
  offFirst()
  const heard = first.length
  observeFile('standby')
  expect(first).toHaveLength(heard)
  expect(second.at(-1)).toMatchObject({ state: 'standby' })
  runtime.dispose()
})
