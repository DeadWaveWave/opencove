// @vitest-environment node
import { expect, it } from 'vitest'
import * as z from 'zod'
import { sessionGrantRule } from '../../../src/app/main/controlSurface/http/sessionGrantPolicy'
import { normalizePersistedAppState } from '../../../src/platform/persistence/sqlite/normalize'
import { getControlSurfaceOperation } from '../../../src/shared/contracts/controlSurface/operations'
import { spaceMoveOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/space'
import { lifecycleSurface, seedState } from './spaceLifecycle.testUtils'

const spaces = [
  { id: 'a', name: 'Review', nodeIds: ['note-a'], rect: { x: 0, y: 0, width: 800, height: 600 } },
  {
    id: 'a-child',
    name: 'Notes',
    parentSpaceId: 'a',
    nodeIds: [],
    rect: { x: 40, y: 40, width: 300, height: 200 },
  },
  { id: 'b', name: 'Planning', nodeIds: [], rect: { x: 1200, y: 0, width: 800, height: 600 } },
]
const nodes = [
  {
    id: 'note-a',
    kind: 'note',
    title: 'Brief',
    position: { x: 400, y: 300 },
    width: 200,
    height: 100,
  },
]

async function read(store: Awaited<ReturnType<typeof lifecycleSurface>>['store']) {
  return normalizePersistedAppState(await store.readAppState())!.workspaces[0]
}

it('declares a strict interact command allowed for session grants', () => {
  expect(getControlSurfaceOperation('space.move')).toBe(spaceMoveOperation)
  expect(spaceMoveOperation).toMatchObject({
    kind: 'command',
    scope: 'interact',
    contract: 'schema',
  })
  expect(spaceMoveOperation.errors).toEqual(
    expect.arrayContaining(['space.not_found', 'node.not_found', 'layout.would_overlap']),
  )
  expect(sessionGrantRule('space.move')).toEqual({ access: 'allow' })
  const schema = z.toJSONSchema(spaceMoveOperation.input, { io: 'input', unrepresentable: 'throw' })
  expect(schema).toMatchObject({ additionalProperties: false, required: ['spaceId'] })
})

it.each([
  [{ spaceId: 'a' }, 'Supply a placement'],
  [{ spaceId: 'a', by: { dx: 1, dy: 1 }, position: { x: 1, y: 1 } }, 'Choose one placement'],
  [{ spaceId: ' ', by: { dx: 1, dy: 1 } }, 'spaceId must not be blank'],
])('keeps cross-field rules in the normalizer for %j', (wire, message) => {
  expect(spaceMoveOperation.input.safeParse(wire).success).toBe(true)
  expect(() => spaceMoveOperation.normalize(wire)).toThrow(
    expect.objectContaining({
      code: 'common.invalid_input',
      debugMessage: expect.stringContaining(message),
    }),
  )
})

it('moves a space with its contents in one revision and leaves runtimes alone', async () => {
  const { store, invoke, killExactSession } = await lifecycleSurface(seedState({ spaces, nodes }))
  const before = await store.readAppStateRevision()
  const result = await invoke('space.move', { spaceId: 'a', by: { dx: 0, dy: 1000 } })
  expect(result).toMatchObject({
    ok: true,
    value: {
      changed: true,
      revision: before + 1,
      rect: { x: 0, y: 1000, width: 800, height: 600 },
      movedSpaceIds: ['a', 'a-child'],
      movedNodeIds: ['note-a'],
      warnings: [],
    },
  })
  const workspace = await read(store)
  expect(workspace.nodes[0].position).toEqual({ x: 400, y: 1300 })
  expect(workspace.spaces[1].rect).toMatchObject({ x: 40, y: 1040 })
  expect(workspace.spaces[0].nodeIds).toEqual(['note-a'])
  expect(killExactSession).not.toHaveBeenCalled()
})

it('refuses a new sibling overlap with layout.would_overlap and changes nothing', async () => {
  const { store, invoke } = await lifecycleSurface(seedState({ spaces, nodes }))
  const before = await store.readAppStateRevision()
  const refused = await invoke('space.move', { spaceId: 'a', position: { x: 1000, y: 0 } })
  expect(refused).toMatchObject({
    ok: false,
    error: {
      code: 'layout.would_overlap',
      debugMessage: expect.stringContaining('Nothing was changed.'),
      details: { overlaps: [{ spaceId: 'a', otherSpaceId: 'b' }] },
    },
  })
  expect(await store.readAppStateRevision()).toBe(before)
  const accepted = await invoke('space.move', {
    spaceId: 'a',
    position: { x: 1000, y: 0 },
    allowOverlap: true,
  })
  expect(accepted).toMatchObject({
    ok: true,
    value: { changed: true, warnings: ['space_overlap'] },
  })
})

it('reports a dry run or an unchanged move without writing', async () => {
  const { store, invoke } = await lifecycleSurface(seedState({ spaces, nodes }))
  const before = await store.readAppStateRevision()
  expect(
    await invoke('space.move', { spaceId: 'a', by: { dx: 0, dy: 900 }, dryRun: true }),
  ).toMatchObject({ ok: true, value: { dryRun: true, changed: true, revision: before } })
  expect(await invoke('space.move', { spaceId: 'a', by: { dx: 0, dy: 0 } })).toMatchObject({
    ok: true,
    value: { changed: false, revision: before },
  })
  expect(await store.readAppStateRevision()).toBe(before)
})

it('nests and un-nests spaces, refusing a move into its own subtree', async () => {
  const { store, invoke } = await lifecycleSurface(seedState({ spaces, nodes }))
  expect(
    await invoke('space.move', {
      spaceId: 'b',
      to: { kind: 'space', spaceId: 'a' },
      position: { x: 400, y: 300 },
      allowOverlap: true,
    }),
    // Drawn over "Brief", a node of its new parent that is not its member: never waivable.
  ).toMatchObject({
    ok: false,
    error: { code: 'layout.would_overlap', details: { reason: 'covers_node' } },
  })
  expect(
    await invoke('space.move', {
      spaceId: 'b',
      to: { kind: 'space', spaceId: 'a' },
      position: { x: 700, y: 300 },
      allowOverlap: true,
    }),
  ).toMatchObject({ ok: true, value: { parentSpaceId: 'a', resizedSpaceIds: ['a'] } })
  expect(
    await invoke('space.move', { spaceId: 'a', to: { kind: 'space', spaceId: 'b' } }),
  ).toMatchObject({ ok: false, error: { code: 'common.invalid_input' } })
  expect(
    await invoke('space.move', {
      spaceId: 'a-child',
      to: { kind: 'root' },
      by: { dx: 3000, dy: 0 },
    }),
  ).toMatchObject({ ok: true, value: { parentSpaceId: null, previousParentSpaceId: 'a' } })
  const workspace = await read(store)
  expect(workspace.spaces.find(space => space.id === 'b')?.parentSpaceId).toBe('a')
  expect(workspace.spaces.find(space => space.id === 'a-child')?.parentSpaceId).toBeNull()
  expect(await invoke('space.move', { spaceId: 'missing', by: { dx: 1, dy: 1 } })).toMatchObject({
    ok: false,
    error: { code: 'space.not_found' },
  })
})
