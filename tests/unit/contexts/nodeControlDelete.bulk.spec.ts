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

function node(id: string, overrides: Partial<NodeControlNode> = {}): NodeControlNode {
  return {
    id,
    kind: 'terminal',
    sessionId: `pty-${id}`,
    title: `Terminal ${id}`,
    position: { x: 0, y: 0 },
    width: 400,
    height: 300,
    labelColorOverride: null,
    status: null,
    startedAt: '2026-09-04T00:00:00.000Z',
    endedAt: null,
    exitCode: null,
    lastError: null,
    agent: null,
    task: null,
    scrollback: null,
    ...overrides,
  }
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
        collapsedNodeIds: nodes.map(item => item.id),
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
    state: () => state.workspaces[0],
    delete: (input: DeleteNodeInput, callerNodeId: string | null = null) =>
      deleteNodeForNodeControl({ store, input, runtime: { killSession }, callerNodeId, now }),
  }
}

describe('node.delete with several targets', () => {
  it('removes every target in one write and cleans Space membership', async () => {
    const f = fixture([node('a'), node('b'), node('c')])
    const result = await f.delete({ nodeIds: ['a', 'b'] })
    expect(f.writeAppState).toHaveBeenCalledTimes(1)
    expect(f.state().nodes.map(item => item.id)).toEqual(['c'])
    expect(f.state().spaces[0].nodeIds).toEqual(['c'])
    expect(f.state().collapsedNodeIds).toEqual(['c'])
    expect(result).toMatchObject({ changed: 2, failed: 0, dryRun: false, warnings: [] })
    expect(result.results.map(item => [item.target, item.ok, item.changed])).toEqual([
      ['a', true, true],
      ['b', true, true],
    ])
    expect(f.killSession).toHaveBeenCalledTimes(2)
    // The bulk form carries no single-target fields.
    expect(result.nodeId).toBeUndefined()
  })

  it('reports unknown targets per target and still removes the rest', async () => {
    const f = fixture([node('a')])
    const result = await f.delete({ nodeIds: ['a', 'missing'] })
    expect(result).toMatchObject({ changed: 1, failed: 1 })
    expect(result.results[1]).toMatchObject({
      target: 'missing',
      ok: false,
      changed: false,
      error: { code: 'node.not_found' },
    })
  })

  it('keeps the single-node form and its fields', async () => {
    const f = fixture([node('a')])
    const result = await f.delete({ nodeId: 'a' })
    expect(result).toMatchObject({
      changed: 1,
      nodeId: 'a',
      projectId: 'project',
      spaceId: 'space',
      runtimeCleanup: { attempted: true, ok: true },
    })
    await expect(f.delete({ nodeId: 'a' })).rejects.toMatchObject({ code: 'node.not_found' })
  })

  it('previews with dryRun: describes each node and writes nothing', async () => {
    const f = fixture([
      node('a', { endedAt: '2026-09-04T00:10:00.000Z', exitCode: 0 }),
      node('agent', { kind: 'agent', status: 'running', agent: { taskId: 'task' } }),
    ])
    const result = await f.delete({ nodeIds: ['a', 'agent'], dryRun: true })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.killSession).not.toHaveBeenCalled()
    // A preview counts what the real run would change; nothing is written.
    expect(result).toMatchObject({ changed: 2, failed: 0, dryRun: true, revision: 1 })
    expect(result.results.map(item => item.changed)).toEqual([true, true])
    expect(result.results.map(item => item.node)).toEqual([
      {
        id: 'a',
        kind: 'terminal',
        title: 'Terminal a',
        projectId: 'project',
        spaceId: 'space',
        frame: { x: 0, y: 0, width: 400, height: 300 },
        runningSession: false,
        linkedTaskId: null,
        linkedTaskStatus: null,
        linkedAgentNodeId: null,
      },
      expect.objectContaining({ id: 'agent', runningSession: true, linkedTaskId: 'task' }),
    ])
  })

  it("reports an agent's linked task status before the removal, in a dry run and a real one", async () => {
    for (const dryRun of [true, false]) {
      const f = fixture([
        node('agent', { kind: 'agent', status: 'running', agent: { taskId: 'task' } }),
        node('task', {
          kind: 'task',
          sessionId: null,
          task: { status: 'doing', linkedAgentNodeId: 'agent' },
        }),
      ])
      // eslint-disable-next-line no-await-in-loop -- The dry run, then the real run, on the same state.
      const result = await f.delete({ nodeIds: ['agent'], ...(dryRun ? { dryRun: true } : {}) })
      expect(result.results[0].node).toMatchObject({
        linkedTaskId: 'task',
        linkedTaskStatus: 'doing',
      })
    }
  })

  it("refuses a set that contains the caller's own node unless includingSelf", async () => {
    const f = fixture([node('self'), node('other')])
    await expect(f.delete({ nodeIds: ['other', 'self'] }, 'self')).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'including_self_required', nodeId: 'self' },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.state().nodes).toHaveLength(2)

    const preview = await f.delete({ nodeIds: ['self'], dryRun: true }, 'self')
    expect(preview.requiresIncludingSelf).toBe(true)

    const forced = await f.delete({ nodeIds: ['self'], includingSelf: true }, 'self')
    expect(forced.changed).toBe(1)
    expect(f.state().nodes.map(item => item.id)).toEqual(['other'])
  })
})
