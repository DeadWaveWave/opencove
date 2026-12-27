import React from 'react'
import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { TerminalNodeProps } from '../../../src/contexts/workspace/presentation/renderer/components/TerminalNode.types'
import { NodeCommandsProvider, withTerminalCommands } from '../../support/nodeCommandsFixture'
import { WorkspaceCanvasTerminalNodeType } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/nodeTypes.terminal'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'

// #427: the terminal body hands its window Approve folder and Retry only while the node waits for
// approval, and they reach the recovery port with the node's id.

vi.mock('@xyflow/react', () => ({
  useStore: (selector: (state: unknown) => unknown) => selector({ nodes: [] }),
  useStoreApi: () => ({ getState: () => ({ nodes: [] }) }),
}))
const captured = vi.hoisted(() => ({ props: null as null | TerminalNodeProps }))
vi.mock('../../../src/contexts/workspace/presentation/renderer/components/TerminalNode', () => ({
  TerminalNode: (props: TerminalNodeProps) => {
    captured.props = props
    return null
  },
}))

const data = (patch: Partial<TerminalNodeData>): TerminalNodeData => ({
  sessionId: '',
  title: 'Terminal',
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
  image: null,
  document: null,
  website: null,
  ...patch,
})

function renderBody(nodeData: TerminalNodeData) {
  const spies = {
    retryPreparation: vi.fn(async () => undefined),
    startNewAgentSession: vi.fn(async () => undefined),
    approveFolder: vi.fn(async () => undefined),
  }
  render(
    <NodeCommandsProvider commands={withTerminalCommands(spies)}>
      <WorkspaceCanvasTerminalNodeType
        id="t-1"
        data={nodeData}
        terminalFontSize={14}
        terminalFontFamily={null}
        terminalDisplayCalibration={null}
        terminalTransparentBackground={false}
      />
    </NodeCommandsProvider>,
  )
  return { spies, props: captured.props! }
}

describe('terminal body approved-path actions', () => {
  it('names the folder and hands Approve folder and Retry to the terminal commands with the node id', async () => {
    const { spies, props } = renderBody(
      data({ recoveryIssue: 'approved_path_required', executionDirectory: '/repo/new-root' }),
    )

    expect(props.approvalFolder).toBe('/repo/new-root')
    await props.onApproveFolder?.()
    await props.onRetryPreparation?.()

    expect(spies.approveFolder).toHaveBeenCalledWith('t-1', '/repo/new-root')
    expect(spies.retryPreparation).toHaveBeenCalledWith('t-1')
  })

  it('lets a refused approval reach the window, which shows it', async () => {
    const { props } = renderBody(
      data({ recoveryIssue: 'approved_path_required', executionDirectory: '/repo/new-root' }),
    )
    const failing = renderBody(
      data({ recoveryIssue: 'approved_path_required', executionDirectory: '/repo/new-root' }),
    )
    failing.spies.approveFolder.mockRejectedValueOnce(new Error('denied'))

    await expect(failing.props.onApproveFolder?.()).rejects.toThrow('denied')
    expect(props.onApproveFolder).toBeTypeOf('function')
  })

  it('offers no Approve folder when the window names no folder', () => {
    const { props } = renderBody(data({ recoveryIssue: 'approved_path_required' }))

    expect(props.onApproveFolder).toBeUndefined()
    expect(props.onRetryPreparation).toBeTypeOf('function')
  })

  it('offers Retry, and no Approve folder, for a terminal that failed to start for another reason', async () => {
    const { spies, props } = renderBody(data({ lastError: 'Terminal launch failed' }))

    expect(props.onApproveFolder).toBeUndefined()
    await props.onRetryPreparation?.()
    expect(spies.retryPreparation).toHaveBeenCalledWith('t-1')
  })

  it('offers neither action for a terminal that is running, or for another recovery issue', () => {
    expect(renderBody(data({ sessionId: 'pty-1' })).props.onRetryPreparation).toBeUndefined()
    expect(
      renderBody(data({ sessionId: 'pty-1', lastError: 'stale' })).props.onRetryPreparation,
    ).toBeUndefined()
    const remote = renderBody(data({ recoveryIssue: 'remote_worker_unavailable' })).props
    expect(remote.onApproveFolder).toBeUndefined()
    expect(remote.onRetryPreparation).toBeUndefined()
  })
})
