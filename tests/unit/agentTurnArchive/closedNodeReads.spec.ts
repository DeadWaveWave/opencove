// @vitest-environment node
import { expect, it } from 'vitest'
import { AgentRunStateRegistry } from '../../../src/contexts/agent/application/AgentRunStateRegistry'
import { InMemoryAgentTurnArchive } from '../../support/agentTurnArchive/InMemoryAgentTurnArchive'

/** Archive and registry share one membership oracle, as the Worker wires them. */
function world(initial: string[] = ['node']) {
  const members = new Set(initial)
  const membership = (id?: string) =>
    id === undefined || members.has(id) ? ('member' as const) : ('absent' as const)
  const archive = new InMemoryAgentTurnArchive({ now: () => 100, membership })
  let turn = 0
  const create = () =>
    new AgentRunStateRegistry({
      epoch: 'e',
      now: () => 100,
      createTurnId: () => (++turn === 1 ? 'turn' : `turn${turn}`),
      schedule: () => () => {},
      archive,
      membership,
    })
  return { members, archive, create }
}
function endTurn(r: AgentRunStateRegistry, sessionId = 's', nodeId = 'node') {
  r.register({ sessionId, incarnation: 'i', provider: 'claude-code', nodeId })
  r.observe(
    sessionId,
    {
      incarnation: 'i',
      source: 'claude_hook',
      sourceSequence: 1,
      observedAt: 1,
      emittedAtMs: 1,
      hookEventName: 'UserPromptSubmit',
      state: 'working',
      boundary: { kind: 'start', evidence: 'prompt_submit' },
    },
    { providerSessionId: 'p', promptId: 'prompt' },
  )
  r.observe(
    sessionId,
    {
      incarnation: 'i',
      source: 'claude_hook',
      sourceSequence: 2,
      observedAt: 2,
      state: 'idle',
      hookEventName: 'Stop',
      boundary: { kind: 'end', outcome: 'completed' },
    },
    {
      providerSessionId: 'p',
      promptId: 'prompt',
      finalMessage: { message: 'Initial stub reply', truncated: false },
    },
  )
}
const unavailable = (details: object) =>
  expect.objectContaining({ code: 'agent.final_message_unavailable', details })

it('reads an exact turn of a closed node from the archive, marked nodeClosed', () => {
  const w = world()
  endTurn(w.create())
  w.members.delete('node')
  const restarted = w.create() // A restarted Worker has no cached history.
  expect(restarted.finalMessage({ nodeId: 'node', turnId: 'turn' })).toMatchObject({
    message: 'Initial stub reply',
    persisted: true,
    nodeClosed: true,
  })
})

it('reads an exact turn of a closed node from the cached history of its live registry', () => {
  const w = world()
  const r = w.create()
  endTurn(r)
  w.members.delete('node')
  expect(r.finalMessage({ nodeId: 'node', turnId: 'turn' })).toMatchObject({
    message: 'Initial stub reply',
    nodeClosed: true,
  })
})

it('does not mark the reply of a member as closed', () => {
  const w = world()
  const r = w.create()
  endTurn(r)
  expect(r.finalMessage({ nodeId: 'node', turnId: 'turn' })).not.toHaveProperty('nodeClosed')
})

it('reads the newest retained reply of a closed node without a turn ID', () => {
  const w = world()
  endTurn(w.create())
  w.members.delete('node')
  expect(w.create().finalMessage({ nodeId: 'node' })).toMatchObject({
    turnId: 'turn',
    message: 'Initial stub reply',
    persisted: true,
    nodeClosed: true,
  })
})

it('answers node.not_found for an ID that never existed, with and without a turn', () => {
  const w = world()
  endTurn(w.create())
  const restarted = w.create()
  expect(() => restarted.finalMessage({ nodeId: 'never-existed' })).toThrow(
    expect.objectContaining({ code: 'node.not_found' }),
  )
  expect(() => restarted.finalMessage({ nodeId: 'never-existed', turnId: 'turn' })).toThrow(
    expect.objectContaining({ code: 'node.not_found' }),
  )
})

it('answers turn_not_found with nodeClosed for an unknown turn of a closed node', () => {
  const w = world()
  endTurn(w.create())
  w.members.delete('node')
  expect(() => w.create().finalMessage({ nodeId: 'node', turnId: 'other' })).toThrow(
    unavailable({ reason: 'turn_not_found', nodeClosed: true }),
  )
})

it('answers node.not_found once history clear removed every reply of a closed node', () => {
  const w = world()
  endTurn(w.create())
  w.members.delete('node')
  w.archive.clearNode('node')
  expect(() => w.create().finalMessage({ nodeId: 'node' })).toThrow(
    expect.objectContaining({ code: 'node.not_found' }),
  )
})

it('keeps no_ended_turn for a member without a binding, even if the archive holds replies', () => {
  const w = world()
  endTurn(w.create())
  expect(() => w.create().finalMessage({ nodeId: 'node' })).toThrow(
    unavailable({ reason: 'no_ended_turn' }),
  )
})

// No restart in these three: the registry still holds the entry of the removed node's last
// incarnation, which yields no_ended_turn and must not hide what the archive kept (or cleared).
it('answers node.not_found after history clear even while the removed node’s entry lingers', () => {
  const w = world()
  const r = w.create()
  endTurn(r)
  w.members.delete('node')
  r.clearHistory('node')
  expect(() => r.finalMessage({ nodeId: 'node' })).toThrow(
    expect.objectContaining({ code: 'node.not_found' }),
  )
})

it('reads an older incarnation’s archived reply when the lingering entry ended no turn', () => {
  const w = world()
  const r = w.create()
  endTurn(r) // s1 ends a turn and is archived
  r.register({ sessionId: 's2', incarnation: 'i2', provider: 'claude-code', nodeId: 'node' })
  w.members.delete('node')
  expect(r.finalMessage({ nodeId: 'node' })).toMatchObject({
    turnId: 'turn',
    message: 'Initial stub reply',
    persisted: true,
    nodeClosed: true,
  })
})

it('keeps no_ended_turn for a member whose entry ended no turn', () => {
  const w = world()
  const r = w.create()
  r.register({ sessionId: 's', incarnation: 'i', provider: 'claude-code', nodeId: 'node' })
  expect(() => r.finalMessage({ nodeId: 'node' })).toThrow(unavailable({ reason: 'no_ended_turn' }))
})

it('answers archive_unavailable, not node.not_found, for a closed node whose archive is down', () => {
  const w = world()
  endTurn(w.create())
  w.members.delete('node')
  w.archive.dispose()
  expect(() => w.create().finalMessage({ nodeId: 'node' })).toThrow(
    unavailable({ reason: 'archive_unavailable' }),
  )
})
