// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { getNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases'
import type { NodeControlNode } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type {
  UpdatableCanvasNodeKind,
  UpdateNodeInput,
  UpdateNodeResult,
} from '../../../src/shared/contracts/dto'
import { moveFixture, note } from './nodeControlMove.helpers'

/** A note, a task and a website in the "space" Space of the move fixture. */
function fixture() {
  const f = moveFixture()
  const w = f.workspace()
  const task: NodeControlNode = {
    ...note('t1', 100, 400),
    kind: 'task',
    title: 'Fix login',
    task: {
      requirement: 'Review started',
      status: 'todo',
      priority: 'high',
      tags: ['auth'],
      linkedAgentNodeId: null,
      agentSessions: [],
      createdAt: '2026-10-11T00:00:00Z',
      updatedAt: '2026-10-11T00:00:00Z',
    },
  }
  const website: NodeControlNode = {
    ...note('w1', 500, 100),
    kind: 'website',
    title: 'Preview',
    task: { url: 'https://example.com/', pinned: false, sessionMode: 'shared', profileId: null },
  }
  w.nodes = [
    { ...w.nodes[0], title: 'Progress', task: { text: 'Review started' } },
    ...w.nodes.slice(1),
    task,
    website,
  ]
  w.spaces[0] = { ...w.spaces[0], nodeIds: ['n1', 't1', 'w1'] }
  const get = async (nodeId: string) =>
    (await getNodeForNodeControl({ store: f.store, input: { nodeId } })).node
  const update = (
    nodeId: string,
    kind: UpdatableCanvasNodeKind,
    input: Partial<UpdateNodeInput>,
  ): Promise<UpdateNodeResult> => f.update({ nodeId, kind, ...input })
  return { ...f, get, update }
}

/** The input that applies a `previous` again: the same keys as the update input. */
function applying(previous: NonNullable<UpdateNodeResult['previous']>): Partial<UpdateNodeInput> {
  return {
    ...(previous.title !== undefined ? { title: previous.title } : {}),
    ...(previous.frame ? { frame: previous.frame } : {}),
    ...(previous.labelColor !== undefined ? { labelColorOverride: previous.labelColor } : {}),
    ...(previous.data ? { data: previous.data } : {}),
  }
}

const cases: Array<{
  name: string
  nodeId: string
  kind: UpdatableCanvasNodeKind
  input: Partial<UpdateNodeInput>
  previous: Record<string, unknown>
}> = [
  {
    name: 'note text',
    nodeId: 'n1',
    kind: 'note',
    input: { data: { text: 'Review done' } },
    previous: { data: { text: 'Review started' } },
  },
  {
    name: 'title',
    nodeId: 'n1',
    kind: 'note',
    input: { title: 'Review' },
    // The note's title was not pinned: renaming pins it, so writing the old one back pins it too.
    previous: { title: 'Progress', titleWasAutomatic: true },
  },
  {
    name: 'task requirement, status, priority and tags',
    nodeId: 't1',
    kind: 'task',
    input: {
      data: { requirement: 'Review done', status: 'doing', priority: 'low', tags: ['ui'] },
    },
    previous: {
      data: { requirement: 'Review started', status: 'todo', priority: 'high', tags: ['auth'] },
    },
  },
  {
    name: 'task title and priority',
    nodeId: 't1',
    kind: 'task',
    input: { title: 'Draft', data: { priority: 'low' } },
    previous: { title: 'Fix login', data: { priority: 'high' } },
  },
  {
    name: 'color',
    nodeId: 'n1',
    kind: 'note',
    input: { labelColorOverride: 'blue' },
    previous: { labelColor: null },
  },
  {
    name: 'website url and pinned',
    nodeId: 'w1',
    kind: 'website',
    input: { data: { url: 'https://example.org/', pinned: true } },
    previous: { data: { url: 'https://example.com/', pinned: false } },
  },
  {
    name: 'frame',
    nodeId: 'n1',
    kind: 'note',
    input: { frame: { x: 140, width: 320 } },
    previous: { frame: { x: 100, y: 100, width: 300, height: 200 } },
  },
]

describe('node.update returns what it replaced in "previous"', () => {
  for (const item of cases) {
    it(`${item.name}: holds only the changed fields, with node get's values before the write`, async () => {
      const f = fixture()
      const before = await f.get(item.nodeId)
      const result = await f.update(item.nodeId, item.kind, item.input)
      expect(result.changed).toBe(true)
      // Invariant 2: exactly the changed fields, nothing else.
      expect(result.previous).toEqual(item.previous)
      // Invariant 1: each value is what node get showed before the write.
      // titleWasAutomatic is a marker about the title, not a replaced value.
      const { data, titleWasAutomatic: _marker, ...top } = result.previous!
      for (const [key, value] of Object.entries(top)) {
        expect(value, key).toEqual(
          key === 'labelColor'
            ? (before.labelColor ?? null)
            : (before as unknown as Record<string, unknown>)[key],
        )
      }
      for (const [key, value] of Object.entries(data ?? {})) {
        expect(value, `data.${key}`).toEqual((before.data as Record<string, unknown>)[key])
      }
    })

    it(`${item.name}: applying "previous" with the same update restores node get`, async () => {
      const f = fixture()
      const before = await f.get(item.nodeId)
      const result = await f.update(item.nodeId, item.kind, item.input)
      expect(await f.get(item.nodeId)).not.toEqual(before)
      const back = await f.update(item.nodeId, item.kind, applying(result.previous!))
      expect(back.changed).toBe(true)
      expect(await f.get(item.nodeId)).toEqual(before)
    })

    it(`${item.name}: a dry run reports the same "previous" and writes nothing`, async () => {
      const dry = fixture()
      const real = fixture()
      const state = structuredClone(await dry.store.readAppState())
      const preview = await dry.update(item.nodeId, item.kind, { ...item.input, dryRun: true })
      expect(preview).toMatchObject({ changed: true, dryRun: true })
      expect(await dry.store.readAppState()).toEqual(state)
      expect(dry.store.writeAppState).not.toHaveBeenCalled()
      const written = await real.update(item.nodeId, item.kind, item.input)
      expect(preview.previous).toEqual(written.previous)
    })
  }

  it('a write that changes nothing has no "previous"', async () => {
    const f = fixture()
    const result = await f.update('n1', 'note', { data: { text: 'Review started' } })
    expect(result.changed).toBe(false)
    expect(result).not.toHaveProperty('previous')
    const preview = await f.update('n1', 'note', {
      data: { text: 'Review started' },
      dryRun: true,
    })
    expect(preview.changed).toBe(false)
    expect(preview).not.toHaveProperty('previous')
  })

  it('a refused write returns no "previous" and changes nothing', async () => {
    const f = fixture()
    const state = structuredClone(await f.store.readAppState())
    // Coordinates inside a Space the root node does not belong to: only node move does that.
    await expect(
      f.update('r1', 'note', { frame: { x: 1500, y: 400 }, data: { text: 'Review done' } }),
    ).rejects.toMatchObject({ code: 'common.invalid_input' })
    // Growing "space" over its sibling "other" is refused by the layout guard.
    await expect(
      f.update('n1', 'note', { frame: { x: 1050, width: 340 }, data: { text: 'Review done' } }),
    ).rejects.toMatchObject({ code: 'layout.would_overlap' })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(await f.store.readAppState()).toEqual(state)
  })
})
