import React from 'react'
import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TerminalNodeProps } from '../../../src/contexts/workspace/presentation/renderer/components/TerminalNode.types'
import { NodeCommandsProvider, withTerminalCommands } from '../../support/nodeCommandsFixture'
import { WorkspaceCanvasTerminalNodeType } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/nodeTypes.terminal'
import { registerTerminalPreparationRecoveryPort } from '../../../src/contexts/workspace/presentation/renderer/utils/terminalPreparationRecovery'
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
  render(
    <NodeCommandsProvider commands={withTerminalCommands({})}>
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
  return captured.props!
}

describe('terminal body approved-path actions', () => {
  let unregister: (() => void) | null = null
  afterEach(() => {
    unregister?.()
    unregister = null
  })

  it('wires Approve folder and Retry to the recovery port with the node id', async () => {
    const port = {
      retryNode: vi.fn(async () => undefined),
      approveFolder: vi.fn(async () => undefined),
      recoverAfterRootApproval: vi.fn(async () => undefined),
    }
    unregister = registerTerminalPreparationRecoveryPort(port)

    const props = renderBody(data({ recoveryIssue: 'approved_path_required' }))
    await props.onApproveFolder?.()
    await props.onRetryPreparation?.()

    expect(props.recoveryIssue).toBe('approved_path_required')
    expect(port.approveFolder).toHaveBeenCalledWith('t-1')
    expect(port.retryNode).toHaveBeenCalledWith('t-1')
  })

  it('keeps a refused approval inside the window instead of rejecting the click', async () => {
    unregister = registerTerminalPreparationRecoveryPort({
      retryNode: vi.fn(async () => undefined),
      approveFolder: vi.fn(async () => {
        throw new Error('denied')
      }),
      recoverAfterRootApproval: vi.fn(async () => undefined),
    })

    const props = renderBody(data({ recoveryIssue: 'approved_path_required' }))

    await expect(props.onApproveFolder?.()).resolves.toBeUndefined()
  })

  it('offers neither action for any other state', () => {
    const props = renderBody(data({ recoveryIssue: 'remote_worker_unavailable' }))

    expect(props.onApproveFolder).toBeUndefined()
    expect(props.onRetryPreparation).toBeUndefined()
  })
})
