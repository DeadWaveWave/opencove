import { describe, expect, it } from 'vitest'
import type { Node } from '@xyflow/react'
import type {
  TerminalAgentOverlay,
  TerminalNodeData,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { arrangeWorkspaceCanvas } from '../../../src/contexts/workspace/presentation/renderer/utils/workspaceArrange'
import { resolveCanonicalNodeSize } from '../../../src/contexts/workspace/presentation/renderer/utils/workspaceNodeSizing'

function createTerminalNode(
  id: string,
  x: number,
  agentOverlay: TerminalAgentOverlay | null = null,
): Node<TerminalNodeData> {
  return {
    id,
    type: 'terminalNode',
    position: { x, y: 0 },
    data: {
      sessionId: `session-${id}`,
      title: id,
      width: 520,
      height: 400,
      kind: 'terminal',
      status: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      agent: null,
      task: null,
      note: null,
      agentOverlay,
    } satisfies TerminalNodeData,
  }
}

function overlay(phase: 'active' | 'exited'): TerminalAgentOverlay {
  return {
    provider: 'claude-code',
    status: 'standby',
    startedAtMs: 1,
    activity: { invocationId: 'invocation-1', generation: 1, phase, observedAtMs: 1 },
  }
}

describe('workspace arrange: a terminal running an Agent', () => {
  it('takes the Agent canonical size while the Agent runs, and the terminal size after it exits', () => {
    const result = arrangeWorkspaceCanvas({
      nodes: [
        createTerminalNode('plain', 0),
        createTerminalNode('running', 600, overlay('active')),
        createTerminalNode('exited', 1200, overlay('exited')),
      ],
      spaces: [],
      wrapWidth: 5000,
      viewport: { width: 1440, height: 900 },
      standardWindowSizeBucket: 'regular',
    })

    const sizeById = Object.fromEntries(
      result.nodes.map(node => [node.id, { width: node.data.width, height: node.data.height }]),
    )
    const terminalSize = resolveCanonicalNodeSize({ kind: 'terminal', bucket: 'regular' })
    const agentSize = resolveCanonicalNodeSize({ kind: 'agent', bucket: 'regular' })
    expect(agentSize).not.toEqual(terminalSize)
    expect(sizeById).toEqual({
      plain: terminalSize,
      running: agentSize,
      exited: terminalSize,
    })
    // The durable kind is untouched: arrange only reads how the window presents.
    expect(result.nodes.map(node => node.data.kind)).toEqual(['terminal', 'terminal', 'terminal'])
  })
})
