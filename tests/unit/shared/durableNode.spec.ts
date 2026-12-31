import { describe, expect, it } from 'vitest'
import { normalizeDurableNode } from '@shared/sync/durableNode'
import { mergePersistedNode } from '@shared/sync/mergePersistedNode'
import { canonicalContent } from '@shared/sync/mergeValue'
import { ensurePersistedWorkspace } from '@contexts/workspace/presentation/renderer/utils/persistence/ensure'

const binding = {
  provider: 'codex' as const,
  resumeSessionId: 'verified-session',
  resumeSessionIdVerified: true,
}
const terminal = {
  id: 'terminal',
  kind: 'terminal' as const,
  title: 'Terminal',
  position: { x: 0, y: 0 },
  width: 500,
  height: 300,
  agent: binding as unknown,
}
/** The node as a client holds it after it opened the document. */
const hydrate = (node: unknown) =>
  ensurePersistedWorkspace({ id: 'project', name: 'Project', path: '/work', nodes: [node] })!
    .nodes[0]!

describe('durable form of a terminal agent', () => {
  it.each([binding, null])('is one for the durable and hydrated binding %j', agent => {
    const durable = normalizeDurableNode({ ...terminal, agent })!
    const hydrated = normalizeDurableNode({
      ...terminal,
      agent: null,
      terminalAgentBinding: agent,
      terminalProviderHint: durable.terminalProviderHint,
    })!
    expect(hydrated.agent).toEqual(agent)
    expect(canonicalContent(hydrated)).toBe(canonicalContent(durable))
    expect(canonicalContent(normalizeDurableNode(hydrated))).toBe(canonicalContent(durable))
    expect(hydrated).not.toHaveProperty('terminalAgentBinding')
  })

  it('keeps which agent ran in a terminal whose conversation cannot be resumed', () => {
    expect(
      normalizeDurableNode({
        ...terminal,
        agent: { ...binding, resumeSessionIdVerified: false },
      }),
    ).toMatchObject({ agent: null, terminalProviderHint: 'codex' })
  })

  it('is not taken from the projection of another node kind', () => {
    expect(
      normalizeDurableNode({
        ...terminal,
        kind: 'note',
        agent: null,
        terminalAgentBinding: binding,
        task: { text: 'note' },
      }),
    ).toMatchObject({ agent: null, task: { text: 'note' } })
  })
})

describe('conversation binding of a managed Claude window', () => {
  const ownership = { activationId: 'activation-1', runtimeSessionId: 'session-1' }
  const claude = (tuple: Record<string, unknown>, owned = true, position = { x: 0, y: 0 }) => ({
    ...terminal,
    id: 'claude',
    kind: 'agent',
    sessionId: 'session-1',
    position,
    ...(owned ? { managedClaudeResumeBindingOwnership: ownership } : {}),
    agent: { provider: 'claude-code', executionDirectory: '/work', prompt: 'Review', ...tuple },
  })
  const workerTuples = [
    { resumeSessionId: 'conversation-2', resumeSessionIdVerified: true },
    { resumeSessionId: 'conversation-2', resumeSessionIdVerified: false },
    { resumeSessionId: ' conversation-2 ', resumeSessionIdVerified: true },
    { resumeSessionId: null, resumeSessionIdVerified: false },
  ]

  it.each(workerTuples)('passes %j through exactly as the Worker stored it', tuple => {
    const durable = normalizeDurableNode(claude(tuple))!
    expect(durable).toMatchObject({
      sessionId: 'session-1',
      managedClaudeResumeBindingOwnership: ownership,
      agent: tuple,
    })
    expect(normalizeDurableNode(durable)).toEqual(durable)
    expect(hydrate(claude(tuple))).toMatchObject({
      managedClaudeResumeBindingOwnership: ownership,
      agent: tuple,
    })
  })

  it.each(workerTuples)('keeps %j whole when a client saves a moved window', tuple => {
    const before = claude({ resumeSessionId: 'conversation-1', resumeSessionIdVerified: true })
    const moved = { ...hydrate(before), position: { x: 40, y: 0 } }
    const merged = mergePersistedNode(
      normalizeDurableNode(claude(tuple))!,
      normalizeDurableNode(moved)!,
      normalizeDurableNode(before),
    )
    expect(merged).toMatchObject({
      position: { x: 40, y: 0 },
      managedClaudeResumeBindingOwnership: ownership,
      agent: { ...tuple, prompt: 'Review' },
    })
  })

  it('judges a binding that no Worker owns', () => {
    const unverified = { resumeSessionId: 'conversation-2', resumeSessionIdVerified: false }
    expect(normalizeDurableNode(claude(unverified, false))!.agent).toMatchObject({
      resumeSessionId: null,
      resumeSessionIdVerified: false,
    })
    // A broken marker claims nothing.
    expect(
      normalizeDurableNode({
        ...claude(unverified, false),
        managedClaudeResumeBindingOwnership: { activationId: '', runtimeSessionId: 'session-1' },
      }),
    ).toMatchObject({ agent: { resumeSessionId: null, resumeSessionIdVerified: false } })
  })
})

it('keeps a directory as written, because a folder name may end with a space', () => {
  const node = { ...terminal, executionDirectory: '/work/notes ', expectedDirectory: '  ' }
  expect(normalizeDurableNode(node)).toMatchObject({
    executionDirectory: '/work/notes ',
    expectedDirectory: null,
  })
})

it('gives a website window without a page state an empty page, because its view needs one', () => {
  const website = { ...terminal, kind: 'website', agent: null }
  for (const task of [null, undefined]) {
    expect(normalizeDurableNode({ ...website, task })!.task).toEqual({
      url: '',
      pinned: false,
      sessionMode: 'shared',
      profileId: null,
      browserMode: 'native',
      isFullscreen: false,
      previousFrame: null,
    })
  }
})
