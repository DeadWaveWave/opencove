// @vitest-environment node
/**
 * A delete removes only targets that still match what the caller selected them by, read on the
 * snapshot the delete writes on: the Space (null: the root canvas), the state and the title. A
 * target another writer changed since is a failed row (several-node form) or refuses the request
 * (single-node form); nothing else about the write changes.
 */
import { describe, expect, it, vi } from 'vitest'
import { deleteNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlDelete'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
  NodeControlNode,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { DeleteNodeInput } from '../../../src/shared/contracts/dto'

const now = new Date('2026-09-04T01:00:00.000Z')

function node(
  id: string,
  kind: 'note' | 'task' | 'terminal' | 'agent',
  title: string,
  extra: Partial<NodeControlNode> = {},
): NodeControlNode {
  return {
    id,
    kind,
    sessionId: kind === 'terminal' || kind === 'agent' ? `pty-${id}` : null,
    title,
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
    task: kind === 'task' ? { requirement: title, status: 'done' } : null,
    scrollback: null,
    ...extra,
  } as NodeControlNode
}

const space = (id: string, name: string, nodeIds: string[]) =>
  ({
    id,
    name,
    directoryPath: '/repo',
    targetMountId: null,
    labelColor: null,
    rect: null,
    nodeIds,
  }) as unknown as NodeControlAppState['workspaces'][number]['spaces'][number]

/** Space Main holds two notes, two done tasks, a terminal and an agent; Review is empty. */
function fixture() {
  let revision = 1
  const nodes = [
    node('note-a', 'note', 'Draft A'),
    node('note-b', 'note', 'Draft B'),
    node('task-1', 'task', 'Fix login'),
    node('task-2', 'task', 'Ship'),
    node('term-1', 'terminal', 'Tests'),
    node('agent-1', 'agent', 'Builder', { status: 'running' }),
    node('note-root', 'note', 'Loose'),
  ]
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
          space(
            'main',
            'Main',
            nodes.filter(item => item.id !== 'note-root').map(item => item.id),
          ),
          space('review', 'Review', []),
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
  /** What the runtime observes of each terminal's session. */
  const terminalStatus = new Map<string, 'running' | 'exited'>([['term-1', 'exited']])
  const store: NodeControlAppStateStore = {
    readAppState: async () => state,
    readAppStateRevision: async () => revision,
    writeAppState,
    observeTerminalRun: nodeId => ({
      session: {
        status: terminalStatus.get(nodeId) ?? 'absent',
        exitCode: terminalStatus.get(nodeId) === 'exited' ? 0 : null,
      },
      command: null,
    }),
  }
  const killSession = vi.fn()
  const workspace = () => state.workspaces[0]
  return {
    writeAppState,
    killSession,
    terminalStatus,
    ids: () => workspace().nodes.map(item => item.id),
    /** Another client moves a node into a Space (null: onto the root canvas). */
    moveTo: (nodeId: string, spaceId: string | null) => {
      for (const item of workspace().spaces) {
        item.nodeIds = item.nodeIds.filter(id => id !== nodeId)
        if (item.id === spaceId) {
          item.nodeIds.push(nodeId)
        }
      }
    },
    /** Another client edits a stored node. */
    change: (nodeId: string, edit: (stored: NodeControlNode) => void) =>
      edit(workspace().nodes.find(item => item.id === nodeId)!),
    delete: (input: DeleteNodeInput) =>
      deleteNodeForNodeControl({ store, input, runtime: { killSession }, now }),
  }
}

const rows = (result: Awaited<ReturnType<ReturnType<typeof fixture>['delete']>>) =>
  result.results.map(row => [row.target, row.ok, row.changed])

describe('node.delete keeps a target that left the selected Space', () => {
  it('a note moved from Main to Review before the write is kept; the other note is deleted', async () => {
    const f = fixture()
    // A selected Main's notes; B moves one to Review before A's write commits.
    f.moveTo('note-b', 'review')
    const result = await f.delete({
      nodeIds: ['note-a', 'note-b'],
      expectedKinds: ['note'],
      expectedSpaceIds: ['main'],
    })
    expect(f.writeAppState).toHaveBeenCalledTimes(1)
    expect(f.ids()).toContain('note-b')
    expect(f.ids()).not.toContain('note-a')
    expect(result).toMatchObject({ changed: 1, failed: 1, dryRun: false })
    expect(rows(result)).toEqual([
      ['note-a', true, true],
      ['note-b', false, false],
    ])
    expect(result.results[1].error).toEqual({
      code: 'node.unsupported_operation',
      reason: 'unexpected_space',
      message: 'Note "Draft B" is in another Space now. It was not deleted.',
    })
  })

  it('a note moved onto the root canvas says so', async () => {
    const f = fixture()
    f.moveTo('note-b', null)
    const result = await f.delete({ nodeIds: ['note-a', 'note-b'], expectedSpaceIds: ['main'] })
    expect(result.results[1].error?.message).toBe(
      'Note "Draft B" is on the root canvas now. It was not deleted.',
    )
    expect(f.ids()).toContain('note-b')
  })

  it('a root-canvas selection keeps a note moved into a Space', async () => {
    const f = fixture()
    f.moveTo('note-root', 'review')
    const result = await f.delete({ nodeIds: ['note-root'], expectedSpaceIds: [null] })
    expect(rows(result)).toEqual([['note-root', false, false]])
    expect(result.results[0].error?.reason).toBe('unexpected_space')
    expect(f.writeAppState).toHaveBeenCalledTimes(1)
    expect(f.ids()).toContain('note-root')
  })

  it('the single-node form refuses and writes nothing', async () => {
    const f = fixture()
    f.moveTo('note-a', 'review')
    await expect(f.delete({ nodeId: 'note-a', expectedSpaceIds: ['main'] })).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      debugMessage: 'Note "Draft A" is in another Space now. Nothing was changed.',
      details: {
        reason: 'unexpected_space',
        nodeId: 'note-a',
        kind: 'note',
        spaceId: 'review',
        expectedSpaceIds: ['main'],
      },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.ids()).toContain('note-a')
  })
})

describe('node.delete keeps a target whose state changed', () => {
  it('a done task reopened before the write is kept; the other done task is deleted', async () => {
    const f = fixture()
    // A selected the done tasks; B reopens one before A's write commits.
    f.change('task-1', stored => {
      stored.task = { requirement: 'Fix login', status: 'todo' }
    })
    const result = await f.delete({
      nodeIds: ['task-1', 'task-2'],
      expectedKinds: ['task'],
      expectedState: 'done',
      expectedSpaceIds: ['main'],
    })
    expect(f.ids()).toContain('task-1')
    expect(f.ids()).not.toContain('task-2')
    expect(rows(result)).toEqual([
      ['task-1', false, false],
      ['task-2', true, true],
    ])
    expect(result.results[0].error).toEqual({
      code: 'node.unsupported_operation',
      reason: 'unexpected_state',
      message: 'Task "Fix login" is todo now, not done. It was not deleted.',
    })
  })

  it('the single-node form refuses with the current and expected state', async () => {
    const f = fixture()
    f.change('task-1', stored => {
      stored.task = { requirement: 'Fix login', status: 'todo' }
    })
    await expect(
      f.delete({ nodeId: 'task-1', expectedKinds: ['task'], expectedState: 'done' }),
    ).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      debugMessage: 'Task "Fix login" is todo now, not done. Nothing was changed.',
      details: {
        reason: 'unexpected_state',
        nodeId: 'task-1',
        kind: 'task',
        state: 'todo',
        expectedState: 'done',
      },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
  })

  it('a terminal that started running again is kept and its session is not stopped', async () => {
    const f = fixture()
    f.terminalStatus.set('term-1', 'running')
    const result = await f.delete({
      nodeIds: ['term-1', 'note-a'],
      expectedState: 'exited',
    })
    expect(rows(result)[0]).toEqual(['term-1', false, false])
    expect(result.results[0].error?.message).toBe(
      'Terminal "Tests" is running now, not exited. It was not deleted.',
    )
    expect(f.killSession).not.toHaveBeenCalled()
    expect(f.ids()).toContain('term-1')
  })

  it('a terminal still in the selected state is deleted', async () => {
    const f = fixture()
    const result = await f.delete({
      nodeIds: ['term-1'],
      expectedKinds: ['terminal'],
      expectedState: 'exited',
    })
    expect(rows(result)).toEqual([['term-1', true, true]])
    expect(f.ids()).not.toContain('term-1')
  })

  it('an agent whose status changed is kept', async () => {
    const f = fixture()
    f.change('agent-1', stored => {
      stored.status = 'standby'
    })
    const result = await f.delete({
      nodeIds: ['agent-1'],
      expectedKinds: ['agent'],
      expectedState: 'running',
    })
    expect(result.results[0]).toMatchObject({
      ok: false,
      error: {
        reason: 'unexpected_state',
        message: 'Agent "Builder" is standby now, not running. It was not deleted.',
      },
    })
    expect(f.killSession).not.toHaveBeenCalled()
  })

  it('a preview reports the same failed row and writes nothing', async () => {
    const f = fixture()
    f.change('task-1', stored => {
      stored.task = { requirement: 'Fix login', status: 'doing' }
    })
    const result = await f.delete({
      nodeIds: ['task-1', 'task-2'],
      expectedState: 'done',
      dryRun: true,
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(result).toMatchObject({ changed: 1, failed: 1, dryRun: true })
    expect(result.results[0].error?.reason).toBe('unexpected_state')
  })
})

describe('node.delete keeps a target that was renamed', () => {
  it('names it by the title it was selected by and says what it is titled now', async () => {
    const f = fixture()
    f.change('note-a', stored => {
      stored.title = 'Final'
    })
    const result = await f.delete({
      nodeIds: ['note-a', 'note-b'],
      expectedTitles: ['draft a', 'Draft B'],
    })
    expect(rows(result)).toEqual([
      ['note-a', false, false],
      ['note-b', true, true],
    ])
    expect(result.results[0].error).toEqual({
      code: 'node.unsupported_operation',
      reason: 'unexpected_title',
      message: 'Note "Final" has none of the titles "draft a", "Draft B" now. It was not deleted.',
    })
  })

  it('one expected title: the node is named by it', async () => {
    const f = fixture()
    f.change('note-a', stored => {
      stored.title = 'Final'
    })
    await expect(f.delete({ nodeId: 'note-a', expectedTitles: ['Draft A'] })).rejects.toMatchObject(
      {
        debugMessage: 'Note "Draft A" is titled "Final" now. Nothing was changed.',
        details: {
          reason: 'unexpected_title',
          nodeId: 'note-a',
          kind: 'note',
          title: 'Final',
          expectedTitles: ['Draft A'],
        },
      },
    )
  })
})

describe('node.delete of targets that still match', () => {
  it('deletes every target in one write, titles compared in any case', async () => {
    const f = fixture()
    const result = await f.delete({
      nodeIds: ['task-1', 'task-2'],
      expectedKinds: ['task'],
      expectedState: 'done',
      expectedTitles: ['FIX LOGIN', 'ship'],
      expectedSpaceIds: ['main', null],
    })
    expect(result).toMatchObject({ changed: 2, failed: 0 })
    expect(f.writeAppState).toHaveBeenCalledTimes(1)
    expect(f.ids()).not.toContain('task-1')
    expect(f.ids()).not.toContain('task-2')
  })

  it('reports the kind first when several things changed', async () => {
    const f = fixture()
    f.moveTo('note-a', 'review')
    const result = await f.delete({
      nodeIds: ['note-a'],
      expectedKinds: ['task'],
      expectedSpaceIds: ['main'],
    })
    expect(result.results[0].error?.reason).toBe('unexpected_kind')
  })
})
