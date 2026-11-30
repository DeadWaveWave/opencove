// @vitest-environment node
import type { Node } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import { deleteNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlDelete'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
  NodeControlNode,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import { createTaskAgentSessionRecord } from '../../../src/contexts/workspace/presentation/renderer/utils/agentSessionHistory'

const now = new Date('2026-09-04T01:00:00.000Z')
const agentData = {
  provider: 'codex' as const,
  prompt: 'Fix the flaky test',
  model: 'gpt-5',
  effectiveModel: 'gpt-5-codex',
  executionDirectory: '/repo/worktree',
  expectedDirectory: '/repo/worktree',
  resumeSessionId: 'resume-1',
  resumeSessionIdVerified: true,
  taskId: 'task',
}

function workerNode(overrides: Partial<NodeControlNode> & { agent?: unknown }): NodeControlNode {
  return {
    id: 'agent',
    kind: 'agent',
    sessionId: 'pty-1',
    title: 'Codex',
    position: { x: 0, y: 0 },
    width: 400,
    height: 300,
    labelColorOverride: null,
    status: 'running',
    startedAt: '2026-09-04T00:00:00.000Z',
    endedAt: null,
    exitCode: null,
    lastError: null,
    agent: agentData,
    task: null,
    scrollback: null,
    ...overrides,
  }
}
const taskNode = (agentSessions: unknown[] = []): NodeControlNode => ({
  ...workerNode({ id: 'task', kind: 'task', sessionId: null, agent: null, status: null }),
  task: {
    requirement: 'Fix it',
    status: 'doing',
    linkedAgentNodeId: 'agent',
    agentSessions,
    updatedAt: null,
  },
})

function fixture(nodes: NodeControlNode[]) {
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
        spaces: [],
        activeSpaceId: null,
        nodes,
      },
    ],
  }
  const store: NodeControlAppStateStore = {
    readAppState: async () => state,
    readAppStateRevision: async () => 1,
    writeAppState: async next => {
      state = next as NodeControlAppState
      return { ok: true, revision: 2 }
    },
  }
  return {
    close: (nodeId = 'agent') =>
      deleteNodeForNodeControl({
        store,
        input: { nodeId },
        runtime: { killSession: vi.fn() },
        now,
      }),
    task: () =>
      state.workspaces[0].nodes.find(node => node.id === 'task')!.task as {
        agentSessions: Record<string, unknown>[]
        linkedAgentNodeId: string | null
        status: string
      },
  }
}

/** What the renderer's Close writes for the same window, with the same input. */
function renderer(node: NodeControlNode) {
  const target = {
    id: node.id,
    position: node.position,
    data: {
      kind: node.kind,
      sessionId: node.sessionId ?? '',
      title: node.title,
      width: node.width,
      height: node.height,
      status: node.status,
      startedAt: node.startedAt,
      endedAt: node.endedAt,
      exitCode: node.exitCode,
      lastError: node.lastError,
      scrollback: null,
      agent: { launchMode: 'new', ...(node.agent as object) },
    },
  } as unknown as Node<TerminalNodeData>
  return createTaskAgentSessionRecord(target, now.toISOString())!
}
const withoutId = ({ id: _id, ...rest }: Record<string, unknown>) => rest

describe('Worker node.delete writes the task agent-session record that UI Close writes', () => {
  it.each([
    ['running', { status: 'running' }],
    ['standby', { status: 'standby' }],
    ['restoring', { status: 'restoring' }],
    [
      'failed',
      { status: 'failed', exitCode: 2, endedAt: '2026-09-04T00:30:00.000Z', sessionId: null },
    ],
    [
      'exited',
      { status: 'exited', exitCode: 0, endedAt: '2026-09-04T00:20:00.000Z', sessionId: null },
    ],
    ['stopped', { status: 'stopped', endedAt: '2026-09-04T00:10:00.000Z' }],
    [
      'unverified resume binding',
      { agent: { ...agentData, resumeSessionId: 'unverified', resumeSessionIdVerified: false } },
    ],
  ] as const)('for a linked %s agent, equal except for the id', async (_name, overrides) => {
    const agent = workerNode(overrides as Partial<NodeControlNode>)
    const f = fixture([taskNode(), agent])
    await f.close()
    expect(f.task().agentSessions).toHaveLength(1)
    expect(withoutId(f.task().agentSessions[0])).toEqual(withoutId({ ...renderer(agent) }))
    expect(f.task().linkedAgentNodeId).toBeNull()
    expect(f.task().status).toBe('todo')
  })

  it('records a running agent as stopped without an exit code, and keeps a failed one’s code', async () => {
    // A stale exit code on a window whose process is active must not leak into the record.
    const running = fixture([taskNode(), workerNode({ status: 'running', exitCode: 7 })])
    await running.close()
    expect(running.task().agentSessions[0]).toMatchObject({ status: 'stopped', exitCode: null })
    const failed = fixture([
      taskNode(),
      workerNode({ status: 'failed', exitCode: 2, endedAt: '2026-09-04T00:30:00.000Z' }),
    ])
    await failed.close()
    expect(failed.task().agentSessions[0]).toMatchObject({ status: 'failed', exitCode: 2 })
  })

  it('prepends to the existing records and keeps at most fifty', async () => {
    const existing = Array.from({ length: 50 }, (_, i) => ({ id: `old-${i}` }))
    const f = fixture([taskNode(existing), workerNode({})])
    await f.close()
    expect(f.task().agentSessions).toHaveLength(50)
    expect(f.task().agentSessions[1]).toEqual({ id: 'old-0' })
    expect(f.task().agentSessions.some(record => record.id === 'old-49')).toBe(false)
  })

  it('appends nothing for an agent that is not linked to a task, or for a terminal', async () => {
    const unlinked = fixture([
      taskNode(),
      workerNode({ agent: { ...agentData, taskId: undefined } }),
    ])
    await unlinked.close()
    expect(unlinked.task().agentSessions).toEqual([])
    const terminal = fixture([taskNode(), workerNode({ kind: 'terminal', agent: null })])
    await terminal.close()
    expect(terminal.task().agentSessions).toEqual([])
  })

  it('gives every record its own id', async () => {
    const a = fixture([taskNode(), workerNode({})])
    const b = fixture([taskNode(), workerNode({})])
    await a.close()
    await b.close()
    expect(a.task().agentSessions[0].id).toEqual(expect.any(String))
    expect(a.task().agentSessions[0].id).not.toBe(b.task().agentSessions[0].id)
  })
})
