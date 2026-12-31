import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import type { NodeProps } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import {
  spaceArchiveReplayNodeTypes,
  toSpaceArchiveReplayNodes,
} from '@app/renderer/shell/components/SpaceArchiveReplayNodes'
import { RoleNode } from '@contexts/workspace/presentation/renderer/components/RoleNode'
import { TaskNode } from '@contexts/workspace/presentation/renderer/components/TaskNode'
import type { RoleNodeData, TaskNodeData } from '@contexts/workspace/presentation/renderer/types'
import { parsePersistedStateValue } from '@contexts/workspace/presentation/renderer/utils/persistence/read'
import '@app/renderer/shell/store/useAppStore'
import { documentOfRemovedAgent } from '../../support/retiredAgentFixture'

vi.mock('@xyflow/react', () => ({
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
  useStoreApi: () => ({ getState: () => ({ transform: [0, 0, 1] }), subscribe: () => () => {} }),
  useStore: (selector: (state: unknown) => unknown) => selector({ transform: [0, 0, 1] }),
}))

const workspace = parsePersistedStateValue(documentOfRemovedAgent()).state!.workspaces[0]!
const payload = (id: string) => workspace.nodes.find(node => node.id === id)!.task
const frame = { position: { x: 0, y: 0 }, width: 420, height: 320 }

describe('the history of a removed agent', () => {
  it('stays in the task, which does not offer to resume it', () => {
    const { requirement, agentSessions } = payload('task') as TaskNodeData
    const onRemove = vi.fn()
    render(
      <TaskNode
        {...frame}
        title="Task"
        requirement={requirement}
        status="todo"
        priority="medium"
        tags={[]}
        linkedAgentNode={null}
        agentSessions={agentSessions}
        currentDirectory="/repo"
        onClose={vi.fn()}
        onOpenEditor={vi.fn()}
        onQuickTitleSave={vi.fn()}
        onQuickRequirementSave={vi.fn()}
        onRunAgent={vi.fn()}
        onResize={vi.fn()}
        onStatusChange={vi.fn()}
        onResumeAgentSession={vi.fn()}
        onRemoveAgentSessionRecord={onRemove}
      />,
    )

    const session = screen.getByRole('button', { name: /^Gemini CLI · gemini-2\.5-pro/u })
    fireEvent.click(session)
    expect(screen.queryByTestId('task-node-agent-session-menu-resume-session-1')).toBeNull()
    fireEvent.click(screen.getByTestId('task-node-agent-session-menu-remove-session-1'))
    expect(onRemove).toHaveBeenCalledWith('session-1')
  })

  it('stays in the role, which runs with the default agent', () => {
    const role = payload('role') as RoleNodeData
    expect(role.selectedProvider).toBeNull()
    render(
      <RoleNode
        {...frame}
        title="Reviewer"
        role={role}
        providerOptions={['codex']}
        selectedProvider="codex"
        lastError={null}
        onClose={vi.fn()}
        onProviderChange={vi.fn()}
        onInputSave={vi.fn()}
        onResize={vi.fn()}
        onRun={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTestId('role-node-history'))
    const run = screen.getByTestId('role-node-history-item-run-1')
    expect(run).toHaveTextContent('Check the first diff')
    expect(run).toHaveTextContent('Gemini CLI')
  })

  it('stays in the replay of an archived Space', () => {
    const [node] = toSpaceArchiveReplayNodes(workspace.spaceArchiveRecords[0]!)
    const Replay = spaceArchiveReplayNodeTypes.terminalLike as React.ComponentType<NodeProps>
    render(<Replay {...({ id: node!.id, data: node!.data } as unknown as NodeProps)} />)

    const replayed = screen.getByTestId('space-archives-window-replay-node')
    expect(replayed).toHaveTextContent('gemini · review')
    expect(replayed).toHaveTextContent('Gemini CLI')
    expect(replayed).toHaveTextContent('conversation-3')
  })
})
