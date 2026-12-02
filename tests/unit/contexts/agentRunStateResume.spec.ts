import { expect, it } from 'vitest'
import {
  createAgentRunModel,
  transitionAgentRun,
  type AgentRunObservation,
} from '../../../src/contexts/agent/domain/agentRunState'

function fixture(
  launchKind: 'managed' | 'terminal' = 'managed',
  launchState: 'idle' | 'working' = 'idle',
) {
  let model = createAgentRunModel({
    sessionId: 's',
    provider: 'claude-code',
    incarnation: 'i',
    now: 0,
    launchKind,
  })
  let seq = 0
  const observe = (input: Partial<AgentRunObservation>) => {
    const result = transitionAgentRun(
      model,
      {
        incarnation: 'i',
        sourceSequence: ++seq,
        observedAt: seq,
        source: 'session_file',
        state: 'working',
        ...input,
      },
      seq,
      () => 'turn',
    )
    model = result.model
    return result
  }
  observe({
    source: 'launch',
    state: launchState,
    degraded: true,
  })
  return { observe, model: () => model }
}

it.each(['working', 'waiting'] as const)(
  'idle managed launch overrides only a non-degraded %s baseline',
  state => {
    const f = fixture()
    expect(f.model().snapshot.state).toBe('unknown')
    const result = f.observe({ state, baseline: true })
    expect(result.model.snapshot).toMatchObject({
      state: 'idle',
      quality: 'inferred',
      source: 'session_file',
      lastEndedTurn: null,
      turn: null,
    })
    expect(result.ended).toBeNull()
    expect(result.model.lastTurnEnd).toBeNull()
    const live = f.observe({ state: 'working' })
    expect(live.model.snapshot.state).toBe('working')
    expect(live.model.snapshot.lastEndedTurn).toBeNull()
  },
)

it.each([
  {
    launchKind: 'terminal',
    launchState: 'idle',
    state: 'working',
    degraded: false,
    expected: 'working',
  },
  {
    launchKind: 'managed',
    launchState: 'working',
    state: 'working',
    degraded: false,
    expected: 'working',
  },
  {
    launchKind: 'managed',
    launchState: 'idle',
    state: 'working',
    degraded: true,
    expected: 'unknown',
  },
  {
    launchKind: 'managed',
    launchState: 'idle',
    state: 'unknown',
    degraded: true,
    expected: 'unknown',
  },
] as const)(
  'preserves excluded baseline $launchKind/$launchState/$state/$degraded',
  ({ launchKind, launchState, state, degraded, expected }) => {
    const f = fixture(launchKind, launchState)
    f.observe({ state, degraded, baseline: true })
    expect(f.model().snapshot).toMatchObject({ state: expected, lastEndedTurn: null })
  },
)

it('never reapplies idle launch authority after live hook evidence expires', () => {
  const f = fixture()
  f.observe({ baseline: true })
  f.observe({ source: 'claude_hook', state: 'working' })
  const result = transitionAgentRun(f.model(), null, 200_000, () => 'unused')
  expect(result.model.snapshot).toMatchObject({
    state: 'unknown',
    quality: 'degraded',
    lastEndedTurn: null,
  })
})

it('a managed invocation without an idle launch observation keeps baseline work', () => {
  const model = createAgentRunModel({
    sessionId: 's',
    provider: 'claude-code',
    incarnation: 'i',
    now: 0,
    launchKind: 'managed',
  })
  const result = transitionAgentRun(
    model,
    {
      incarnation: 'i',
      sourceSequence: 1,
      observedAt: 1,
      source: 'session_file',
      state: 'working',
      baseline: true,
    },
    1,
    () => 'unused',
  )
  expect(result.model.snapshot).toMatchObject({ state: 'working', lastEndedTurn: null })
})
