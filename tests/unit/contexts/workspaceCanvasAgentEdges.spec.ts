import type { Node } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import { resolveWorkspaceCanvasAgentEdges } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useTaskAgentEdges'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'

function createNode(id: string, data: TerminalNodeData, x = 0, y = 0): Node<TerminalNodeData> {
  return {
    id,
    position: { x, y },
    data,
  }
}

function createBaseData(kind: TerminalNodeData['kind']): TerminalNodeData {
  return {
    sessionId: kind === 'agent' ? `session-${kind}` : '',
    title: kind,
    width: 320,
    height: 240,
    kind,
    status: kind === 'agent' ? 'running' : null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    scrollback: null,
    agent: null,
    task: null,
    note: null,
    role: null,
    image: null,
    document: null,
    website: null,
  }
}

describe('resolveWorkspaceCanvasAgentEdges', () => {
  it('creates a visible role-to-agent edge from the latest role run record', () => {
    const roleData = createBaseData('role')
    roleData.title = 'Product Manager'
    roleData.role = {
      roleId: 'role-pm',
      roleName: 'Product Manager',
      roleDescription: '',
      promptTemplate: 'Write a PRD.',
      inputHint: '',
      outputFormat: '',
      input: 'Build role chaining',
      selectedProvider: 'codex',
      linkedAgentNodeId: null,
      runHistory: [
        {
          id: 'run-1',
          input: 'Build role chaining',
          prompt: 'Write a PRD.',
          outputFormat: '',
          provider: 'codex',
          agentNodeId: 'agent-1',
          sessionId: 'session-agent',
          createdAt: '2026-05-10T00:00:00.000Z',
        },
      ],
      createdAt: '2026-05-10T00:00:00.000Z',
      updatedAt: '2026-05-10T00:00:00.000Z',
    }

    const agentData = createBaseData('agent')
    const edges = resolveWorkspaceCanvasAgentEdges({
      nodes: [createNode('role-1', roleData), createNode('agent-1', agentData, 500)],
      collapsedNodeIds: {},
      formatRoleEdgeLabel: roleName => `Role run: ${roleName}`,
    })

    expect(edges).toHaveLength(1)
    expect(edges[0]).toMatchObject({
      id: 'role-link-role-1-agent-1',
      source: 'role-1',
      target: 'agent-1',
      className: 'workspace-role-agent-edge workspace-role-agent-edge--active',
      label: 'Role run: Product Manager',
    })
  })

  it('links a task to its agent only across a gap that a link can bridge', () => {
    const taskData = createBaseData('task')
    taskData.task = { linkedAgentNodeId: 'agent-1' } as TerminalNodeData['task']
    // Both windows are 320 x 240.
    const linksAt = (x: number, y: number, collapsedNodeIds = {}) =>
      resolveWorkspaceCanvasAgentEdges({
        nodes: [
          createNode('task-1', taskData),
          createNode('agent-1', createBaseData('agent'), x, y),
        ],
        collapsedNodeIds,
        formatRoleEdgeLabel: roleName => roleName,
      }).map(edge => edge.id)

    const link = ['task-link-task-1-agent-1']
    expect(linksAt(332, 0)).toEqual([])
    expect(linksAt(-332, 100)).toEqual([])
    expect(linksAt(0, 252)).toEqual([])
    expect(linksAt(332, 252)).toEqual([])
    expect(linksAt(100, 100)).toEqual([])
    expect(linksAt(367, 0)).toEqual([])
    expect(linksAt(368, 0)).toEqual(link)
    expect(linksAt(0, -288)).toEqual(link)
    // A collapsed window is 252 x 80, so the gap to its neighbour is as wide as it looks.
    expect(linksAt(332, 0, { 'task-1': true })).toEqual(link)
    expect(linksAt(0, 252, { 'task-1': true })).toEqual(link)
    expect(linksAt(0, -252, { 'task-1': true })).toEqual([])
    expect(linksAt(0, -252, { 'agent-1': true })).toEqual(link)
  })
})
