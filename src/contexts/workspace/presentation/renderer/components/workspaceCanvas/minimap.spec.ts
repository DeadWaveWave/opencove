import { describe, expect, it } from 'vitest'
import type { Node } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceNodeKind } from '../../types'
import { resolveWorkspaceMinimapNodeColor } from './minimap'

function node(
  kind: WorkspaceNodeKind,
  extra: Partial<TerminalNodeData> = {},
): Node<TerminalNodeData> {
  return {
    id: kind,
    position: { x: 0, y: 0 },
    data: { kind, status: null, agent: null, ...extra },
  } as Node<TerminalNodeData>
}

describe('resolveWorkspaceMinimapNodeColor', () => {
  it('colours an agent by what it is doing', () => {
    const color = (status: TerminalNodeData['status']) =>
      resolveWorkspaceMinimapNodeColor(node('agent', { status }))
    expect(color('running')).toBe('var(--cove-canvas-map-working)')
    expect(color('waiting')).toBe('var(--cove-canvas-map-waiting)')
    expect(color('failed')).toBe('var(--cove-canvas-map-failed)')
    expect(color('exited')).toBe('var(--cove-canvas-map-window)')
  })

  it('keeps every other window neutral', () => {
    for (const kind of ['terminal', 'task', 'note', 'website', 'folder'] as const) {
      expect(resolveWorkspaceMinimapNodeColor(node(kind))).toBe('var(--cove-canvas-map-window)')
    }
  })

  it('counts an agent running in a terminal as an agent', () => {
    expect(
      resolveWorkspaceMinimapNodeColor(
        node('terminal', {
          agentOverlay: { provider: 'codex', status: 'running' },
        } as Partial<TerminalNodeData>),
      ),
    ).toBe('var(--cove-canvas-map-working)')
  })
})
