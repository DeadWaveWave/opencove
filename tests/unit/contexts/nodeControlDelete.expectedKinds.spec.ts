// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { deleteNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlDelete'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
  NodeControlNode,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { DeleteNodeInput } from '../../../src/shared/contracts/dto'

const now = new Date('2026-09-04T01:00:00.000Z')

function node(id: string, kind: 'note' | 'task' | 'terminal'): NodeControlNode {
  return {
    id,
    kind,
    sessionId: kind === 'terminal' ? `pty-${id}` : null,
    title: `${kind} ${id}`,
    position: { x: 0, y: 0 },
    width: 400,
    height: 300,
    labelColorOverride: null,
    status: null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    agent: null,
    task: kind === 'task' ? { requirement: 'Ship it', status: 'todo' } : null,
    scrollback: null,
    ...(kind === 'note' ? { text: 'hello' } : {}),
  } as NodeControlNode
}

function fixture(nodes: NodeControlNode[]) {
  let revision = 1
  let state: NodeControlAppState = {
    formatVersion: 1,
    activeWorkspaceId: 'project',
    settings: {},
    workspaces: [
      {
        id: 'project',
        name: 'Project',
        path: '/repo',
        worktreesRoot: '/worktrees',
        pullRequestBaseBranchOptions: [],
        environmentVariables: {},
        spaceArchiveRecords: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: false,
        spaces: [
          {
            id: 'space',
            name: 'Review',
            directoryPath: '/repo',
            targetMountId: null,
            labelColor: null,
            rect: { x: 0, y: 0, width: 2000, height: 2000 },
            nodeIds: nodes.map(item => item.id),
          } as NodeControlAppState['workspaces'][number]['spaces'][number],
        ],
        activeSpaceId: null,
        nodes,
      },
    ],
  }
  const writeAppState = vi.fn(async (next: NodeControlAppState) => {
    state = next
    revision += 1
    return { ok: true as const, revision }
  })
  const store: NodeControlAppStateStore = {
    readAppState: async () => state,
    readAppStateRevision: async () => revision,
    writeAppState,
  }
  const killSession = vi.fn()
  return {
    writeAppState,
    killSession,
    ids: () => state.workspaces[0].nodes.map(item => item.id),
    delete: (input: DeleteNodeInput) =>
      deleteNodeForNodeControl({ store, input, runtime: { killSession }, now }),
  }
}

describe('node.delete with expectedKinds', () => {
  it('deletes a single node whose kind is expected', async () => {
    const f = fixture([node('a', 'note')])
    const result = await f.delete({ nodeId: 'a', expectedKinds: ['note'] })
    expect(result).toMatchObject({ changed: 1, failed: 0, nodeId: 'a' })
    expect(f.ids()).toEqual([])
  })

  it('refuses a single node of another kind and changes nothing', async () => {
    const f = fixture([node('a', 'terminal')])
    await expect(f.delete({ nodeId: 'a', expectedKinds: ['note'] })).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      debugMessage: 'Node "a" is a terminal, not a note. Nothing was changed.',
      details: {
        reason: 'unexpected_kind',
        nodeId: 'a',
        kind: 'terminal',
        expectedKinds: ['note'],
      },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.killSession).not.toHaveBeenCalled()
    expect(f.ids()).toEqual(['a'])
  })

  it('refuses a note that became a task after the caller read it', async () => {
    // The caller saw a note; by the time the delete runs, another writer converted it.
    const f = fixture([node('a', 'task')])
    await expect(f.delete({ nodeId: 'a', expectedKinds: ['note'] })).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      details: { reason: 'unexpected_kind', kind: 'task' },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.ids()).toEqual(['a'])
  })

  it('names every expected kind when several are allowed', async () => {
    const f = fixture([node('a', 'terminal')])
    await expect(f.delete({ nodeId: 'a', expectedKinds: ['note', 'task'] })).rejects.toMatchObject({
      debugMessage: 'Node "a" is a terminal, not one of: note, task. Nothing was changed.',
      details: { expectedKinds: ['note', 'task'] },
    })
  })

  it('reports a node of another kind as a failed row and deletes the rest in one write', async () => {
    const f = fixture([node('a', 'note'), node('b', 'task'), node('c', 'note')])
    const result = await f.delete({ nodeIds: ['a', 'b', 'c'], expectedKinds: ['note'] })
    expect(f.writeAppState).toHaveBeenCalledTimes(1)
    expect(f.ids()).toEqual(['b'])
    expect(result).toMatchObject({ changed: 2, failed: 1, dryRun: false })
    expect(result.results.map(item => [item.target, item.ok, item.changed])).toEqual([
      ['a', true, true],
      ['b', false, false],
      ['c', true, true],
    ])
    expect(result.results[1].error).toEqual({
      code: 'node.unsupported_operation',
      reason: 'unexpected_kind',
      message: 'Node "b" is a task, not a note. It was not deleted.',
    })
  })

  it('previews the same failed row and writes nothing', async () => {
    const f = fixture([node('a', 'note'), node('b', 'task'), node('c', 'note')])
    const result = await f.delete({
      nodeIds: ['a', 'b', 'c'],
      expectedKinds: ['note'],
      dryRun: true,
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.ids()).toEqual(['a', 'b', 'c'])
    expect(result).toMatchObject({ changed: 2, failed: 1, dryRun: true })
    expect(result.results[1]).toMatchObject({
      target: 'b',
      ok: false,
      changed: false,
      error: { code: 'node.unsupported_operation', reason: 'unexpected_kind' },
    })
  })

  it('does not stop the session of a refused node', async () => {
    const f = fixture([node('a', 'note'), node('t', 'terminal')])
    await f.delete({ nodeIds: ['a', 't'], expectedKinds: ['note'] })
    expect(f.killSession).not.toHaveBeenCalled()
    expect(f.ids()).toEqual(['t'])
  })
})
