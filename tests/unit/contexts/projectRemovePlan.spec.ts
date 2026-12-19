import { describe, expect, it } from 'vitest'
import { planProjectRemoval } from '../../../src/contexts/workspace/application/projectControl/projectRemove'
import type {
  NodeControlAppState,
  NodeControlNode,
  NodeControlWorkspace,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'

function node(id: string, kind: string, sessionId: string | null = null): NodeControlNode {
  return {
    id,
    sessionId,
    title: id,
    position: { x: 0, y: 0 },
    width: 100,
    height: 100,
    kind,
    labelColorOverride: null,
    status: sessionId ? 'running' : null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    agent: null,
    task: null,
    scrollback: null,
  }
}

function workspace(id: string, nodes: NodeControlNode[]): NodeControlWorkspace {
  return {
    id,
    name: id.toUpperCase(),
    path: `/work/${id}`,
    worktreesRoot: '',
    pullRequestBaseBranchOptions: [],
    environmentVariables: {},
    spaceArchiveRecords: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: true,
    spaces: [],
    activeSpaceId: null,
    nodes,
  }
}

const state = (active: string | null, settings: unknown = {}): NodeControlAppState => ({
  formatVersion: 1,
  activeWorkspaceId: active,
  workspaces: [
    workspace('a', [
      node('shell', 'terminal', 's-1'),
      node('claude', 'agent', 's-2'),
      node('site', 'website'),
      node('plain', 'note'),
    ]),
    workspace('b', []),
    workspace('c', []),
  ],
  settings,
})

const options = { caller: null, includingSelf: false }

describe('planProjectRemoval', () => {
  it('counts nodes by kind and skips sessions a managed Claude binding owns', () => {
    const plan = planProjectRemoval(state('a'), 'a', {
      ...options,
      isManagedNode: id => id === 'claude',
    })
    expect(plan.scope.nodes).toEqual({
      total: 4,
      byKind: { terminal: 1, agent: 1, website: 1, note: 1 },
    })
    expect(plan.scope.sessions.map(session => [session.nodeId, session.kept ?? false])).toEqual([
      ['shell', false],
      ['claude', true],
    ])
    expect(plan.runtimeNodes.map(item => item.id)).toEqual(['shell', 'site'])
  })

  it('marks which sessions are running now, from the runtime where it can see them', () => {
    const observed = planProjectRemoval(state('a'), 'a', {
      ...options,
      observeTerminalRun: () => ({
        session: { status: 'running' } as never,
        command: null,
      }),
    })
    expect(observed.scope.sessions.map(session => [session.nodeId, session.live])).toEqual([
      ['shell', true],
      ['claude', true],
    ])
    const ended = planProjectRemoval(state('a'), 'a', {
      ...options,
      observeTerminalRun: () => ({ session: { status: 'exited' } as never, command: null }),
    })
    expect(ended.scope.sessions.map(session => [session.nodeId, session.live])).toEqual([
      ['shell', false],
      ['claude', false],
    ])
    // Without a runtime view a terminal is judged by its saved record, an agent by its status.
    expect(
      planProjectRemoval(state('a'), 'a', options).scope.sessions.map(session => session.live),
    ).toEqual([false, true])
  })

  it('moves the active project to the first remaining one only when it was removed', () => {
    expect(planProjectRemoval(state('a'), 'a', options).nextState.activeWorkspaceId).toBe('b')
    expect(planProjectRemoval(state('c'), 'a', options).nextState.activeWorkspaceId).toBe('c')
    expect(
      planProjectRemoval(state('c'), 'a', options).nextState.workspaces.map(w => w.id),
    ).toEqual(['b', 'c'])
  })

  it('leaves unrelated and absent settings untouched', () => {
    const settings = { theme: 'x', projectRolesByWorkspaceId: { b: [] } }
    const plan = planProjectRemoval(state('a', settings), 'a', options)
    expect(plan.nextState.settings).toBe(settings)
    expect(planProjectRemoval(state('a', null), 'a', options).nextState.settings).toBeNull()
  })

  it('names the project and writes nothing when the caller lives in it', () => {
    const input = state('a')
    expect(() =>
      planProjectRemoval(input, 'a', {
        ...options,
        caller: { projectId: 'x', nodeId: 'plain', sessionId: 'x' },
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'common.invalid_input',
        details: { reason: 'including_self_required', projectId: 'a', nodeId: 'plain' },
        debugMessage: expect.stringContaining('contains your own node'),
      }),
    )
    expect(input.workspaces).toHaveLength(3)
  })
})
