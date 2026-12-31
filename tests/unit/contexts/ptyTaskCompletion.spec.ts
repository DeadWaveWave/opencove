// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  appendInactiveTerminalScrollback,
  resolveInactiveTerminalNodeForSession,
  updateWorkspacesWithAgentRunState,
} from '../../../src/app/renderer/shell/hooks/usePtyWorkspaceRuntimeSync'
import { useScrollbackStore } from '../../../src/contexts/workspace/presentation/renderer/store/useScrollbackStore'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'

// Agent state is projected into nodes by the shell runtime sync only. The canvas no longer writes it.
function applyAgentStateToNodes(
  prevNodes: Array<WorkspaceState['nodes'][number]>,
  event: Omit<Parameters<typeof updateWorkspacesWithAgentRunState>[0], 'workspaces'>,
): { nextNodes: Array<WorkspaceState['nodes'][number]>; didChange: boolean } {
  const workspace = { id: 'workspace-1', nodes: prevNodes } as unknown as WorkspaceState
  const result = updateWorkspacesWithAgentRunState({ workspaces: [workspace], ...event })
  return { nextNodes: result.nextWorkspaces[0].nodes, didChange: result.didChange }
}

describe('PTY task completion side effects', () => {
  afterEach(() => {
    useScrollbackStore.getState().clearAllScrollbacks()
  })

  it('returns the original node array when a state event does not change any agent node', () => {
    const prevNodes = [
      {
        id: 'agent-1',
        type: 'terminal',
        position: { x: 0, y: 0 },
        width: 320,
        height: 240,
        data: {
          kind: 'agent',
          title: 'Agent',
          sessionId: 'session-1',
          status: 'standby',
          agentRuntimeObservation: {
            status: 'standby',
            source: 'session_file',
            hookInstallState: null,
            degraded: false,
          },
          startedAt: null,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          agent: {
            provider: 'opencode',
            prompt: 'Ship it',
            model: null,
            effectiveModel: null,
            launchMode: 'resume',
            resumeSessionId: 'resume-1',
            resumeSessionIdVerified: true,
            executionDirectory: '/tmp/workspace',
            expectedDirectory: '/tmp/workspace',
            directoryMode: 'workspace',
            customDirectory: null,
            shouldCreateDirectory: false,
            taskId: null,
          },
          task: null,
          note: null,
        },
      },
    ]

    const sameStatusResult = applyAgentStateToNodes(prevNodes, {
      sessionId: 'session-1',
      state: 'standby',
    })
    expect(sameStatusResult.didChange).toBe(false)
    expect(sameStatusResult.nextNodes).toBe(prevNodes)

    const unrelatedSessionResult = applyAgentStateToNodes(prevNodes, {
      sessionId: 'session-2',
      state: 'working',
    })
    expect(unrelatedSessionResult.didChange).toBe(false)
    expect(unrelatedSessionResult.nextNodes).toBe(prevNodes)

    const unavailable = applyAgentStateToNodes(prevNodes, {
      sessionId: 'session-1',
      state: 'standby',
      degraded: true,
    }).nextNodes[0].data
    expect(unavailable.agentRuntimeObservation?.status).toBe('standby')
    expect(unavailable.status).toBe('standby') // Durable UI projection is unchanged.
    const exited = applyAgentStateToNodes(prevNodes, {
      sessionId: 'session-1',
      state: 'working',
      agentRunState: {
        sessionId: 'session-1',
        nodeId: 'agent-1',
        provider: 'opencode',
        state: 'exited',
        blockedReason: null,
        turn: null,
        turnOutcome: null,
        lastTransitionAt: 1,
        source: 'exit',
        quality: 'authoritative',
      },
    }).nextNodes[0].data
    expect(exited.agentRuntimeObservation?.status).toBe('exited')
    expect(exited.status).toBe('standby')
  })

  it('updates the matching agent node when a state event changes runtime status', () => {
    const prevNodes = [
      {
        id: 'agent-1',
        type: 'terminal',
        position: { x: 0, y: 0 },
        width: 320,
        height: 240,
        data: {
          kind: 'agent',
          title: 'Agent',
          sessionId: 'session-1',
          status: 'standby',
          startedAt: null,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          agent: {
            provider: 'opencode',
            prompt: 'Ship it',
            model: null,
            effectiveModel: null,
            launchMode: 'resume',
            resumeSessionId: 'resume-1',
            resumeSessionIdVerified: true,
            executionDirectory: '/tmp/workspace',
            expectedDirectory: '/tmp/workspace',
            directoryMode: 'workspace',
            customDirectory: null,
            shouldCreateDirectory: false,
            taskId: null,
          },
          task: null,
          note: null,
        },
      },
    ]

    const result = applyAgentStateToNodes(prevNodes, {
      sessionId: 'session-1',
      state: 'working',
    })

    expect(result.didChange).toBe(true)
    expect(result.nextNodes).not.toBe(prevNodes)
    expect(result.nextNodes[0]?.data.status).toBe('standby')
    expect(result.nextNodes[0]?.data.agentRuntimeObservation).toEqual({
      status: 'running',
      source: 'session_file',
      hookInstallState: null,
      degraded: false,
    })
  })

  it('resolves only inactive terminal nodes for background scrollback sync', () => {
    const workspaces = [
      {
        id: 'workspace-a',
        name: 'A',
        path: '/tmp/a',
        worktreesRoot: '/tmp/a/.worktrees',
        nodes: [
          {
            id: 'terminal-a',
            type: 'terminal',
            position: { x: 0, y: 0 },
            data: {
              kind: 'terminal',
              title: 'A',
              sessionId: 'session-a',
              status: null,
              startedAt: null,
              endedAt: null,
              exitCode: null,
              lastError: null,
              scrollback: 'active',
              agent: null,
              task: null,
              note: null,
              image: null,
              document: null,
              website: null,
              width: 320,
              height: 240,
            },
          },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: true,
        spaces: [],
        activeSpaceId: null,
        spaceArchiveRecords: [],
      },
      {
        id: 'workspace-b',
        name: 'B',
        path: '/tmp/b',
        worktreesRoot: '/tmp/b/.worktrees',
        nodes: [
          {
            id: 'terminal-b',
            type: 'terminal',
            position: { x: 0, y: 0 },
            data: {
              kind: 'terminal',
              title: 'B',
              sessionId: 'session-b',
              status: null,
              startedAt: null,
              endedAt: null,
              exitCode: null,
              lastError: null,
              scrollback: 'inactive',
              agent: null,
              task: null,
              note: null,
              image: null,
              document: null,
              website: null,
              width: 320,
              height: 240,
            },
          },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: true,
        spaces: [],
        activeSpaceId: null,
        spaceArchiveRecords: [],
      },
    ] satisfies WorkspaceState[]

    expect(
      resolveInactiveTerminalNodeForSession({
        workspaces,
        activeWorkspaceId: 'workspace-a',
        sessionId: 'session-a',
      }),
    ).toBeNull()
    expect(
      resolveInactiveTerminalNodeForSession({
        workspaces,
        activeWorkspaceId: 'workspace-a',
        sessionId: 'session-b',
      }),
    ).toEqual({ nodeId: 'terminal-b', scrollback: 'inactive' })
  })

  it('appends inactive terminal chunks to the shared scrollback store', () => {
    appendInactiveTerminalScrollback({
      nodeId: 'terminal-b',
      sessionId: 'session-b',
      baseScrollback: 'before',
      chunk: ' after',
    })

    expect(useScrollbackStore.getState().scrollbackByNodeId['terminal-b']).toBe('before after')
  })
})
