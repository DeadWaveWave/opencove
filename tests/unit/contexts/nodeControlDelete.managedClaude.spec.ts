// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { deleteNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlDelete'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
  NodeControlNode,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'

const agent: NodeControlNode = {
  id: 'agent',
  kind: 'agent',
  sessionId: 'pty-1',
  title: 'Claude',
  position: { x: 0, y: 0 },
  width: 400,
  height: 300,
  labelColorOverride: null,
  status: 'running',
  startedAt: null,
  endedAt: null,
  exitCode: null,
  lastError: null,
  agent: { provider: 'claude-code', executionDirectory: '/repo' },
  task: null,
  scrollback: null,
}

function store(isManagedNode: (id: string) => boolean): NodeControlAppStateStore {
  let state: NodeControlAppState = {
    formatVersion: 1,
    activeWorkspaceId: 'p',
    settings: {},
    workspaces: [
      {
        id: 'p',
        name: 'P',
        path: '/repo',
        worktreesRoot: '/wt',
        pullRequestBaseBranchOptions: [],
        environmentVariables: {},
        spaceArchiveRecords: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: false,
        spaces: [],
        activeSpaceId: null,
        nodes: [agent],
      },
    ],
  }
  return {
    isManagedNode,
    readAppState: async () => state,
    readAppStateRevision: async () => 1,
    writeAppState: async next => {
      state = next as NodeControlAppState
      return { ok: true, revision: 2 }
    },
  }
}

/**
 * Close is one path. The app's Close does not kill a Claude runtime that the managed-resume ledger
 * owns (killUnownedNodeRuntime); the ledger retires it with the node. node.delete, and so
 * `agent stop`, follows the same rule: a managed runtime is not killed twice from here, and an
 * unowned one is.
 */
describe('node.delete and a managed Claude agent', () => {
  it('leaves a ledger-owned runtime to the ledger, as UI Close does', async () => {
    const killSession = vi.fn()
    const result = await deleteNodeForNodeControl({
      store: store(() => true),
      runtime: { killSession },
      input: { nodeId: 'agent' },
      now: new Date(),
    })
    expect(killSession).not.toHaveBeenCalled()
    expect(result.runtimeCleanup).toEqual({ attempted: false, ok: true })
  })

  it('kills the runtime of an agent the ledger does not own', async () => {
    const killSession = vi.fn()
    const result = await deleteNodeForNodeControl({
      store: store(() => false),
      runtime: { killSession },
      input: { nodeId: 'agent' },
      now: new Date(),
    })
    expect(killSession).toHaveBeenCalledExactlyOnceWith('pty-1')
    expect(result.runtimeCleanup).toEqual({ attempted: true, ok: true })
  })
})
