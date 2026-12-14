// @vitest-environment node
import type { Node } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import {
  planNodeRemoval,
  type NodeRemovalShape,
} from '../../../src/contexts/workspace/domain/nodeRemovalPlan'
import { createTaskAgentSessionRecord } from '../../../src/contexts/workspace/domain/taskAgentSessionRecord'
import { removeNodeWithRelations } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodesStore.closeNode'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'

type RendererNode = Node<TerminalNodeData>
const now = '2026-09-04T01:00:00.000Z'

/** The renderer's node shape, read and written through the shared planner. */
const rendererShape: NodeRemovalShape<RendererNode> = {
  id: node => node.id,
  kind: node => node.data.kind,
  agent: node => (node.data.agent as unknown as Record<string, unknown>) ?? null,
  task: node => (node.data.task as unknown as Record<string, unknown>) ?? null,
  withAgent: (node, agent) =>
    ({ ...node, data: { ...node.data, agent } }) as unknown as RendererNode,
  withTask: (node, task) => ({ ...node, data: { ...node.data, task } }) as unknown as RendererNode,
}

function rendererNode(id: string, kind: string, extra: Record<string, unknown>): RendererNode {
  return {
    id,
    position: { x: 0, y: 0 },
    data: {
      kind,
      sessionId: kind === 'agent' ? 'pty-1' : '',
      title: id,
      width: 400,
      height: 300,
      status: kind === 'agent' ? 'running' : null,
      startedAt: '2026-09-04T00:00:00.000Z',
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      agent: null,
      task: null,
      ...extra,
    },
  } as unknown as RendererNode
}

const agent = (taskId: string | null) =>
  rendererNode('agent', 'agent', {
    agent: {
      provider: 'codex',
      prompt: 'Fix the flaky test',
      model: 'gpt-5',
      effectiveModel: null,
      executionDirectory: '/repo',
      expectedDirectory: '/repo',
      launchMode: 'new',
      resumeSessionId: null,
      resumeSessionIdVerified: false,
      taskId,
    },
  })
const task = (status: string, sessions: unknown[] = []) =>
  rendererNode('task', 'task', {
    task: {
      requirement: 'Fix it',
      status,
      priority: 'medium',
      tags: [],
      linkedAgentNodeId: 'agent',
      agentSessions: sessions,
      updatedAt: null,
    },
  })
const note = rendererNode('note', 'note', { task: { text: 'Progress' } })

/** Session record ids are random per call; everything else must match. */
function withoutRecordIds(nodes: RendererNode[]) {
  return JSON.parse(JSON.stringify(nodes), (key, value) =>
    key === 'agentSessions' && Array.isArray(value)
      ? value.map(({ id: _id, ...rest }: Record<string, unknown>) => rest)
      : value,
  )
}

describe('the shared node-removal planner matches the renderer Close', () => {
  it.each([
    ['a linked agent of a doing task', [task('doing'), agent('task'), note], 'agent'],
    ['a linked agent of a done task', [task('done'), agent('task'), note], 'agent'],
    [
      'a linked agent with a full history',
      [
        task(
          'doing',
          Array.from({ length: 50 }, (_, i) => ({ id: `old-${i}` })),
        ),
        agent('task'),
      ],
      'agent',
    ],
    ['a task with a linked agent', [task('doing'), agent('task'), note], 'task'],
    ['an unlinked agent', [task('doing'), agent(null)], 'agent'],
    ['a note', [task('doing'), agent('task'), note], 'note'],
  ] as const)('for %s', (_name, nodes, targetId) => {
    const target = nodes.find(node => node.id === targetId)!
    const fromRenderer = removeNodeWithRelations({
      prevNodes: [...nodes],
      nodeId: targetId,
      target,
      now,
    })
    const fromPlanner = planNodeRemoval(nodes, target, rendererShape, {
      now,
      sessionRecord: createTaskAgentSessionRecord(target.data, now, () => 'record'),
    })
    expect(withoutRecordIds(fromPlanner)).toEqual(withoutRecordIds(fromRenderer))
  })
})
