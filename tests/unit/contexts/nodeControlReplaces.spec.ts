// @vitest-environment node
import { expect, it } from 'vitest'
import { createNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases'
import { TerminalReplacements } from '../../../src/contexts/workspace/application/nodeControl/terminalReplacements'
import { normalizeCreatePayload } from '../../../src/shared/contracts/controlSurface/operations/nodeNormalize'
import { nodeCreateOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/node'
import type { CreateNodeInput } from '../../../src/shared/contracts/dto'
import { concurrentNote, fixture } from './nodeControlNear.helpers'

/** A project whose one terminal ("old") a restart replaces; `create` is the Worker's node.create. */
function restartFixture() {
  const f = fixture()
  const old = { ...concurrentNote('old'), kind: 'terminal', position: { x: 3000, y: 2000 } }
  const workspace = f.state().workspaces[0]
  workspace.nodes = [{ ...old, width: 300, height: 200 }]
  workspace.spaces[0].nodeIds = ['old']
  const replacements = new TerminalReplacements()
  const create = (input: Partial<CreateNodeInput> = {}) =>
    createNodeForNodeControl({
      store: f.store,
      locatorDeps: f.locatorDeps,
      runtime: f.runtime,
      replacements,
      now: new Date(),
      input: {
        kind: 'terminal',
        near: { nodeId: 'old', target: 'reference-container' },
        replaces: 'old',
        data: { command: 'echo ran >> count.txt' },
        ...input,
      },
    })
  const remove = (nodeId: string) =>
    f.advance(state => {
      const project = state.workspaces[0]
      project.nodes = project.nodes.filter(node => node.id !== nodeId)
      project.spaces[0].nodeIds = project.spaces[0].nodeIds.filter(id => id !== nodeId)
    })
  return { ...f, create, remove }
}

it('two restarts of one terminal start its command once: the second is refused before anything starts', async () => {
  const f = restartFixture()
  const first = await f.create()
  await expect(f.create()).rejects.toMatchObject({
    code: 'node.unsupported_operation',
    details: { reason: 'already_replaced', nodeId: 'old', replacedBy: first.node.id },
    debugMessage: `Terminal old was already replaced by terminal ${first.node.id}, which still exists. Nothing was started.`,
  })
  expect(f.runtime.spawnTerminal).toHaveBeenCalledTimes(1)
  expect(f.state().workspaces[0].nodes.map(node => node.id)).toEqual(['old', first.node.id])
})

it('a terminal whose replacement was removed can be replaced again', async () => {
  const f = restartFixture()
  const first = await f.create()
  f.remove(first.node.id)
  const second = await f.create()
  expect(second.node.id).not.toBe(first.node.id)
  expect(f.runtime.spawnTerminal).toHaveBeenCalledTimes(2)
})

it('a replacement that did not start leaves the terminal replaceable', async () => {
  const f = restartFixture()
  f.runtime.spawnTerminal = async () => {
    throw new Error('no pty')
  }
  await expect(f.create()).rejects.toBeDefined()
  f.runtime.spawnTerminal = async () => ({
    sessionId: 'second-session',
    executionDirectory: '/repo',
    expectedDirectory: '/repo',
    startedAt: '2026-12-13T00:00:00Z',
    profileId: null,
    runtimeKind: null,
  })
  await expect(f.create()).resolves.toMatchObject({ node: { kind: 'terminal' } })
})

it('a terminal that is gone is not replaced, and nothing starts', async () => {
  const f = restartFixture()
  await expect(
    f.create({ near: undefined, space: { kind: 'spaceId', spaceId: 'space' }, replaces: 'gone' }),
  ).rejects.toMatchObject({
    code: 'node.not_found',
    details: { nodeId: 'gone', reason: 'replaced_node_gone' },
  })
  expect(f.runtime.spawnTerminal).not.toHaveBeenCalled()
})

it('the restarted terminal is itself replaceable once the old one is deleted', async () => {
  const f = restartFixture()
  const first = await f.create()
  f.remove('old')
  const input = {
    near: { nodeId: first.node.id, target: 'reference-container' as const },
    replaces: first.node.id,
  }
  const second = await f.create(input)
  await expect(f.create(input)).rejects.toMatchObject({
    details: { reason: 'already_replaced', replacedBy: second.node.id },
  })
  expect(f.runtime.spawnTerminal).toHaveBeenCalledTimes(2)
})

it('replaces names a terminal, for a terminal only', async () => {
  const f = restartFixture()
  f.state().workspaces[0].nodes.push({ ...concurrentNote('note'), position: { x: 0, y: 0 } })
  await expect(f.create({ replaces: 'note' })).rejects.toMatchObject({
    code: 'common.invalid_input',
  })
  expect(f.runtime.spawnTerminal).not.toHaveBeenCalled()
  expect(normalizeCreatePayload({ kind: 'terminal', replaces: ' old ' }).replaces).toBe('old')
  expect(normalizeCreatePayload({ kind: 'terminal' })).not.toHaveProperty('replaces')
  for (const payload of [
    { kind: 'note', replaces: 'old' },
    { kind: 'terminal', replaces: '' },
    { kind: 'terminal', replaces: 7 },
  ]) {
    expect(() => normalizeCreatePayload(payload)).toThrow(
      expect.objectContaining({
        code: 'common.invalid_input',
        debugMessage: 'replaces names the terminal a new terminal takes the place of.',
      }),
    )
  }
  // The published input schema accepts the field on the terminal variant alone.
  const parse = (payload: unknown) => nodeCreateOperation.input.safeParse(payload).success
  expect(parse({ kind: 'terminal', replaces: 'old' })).toBe(true)
  expect(parse({ kind: 'note', replaces: 'old' })).toBe(false)
})
