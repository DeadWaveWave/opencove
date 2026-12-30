// @vitest-environment happy-dom
import type { Node } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import {
  approveTerminalFolder,
  recoverNodesAwaitingApproval,
  retryTerminalPreparation,
} from '../../../src/app/renderer/shell/hooks/terminalPreparationRecovery'
import type {
  TerminalNodeData,
  WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { pixelNode } from '../contexts/workspacePixelLayer.fixtures'

// #427: a terminal whose preparation failed because its folder was not approved starts again,
// once, when a root becomes approved, with no reload. Nothing it starts is left without an owner.

const FOLDER = '/repo/new-root'
const WORKSPACE_PATH = '/repo/ws-root'

function node(id: string, overrides: Partial<TerminalNodeData> = {}): Node<TerminalNodeData> {
  return {
    ...pixelNode({
      sessionId: '',
      recoveryIssue: 'approved_path_required',
      executionDirectory: FOLDER,
      expectedDirectory: FOLDER,
      ...overrides,
    }),
    id,
  }
}

function workspace(nodes: Node<TerminalNodeData>[]): WorkspaceState {
  return {
    id: 'ws-1',
    name: 'Workspace',
    path: WORKSPACE_PATH,
    worktreesRoot: WORKSPACE_PATH,
    nodes,
    spaces: [],
    activeSpaceId: null,
    spaceArchiveRecords: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: true,
  } as unknown as WorkspaceState
}

function prepared(
  nodeId: string,
  sessionId: string,
  recoveryIssue: string | null,
  lastError: string | null = null,
) {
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
    lastError,
    recoveryIssue,
    scrollback: null,
    executionDirectory: FOLDER,
    expectedDirectory: FOLDER,
    terminalGeometry: null,
    agent: null,
  }
}

type Request = { id: string; payload: { nodeIds?: string[]; path?: string } }

function installApi(handler: (request: Request) => unknown) {
  const invoke = vi.fn(async (request: Request) => handler(request))
  const kill = vi.fn(async () => undefined)
  const spawn = vi.fn(async () => ({ sessionId: 'local-session' }))
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: { controlSurface: { invoke }, pty: { kill, spawn } },
  })
  return { invoke, kill, spawn }
}

const startsEveryNode = (request: Request) => ({
  workspaceId: 'ws-1',
  nodes: request.payload.nodeIds!.map(id => prepared(id, `session-${id}`, null)),
})

function storedNode(id: string) {
  return useAppStore.getState().workspaces[0]!.nodes.find(candidate => candidate.id === id)
}

describe('terminal preparation recovery (#427)', () => {
  beforeEach(() => {
    useAppStore.setState({
      workspaces: [
        workspace([
          node('t1'),
          node('t2'),
          node('running', { sessionId: 'live-session', recoveryIssue: null }),
          node('plain', { recoveryIssue: null, lastError: 'Terminal launch failed' }),
        ]),
      ],
      activeWorkspaceId: 'ws-1',
    })
  })

  afterEach(() => {
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('prepares every node waiting for approval once, and nothing else', async () => {
    const { invoke } = installApi(startsEveryNode)

    await recoverNodesAwaitingApproval()

    expect(invoke.mock.calls.map(([request]) => request.payload.nodeIds)).toEqual([['t1'], ['t2']])
    expect(storedNode('t1')!.data.sessionId).toBe('session-t1')
    expect(storedNode('t1')!.data.recoveryIssue ?? null).toBeNull()
    expect(storedNode('t2')!.data.sessionId).toBe('session-t2')
    expect(storedNode('running')!.data.sessionId).toBe('live-session')
    expect(storedNode('plain')!.data.sessionId).toBe('')

    await recoverNodesAwaitingApproval()
    expect(invoke).toHaveBeenCalledTimes(2)
  })

  it('does not loop when the folder is still not approved', async () => {
    const { invoke } = installApi(request => ({
      workspaceId: 'ws-1',
      nodes: request.payload.nodeIds!.map(id => prepared(id, '', 'approved_path_required')),
    }))

    await recoverNodesAwaitingApproval()

    expect(invoke).toHaveBeenCalledTimes(2)
    expect(storedNode('t1')!.data.recoveryIssue).toBe('approved_path_required')
  })

  it('keeps going for the other nodes when one cannot be prepared', async () => {
    const { invoke } = installApi(request => {
      if (request.payload.nodeIds![0] === 't1') {
        throw new Error('worker unavailable')
      }
      return startsEveryNode(request)
    })

    await expect(recoverNodesAwaitingApproval()).resolves.toBeUndefined()

    expect(invoke).toHaveBeenCalledTimes(2)
    expect(storedNode('t2')!.data.sessionId).toBe('session-t2')
  })

  it('rejects with the reason when the worker cannot be reached, leaving the node as it was', async () => {
    installApi(() => {
      throw new Error('worker unavailable')
    })
    const before = storedNode('t1')

    await expect(retryTerminalPreparation('t1')).rejects.toThrow('worker unavailable')

    expect(storedNode('t1')).toBe(before)
  })

  it('rejects instead of starting a local shell when there is no worker to ask', async () => {
    const { spawn } = installApi(startsEveryNode)
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      value: { pty: { spawn, kill: vi.fn() } },
    })

    await expect(retryTerminalPreparation('t1')).rejects.toThrow()

    expect(spawn).not.toHaveBeenCalled()
    expect(storedNode('t1')!.data.sessionId).toBe('')
  })

  it('Retry prepares just that node', async () => {
    const { invoke } = installApi(startsEveryNode)

    await retryTerminalPreparation('t2')

    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke.mock.calls[0]![0].payload.nodeIds).toEqual(['t2'])
    expect(storedNode('t2')!.data.sessionId).toBe('session-t2')
    expect(storedNode('t1')!.data.sessionId).toBe('')
  })

  it('Retry shows another launch failure as that failure, not as the approval issue', async () => {
    installApi(request => ({
      workspaceId: 'ws-1',
      nodes: request.payload.nodeIds!.map(id =>
        prepared(id, '', null, 'Terminal launch failed: shell is missing'),
      ),
    }))

    await retryTerminalPreparation('plain')

    expect(storedNode('plain')!.data.lastError).toBe('Terminal launch failed: shell is missing')
    expect(storedNode('plain')!.data.recoveryIssue ?? null).toBeNull()
  })

  it('prepares one node once at a time', async () => {
    let release!: () => void
    const held = new Promise<void>(resolve => {
      release = resolve
    })
    const { invoke } = installApi(async request => {
      await held
      return startsEveryNode(request)
    })

    const first = retryTerminalPreparation('t1')
    const second = retryTerminalPreparation('t1')
    release()
    await Promise.all([first, second])

    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('leaves a node that already has a session alone', async () => {
    const { invoke } = installApi(startsEveryNode)

    await retryTerminalPreparation('running')

    expect(invoke).not.toHaveBeenCalled()
  })

  it('kills the session it started when the node was deleted meanwhile', async () => {
    let remove!: () => void
    const { invoke, kill } = installApi(request => {
      remove()
      return startsEveryNode(request)
    })
    remove = () =>
      useAppStore.setState({
        workspaces: [
          workspace(
            useAppStore.getState().workspaces[0]!.nodes.filter(candidate => candidate.id !== 't1'),
          ),
        ],
      })

    await retryTerminalPreparation('t1')

    expect(invoke).toHaveBeenCalledTimes(1)
    expect(storedNode('t1')).toBeUndefined()
    expect(kill).toHaveBeenCalledWith({ sessionId: 'session-t1' })
  })

  it('kills the session it started when its workspace was deleted meanwhile', async () => {
    const { kill } = installApi(request => {
      useAppStore.setState({ workspaces: [] })
      return startsEveryNode(request)
    })

    await retryTerminalPreparation('t1')

    expect(kill).toHaveBeenCalledWith({ sessionId: 'session-t1' })
  })

  it('kills the session it started when the node got another session meanwhile', async () => {
    const { kill } = installApi(request => {
      useAppStore.setState({
        workspaces: [
          workspace(
            useAppStore
              .getState()
              .workspaces[0]!.nodes.map(candidate =>
                candidate.id === 't1'
                  ? { ...candidate, data: { ...candidate.data, sessionId: 'other-session' } }
                  : candidate,
              ),
          ),
        ],
      })
      return startsEveryNode(request)
    })

    await retryTerminalPreparation('t1')

    expect(kill).toHaveBeenCalledWith({ sessionId: 'session-t1' })
    expect(storedNode('t1')!.data.sessionId).toBe('other-session')
  })

  it('keeps the live session the node itself now owns when a concurrent hydration reattached it', async () => {
    const { kill } = installApi(request => {
      useAppStore.setState({
        workspaces: [
          workspace(
            useAppStore
              .getState()
              .workspaces[0]!.nodes.map(candidate =>
                candidate.id === 't1'
                  ? { ...candidate, data: { ...candidate.data, sessionId: 'session-t1' } }
                  : candidate,
              ),
          ),
        ],
      })
      return {
        workspaceId: 'ws-1',
        nodes: request.payload.nodeIds!.map(id => ({
          ...prepared(id, `session-${id}`, null),
          isLiveSessionReattach: true,
        })),
      }
    })

    await retryTerminalPreparation('t1')

    expect(storedNode('t1')!.data.sessionId).toBe('session-t1')
    expect(kill).not.toHaveBeenCalled()
  })

  it('Approve folder approves exactly the folder it was given, not the workspace path, then prepares', async () => {
    const { invoke } = installApi(request =>
      request.id === 'workspace.approveRoot' ? null : startsEveryNode(request),
    )

    await approveTerminalFolder('t1', FOLDER)

    expect(invoke.mock.calls.map(([request]) => request.id)).toEqual([
      'workspace.approveRoot',
      'session.prepareOrRevive',
      'session.prepareOrRevive',
    ])
    expect(invoke.mock.calls[0]![0].payload).toEqual({ path: FOLDER })
    expect(storedNode('t1')!.data.sessionId).toBe('session-t1')
    expect(storedNode('t2')!.data.sessionId).toBe('session-t2')
  })

  it('refuses to approve a folder that is not the one the window names', async () => {
    const { invoke } = installApi(startsEveryNode)

    await expect(approveTerminalFolder('t1', '/etc')).rejects.toThrow()
    await expect(approveTerminalFolder('missing', FOLDER)).rejects.toThrow()

    expect(invoke).not.toHaveBeenCalled()
  })

  it('does not prepare when the approval is refused', async () => {
    const { invoke } = installApi(request => {
      if (request.id === 'workspace.approveRoot') {
        throw new Error('denied')
      }
      return { workspaceId: 'ws-1', nodes: [] }
    })

    await expect(approveTerminalFolder('t1', FOLDER)).rejects.toThrow('denied')

    expect(invoke).toHaveBeenCalledTimes(1)
  })
})
