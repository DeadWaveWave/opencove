import React from 'react'
import { render, screen } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceCanvasTaskNodeType } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/nodeTypes.task'
import type {
  AgentRuntimeStatus,
  TaskAgentSessionRecord,
  TerminalNodeData,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { resolveAgentPresentation } from '../../../src/contexts/workspace/presentation/renderer/utils/agentPresentation'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'
import { createStoreBackedChannels } from '../../support/workspaceCanvasStoreHarness'
import { NodeCommandsProvider, noopNodeCommands } from '../../support/nodeCommandsFixture'

// The task card reads its agent from the canvas's nodes, as the agent window does: the live run
// state is only there, and the stored status never says that the agent waits or is idle (A12).

const flow = vi.hoisted(() => ({ nodes: [] as unknown[] }))
vi.mock('@xyflow/react', () => {
  const state = () => ({ nodes: flow.nodes, transform: [0, 0, 1] })
  return {
    Handle: () => null,
    Position: { Left: 'left', Right: 'right' },
    useStore: (selector: (value: unknown) => unknown) => selector(state()),
    useStoreApi: () => ({ getState: state, subscribe: () => () => undefined }),
  }
})

const base = {
  sessionId: '',
  width: 460,
  height: 300,
  startedAt: null,
  endedAt: null,
  exitCode: null,
  lastError: null,
  scrollback: null,
}

function agentNode(
  stored: AgentRuntimeStatus,
  observed: AgentRuntimeStatus | null,
): Node<TerminalNodeData> {
  return {
    id: 'agent-1',
    position: { x: 0, y: 0 },
    data: {
      ...base,
      kind: 'agent',
      title: 'Docs',
      status: stored,
      agent: { provider: 'codex', taskId: 'task-1' },
      ...(observed
        ? {
            agentRuntimeObservation: {
              status: observed,
              source: 'hook',
              hookInstallState: null,
              degraded: false,
            },
          }
        : {}),
    },
  } as unknown as Node<TerminalNodeData>
}

const pastSession = { id: 'past', provider: 'codex', status: 'exited', lastRunAt: '' } as const

function renderTaskCard(agent: Node<TerminalNodeData>) {
  createStoreBackedChannels({ workspaceId: 'workspace', nodes: [] })
  flow.nodes = [agent]
  const data = {
    ...base,
    kind: 'task',
    title: 'Docs',
    status: null,
    task: {
      requirement: 'Write the docs',
      status: 'doing',
      priority: 'medium',
      tags: [],
      linkedAgentNodeId: 'agent-1',
      agentSessions: [pastSession as unknown as TaskAgentSessionRecord],
    },
  } as unknown as TerminalNodeData
  render(
    <CanvasStoreTestProvider workspaceId="workspace">
      <NodeCommandsProvider commands={noopNodeCommands}>
        <WorkspaceCanvasTaskNodeType
          id="task-1"
          data={data}
          nodePosition={{ x: 0, y: 0 }}
          workspacePath="/repo"
        />
      </NodeCommandsProvider>
    </CanvasStoreTestProvider>,
  )
  const avatar = screen.getByTestId('task-node-agent-session-linked-agent-1')
  return {
    label: avatar.getAttribute('aria-label'),
    light: avatar.querySelector('.task-node__session-light')?.className,
    hint: screen.getByTestId('task-node-agent-sessions').textContent,
  }
}

afterEach(() => {
  flow.nodes = []
})

describe('the task card shows the live state of its agent', () => {
  it.each([
    {
      name: 'waits, started with a prompt',
      agent: agentNode('running', 'waiting'),
      label: 'Needs your answer',
      light: 'waiting',
      // First: a card in its standard width cuts the end of the line.
      hint: 'Needs your answer · 2 sessions',
    },
    {
      name: 'is idle, started with a prompt',
      agent: agentNode('running', 'standby'),
      label: 'Standby',
      light: 'standby',
      hint: '2 sessions',
    },
    {
      name: 'works, started without a prompt',
      agent: agentNode('standby', 'running'),
      label: 'Working',
      light: 'working',
      hint: '2 sessions · 1 running',
    },
    {
      name: 'was seen to exit',
      agent: agentNode('running', 'exited'),
      label: 'Exited',
      light: 'standby',
      hint: '2 sessions',
    },
    {
      name: 'ended with a stale observation',
      agent: agentNode('failed', 'running'),
      label: 'Failed',
      light: 'failed',
      hint: '2 sessions',
    },
  ])('an agent that $name', ({ agent, label, light, hint }) => {
    const card = renderTaskCard(agent)

    expect(card.label).toContain(` · ${label} · `)
    expect(card.light).toContain(`task-node__session-light--${light}`)
    expect(card.hint).toBe(hint)
  })

  // An agent that is being restored does not work yet.
  it('counts only working agents as running', () => {
    expect(renderTaskCard(agentNode('restoring', null)).hint).toBe('2 sessions')
  })

  it.each(['running', 'waiting', 'standby'] as const)(
    'agrees with the agent window when it shows %s',
    observed => {
      const agent = agentNode('running', observed)
      expect(resolveAgentPresentation(agent.data).status).toBe(observed)
      const light = observed === 'running' ? 'working' : observed
      expect(renderTaskCard(agent).light).toContain(`task-node__session-light--${light}`)
    },
  )
})
