import { describe, expect, it } from 'vitest'
import type { Node } from '@xyflow/react'
import type {
  TerminalNodeData,
  WorkspaceState,
} from '@contexts/workspace/presentation/renderer/types'
import { resolveNextAttention } from './nextAttention'

function workspace(id: string, agents: Record<string, TerminalNodeData['status']>): WorkspaceState {
  return {
    id,
    name: id,
    path: `/tmp/${id}`,
    spaces: [],
    activeSpaceId: null,
    nodes: Object.entries(agents).map(
      ([nodeId, status]) =>
        ({
          id: nodeId,
          position: { x: 0, y: 0 },
          data: { title: nodeId, kind: 'agent', status, agent: null, startedAt: null },
        }) as unknown as Node<TerminalNodeData>,
    ),
  } as unknown as WorkspaceState
}

const none = new Map<string, number>()

describe('resolveNextAttention', () => {
  const workspaces = [
    workspace('a', { a1: 'waiting', a2: 'running', a3: 'waiting' }),
    workspace('b', { b1: 'waiting' }),
  ]
  const from = (workspaceId: string | null, nodeId: string | null) =>
    resolveNextAttention(workspaces, none, { workspaceId, nodeId })?.nodeId

  it('visits each waiting agent in turn, across projects, and starts over', () => {
    expect(from('a', 'a1')).toBe('a3')
    expect(from('a', 'a3')).toBe('b1')
    expect(from('b', 'b1')).toBe('a1')
  })

  it('goes on from an agent that no longer waits', () => {
    expect(from('a', 'a2')).toBe('a3')
  })

  it('starts with the project you are in when no agent is the last one visited', () => {
    expect(from('b', null)).toBe('b1')
    expect(from('b', 'a-note')).toBe('b1')
    expect(from(null, null)).toBe('a1')
  })

  it('returns to the only one that waits, and finds nobody when none does', () => {
    const only = [workspace('a', { a1: 'waiting', a2: 'running' })]
    const at = { workspaceId: 'a', nodeId: 'a1' }
    expect(resolveNextAttention(only, none, at)?.nodeId).toBe('a1')
    expect(resolveNextAttention([workspace('a', { a1: 'running' })], none, at)).toBeNull()
    expect(resolveNextAttention([], none, at)).toBeNull()
  })
})
