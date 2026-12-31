// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { createNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases'
import { TerminalReplacements } from '../../../src/contexts/workspace/application/nodeControl/terminalReplacements'
import { normalizeCreatePayload } from '../../../src/shared/contracts/controlSurface/operations/nodeNormalize'
import { nodeCreateOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/node'
import type { CreateNodeInput } from '../../../src/shared/contracts/dto'
import { createAppError } from '../../../src/shared/errors/appError'
import { unknownOutcomeDetails } from '../../../src/shared/errors/unknownOutcome'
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

it('the same attempt asked again starts nothing and answers with the terminal it started', async () => {
  const f = restartFixture()
  const first = await f.create({ attemptId: 'attempt-1' })
  expect(first).not.toHaveProperty('repeated')
  const again = await f.create({ attemptId: 'attempt-1' })
  expect(again).toMatchObject({
    repeated: true,
    pushed: [],
    projectId: first.projectId,
    spaceId: first.spaceId,
    node: { id: first.node.id, kind: 'terminal', sessionId: first.node.sessionId },
  })
  expect(again).not.toHaveProperty('warnings')
  expect(again).not.toHaveProperty('placement')
  expect(f.runtime.spawnTerminal).toHaveBeenCalledTimes(1)
  expect(f.state().workspaces[0].nodes.map(node => node.id)).toEqual(['old', first.node.id])
})

it('an attempt that another Worker did not answer is not started again: it gets the same error', async () => {
  const f = restartFixture()
  const spawned = f.runtime.spawnTerminal
  const unanswered = createAppError('worker.unavailable', {
    details: unknownOutcomeDetails('home_to_worker'),
  })
  f.runtime.spawnTerminal = vi.fn().mockRejectedValue(unanswered)
  await expect(f.create({ attemptId: 'attempt-1' })).rejects.toBe(unanswered)
  await expect(f.create({ attemptId: 'attempt-1' })).rejects.toBe(unanswered)
  expect(f.runtime.spawnTerminal).toHaveBeenCalledTimes(1)
  // Someone who read the terminals and restarts anew has decided it.
  f.runtime.spawnTerminal = spawned
  await expect(f.create({ attemptId: 'attempt-2' })).resolves.not.toHaveProperty('repeated')
})

it('an attempt that certainly started nothing can be asked again', async () => {
  const f = restartFixture()
  const spawned = f.runtime.spawnTerminal
  f.runtime.spawnTerminal = vi.fn().mockRejectedValue(createAppError('worker.unavailable'))
  await expect(f.create({ attemptId: 'attempt-1' })).rejects.toMatchObject({
    code: 'worker.unavailable',
  })
  f.runtime.spawnTerminal = spawned
  await expect(f.create({ attemptId: 'attempt-1' })).resolves.toMatchObject({
    node: { kind: 'terminal' },
  })
})

it('another attempt, or none, is refused as already replaced', async () => {
  const f = restartFixture()
  const first = await f.create({ attemptId: 'attempt-1' })
  for (const input of [{ attemptId: 'attempt-2' }, {}]) {
    await expect(f.create(input)).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      details: { reason: 'already_replaced', nodeId: 'old', replacedBy: first.node.id },
    })
  }
  // A replacement made without an attempt is never handed to a caller that names one.
  const g = restartFixture()
  await g.create()
  await expect(g.create({ attemptId: 'attempt-1' })).rejects.toMatchObject({
    details: { reason: 'already_replaced' },
  })
  expect(f.runtime.spawnTerminal).toHaveBeenCalledTimes(1)
  expect(g.runtime.spawnTerminal).toHaveBeenCalledTimes(1)
})

it('the same attempt is not answered once either terminal is gone', async () => {
  const f = restartFixture()
  const first = await f.create({ attemptId: 'attempt-1' })
  f.remove(first.node.id)
  // The replacement is gone: the record is forgotten and this is a new creation.
  const second = await f.create({ attemptId: 'attempt-1' })
  expect(second).not.toHaveProperty('repeated')
  expect(second.node.id).not.toBe(first.node.id)
  expect(f.runtime.spawnTerminal).toHaveBeenCalledTimes(2)
  // The old terminal is gone: nothing to replace, nothing starts.
  f.remove('old')
  await expect(
    f.create({
      near: undefined,
      space: { kind: 'spaceId', spaceId: 'space' },
      attemptId: 'attempt-1',
    }),
  ).rejects.toMatchObject({
    code: 'node.not_found',
    details: { reason: 'replaced_node_gone' },
  })
  expect(f.runtime.spawnTerminal).toHaveBeenCalledTimes(2)
})

it('attemptId belongs to a replacement: refused without replaces, and bounded', async () => {
  expect(
    normalizeCreatePayload({ kind: 'terminal', replaces: 'old', attemptId: ' a ' }).attemptId,
  ).toBe(' a ')
  expect(normalizeCreatePayload({ kind: 'terminal', replaces: 'old' })).not.toHaveProperty(
    'attemptId',
  )
  for (const payload of [
    { kind: 'terminal', attemptId: 'a' },
    { kind: 'terminal', replaces: 'old', attemptId: '' },
    { kind: 'terminal', replaces: 'old', attemptId: 'x'.repeat(129) },
    { kind: 'terminal', replaces: 'old', attemptId: 7 },
  ]) {
    expect(() => normalizeCreatePayload(payload)).toThrow(
      expect.objectContaining({ code: 'common.invalid_input' }),
    )
  }
  const parse = (payload: unknown) => nodeCreateOperation.input.safeParse(payload).success
  expect(parse({ kind: 'terminal', replaces: 'old', attemptId: 'x'.repeat(128) })).toBe(true)
  expect(parse({ kind: 'terminal', replaces: 'old', attemptId: 'x'.repeat(129) })).toBe(false)
  expect(parse({ kind: 'note', attemptId: 'a' })).toBe(false)
})
