import { renderHook } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useTerminalPreparationRecovery } from '../../../src/app/renderer/shell/hooks/useTerminalPreparationRecovery'
import {
  approveTerminalFolder,
  recoverNodesAwaitingApproval,
  retryTerminalPreparation,
} from '../../../src/app/renderer/shell/hooks/terminalPreparationRecovery'
import {
  registerTerminalPreparationRecoveryPort,
  terminalPreparationRecovery,
} from '../../../src/contexts/workspace/presentation/renderer/utils/terminalPreparationRecovery'
import type {
  TerminalNodeData,
  WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { pixelNode } from '../contexts/workspacePixelLayer.fixtures'

// #427: a terminal whose preparation failed because its folder was not approved starts again,
// once, when a root becomes approved, with no reload.

function node(id: string, overrides: Partial<TerminalNodeData> = {}): Node<TerminalNodeData> {
  return {
    ...pixelNode({
      sessionId: '',
      recoveryIssue: 'approved_path_required',
      executionDirectory: '/repo/new-root',
      expectedDirectory: '/repo/new-root',
      ...overrides,
    }),
    id,
  }
}

function workspace(nodes: Node<TerminalNodeData>[]): WorkspaceState {
  return {
    id: 'ws-1',
    name: 'Workspace',
    path: '/repo/new-root',
    worktreesRoot: '/repo/new-root',
    nodes,
    spaces: [],
    activeSpaceId: null,
    spaceArchiveRecords: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: true,
  } as unknown as WorkspaceState
}

function prepared(nodeId: string, sessionId: string, recoveryIssue: string | null) {
  return {
    nodeId,
    kind: 'terminal',
    recoveryState: 'restarted',
    sessionId,
    isLiveSessionReattach: false,
    title: 'Terminal',
    profileId: null,
    runtimeKind: 'posix',
    status: null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    recoveryIssue,
    scrollback: null,
    executionDirectory: '/repo/new-root',
    expectedDirectory: '/repo/new-root',
    terminalGeometry: null,
    agent: null,
  }
}

type Request = { id: string; payload: { nodeIds?: string[]; path?: string } }

function installApi(handler: (request: Request) => unknown) {
  const invoke = vi.fn(async (request: Request) => handler(request))
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: { controlSurface: { invoke } },
  })
  return invoke
}

function storedNode(id: string) {
  return useAppStore.getState().workspaces[0]!.nodes.find(candidate => candidate.id === id)!
}

describe('terminal preparation recovery (#427)', () => {
  beforeEach(() => {
    useAppStore.setState({
      workspaces: [
        workspace([
          node('t1'),
          node('t2'),
          node('running', { sessionId: 'live-session', recoveryIssue: null }),
        ]),
      ],
      activeWorkspaceId: 'ws-1',
    })
  })

  afterEach(() => {
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('prepares every node waiting for approval once, and starts them without a reload', async () => {
    const invoke = installApi(request => ({
      workspaceId: 'ws-1',
      nodes: request.payload.nodeIds!.map(id => prepared(id, `session-${id}`, null)),
    }))

    await recoverNodesAwaitingApproval()

    const prepareCalls = invoke.mock.calls.filter(
      ([request]) => request.id === 'session.prepareOrRevive',
    )
    expect(prepareCalls.map(([request]) => request.payload.nodeIds)).toEqual([['t1'], ['t2']])
    expect(storedNode('t1').data.sessionId).toBe('session-t1')
    expect(storedNode('t1').data.recoveryIssue ?? null).toBeNull()
    expect(storedNode('t2').data.sessionId).toBe('session-t2')
    expect(storedNode('running').data.sessionId).toBe('live-session')

    await recoverNodesAwaitingApproval()
    expect(invoke).toHaveBeenCalledTimes(2)
  })

  it('does not loop when the folder is still not approved', async () => {
    const invoke = installApi(request => ({
      workspaceId: 'ws-1',
      nodes: request.payload.nodeIds!.map(id => prepared(id, '', 'approved_path_required')),
    }))

    await recoverNodesAwaitingApproval()

    expect(invoke).toHaveBeenCalledTimes(2)
    expect(storedNode('t1').data.sessionId).toBe('')
    expect(storedNode('t1').data.recoveryIssue).toBe('approved_path_required')
  })

  it('keeps the approval prompt when the worker cannot be reached', async () => {
    installApi(() => {
      throw new Error('worker unavailable')
    })

    await retryTerminalPreparation('t1')

    expect(storedNode('t1').data.recoveryIssue).toBe('approved_path_required')
  })

  it('Retry prepares just that node', async () => {
    const invoke = installApi(request => ({
      workspaceId: 'ws-1',
      nodes: request.payload.nodeIds!.map(id => prepared(id, `session-${id}`, null)),
    }))

    await retryTerminalPreparation('t2')

    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke.mock.calls[0]![0].payload.nodeIds).toEqual(['t2'])
    expect(storedNode('t2').data.sessionId).toBe('session-t2')
    expect(storedNode('t1').data.sessionId).toBe('')
  })

  it('Approve folder approves the terminal directory through workspace.approveRoot, then prepares', async () => {
    const invoke = installApi(request =>
      request.id === 'workspace.approveRoot'
        ? null
        : {
            workspaceId: 'ws-1',
            nodes: request.payload.nodeIds!.map(id => prepared(id, `session-${id}`, null)),
          },
    )

    await approveTerminalFolder('t1')

    expect(invoke.mock.calls.map(([request]) => request.id)).toEqual([
      'workspace.approveRoot',
      'session.prepareOrRevive',
      'session.prepareOrRevive',
    ])
    expect(invoke.mock.calls[0]![0].payload).toEqual({ path: '/repo/new-root' })
    expect(storedNode('t1').data.sessionId).toBe('session-t1')
    expect(storedNode('t2').data.sessionId).toBe('session-t2')
  })

  it('does not prepare when the approval is refused', async () => {
    const invoke = installApi(request => {
      if (request.id === 'workspace.approveRoot') {
        throw new Error('denied')
      }
      return { workspaceId: 'ws-1', nodes: [] }
    })

    await expect(approveTerminalFolder('t1')).rejects.toThrow('denied')

    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('routes the contexts-side notification to the registered shell port', async () => {
    const port = {
      retryNode: vi.fn(async () => undefined),
      approveFolder: vi.fn(async () => undefined),
      recoverAfterRootApproval: vi.fn(async () => undefined),
    }
    const unregister = registerTerminalPreparationRecoveryPort(port)

    await terminalPreparationRecovery.rootApproved()
    await terminalPreparationRecovery.retry('t1')
    await terminalPreparationRecovery.approveFolder('t1')
    unregister()
    await terminalPreparationRecovery.rootApproved()

    expect(port.recoverAfterRootApproval).toHaveBeenCalledTimes(1)
    expect(port.retryNode).toHaveBeenCalledWith('t1')
    expect(port.approveFolder).toHaveBeenCalledWith('t1')
  })

  it('the shell hook registers the port a window and a root approval reach, and removes it on unmount', async () => {
    const invoke = installApi(request => ({
      workspaceId: 'ws-1',
      nodes: request.payload.nodeIds!.map(id => prepared(id, `session-${id}`, null)),
    }))
    const { unmount } = renderHook(() => useTerminalPreparationRecovery())

    await terminalPreparationRecovery.rootApproved()
    expect(storedNode('t1').data.sessionId).toBe('session-t1')
    expect(invoke).toHaveBeenCalledTimes(2)

    unmount()
    useAppStore.setState({ workspaces: [workspace([node('t3')])], activeWorkspaceId: 'ws-1' })
    await terminalPreparationRecovery.rootApproved()
    expect(invoke).toHaveBeenCalledTimes(2)
  })
})
