import type { Node } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import { resolveWorkspaceCanvasAgentEdges } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useTaskAgentEdges'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'

function createNode(id: string, data: TerminalNodeData): Node<TerminalNodeData> {
  return {
    id,
    position: { x: 0, y: 0 },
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
      nodes: [createNode('role-1', roleData), createNode('agent-1', agentData)],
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

  // The line says what the task card and the agent window say: it flows only while the agent works.
  describe('flows only while the agent works', () => {
    const edgeOf = (kind: 'task' | 'role', agent: Partial<TerminalNodeData>) => {
      const source = {
        ...createBaseData(kind),
        [kind]: { linkedAgentNodeId: 'agent-1', runHistory: [] },
      } as unknown as TerminalNodeData
      return resolveWorkspaceCanvasAgentEdges({
        nodes: [
          createNode('source', source),
          createNode('agent-1', { ...createBaseData('agent'), ...agent }),
        ],
        formatRoleEdgeLabel: roleName => roleName,
      })[0]
    }
    const observed = (status: 'running' | 'waiting' | 'standby') =>
      ({ status }) as TerminalNodeData['agentRuntimeObservation']

    it.each([
      ['works, started without a prompt', 'standby', observed('running'), true],
      ['works, not observed yet', 'running', null, true],
      ['waits for an answer', 'running', observed('waiting'), false],
      ['is idle, started with a prompt', 'running', observed('standby'), false],
      ['is being restored', 'restoring', null, false],
      ['ended with a stale observation', 'exited', observed('running'), false],
    ] as const)('an agent that %s', (_name, status, agentRuntimeObservation, flows) => {
      for (const kind of ['task', 'role'] as const) {
        const edge = edgeOf(kind, { status, agentRuntimeObservation })
        expect(edge.animated).toBe(flows)
        expect(edge.className).toContain(flows ? '--active' : '--idle')
      }
    })
  })
})
